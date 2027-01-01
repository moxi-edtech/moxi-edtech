BEGIN;
-- Dinheiro que sai da escola. Uma saída nunca se apaga: anula-se, com motivo.
CREATE TABLE public.financeiro_saidas (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 escola_id uuid NOT NULL REFERENCES public.escolas(id) ON DELETE CASCADE,
 request_id uuid NOT NULL,
 dia date NOT NULL,
 valor numeric(12,2) NOT NULL CHECK(valor>0),
 motivo text NOT NULL CHECK(length(motivo) BETWEEN 3 AND 160),
 metodo text NOT NULL CHECK(metodo IN ('cash','tpa','transfer','mcx')),
 comprovativo_path text,
 criada_por uuid NOT NULL,
 criada_em timestamptz NOT NULL DEFAULT clock_timestamp(),
 anulada_por uuid, anulada_em timestamptz, anulada_motivo text,
 CHECK((anulada_em IS NULL)=(anulada_por IS NULL) AND (anulada_em IS NULL)=(anulada_motivo IS NULL)),
 UNIQUE(escola_id,request_id)
);
CREATE INDEX financeiro_saidas_escola_dia_idx ON public.financeiro_saidas(escola_id,dia DESC,criada_em DESC,id);
ALTER TABLE public.financeiro_saidas ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.financeiro_saidas FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.financeiro_saidas TO authenticated;
-- A Secretaria declara o caixa, mas não vê em que a escola gasta.
CREATE POLICY financeiro_saidas_select ON public.financeiro_saidas FOR SELECT TO authenticated USING(
 public.fecho_diario_has_role(escola_id,ARRAY['financeiro','secretaria_financeiro','admin_financeiro','admin','admin_escola','staff_admin','diretor'])
);

-- Só o que saiu em dinheiro mexe no caixa. Uso interno das funções do fecho.
CREATE FUNCTION public.financeiro_saidas_do_caixa(p_escola_id uuid,p_dia date)
RETURNS numeric LANGUAGE sql STABLE SECURITY DEFINER SET search_path=''
AS $$ SELECT coalesce(sum(valor),0) FROM public.financeiro_saidas WHERE escola_id=p_escola_id AND dia=p_dia AND metodo='cash' AND anulada_em IS NULL; $$;
REVOKE ALL ON FUNCTION public.financeiro_saidas_do_caixa(uuid,date) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.financeiro_saida_registar(p_escola_id uuid,p_request_id uuid,p_dia date,p_valor numeric,p_motivo text,p_metodo text,p_comprovativo_path text DEFAULT NULL)
RETURNS public.financeiro_saidas LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $$
DECLARE s public.financeiro_saidas%ROWTYPE; v_motivo text:=trim(p_motivo);
BEGIN
 IF NOT public.fecho_diario_has_role(p_escola_id,ARRAY['financeiro','secretaria_financeiro','admin_financeiro','admin','admin_escola','staff_admin']) THEN RAISE EXCEPTION 'not_allowed' USING ERRCODE='42501'; END IF;
 IF p_request_id IS NULL OR p_dia IS NULL OR p_dia>(clock_timestamp() AT TIME ZONE 'Africa/Luanda')::date
  OR p_valor IS NULL OR p_valor<=0 OR p_valor>9999999999.99 OR p_valor<>round(p_valor,2)
  OR v_motivo IS NULL OR length(v_motivo) NOT BETWEEN 3 AND 160
  OR p_metodo IS NULL OR p_metodo NOT IN ('cash','tpa','transfer','mcx')
  OR (p_comprovativo_path IS NOT NULL AND p_comprovativo_path !~ ('^'||p_escola_id::text||'/saidas/[0-9a-f-]{36}[.](pdf|jpg|png|webp)$'))
 THEN RAISE EXCEPTION 'invalid_outflow' USING ERRCODE='22023'; END IF;
 -- O fecho desse dia espera por esta saída, ou esta saída pelo fecho.
 PERFORM pg_advisory_xact_lock_shared(hashtextextended('cash-close:'||p_escola_id::text||':'||p_dia::text,0));
 INSERT INTO public.financeiro_saidas(escola_id,request_id,dia,valor,motivo,metodo,comprovativo_path,criada_por)
 VALUES(p_escola_id,p_request_id,p_dia,p_valor,v_motivo,p_metodo,p_comprovativo_path,auth.uid())
 ON CONFLICT(escola_id,request_id) DO NOTHING RETURNING * INTO s;
 IF NOT FOUND THEN
  SELECT * INTO s FROM public.financeiro_saidas WHERE escola_id=p_escola_id AND request_id=p_request_id;
  IF (s.dia,s.valor,s.motivo,s.metodo,s.criada_por) IS DISTINCT FROM (p_dia,p_valor,v_motivo,p_metodo,auth.uid()) THEN RAISE EXCEPTION 'outflow_conflict' USING ERRCODE='23505'; END IF;
  RETURN s;
 END IF;
 INSERT INTO public.audit_logs(escola_id,actor_id,action,entity,entity_id,portal,details) VALUES(p_escola_id,auth.uid(),'SAIDA_REGISTADA','financeiro_saidas',s.id::text,'financeiro',jsonb_build_object('dia',s.dia,'valor',s.valor,'metodo',s.metodo));
 RETURN s;
