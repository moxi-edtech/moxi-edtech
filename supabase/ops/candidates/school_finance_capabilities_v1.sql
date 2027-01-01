-- Candidate only. Requires school_profile_backfill_v1.sql with an empty readiness list.
-- One transaction: guards without the generator changes would stop enrolment in public schools.
--   tuition          tuition, debt suspension, one-off payments
--   budget           no tuition; identified school services only, and only when authorised
--   emoluments_only  one-off payments
--   mixed            one-off payments; tuition is never inferred from this label
-- A public school never charges tuition (PUB-001, product decision, not a legal inference).
-- A school without an active profile is not assumed private: financial writes ask for the profile.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL search_path='';

DO $ready$
BEGIN
 IF EXISTS(SELECT 1 FROM internal.school_profile_readiness_v1()) THEN
  RAISE EXCEPTION 'SCHOOL_PROFILE_BACKFILL_REQUIRED' USING DETAIL='SELECT * FROM internal.school_profile_readiness_v1();';
 END IF;
END $ready$;

ALTER TABLE public.school_operating_profiles
 ADD COLUMN IF NOT EXISTS emoluments_authorized boolean NOT NULL DEFAULT false,
 ADD CONSTRAINT school_operating_profiles_public_no_tuition CHECK(NOT(school_sector='public' AND finance_model='tuition'));
COMMENT ON COLUMN public.school_operating_profiles.emoluments_authorized IS
 'Só tem efeito em budget: a escola pode cobrar serviços pontuais identificados.';

-- Financial writers take the shared lock, a profile change takes the exclusive one:
-- a charge never commits under rules that a concurrent change has already replaced.
CREATE FUNCTION internal.school_finance_allows_v1(p_school_id uuid,p_operation text)
RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $$
DECLARE v_model text; v_emoluments boolean;
BEGIN
 IF p_school_id IS NULL THEN RAISE EXCEPTION 'FINANCE_SCHOOL_REQUIRED' USING ERRCODE='23514'; END IF;
 PERFORM pg_advisory_xact_lock_shared(hashtextextended('school-profile:'||p_school_id::text,0));
 SELECT p.finance_model,p.emoluments_authorized INTO v_model,v_emoluments
 FROM public.school_operating_profiles p
 WHERE p.school_id=p_school_id AND p.status='active' AND p.effective_from<=CURRENT_DATE
  AND (p.effective_until IS NULL OR p.effective_until>=CURRENT_DATE);
 IF v_model IS NULL THEN RAISE EXCEPTION 'SCHOOL_PROFILE_REQUIRED' USING ERRCODE='23514',HINT='Defina o perfil da escola na Central de Configurações.'; END IF;
 RETURN CASE p_operation
  WHEN 'recurring_tuition' THEN v_model='tuition'
  WHEN 'financial_suspension' THEN v_model='tuition'
  WHEN 'emolument' THEN v_model<>'budget' OR v_emoluments
  WHEN 'student_payment' THEN v_model<>'budget'
  ELSE false END;
END; $$;

CREATE FUNCTION internal.assert_school_finance_v1(p_school_id uuid,p_operation text)
RETURNS void LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF NOT internal.school_finance_allows_v1(p_school_id,p_operation) THEN
  RAISE EXCEPTION 'FINANCE_MODEL_NOT_SUPPORTED' USING ERRCODE='23514',DETAIL='operation='||coalesce(p_operation,'null');
 END IF;
END; $$;

-- NULL keeps the existing "price not configured" error for schools that charge tuition.
CREATE FUNCTION internal.school_enrolment_fee_v1(p_school_id uuid,p_configured numeric)
RETURNS numeric LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF internal.school_finance_allows_v1(p_school_id,'recurring_tuition') THEN RETURN CASE WHEN p_configured>0 THEN p_configured END; END IF;
 RETURN CASE WHEN internal.school_finance_allows_v1(p_school_id,'emolument') THEN greatest(coalesce(p_configured,0),0) ELSE 0 END;
END; $$;

