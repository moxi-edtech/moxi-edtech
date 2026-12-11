-- Reduced fixture layered on the isolated exam fixture, not a hosted replay.
CREATE SCHEMA cc_security;
GRANT USAGE ON SCHEMA cc_security TO authenticated;
CREATE FUNCTION cc_security.allowed_turma(p_school uuid,p_turma uuid,p_year integer)
RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT p_year IS NOT NULL AND p_turma IS DISTINCT FROM '80000000-0000-4000-8000-000000000003'::uuid $$;
CREATE FUNCTION public.current_tenant_escola_id() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('test.school',true),'')::uuid $$;
CREATE FUNCTION public.check_super_admin_role() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
ALTER TABLE public.turmas ADD COLUMN ano_letivo integer DEFAULT 2026;
ALTER TABLE public.audit_logs ADD COLUMN portal text, ADD COLUMN meta jsonb, ADD COLUMN before jsonb, ADD COLUMN after jsonb;
CREATE TABLE public.notas(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),escola_id uuid,valor numeric);
CREATE TABLE public.frequencias(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),escola_id uuid,presente boolean);
CREATE TABLE public.excecoes_pauta(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),escola_id uuid,turma_id uuid,ano_letivo_id uuid,disciplina_id uuid,disciplina_catalogo_id uuid,trimestre integer,user_id uuid,status text,motivo text,expira_em timestamptz,criado_por uuid,solicitado_por uuid,aprovado_por uuid,decidido_em timestamptz,decisao_motivo text,created_at timestamptz DEFAULT now());
CREATE TABLE public.escola_administradores(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),user_id uuid,escola_id uuid);
-- Synthetic permissive tenant policies deliberately exercise the deny layer.
DO $$ DECLARE rel text;
BEGIN
 FOREACH rel IN ARRAY ARRAY['notas','frequencias','excecoes_pauta','escola_users','escola_administradores','alunos','professores','profiles'] LOOP
  EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',rel);
  EXECUTE format('GRANT SELECT,INSERT,UPDATE,DELETE ON public.%I TO authenticated',rel);
  IF rel='profiles' THEN
   ALTER TABLE public.profiles ADD COLUMN escola_id uuid;
  END IF;
  EXECUTE format('CREATE POLICY fixture_tenant ON public.%I FOR ALL TO authenticated USING (escola_id=public.current_tenant_escola_id()) WITH CHECK (escola_id=public.current_tenant_escola_id())',rel);
 END LOOP;