END; $$;

CREATE FUNCTION public.financeiro_saida_anular(p_escola_id uuid,p_saida_id uuid,p_motivo text)
RETURNS public.financeiro_saidas LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $$
DECLARE s public.financeiro_saidas%ROWTYPE;
BEGIN
 IF NOT public.fecho_diario_has_role(p_escola_id,ARRAY['financeiro','secretaria_financeiro','admin_financeiro','admin','admin_escola','staff_admin']) THEN RAISE EXCEPTION 'not_allowed' USING ERRCODE='42501'; END IF;
 IF p_motivo IS NULL OR length(trim(p_motivo)) NOT BETWEEN 3 AND 160 THEN RAISE EXCEPTION 'invalid_reason' USING ERRCODE='22023'; END IF;
 SELECT * INTO s FROM public.financeiro_saidas WHERE escola_id=p_escola_id AND id=p_saida_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'outflow_not_found' USING ERRCODE='P0002'; END IF;
 -- O dia nunca muda, por isso a mesma chave do registo serve aqui.
 PERFORM pg_advisory_xact_lock_shared(hashtextextended('cash-close:'||p_escola_id::text||':'||s.dia::text,0));
 UPDATE public.financeiro_saidas SET anulada_por=auth.uid(),anulada_em=clock_timestamp(),anulada_motivo=trim(p_motivo)
 WHERE escola_id=p_escola_id AND id=p_saida_id AND anulada_em IS NULL RETURNING * INTO s;
 IF NOT FOUND THEN
  SELECT * INTO s FROM public.financeiro_saidas WHERE escola_id=p_escola_id AND id=p_saida_id;
  RETURN s;
 END IF;
 INSERT INTO public.audit_logs(escola_id,actor_id,action,entity,entity_id,portal,details) VALUES(p_escola_id,auth.uid(),'SAIDA_ANULADA','financeiro_saidas',s.id::text,'financeiro',jsonb_build_object('dia',s.dia,'valor',s.valor,'motivo',s.anulada_motivo));
 RETURN s;
END; $$;

-- Total do mês, com as permissões de quem pergunta.
CREATE FUNCTION public.financeiro_saidas_do_mes(p_escola_id uuid,p_mes date)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=''
AS $$
BEGIN
 IF NOT public.fecho_diario_has_role(p_escola_id,ARRAY['financeiro','secretaria_financeiro','admin_financeiro','admin','admin_escola','staff_admin','diretor']) THEN RAISE EXCEPTION 'not_allowed' USING ERRCODE='42501'; END IF;
 RETURN (SELECT jsonb_build_object('total',coalesce(sum(valor),0),'quantidade',count(*)) FROM public.financeiro_saidas
  WHERE escola_id=p_escola_id AND anulada_em IS NULL AND dia>=date_trunc('month',p_mes)::date AND dia<(date_trunc('month',p_mes)+interval '1 month')::date);
END; $$;
REVOKE ALL ON FUNCTION public.financeiro_saida_registar(uuid,uuid,date,numeric,text,text,text),public.financeiro_saida_anular(uuid,uuid,text),public.financeiro_saidas_do_mes(uuid,date) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.financeiro_saida_registar(uuid,uuid,date,numeric,text,text,text),public.financeiro_saida_anular(uuid,uuid,text),public.financeiro_saidas_do_mes(uuid,date) TO authenticated;

-- Os recibos das saídas ficam no bucket privado dos comprovativos, só para quem vê as saídas.
CREATE POLICY saidas_proofs_scope ON storage.objects AS RESTRICTIVE FOR ALL TO authenticated
USING(
 bucket_id<>'billing-proofs' OR coalesce((storage.foldername(name))[2],'')<>'saidas' OR public.check_super_admin_role()
 OR CASE WHEN (storage.foldername(name))[1] ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  THEN public.fecho_diario_has_role(((storage.foldername(name))[1])::uuid,ARRAY['financeiro','secretaria_financeiro','admin_financeiro','admin','admin_escola','staff_admin','diretor']) ELSE false END
);