-- The same rule the ledger already uses tells an identified service from a loose credit.
CREATE FUNCTION internal.school_payment_operation_v1(p public.pagamentos)
RETURNS text LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE v_items jsonb; v_line jsonb;
BEGIN
 IF p.mensalidade_id IS NOT NULL THEN RETURN 'recurring_tuition'; END IF;
 v_items:=CASE WHEN jsonb_typeof(p.meta->'itens_pagamento')='array' THEN p.meta->'itens_pagamento'
  WHEN jsonb_typeof(p.meta->'itens')='array' THEN p.meta->'itens' END;
 v_line:=CASE WHEN p.meta->>'batch_index' ~ '^[0-9]{1,3}$' THEN v_items->((p.meta->>'batch_index')::int) END;
 IF v_line IS NOT NULL THEN v_items:=jsonb_build_array(v_line); END IF;
 IF jsonb_path_exists(v_items,'$[*] ? (@.tipo == "mensalidade" || exists(@.mensalidade_id))') THEN RETURN 'recurring_tuition'; END IF;
 RETURN CASE WHEN public.fn_ledger_servico_do_pagamento(p) IS NULL THEN 'student_payment' ELSE 'emolument' END;
END; $$;

-- Historical rows keep their cancellation, exemption and reversal paths: only new charges
-- and new settlements are checked.
CREATE FUNCTION internal.enforce_school_finance_profile_v1()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
 v_paid constant text[]:=ARRAY['settled','liquidado','paid','pago','confirmed','confirmado','succeeded','recebido','concluido','aprovado'];
 v_school uuid;
BEGIN
 IF TG_TABLE_NAME='mensalidades' THEN
  IF TG_OP='INSERT' OR coalesce(NEW.valor_pago_total,0)>coalesce(OLD.valor_pago_total,0)
   OR (lower(coalesce(NEW.status,'')) IN ('pago','pago_parcial') AND lower(coalesce(OLD.status,'')) NOT IN ('pago','pago_parcial'))
  THEN PERFORM internal.assert_school_finance_v1(NEW.escola_id,'recurring_tuition'); END IF;
 ELSIF TG_TABLE_NAME='pagamentos' THEN
  IF TG_OP='INSERT' OR (lower(coalesce(NEW.status::text,''))=ANY(v_paid) AND NOT lower(coalesce(OLD.status::text,''))=ANY(v_paid)) THEN
   -- Some historical writers only send the monthly fee.
   v_school:=coalesce(NEW.escola_id,(SELECT m.escola_id FROM public.mensalidades m WHERE m.id=NEW.mensalidade_id));
   PERFORM internal.assert_school_finance_v1(v_school,internal.school_payment_operation_v1(NEW));
  END IF;
 ELSIF TG_TABLE_NAME='financeiro_lancamentos' THEN
  IF NEW.origem::text='mensalidade' THEN PERFORM internal.assert_school_finance_v1(NEW.escola_id,'recurring_tuition');
  ELSIF NEW.aluno_id IS NOT NULL AND NEW.origem::text IN ('servico_balcao','matricula','venda_avulsa','taxa_extra') THEN
   PERFORM internal.assert_school_finance_v1(NEW.escola_id,'emolument');
  END IF;
 ELSIF TG_TABLE_NAME='pagamento_intents' THEN
  IF coalesce(NEW.amount,0)>0 THEN PERFORM internal.assert_school_finance_v1(NEW.escola_id,'emolument'); END IF;
 ELSIF TG_TABLE_NAME='finance_payment_intents' THEN
  IF NEW.mensalidade_id IS NOT NULL THEN PERFORM internal.assert_school_finance_v1(NEW.escola_id,'recurring_tuition'); END IF;
 ELSIF TG_TABLE_NAME='payment_references' THEN
  PERFORM internal.assert_school_finance_v1(NEW.school_id,'recurring_tuition');
 END IF;
 RETURN NEW;
END; $$;

CREATE TRIGGER zz_school_profile_guard BEFORE INSERT OR UPDATE OF status,valor_pago_total ON public.mensalidades
 FOR EACH ROW EXECUTE FUNCTION internal.enforce_school_finance_profile_v1();
CREATE TRIGGER zz_school_profile_guard BEFORE INSERT OR UPDATE OF status ON public.pagamentos
 FOR EACH ROW EXECUTE FUNCTION internal.enforce_school_finance_profile_v1();
CREATE TRIGGER zz_school_profile_guard BEFORE INSERT ON public.financeiro_lancamentos
 FOR EACH ROW EXECUTE FUNCTION internal.enforce_school_finance_profile_v1();