END $$;
CREATE OR REPLACE FUNCTION public.validar_transicao_excecao_pauta()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE v_uid uuid := auth.uid();
DECLARE v_director boolean;
DECLARE v_target uuid := NEW.user_id;
DECLARE v_admin_create boolean := TG_OP='INSERT' AND NEW.status='APROVADO';
BEGIN
  IF v_uid IS NULL OR NOT public.klasse_auth_session_live() OR NEW.escola_id IS DISTINCT FROM public.current_tenant_escola_id() THEN
    RAISE EXCEPTION 'sem_contexto_de_escola' USING ERRCODE='42501';
  END IF;
  IF TG_OP='INSERT' THEN
    IF NEW.ano_letivo_id IS NULL OR NEW.disciplina_id IS NULL OR NEW.disciplina_catalogo_id IS NULL
      OR NEW.trimestre IS NULL OR NEW.trimestre NOT BETWEEN 1 AND 3
      OR NEW.expira_em IS NULL OR NEW.expira_em <= now() OR NEW.expira_em > now()+interval '24 hours 5 minutes'
      OR length(btrim(coalesce(NEW.motivo,''))) NOT BETWEEN 5 AND 1000
      OR NEW.criado_por IS DISTINCT FROM v_uid
    THEN RAISE EXCEPTION 'pedido_de_reabertura_invalido' USING ERRCODE='42501'; END IF;
    IF v_admin_create THEN
      IF v_target IS NULL OR v_target=v_uid OR NEW.solicitado_por IS NOT NULL
        OR NEW.aprovado_por IS DISTINCT FROM v_uid OR NEW.decidido_em IS NULL
        OR NEW.decidido_em NOT BETWEEN now()-interval '5 minutes' AND now()+interval '5 minutes'
        OR NEW.decisao_motivo IS DISTINCT FROM NEW.motivo
        OR NOT EXISTS(SELECT 1 FROM public.escola_users eu WHERE eu.escola_id=NEW.escola_id AND eu.user_id=v_uid AND eu.papel IN ('diretor','admin_escola','admin','staff_admin','admin_financeiro'))
        OR NOT EXISTS(SELECT 1 FROM public.escola_users eu WHERE eu.escola_id=NEW.escola_id AND eu.user_id=v_target AND eu.papel='professor')
        OR NOT EXISTS(SELECT 1 FROM public.anos_letivos y WHERE y.id=NEW.ano_letivo_id AND y.escola_id=NEW.escola_id AND y.ativo)
        OR NOT EXISTS(SELECT 1 FROM public.periodos_letivos pl WHERE pl.escola_id=NEW.escola_id AND pl.ano_letivo_id=NEW.ano_letivo_id AND pl.tipo='TRIMESTRE' AND pl.numero=NEW.trimestre AND pl.data_inicio<=(now() AT TIME ZONE 'Africa/Luanda')::date AND (pl.data_fim<(now() AT TIME ZONE 'Africa/Luanda')::date OR pl.trava_notas_em<=now()))
        OR NOT EXISTS(SELECT 1 FROM public.turmas t WHERE t.id=NEW.turma_id AND t.escola_id=NEW.escola_id AND cc_security.allowed_turma(t.escola_id,t.id,t.ano_letivo))
      THEN RAISE EXCEPTION 'autorizacao_administrativa_invalida' USING ERRCODE='42501'; END IF;
    ELSE
      IF NEW.status IS DISTINCT FROM 'PENDENTE' OR v_target IS DISTINCT FROM v_uid OR NEW.solicitado_por IS DISTINCT FROM v_uid
        OR NEW.aprovado_por IS NOT NULL OR NEW.decidido_em IS NOT NULL
      THEN RAISE EXCEPTION 'pedido_de_reabertura_invalido' USING ERRCODE='42501'; END IF;
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM public.turmas t
      JOIN public.turma_disciplinas td ON td.turma_id=t.id AND td.escola_id=t.escola_id
      JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=t.escola_id
      JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id
        AND cc.escola_id=t.escola_id AND cc.ano_letivo_id=t.ano_letivo_id
        AND cc.status='published'
      JOIN public.professores p ON p.escola_id=t.escola_id AND p.profile_id=v_target
      WHERE t.id=NEW.turma_id AND t.escola_id=NEW.escola_id
        AND t.ano_letivo_id=NEW.ano_letivo_id
        AND (NOT v_admin_create OR (t.session_id=t.ano_letivo_id AND cm.ativo AND cm.curso_id=t.curso_id AND cm.classe_id=t.classe_id AND td.professor_id=p.id))
        AND td.avaliacao_disciplina_id=NEW.disciplina_id
        AND cm.disciplina_id=NEW.disciplina_catalogo_id
        AND (td.professor_id=p.id OR EXISTS (
          SELECT 1 FROM public.turma_disciplinas_professores tdp
          WHERE tdp.escola_id=t.escola_id AND tdp.turma_id=t.id
            AND tdp.disciplina_id=NEW.disciplina_catalogo_id AND tdp.professor_id=p.id))
        AND NOT EXISTS (
          SELECT 1 FROM public.turma_disciplinas other_td
          WHERE other_td.turma_id=t.id AND other_td.escola_id=t.escola_id
            AND other_td.avaliacao_disciplina_id=NEW.disciplina_id
            AND other_td.id<>td.id
        )
    ) THEN
      RAISE EXCEPTION 'professor_ou_disciplina_nao_autorizados' USING ERRCODE='42501';
    END IF;
    -- O GET prévio da API não evita corridas. Serializar por âmbito de
    -- pedido e recusar outro pedido activo do mesmo professor.
    PERFORM pg_advisory_xact_lock(hashtextextended(
      NEW.escola_id::text || NEW.turma_id::text || NEW.ano_letivo_id::text ||
      NEW.disciplina_id::text || NEW.trimestre::text || v_target::text, 0));
    IF EXISTS (
      SELECT 1 FROM public.excecoes_pauta e
      WHERE e.escola_id=NEW.escola_id AND e.turma_id=NEW.turma_id
        AND e.ano_letivo_id=NEW.ano_letivo_id AND e.disciplina_id=NEW.disciplina_id
        AND e.trimestre=NEW.trimestre AND e.user_id=v_target
        AND e.status IN ('PENDENTE','APROVADO') AND e.expira_em>now()
    ) THEN
      RAISE EXCEPTION 'pedido_duplicado' USING ERRCODE='23505';
    END IF;
    RETURN NEW;
  END IF;

  -- Só a equipa de decisão pode alterar o estado; o professor não pode
  -- conceder acesso por uma chamada REST directa.
  SELECT EXISTS (
    SELECT 1 FROM public.escola_users eu WHERE eu.escola_id=OLD.escola_id
      AND eu.user_id=v_uid
      AND eu.papel IN ('diretor','admin_escola','admin','staff_admin',
                       'admin_secretaria','secretaria','admin_financeiro')
  ) INTO v_director;
  IF NOT v_director AND NOT public.check_super_admin_role() THEN
    RAISE EXCEPTION 'decisao_nao_autorizada' USING ERRCODE='42501';
  END IF;
  IF (to_jsonb(NEW) - ARRAY['status','aprovado_por','decidido_em','decisao_motivo','expira_em'])
     IS DISTINCT FROM
     (to_jsonb(OLD) - ARRAY['status','aprovado_por','decidido_em','decisao_motivo','expira_em'])
  THEN
    RAISE EXCEPTION 'identidade_do_pedido_imutavel' USING ERRCODE='42501';
  END IF;
  IF NOT (
    (OLD.status='PENDENTE' AND NEW.status IN ('APROVADO','REJEITADO')) OR
    (OLD.status='APROVADO' AND NEW.status='EXPIRADO')
  ) OR NEW.aprovado_por IS DISTINCT FROM v_uid OR NEW.decidido_em IS NULL
     OR NEW.decidido_em < now() - interval '5 minutes'
     OR NEW.decidido_em > now() + interval '5 minutes'
  THEN
    RAISE EXCEPTION 'transicao_de_estado_invalida' USING ERRCODE='42501';
  END IF;
  IF NEW.status='APROVADO' THEN
    IF NEW.expira_em <= now() OR NEW.expira_em > now()+interval '24 hours 5 minutes' THEN
      RAISE EXCEPTION 'prazo_de_aprovacao_invalido' USING ERRCODE='42501';
    END IF;
  ELSIF NEW.status IN ('REJEITADO','EXPIRADO') THEN
    IF length(btrim(coalesce(NEW.decisao_motivo,'')))<5 OR NEW.expira_em>now()+interval '5 minutes' THEN
      RAISE EXCEPTION 'decisao_sem_motivo' USING ERRCODE='42501';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