-- O Director da escola também abre o comprovativo de uma saída; os dos alunos ficam como estavam.
ALTER POLICY billing_proof_student_read_scope ON storage.objects
USING (bucket_id<>'billing-proofs' OR public.check_super_admin_role() OR (
 (storage.foldername(name))[1]=public.current_tenant_escola_id()::text AND (
 public.user_has_role_in_school(public.current_tenant_escola_id(),ARRAY['secretaria','financeiro','secretaria_financeiro','admin_financeiro','admin_escola','admin','staff_admin']) OR
 ((storage.foldername(name))[2]='saidas' AND public.user_has_role_in_school(public.current_tenant_escola_id(),ARRAY['diretor'])) OR
 CASE WHEN (storage.foldername(name))[2] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
 THEN public.portal_user_can_access_aluno(((storage.foldername(name))[2])::uuid) AND EXISTS (
 SELECT 1 FROM public.alunos a WHERE a.id=((storage.foldername(name))[2])::uuid AND a.escola_id=public.current_tenant_escola_id())
 ELSE false END
 )));

-- No fecho, system_cash passa a ser o que deve estar no caixa: recebido menos o que saiu em dinheiro.
ALTER TABLE public.fecho_caixa ADD COLUMN system_cash_out numeric(12,2) NOT NULL DEFAULT 0 CHECK(system_cash_out>=0);

CREATE OR REPLACE FUNCTION public.financeiro_fecho_declarar_e_snapshot(p_escola_id uuid,p_day_key date,p_cash numeric,p_tpa numeric,p_transfer numeric,p_mcx numeric)
RETURNS public.fecho_caixa LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE v_row public.fecho_caixa%ROWTYPE; v_cash numeric; v_tpa numeric; v_transfer numeric; v_mcx numeric; v_other numeric; v_other_count bigint; v_saidas numeric;
BEGIN
 IF NOT public.fecho_diario_has_role(p_escola_id,ARRAY['secretaria','secretaria_financeiro','financeiro','admin_financeiro','admin','admin_escola','staff_admin','admin_secretaria','admin_secretario']) THEN RAISE EXCEPTION 'not_allowed' USING ERRCODE='42501'; END IF;
 IF p_day_key IS NULL OR p_day_key>(clock_timestamp() AT TIME ZONE 'Africa/Luanda')::date OR EXISTS(SELECT 1 FROM unnest(ARRAY[p_cash,p_tpa,p_transfer,p_mcx]) v WHERE v IS NULL OR v<0 OR v>9999999999.99 OR v<>round(v,2)) THEN RAISE EXCEPTION 'invalid_declaration' USING ERRCODE='22023'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('cash-close:'||p_escola_id::text||':'||p_day_key::text,0));
 SELECT * INTO v_row FROM public.fecho_caixa WHERE escola_id=p_escola_id AND day_key=p_day_key;
 IF FOUND THEN
  IF (v_row.declared_cash,v_row.declared_tpa,v_row.declared_transfer,v_row.declared_mcx) IS DISTINCT FROM (p_cash,p_tpa,p_transfer,p_mcx) THEN RAISE EXCEPTION 'declaration_conflict' USING ERRCODE='23505'; END IF;
  RETURN v_row;
 END IF;
 SELECT coalesce(sum(valor_pago) FILTER(WHERE metodo='cash'),0),coalesce(sum(valor_pago) FILTER(WHERE metodo='tpa'),0),coalesce(sum(valor_pago) FILTER(WHERE metodo='transfer'),0),coalesce(sum(valor_pago) FILTER(WHERE metodo IN ('mcx','kwik','kiwk')),0),coalesce(sum(valor_pago) FILTER(WHERE metodo IS NULL OR metodo NOT IN ('cash','tpa','transfer','mcx','kwik','kiwk')),0),count(*) FILTER(WHERE metodo IS NULL OR metodo NOT IN ('cash','tpa','transfer','mcx','kwik','kiwk'))
 INTO v_cash,v_tpa,v_transfer,v_mcx,v_other,v_other_count FROM public.pagamentos WHERE escola_id=p_escola_id AND day_key=p_day_key AND status='settled';
 v_saidas:=public.financeiro_saidas_do_caixa(p_escola_id,p_day_key);
 v_cash:=v_cash-v_saidas;
 INSERT INTO public.fecho_caixa(escola_id,day_key,operador_id,data_fecho,status,declared_by,declared_at,declared_cash,declared_tpa,declared_transfer,declared_mcx,system_cash,system_tpa,system_transfer,system_mcx,system_other,system_other_count,system_cash_out,system_calculated_at,valor_declarado_especie,valor_declarado_tpa,valor_declarado_transferencia,valor_sistema_especie,valor_sistema_tpa,valor_sistema_transferencia,diferenca_especie,diferenca_tpa,diferenca_transferencia)
 VALUES(p_escola_id,p_day_key,auth.uid(),p_day_key,'declared',auth.uid(),clock_timestamp(),p_cash,p_tpa,p_transfer,p_mcx,v_cash,v_tpa,v_transfer,v_mcx,v_other,v_other_count,v_saidas,clock_timestamp(),p_cash,p_tpa,p_transfer,v_cash,v_tpa,v_transfer,p_cash-v_cash,p_tpa-v_tpa,p_transfer-v_transfer)
 RETURNING * INTO v_row;
 INSERT INTO public.audit_logs(escola_id,actor_id,action,entity,entity_id,portal,details) VALUES(p_escola_id,auth.uid(),'FECHO_DECLARADO','fecho_caixa',v_row.id::text,'financeiro',jsonb_build_object('day_key',p_day_key));
 RETURN v_row;