CREATE TRIGGER zz_school_profile_guard BEFORE INSERT ON public.pagamento_intents
 FOR EACH ROW EXECUTE FUNCTION internal.enforce_school_finance_profile_v1();
CREATE TRIGGER zz_school_profile_guard BEFORE INSERT ON public.finance_payment_intents
 FOR EACH ROW EXECUTE FUNCTION internal.enforce_school_finance_profile_v1();
CREATE TRIGGER zz_school_profile_guard BEFORE INSERT ON public.payment_references
 FOR EACH ROW EXECUTE FUNCTION internal.enforce_school_finance_profile_v1();

-- Every profile writer, including the installed RPC, serialises with the charges above and
-- may not strand money that is already on its way.
CREATE FUNCTION internal.guard_school_profile_change_v1()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_emoluments boolean;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('school-profile:'||NEW.school_id::text,0));
 IF NEW.status<>'active' THEN RETURN NEW; END IF;
 v_emoluments:=NEW.finance_model<>'budget' OR NEW.emoluments_authorized;
 IF NEW.finance_model<>'tuition' AND (
   EXISTS(SELECT 1 FROM public.pagamentos p WHERE p.escola_id=NEW.school_id AND p.status::text='pending' AND p.mensalidade_id IS NOT NULL)
   OR EXISTS(SELECT 1 FROM public.payment_references r WHERE r.school_id=NEW.school_id AND r.status IN ('pending','active'))
   OR EXISTS(SELECT 1 FROM public.finance_payment_intents i WHERE i.escola_id=NEW.school_id AND i.status='pending' AND i.mensalidade_id IS NOT NULL))
  OR NOT v_emoluments AND EXISTS(SELECT 1 FROM public.pagamentos p WHERE p.escola_id=NEW.school_id AND p.status::text='pending')
 THEN RAISE EXCEPTION 'PROFILE_PENDING_PAYMENTS' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END; $$;
CREATE TRIGGER a_school_profile_change BEFORE INSERT OR UPDATE ON public.school_operating_profiles
 FOR EACH ROW EXECUTE FUNCTION internal.guard_school_profile_change_v1();

-- Single entry for the Central. The expected profile makes a stale screen fail instead of overwrite.
CREATE FUNCTION public.set_school_operating_profile_v2(
 p_school_id uuid,p_expected_profile_id uuid,p_school_sector text,p_finance_model text,p_emoluments_authorized boolean,p_reason text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_old public.school_operating_profiles%ROWTYPE; v_new public.school_operating_profiles%ROWTYPE; v_emoluments boolean;
BEGIN
 IF auth.uid() IS NULL OR NOT coalesce(public.klasse_auth_session_live(),false) OR NOT coalesce(public.check_super_admin_role(),false)
 THEN RAISE EXCEPTION 'permission denied' USING ERRCODE='42501'; END IF;
 IF p_school_sector NOT IN ('private','public') OR p_finance_model NOT IN ('tuition','budget','emoluments_only','mixed')
  OR (p_school_sector='public' AND p_finance_model='tuition') OR length(btrim(coalesce(p_reason,''))) NOT BETWEEN 3 AND 500
 THEN RAISE EXCEPTION 'PROFILE_INVALID' USING ERRCODE='22023'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.escolas e WHERE e.id=p_school_id) THEN RAISE EXCEPTION 'SCHOOL_NOT_FOUND' USING ERRCODE='P0002'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('school-profile:'||p_school_id::text,0));
 SELECT * INTO v_old FROM public.school_operating_profiles p WHERE p.school_id=p_school_id AND p.status='active' FOR UPDATE;
 IF v_old.id IS DISTINCT FROM p_expected_profile_id THEN RAISE EXCEPTION 'PROFILE_STALE' USING ERRCODE='40001'; END IF;
 v_emoluments:=p_finance_model='budget' AND coalesce(p_emoluments_authorized,false);
 IF v_old.id IS NOT NULL AND (v_old.school_sector,v_old.finance_model,v_old.emoluments_authorized)=(p_school_sector,p_finance_model,v_emoluments)
 THEN RETURN to_jsonb(v_old); END IF;
 IF v_old.id IS NOT NULL THEN
  UPDATE public.school_operating_profiles SET status='archived',effective_until=greatest(v_old.effective_from,CURRENT_DATE),updated_by=auth.uid(),updated_at=now() WHERE id=v_old.id;
 END IF;
 -- Academic and document policies are separate decisions: they are carried over, never inferred from the sector.
 INSERT INTO public.school_operating_profiles(school_id,school_sector,regulatory_profile,finance_model,assessment_policy,document_profile,effective_from,status,created_by,updated_by,emoluments_authorized)
 VALUES(p_school_id,p_school_sector,coalesce(v_old.regulatory_profile,'unspecified'),p_finance_model,coalesce(v_old.assessment_policy,'custom'),
  coalesce(v_old.document_profile,'unspecified'),CURRENT_DATE,'active',auth.uid(),auth.uid(),v_emoluments) RETURNING * INTO v_new;
 PERFORM public.record_school_profile_audit(p_school_id,v_new.id,CASE WHEN v_old.id IS NULL THEN 'created' ELSE 'updated' END,p_reason,
  CASE WHEN v_old.id IS NOT NULL THEN to_jsonb(v_old) END,to_jsonb(v_new),CURRENT_DATE);
 RETURN to_jsonb(v_new);