CREATE OR REPLACE FUNCTION public.audit_excecao_pauta_changes()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_actor uuid := COALESCE(auth.uid(), NEW.aprovado_por, NEW.solicitado_por, NEW.criado_por);
  v_action text;
BEGIN
  v_action := CASE
    WHEN TG_OP = 'INSERT' THEN 'PAUTA_REABERTURA_SOLICITADA'
    WHEN NEW.status = 'APROVADO' AND OLD.status IS DISTINCT FROM NEW.status THEN 'PAUTA_REABERTURA_APROVADA'
    WHEN NEW.status = 'REJEITADO' AND OLD.status IS DISTINCT FROM NEW.status THEN 'PAUTA_REABERTURA_REJEITADA'
    WHEN NEW.status = 'EXPIRADO' AND OLD.status IS DISTINCT FROM NEW.status THEN 'PAUTA_REABERTURA_EXPIRADA'
    ELSE 'PAUTA_REABERTURA_ATUALIZADA'
  END;

  INSERT INTO public.audit_logs (
    escola_id, user_id, actor_id, acao, action, tabela, entity, registro_id, entity_id,
    portal, details, meta, before, after
  ) VALUES (
    NEW.escola_id, v_actor, v_actor, v_action, v_action, 'excecoes_pauta', 'excecoes_pauta',
    NEW.id::text, NEW.id::text, 'academico',
    jsonb_build_object(
      'turma_id', NEW.turma_id,
      'disciplina_id', NEW.disciplina_id,
      'trimestre', NEW.trimestre,
      'solicitado_por', NEW.solicitado_por,
      'aprovado_por', NEW.aprovado_por,
      'status', NEW.status,
      'expira_em', NEW.expira_em
    ),
    jsonb_build_object('source', 'excecoes_pauta_trigger'),
    CASE WHEN TG_OP = 'UPDATE' THEN to_jsonb(OLD) ELSE NULL END,
    to_jsonb(NEW)
  );
  RETURN NEW;