END; $$;

CREATE OR REPLACE FUNCTION public.financeiro_fecho_regularizar(p_escola_id uuid,p_day_key date,p_expected_revision integer,p_request_id uuid,p_reason text,p_cash numeric,p_tpa numeric,p_transfer numeric,p_mcx numeric)
RETURNS public.fecho_caixa LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $$
DECLARE f public.fecho_caixa%ROWTYPE; v_cash numeric; v_tpa numeric; v_transfer numeric; v_mcx numeric; v_other numeric; v_other_count bigint; v_saidas numeric;
BEGIN
 IF NOT public.fecho_diario_has_role(p_escola_id,ARRAY['secretaria','secretaria_financeiro','financeiro','admin_financeiro','admin','admin_escola','staff_admin','admin_secretaria','admin_secretario']) THEN RAISE EXCEPTION 'not_allowed' USING ERRCODE='42501'; END IF;
 IF p_day_key IS NULL OR p_day_key>(clock_timestamp() AT TIME ZONE 'Africa/Luanda')::date OR p_expected_revision IS NULL OR p_request_id IS NULL OR nullif(trim(p_reason),'') IS NULL OR length(p_reason)>255 OR EXISTS(SELECT 1 FROM unnest(ARRAY[p_cash,p_tpa,p_transfer,p_mcx]) v WHERE v IS NULL OR v<0 OR v>9999999999.99 OR v<>round(v,2)) THEN RAISE EXCEPTION 'invalid_revision' USING ERRCODE='22023'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('cash-close:'||p_escola_id::text||':'||p_day_key::text,0));
 SELECT * INTO f FROM public.fecho_caixa WHERE escola_id=p_escola_id AND day_key=p_day_key FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'fecho_not_found'; END IF;
 IF f.revision_request=p_request_id THEN
  IF f.revision=p_expected_revision+1 AND f.declared_by=auth.uid() AND (f.declared_cash,f.declared_tpa,f.declared_transfer,f.declared_mcx,f.revision_reason) IS NOT DISTINCT FROM (p_cash,p_tpa,p_transfer,p_mcx,trim(p_reason)) THEN RETURN f; END IF;
  RAISE EXCEPTION 'revision_conflict' USING ERRCODE='23505';
 END IF;
 IF f.status<>'rejected' OR f.revision<>p_expected_revision THEN RAISE EXCEPTION 'revision_conflict' USING ERRCODE='23505'; END IF;
 SELECT coalesce(sum(valor_pago) FILTER(WHERE metodo='cash'),0),coalesce(sum(valor_pago) FILTER(WHERE metodo='tpa'),0),coalesce(sum(valor_pago) FILTER(WHERE metodo='transfer'),0),coalesce(sum(valor_pago) FILTER(WHERE metodo IN ('mcx','kwik','kiwk')),0),coalesce(sum(valor_pago) FILTER(WHERE metodo IS NULL OR metodo NOT IN ('cash','tpa','transfer','mcx','kwik','kiwk')),0),count(*) FILTER(WHERE metodo IS NULL OR metodo NOT IN ('cash','tpa','transfer','mcx','kwik','kiwk'))
 INTO v_cash,v_tpa,v_transfer,v_mcx,v_other,v_other_count FROM public.pagamentos WHERE escola_id=p_escola_id AND day_key=p_day_key AND status='settled';
 v_saidas:=public.financeiro_saidas_do_caixa(p_escola_id,p_day_key);
 v_cash:=v_cash-v_saidas;
 INSERT INTO public.fecho_caixa_revisoes(escola_id,fecho_id,revision,snapshot) VALUES(p_escola_id,f.id,f.revision,to_jsonb(f));
 UPDATE public.fecho_caixa SET revision=f.revision+1,revision_request=p_request_id,revision_reason=trim(p_reason),status='declared',operador_id=auth.uid(),declared_by=auth.uid(),declared_at=clock_timestamp(),declared_cash=p_cash,declared_tpa=p_tpa,declared_transfer=p_transfer,declared_mcx=p_mcx,system_cash=v_cash,system_tpa=v_tpa,system_transfer=v_transfer,system_mcx=v_mcx,system_other=v_other,system_other_count=v_other_count,system_cash_out=v_saidas,system_calculated_at=clock_timestamp(),valor_declarado_especie=p_cash,valor_declarado_tpa=p_tpa,valor_declarado_transferencia=p_transfer,valor_sistema_especie=v_cash,valor_sistema_tpa=v_tpa,valor_sistema_transferencia=v_transfer,diferenca_especie=p_cash-v_cash,diferenca_tpa=p_tpa-v_tpa,diferenca_transferencia=p_transfer-v_transfer,approved_by=NULL,approved_at=NULL,approval_note=NULL,approval_variation=NULL,aprovado_por=NULL,aprovado_em=NULL,observacao_aprovador=NULL,updated_at=clock_timestamp()
 WHERE id=f.id RETURNING * INTO f;
 INSERT INTO public.audit_logs(escola_id,actor_id,action,entity,entity_id,portal,details) VALUES(p_escola_id,auth.uid(),'FECHO_REGULARIZADO','fecho_caixa',f.id::text,'financeiro',jsonb_build_object('revision',f.revision,'reason',trim(p_reason)));
 RETURN f;