END; $$;

-- One audited writer: no direct table write, not even for the Central.
REVOKE INSERT,UPDATE,DELETE,TRUNCATE ON public.school_operating_profiles FROM PUBLIC,anon,authenticated;

-- Lets the application know that a missing profile now blocks, without exposing any school.
CREATE FUNCTION public.school_profile_enforced_v1() RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path='' AS $$SELECT true$$;

-- Used by an invoker trigger, so the session needs it. Another school's answer never leaves here.
CREATE FUNCTION public.school_debt_blocks_v1(p_school_id uuid)
RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF auth.uid() IS NOT NULL AND p_school_id IS DISTINCT FROM public.current_tenant_escola_id() THEN RETURN true; END IF;
 RETURN internal.school_finance_allows_v1(p_school_id,'financial_suspension');
END; $$;

REVOKE ALL ON FUNCTION internal.school_finance_allows_v1(uuid,text),internal.assert_school_finance_v1(uuid,text),internal.school_enrolment_fee_v1(uuid,numeric),
 internal.school_payment_operation_v1(public.pagamentos),internal.enforce_school_finance_profile_v1(),internal.guard_school_profile_change_v1()
 FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.set_school_operating_profile_v2(uuid,uuid,text,text,boolean,text),public.school_profile_enforced_v1(),public.school_debt_blocks_v1(uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.set_school_operating_profile_v2(uuid,uuid,text,text,boolean,text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.school_profile_enforced_v1(),public.school_debt_blocks_v1(uuid) TO authenticated,service_role;

-- The installed functions keep their bodies, owner and grants. Each anchor must exist exactly once,
-- whatever the letter case of the installed version, or nothing is installed.
-- The previous definition is kept so the rollback restores it byte for byte.
CREATE TABLE internal.school_finance_v1_previous(function_name text PRIMARY KEY,definition text NOT NULL,installed_md5 text);
ALTER TABLE internal.school_finance_v1_previous ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON internal.school_finance_v1_previous FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION pg_temp.patch(p_function regprocedure,p_anchor text,p_mode text,p_text text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE d text:=replace(pg_get_functiondef(p_function),E'\r\n',E'\n'); m text; at integer;
BEGIN
 INSERT INTO internal.school_finance_v1_previous(function_name,definition) VALUES(p_function::text,pg_get_functiondef(p_function)) ON CONFLICT DO NOTHING;
 IF regexp_count(d,p_anchor,1,'i')<>1 THEN RAISE EXCEPTION 'SCHOOL_PROFILE_ANCHOR_DRIFT: %',p_function; END IF;
 m:=regexp_substr(d,p_anchor,1,1,'i'); at:=strpos(d,m);
 EXECUTE left(d,at-1)||CASE p_mode WHEN 'before' THEN p_text||m WHEN 'after' THEN m||p_text ELSE p_text END||substr(d,at+length(m));
 UPDATE internal.school_finance_v1_previous SET installed_md5=md5(pg_get_functiondef(p_function)) WHERE function_name=p_function::text;
END; $$;

-- Enrolment generates the year's fees. A school without tuition enrols and generates none.
DO $carnet$
DECLARE f regprocedure; n integer:=0;
BEGIN
 FOR f IN SELECT p.oid::regprocedure FROM pg_proc p WHERE p.pronamespace='financeiro'::regnamespace AND p.proname='gerar_carnet_anual' AND p.prosrc ~* 'insert\s+into\s+public\.mensalidades' LOOP
  PERFORM pg_temp.patch(f,'if\s+v_matricula\.id\s+is\s+null\s+then\s+raise\s+exception[^;]+;\s+end\s+if;','after',$n$
  IF NOT internal.school_finance_allows_v1(v_matricula.escola_id,'recurring_tuition') THEN
    RETURN jsonb_build_object('ok', true, 'mensalidades', 0, 'sem_propina', true);
  END IF;$n$);
  n:=n+1;
 END LOOP;
 IF n=0 THEN RAISE EXCEPTION 'SCHOOL_PROFILE_ANCHOR_DRIFT: gerar_carnet_anual'; END IF;
END $carnet$;
DO $install$
BEGIN
PERFORM pg_temp.patch('public.gerar_mensalidades_nova_matricula()'::regprocedure,'select\s+m\.id,','before',
$n$IF NOT internal.school_finance_allows_v1(NEW.escola_id,'recurring_tuition') THEN RETURN NEW; END IF;
  $n$);

-- Enrolment without a charge.
PERFORM pg_temp.patch('public.admissao_finalizar_matricula(uuid,uuid,uuid,jsonb,text,text,boolean,text)'::regprocedure,
$a$IF\s+v_preco_id\s+IS\s+NULL\s+OR\s+coalesce\(v_valor_matricula,\s+0\)\s+<=\s+0\s+THEN$a$,'replace',
$n$v_valor_matricula := internal.school_enrolment_fee_v1(p_escola_id, v_valor_matricula);
  IF v_valor_matricula IS NULL THEN$n$);
PERFORM pg_temp.patch('public.admissao_finalizar_matricula(uuid,uuid,uuid,jsonb,text,text,boolean,text)'::regprocedure,
$a$IF\s+v_amount\s+<=\s+0\s+THEN\s+RAISE\s+EXCEPTION\s+'Valor\s+da\s+matrícula\s+inválido\.';$a$,'replace',
$n$IF v_amount < 0 OR (v_amount = 0 AND v_valor_matricula > 0) THEN
    RAISE EXCEPTION 'Valor da matrícula inválido.';$n$);
PERFORM pg_temp.patch('public.admissao_checkout_financeiro_v1(uuid,uuid,uuid,jsonb,text,text,boolean,text,uuid[],text[],timestamptz,boolean)'::regprocedure,
$a$IF\s+fee\s+IS\s+NULL\s+OR\s+fee<=0\s+THEN$a$,'replace',
$n$IF fee IS NULL OR fee<0 THEN$n$);
PERFORM pg_temp.patch('public.admissao_checkout_financeiro_v1(uuid,uuid,uuid,jsonb,text,text,boolean,text,uuid[],text[],timestamptz,boolean)'::regprocedure,
$a$items:=months\|\|services\|\|jsonb_build_array\(jsonb_build_object\('id',m\.id,'nome','Matrícula','codigo','SERV_MATRICULA','preco',fee,'quantidade',1,'tipo','servico'\)\);$a$,'replace',
$n$items:=months||services||CASE WHEN fee>0 THEN jsonb_build_array(jsonb_build_object('id',m.id,'nome','Matrícula','codigo','SERV_MATRICULA','preco',fee,'quantidade',1,'tipo','servico')) ELSE '[]'::jsonb END;
 IF total=0 THEN
  RETURN r||jsonb_build_object('pagamento_id',NULL,'payment_status','not_required','valor_total',0,'valor_mensalidades',0,
   'mensalidades_competencias','[]'::jsonb,'itens_pagamento','[]'::jsonb,'familia',family);
 END IF;$n$);

-- Re-enrolment: old tuition debt only stops schools that charge tuition.
PERFORM pg_temp.patch('public.prevent_rematricula_grant_with_origin_debt()'::regprocedure,
$a$AND\s+OLD\.status\s+IS\s+DISTINCT\s+FROM\s+'granted'\s+THEN$a$,'replace',
$n$AND OLD.status IS DISTINCT FROM 'granted'
     AND public.school_debt_blocks_v1(NEW.escola_id) THEN$n$);
PERFORM pg_temp.patch('public.rematricula_em_massa(uuid,uuid,uuid)'::regprocedure,
$a$IF\s+v_balance\s+>\s+0\s+THEN$a$,'replace',
$n$IF v_balance > 0 AND internal.school_finance_allows_v1(p_escola_id,'financial_suspension') THEN$n$);
-- No charge authorised: the order is free and complete, whatever old price the school still has.
PERFORM pg_temp.patch('public._assert_rematricula_payment_proof(uuid,uuid,uuid,uuid,uuid,uuid,integer,uuid)'::regprocedure,
$a$v_taxa\s+:=\s+coalesce\(v_preco,v_servico\.valor_base,0\);$a$,'replace',
$n$v_taxa := coalesce(v_preco,v_servico.valor_base,0);
  IF NOT internal.school_finance_allows_v1(p_escola_id,'emolument') THEN
    v_taxa := 0;
    v_isencao_classe := true;
  END IF;$n$);
PERFORM pg_temp.patch('public.aluno_iniciar_rematricula(uuid,uuid[])'::regprocedure,
$a$IF\s+EXISTS\s+\(\s+SELECT\s+1\s+FROM\s+public\.mensalidades\s+men$a$,'replace',
$n$IF internal.school_finance_allows_v1(v_escola_id,'financial_suspension') AND EXISTS (
    SELECT 1
    FROM public.mensalidades men$n$);
PERFORM pg_temp.patch('public.aluno_iniciar_rematricula(uuid,uuid[])'::regprocedure,
$a$SELECT\s+\*\s+INTO\s+v_servico_rematricula$a$,'replace',
$n$IF NOT internal.school_finance_allows_v1(v_escola_id,'emolument') THEN
    SELECT c.id INTO v_candidatura_id
    FROM public.candidaturas c
    WHERE c.escola_id = v_escola_id AND c.aluno_id = v_mat.aluno_id AND c.ano_letivo = v_ano_destino
      AND c.source = 'PORTAL_ALUNO_REMATRICULA' AND c.status <> 'rejeitada'
    ORDER BY c.created_at DESC, c.id
    LIMIT 1;
    IF v_candidatura_id IS NULL THEN
      INSERT INTO public.candidaturas (
        escola_id, aluno_id, curso_id, ano_letivo, status, nome_candidato, source, dados_candidato
      ) VALUES (
        v_escola_id, v_mat.aluno_id, v_curso_destino_id, v_ano_destino, 'submetida', v_aluno.nome,
        'PORTAL_ALUNO_REMATRICULA',
        jsonb_build_object(
          'nome_completo', v_aluno.nome,
          'bi_numero', v_aluno.bi_numero,
          'telefone', v_aluno.telefone,
          'responsavel_nome', v_aluno.responsavel_nome,
          'responsavel_contato', v_aluno.responsavel_contato,
          'tipo', 'rematricula',
          'matricula_origem_id', v_mat.id,
          'curso_destino_id', v_curso_destino_id,
          'classe_destino_id', v_classe_destino_id,
          'classe_destino_numero', v_classe_destino_numero,
          'raa_decision', v_raa->>'decision',
          'raa_destino', v_raa->>'destino',
          'raa_disciplina_ids_pendentes', coalesce(v_raa->'disciplina_ids_pendentes', '[]'::jsonb),
          'payment_required', false
        )
      ) RETURNING id INTO v_candidatura_id;
    END IF;
    RETURN jsonb_build_object(
      'ok', true,
      'candidatura_id', v_candidatura_id,
      'pedido_id', NULL,
      'pagamento_intent_id', NULL,
      'next_ano', v_ano_destino,
      'status', 'submitted',
      'payment_required', false,
      'curso_destino_id', v_curso_destino_id,
      'classe_destino_id', v_classe_destino_id,
      'classe_destino_numero', v_classe_destino_numero,
      'raa_decision', v_raa->>'decision',
      'raa_destino', v_raa->>'destino',
      'raa_disciplina_ids_pendentes', coalesce(v_raa->'disciplina_ids_pendentes', '[]'::jsonb),
      'itens_pagamento', '[]'::jsonb,
      'valor_total', 0
    );
  END IF;

  SELECT * INTO v_servico_rematricula$n$);
END $install$;
COMMIT;