END;
$$;

INSERT INTO auth.users VALUES('10000000-0000-4000-8000-000000000009');
INSERT INTO public.profiles(user_id,role,escola_id) VALUES('10000000-0000-4000-8000-000000000009','diretor_pedagogico','00000000-0000-4000-8000-000000000001');
INSERT INTO public.escola_users VALUES('00000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000009','k12','diretor_pedagogico');
INSERT INTO auth.sessions VALUES('10000000-0000-4000-8000-000000000099','10000000-0000-4000-8000-000000000009');
INSERT INTO klasse_presence_private.institutional_staff_rollout(school_id,enabled) VALUES('00000000-0000-4000-8000-000000000001',true);
INSERT INTO public.frequencias(escola_id,presente) VALUES('00000000-0000-4000-8000-000000000001',true);
INSERT INTO public.notas(escola_id,valor) VALUES('00000000-0000-4000-8000-000000000001',0),('00000000-0000-4000-8000-000000000002',18);
INSERT INTO public.excecoes_pauta(id,escola_id,turma_id,ano_letivo_id,disciplina_id,disciplina_catalogo_id,trimestre,user_id,status,motivo,expira_em,criado_por,solicitado_por)
SELECT ('e0000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,
 CASE WHEN n=4 THEN '00000000-0000-4000-8000-000000000002'::uuid ELSE '00000000-0000-4000-8000-000000000001'::uuid END,
 CASE WHEN n=3 THEN '80000000-0000-4000-8000-000000000003'::uuid ELSE '80000000-0000-4000-8000-000000000001'::uuid END,
 '20000000-0000-4000-8000-000000000001','50000000-0000-4000-8000-000000000001','50000000-0000-4000-8000-000000000001',1,
 CASE WHEN n=2 THEN '10000000-0000-4000-8000-000000000009'::uuid ELSE '10000000-0000-4000-8000-000000000001'::uuid END,
 'PENDENTE','Pedido sintético',now()+interval '1 hour',
 CASE WHEN n=2 THEN '10000000-0000-4000-8000-000000000009'::uuid ELSE '10000000-0000-4000-8000-000000000001'::uuid END,
 CASE WHEN n=2 THEN '10000000-0000-4000-8000-000000000009'::uuid ELSE '10000000-0000-4000-8000-000000000001'::uuid END
 FROM generate_series(1,5) n;
CREATE TRIGGER validar_transicao_excecao_pauta BEFORE INSERT OR UPDATE ON public.excecoes_pauta FOR EACH ROW EXECUTE FUNCTION public.validar_transicao_excecao_pauta();
CREATE TRIGGER trg_audit_excecoes_pauta_changes AFTER INSERT OR UPDATE ON public.excecoes_pauta FOR EACH ROW EXECUTE FUNCTION public.audit_excecao_pauta_changes();