END; $$;

CREATE OR REPLACE FUNCTION public.financeiro_fecho_variacao(p_escola_id uuid,p_day_key date)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=''
AS $$
DECLARE f public.fecho_caixa%ROWTYPE; v_cash numeric; v_tpa numeric; v_transfer numeric; v_mcx numeric; v_other numeric; v_other_count bigint; v_saidas numeric;
BEGIN
 IF NOT public.fecho_diario_has_role(p_escola_id,ARRAY['secretaria','secretaria_financeiro','financeiro','admin_financeiro','admin','admin_escola','staff_admin','admin_secretaria','admin_secretario','diretor']) THEN RAISE EXCEPTION 'not_allowed' USING ERRCODE='42501'; END IF;
 SELECT * INTO f FROM public.fecho_caixa WHERE escola_id=p_escola_id AND day_key=p_day_key;
 IF NOT FOUND THEN RETURN NULL; END IF;
 SELECT coalesce(sum(valor_pago) FILTER(WHERE metodo='cash'),0),coalesce(sum(valor_pago) FILTER(WHERE metodo='tpa'),0),coalesce(sum(valor_pago) FILTER(WHERE metodo='transfer'),0),coalesce(sum(valor_pago) FILTER(WHERE metodo IN ('mcx','kwik','kiwk')),0),coalesce(sum(valor_pago) FILTER(WHERE metodo IS NULL OR metodo NOT IN ('cash','tpa','transfer','mcx','kwik','kiwk')),0),count(*) FILTER(WHERE metodo IS NULL OR metodo NOT IN ('cash','tpa','transfer','mcx','kwik','kiwk'))
 INTO v_cash,v_tpa,v_transfer,v_mcx,v_other,v_other_count FROM public.pagamentos WHERE escola_id=p_escola_id AND day_key=p_day_key AND status='settled';
 v_saidas:=public.financeiro_saidas_do_caixa(p_escola_id,p_day_key);
 v_cash:=v_cash-v_saidas;
 RETURN jsonb_build_object('cash',v_cash-f.system_cash,'tpa',v_tpa-f.system_tpa,'transfer',v_transfer-f.system_transfer,'mcx',v_mcx-f.system_mcx,'other',v_other-f.system_other,'other_count',v_other_count-f.system_other_count);
END; $$;

COMMIT;
