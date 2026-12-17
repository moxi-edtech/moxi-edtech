-- Forward-only reconciliation of school operational authorities.
BEGIN;
SET LOCAL lock_timeout='5s';

-- Align the installed readiness guard with the already-authorized school director.
DO $readiness_patch$
DECLARE v text; b text; n text;
BEGIN
 SELECT pg_get_functiondef(oid),prosrc INTO STRICT v,b FROM pg_proc
 WHERE oid='public.get_school_operational_readiness(uuid,integer)'::regprocedure;
 IF md5(b)<>'dd5b07f3b56d69007a773699b27c30a9' THEN RAISE EXCEPTION 'GOVERNANCE_READINESS_SOURCE_DRIFT'; END IF;
 n:=replace(v,'''secretaria'',''admin_financeiro''','''secretaria'',''admin_financeiro'',''diretor''');
 IF n=v THEN RAISE EXCEPTION 'GOVERNANCE_READINESS_ANCHOR_DRIFT'; END IF;
 EXECUTE n;
END $readiness_patch$;

-- Single database authority for admission rules and re-enrolment windows.
-- All staff mutations share the same school lock and transaction audit.

CREATE FUNCTION public.klasse_governance_write_v1(
 p_escola_id uuid,p_action text,p_payload jsonb,p_expected jsonb DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
 v_actor uuid:=auth.uid(); v_role text; v_school public.escolas%ROWTYPE;
 v_active public.anos_letivos%ROWTYPE; v_year public.anos_letivos%ROWTYPE;
 v_old jsonb; v_next jsonb; v_cutover jsonb; v_old_cutover jsonb;
 v_target integer; v_open integer; v_mode text; v_day date;
 v_today date:=(now() AT TIME ZONE 'Africa/Luanda')::date;
 v_ready jsonb; v_before public.rematricula_janelas%ROWTYPE; v_window public.rematricula_janelas%ROWTYPE;
 v_id uuid; v_start timestamptz; v_end timestamptz; v_enabled boolean; v_reason text;
 v_recover boolean; v_new boolean; v_action text; v_policy_changed boolean;
BEGIN
 IF v_actor IS NULL OR p_escola_id IS NULL
 OR public.klasse_auth_session_live() IS DISTINCT FROM true
 OR p_escola_id IS DISTINCT FROM public.current_tenant_escola_id()
 THEN RAISE EXCEPTION 'GOVERNANCE_FORBIDDEN' USING ERRCODE='42501'; END IF;
 SELECT lower(trim(coalesce(e.papel::text,e.role::text))) INTO v_role
 FROM public.escola_users e JOIN public.profiles p ON p.user_id=e.user_id
 WHERE e.escola_id=p_escola_id AND e.user_id=v_actor AND e.tenant_type='k12' AND p.deleted_at IS NULL;
 IF p_action IS NULL OR p_action NOT IN ('config','window_create','window_update','window_delete','joint')
 OR jsonb_typeof(p_payload) IS DISTINCT FROM 'object'
 THEN RAISE EXCEPTION 'GOVERNANCE_INPUT_INVALID' USING ERRCODE='22023'; END IF;
 IF v_role IS NULL OR (p_action IN ('config','joint') AND v_role NOT IN ('admin','admin_escola','staff_admin','admin_financeiro','diretor'))
 OR (p_action LIKE 'window_%' AND v_role NOT IN ('admin','admin_escola','staff_admin','admin_financeiro','diretor','secretaria','admin_secretaria','secretaria_financeiro'))
 THEN RAISE EXCEPTION 'GOVERNANCE_FORBIDDEN' USING ERRCODE='42501'; END IF;
 SELECT * INTO STRICT v_school FROM public.escolas WHERE id=p_escola_id FOR UPDATE;
 SELECT * INTO STRICT v_active FROM public.anos_letivos WHERE escola_id=p_escola_id AND ativo FOR SHARE;
 v_old:=coalesce(v_school.config_portal_admissao,'{}'::jsonb);
 IF jsonb_typeof(v_old)<>'object' THEN RAISE EXCEPTION 'GOVERNANCE_CONFIG_INVALID' USING ERRCODE='22023'; END IF;
 IF p_action='config' THEN
  IF v_school.config_portal_admissao IS DISTINCT FROM p_expected THEN RAISE EXCEPTION 'GOVERNANCE_STALE' USING ERRCODE='PT409'; END IF;
  v_next:=p_payload;
  IF (v_next-ARRAY['reserva_expiracao_horas','pendencia_sla_horas','ano_letivo_admissoes','modo_portal_admissoes','documentos_admissao_catalogo','ano_letivo_formais_aberto','public_admission_cutover'])
  IS DISTINCT FROM (v_old-ARRAY['reserva_expiracao_horas','pendencia_sla_horas','ano_letivo_admissoes','modo_portal_admissoes','documentos_admissao_catalogo','ano_letivo_formais_aberto','public_admission_cutover'])
  THEN RAISE EXCEPTION 'GOVERNANCE_CONFIG_SCOPE' USING ERRCODE='22023'; END IF;
  IF (v_next ? 'reserva_expiracao_horas' AND (jsonb_typeof(v_next->'reserva_expiracao_horas')<>'number' OR coalesce(v_next->>'reserva_expiracao_horas','') !~ '^[0-9]{1,3}$' OR (v_next->>'reserva_expiracao_horas')::int NOT BETWEEN 1 AND 168))
  OR (v_next ? 'pendencia_sla_horas' AND (jsonb_typeof(v_next->'pendencia_sla_horas')<>'number' OR coalesce(v_next->>'pendencia_sla_horas','') !~ '^[0-9]{1,3}$' OR (v_next->>'pendencia_sla_horas')::int NOT BETWEEN 1 AND 720))
  OR (v_next ? 'modo_portal_admissoes' AND coalesce(v_next->>'modo_portal_admissoes','') NOT IN ('ingresso_imediato','pre_candidatura_proximo_ano'))
  THEN RAISE EXCEPTION 'GOVERNANCE_CONFIG_INVALID' USING ERRCODE='22023'; END IF;
  IF v_next ? 'documentos_admissao_catalogo' THEN
   IF jsonb_typeof(v_next->'documentos_admissao_catalogo') IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'GOVERNANCE_DOCUMENTS_INVALID' USING ERRCODE='22023'; END IF;
   IF jsonb_array_length(v_next->'documentos_admissao_catalogo') NOT BETWEEN 1 AND 30
   OR EXISTS(SELECT 1 FROM jsonb_array_elements(v_next->'documentos_admissao_catalogo') d
    WHERE jsonb_typeof(d) IS DISTINCT FROM 'object' OR coalesce(d->>'id','') !~ '^[a-z0-9_-]{1,120}$' OR length(btrim(coalesce(d->>'label',''))) NOT BETWEEN 2 AND 120)
   OR (SELECT count(DISTINCT d->>'id') FROM jsonb_array_elements(v_next->'documentos_admissao_catalogo') d)<>jsonb_array_length(v_next->'documentos_admissao_catalogo')
   THEN RAISE EXCEPTION 'GOVERNANCE_DOCUMENTS_INVALID' USING ERRCODE='22023'; END IF;
  END IF;
  IF (v_next->>'ano_letivo_admissoes' IS NOT NULL AND v_next->>'ano_letivo_admissoes' !~ '^[0-9]{4}$')
  OR (v_next->>'ano_letivo_formais_aberto' IS NOT NULL AND v_next->>'ano_letivo_formais_aberto' !~ '^[0-9]{4}$')
  THEN RAISE EXCEPTION 'GOVERNANCE_YEAR_INVALID' USING ERRCODE='22023'; END IF;
  v_target:=coalesce((v_next->>'ano_letivo_admissoes')::int,v_active.ano);
  v_open:=(v_next->>'ano_letivo_formais_aberto')::int;
  v_mode:=coalesce(v_next->>'modo_portal_admissoes','ingresso_imediato');
  v_policy_changed:=(v_next->'ano_letivo_admissoes',v_next->'ano_letivo_formais_aberto',v_next->'modo_portal_admissoes') IS DISTINCT FROM (v_old->'ano_letivo_admissoes',v_old->'ano_letivo_formais_aberto',v_old->'modo_portal_admissoes');
  IF v_policy_changed AND (v_target NOT BETWEEN v_active.ano AND v_active.ano+1 OR (v_open IS NOT NULL AND v_open NOT BETWEEN v_active.ano AND v_active.ano+1)
  OR NOT EXISTS(SELECT 1 FROM public.anos_letivos y WHERE y.escola_id=p_escola_id AND y.ano=v_target))
  THEN RAISE EXCEPTION 'GOVERNANCE_YEAR_INVALID' USING ERRCODE='22023'; END IF;
  v_cutover:=v_next->'public_admission_cutover'; v_old_cutover:=v_old->'public_admission_cutover';
  IF v_cutover IS DISTINCT FROM v_old_cutover THEN
   -- Scheduling or cancellation never overwrites the saved baseline policy.
   IF (v_next->'ano_letivo_admissoes',v_next->'ano_letivo_formais_aberto',v_next->'modo_portal_admissoes') IS DISTINCT FROM (v_old->'ano_letivo_admissoes',v_old->'ano_letivo_formais_aberto',v_old->'modo_portal_admissoes')
   THEN RAISE EXCEPTION 'GOVERNANCE_SCHEDULE_POLICY_CONFLICT' USING ERRCODE='22023'; END IF;
   IF jsonb_typeof(v_old_cutover)='object' AND v_old_cutover->'year'=to_jsonb(v_active.ano+1)
   AND pg_catalog.pg_input_is_valid(v_old_cutover->>'starts_on','date') AND (v_old_cutover->>'starts_on')::date<=v_today
   THEN RAISE EXCEPTION 'GOVERNANCE_SCHEDULE_ALREADY_EFFECTIVE' USING ERRCODE='PT409'; END IF;
   IF v_cutover IS NOT NULL AND v_cutover<>'null'::jsonb THEN
    IF jsonb_typeof(v_cutover) IS DISTINCT FROM 'object' OR (v_cutover-ARRAY['year','starts_on'])<>'{}'::jsonb
    OR v_cutover->'year' IS DISTINCT FROM to_jsonb(v_active.ano+1)
    OR coalesce(v_cutover->>'starts_on','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
    OR NOT coalesce(pg_catalog.pg_input_is_valid(v_cutover->>'starts_on','date'),false)
    THEN RAISE EXCEPTION 'GOVERNANCE_SCHEDULE_INVALID' USING ERRCODE='22023'; END IF;
    v_day:=(v_cutover->>'starts_on')::date;
    SELECT * INTO STRICT v_year FROM public.anos_letivos WHERE escola_id=p_escola_id AND ano=v_active.ano+1 FOR SHARE;
    IF v_day<v_today OR v_year.data_fim IS NULL OR v_day>v_year.data_fim OR v_school.status::text IS DISTINCT FROM 'ativa'
    THEN RAISE EXCEPTION 'GOVERNANCE_SCHEDULE_INVALID' USING ERRCODE='22023'; END IF;
    v_ready:=coalesce(public.get_school_operational_readiness(p_escola_id,v_year.ano),'{}'::jsonb);
   END IF;
  ELSIF (v_next->'ano_letivo_admissoes',v_next->'ano_letivo_formais_aberto',v_next->'modo_portal_admissoes') IS DISTINCT FROM (v_old->'ano_letivo_admissoes',v_old->'ano_letivo_formais_aberto',v_old->'modo_portal_admissoes') THEN
   IF jsonb_typeof(v_cutover)='object' AND v_cutover->'year'=to_jsonb(v_active.ano+1)
   THEN RAISE EXCEPTION 'GOVERNANCE_SCHEDULE_POLICY_CONFLICT' USING ERRCODE='PT409'; END IF;
   IF v_mode='ingresso_imediato' AND v_target=coalesce(v_open,v_active.ano) THEN
    IF v_school.status::text IS DISTINCT FROM 'ativa' THEN RAISE EXCEPTION 'GOVERNANCE_PORTAL_INACTIVE' USING ERRCODE='PT409'; END IF;
    v_ready:=coalesce(public.get_school_operational_readiness(p_escola_id,v_target),'{}'::jsonb);
   END IF;
  END IF;
  IF v_ready IS NOT NULL AND (v_ready->>'ok' IS DISTINCT FROM 'true' OR v_ready->'badges'->>'curriculo_published_ok' IS DISTINCT FROM 'true' OR v_ready->'badges'->>'turmas_ok' IS DISTINCT FROM 'true' OR v_ready->'badges'->>'precos_ok' IS DISTINCT FROM 'true')
  THEN RAISE EXCEPTION 'GOVERNANCE_READINESS_INCOMPLETE' USING ERRCODE='PT409'; END IF;
  UPDATE public.escolas SET config_portal_admissao=v_next WHERE id=p_escola_id;
  INSERT INTO public.audit_logs(escola_id,actor_id,action,entity,entity_id,portal,details)
  VALUES(p_escola_id,v_actor,'ADMISSION_CONFIG_CHANGED','escolas',p_escola_id::text,'admin',jsonb_build_object('role',v_role,'before',v_school.config_portal_admissao,'after',v_next));
  RETURN jsonb_build_object('ok',true,'config',v_next);
 END IF;

 IF (p_payload-ARRAY['id','ano_letivo','ano_letivo_id','data_inicio','data_fim','ativa','observacao','balcao_reopen','expected_updated_at'])<>'{}'::jsonb
 THEN RAISE EXCEPTION 'GOVERNANCE_INPUT_INVALID' USING ERRCODE='22023'; END IF;
 v_new:=p_action IN ('window_create','joint');
 v_recover:=coalesce((p_payload->>'balcao_reopen')::boolean,false);
 IF p_action='joint' THEN
  IF (p_payload-ARRAY['ano_letivo','data_inicio','data_fim','ativa'])<>'{}'::jsonb OR p_payload->'ativa' IS DISTINCT FROM 'true'::jsonb THEN RAISE EXCEPTION 'GOVERNANCE_INPUT_INVALID' USING ERRCODE='22023'; END IF;
  IF v_school.status::text IS DISTINCT FROM 'ativa' THEN RAISE EXCEPTION 'GOVERNANCE_PORTAL_INACTIVE' USING ERRCODE='PT409'; END IF;
  v_target:=(p_payload->>'ano_letivo')::int;
  SELECT * INTO v_before FROM public.rematricula_janelas WHERE escola_id=p_escola_id AND ano_letivo=v_target AND ativa FOR UPDATE;
  v_new:=NOT FOUND;
 ELSIF NOT v_new THEN
  v_id:=(p_payload->>'id')::uuid;
  SELECT * INTO STRICT v_before FROM public.rematricula_janelas WHERE id=v_id AND escola_id=p_escola_id FOR UPDATE;
  IF p_expected IS NULL OR (p_expected#>>'{}')::timestamptz IS DISTINCT FROM v_before.updated_at
  THEN RAISE EXCEPTION 'GOVERNANCE_STALE' USING ERRCODE='PT409'; END IF;
 END IF;
 IF p_action='window_delete' THEN
  DELETE FROM public.rematricula_janelas WHERE id=v_before.id AND escola_id=p_escola_id;
  INSERT INTO public.audit_logs(escola_id,actor_id,action,entity,entity_id,portal,details)
  VALUES(p_escola_id,v_actor,'REMATRICULA_WINDOW_DELETED','rematricula_janelas',v_before.id::text,'secretaria',jsonb_build_object('role',v_role,'before',to_jsonb(v_before),'after',NULL));
  RETURN jsonb_build_object('ok',true);
 END IF;
 v_target:=coalesce((p_payload->>'ano_letivo')::int,v_before.ano_letivo);
 v_start:=coalesce((p_payload->>'data_inicio')::timestamptz,v_before.data_inicio);
 v_end:=coalesce((p_payload->>'data_fim')::timestamptz,v_before.data_fim);
 v_enabled:=coalesce((p_payload->>'ativa')::boolean,v_before.ativa,true);
 v_reason:=CASE WHEN p_payload?'observacao' THEN nullif(btrim(p_payload->>'observacao'),'') ELSE v_before.observacao END;
 IF v_target IS NULL OR v_start IS NULL OR v_end IS NULL OR v_start>=v_end OR length(coalesce(v_reason,''))>500
 THEN RAISE EXCEPTION 'GOVERNANCE_WINDOW_INVALID' USING ERRCODE='22023'; END IF;
 SELECT * INTO STRICT v_year FROM public.anos_letivos WHERE escola_id=p_escola_id AND ano=v_target FOR SHARE;
 IF v_enabled THEN
  IF v_end<=now() OR v_year.data_fim IS NULL OR (v_end AT TIME ZONE 'Africa/Luanda')::date>v_year.data_fim THEN RAISE EXCEPTION 'GOVERNANCE_WINDOW_INVALID' USING ERRCODE='22023'; END IF;
  IF v_recover THEN
   IF v_role NOT IN ('admin','admin_escola','staff_admin','admin_secretaria','diretor') OR v_year.id IS DISTINCT FROM v_active.id
   OR (p_payload->>'ano_letivo_id')::uuid IS DISTINCT FROM v_active.id OR length(coalesce(v_reason,''))<10 OR v_start>now()
   OR (NOT v_new AND v_before.ano_letivo<>v_target)
   THEN RAISE EXCEPTION 'GOVERNANCE_RECOVERY_FORBIDDEN' USING ERRCODE='42501'; END IF;
  ELSIF NOT (v_target=v_active.ano+1 OR (v_target=v_active.ano AND v_active.data_inicio>v_today)) THEN
   RAISE EXCEPTION 'GOVERNANCE_WINDOW_YEAR_INVALID' USING ERRCODE='PT409';
  END IF;
  IF v_target=v_active.ano+1 THEN
   v_ready:=coalesce(public.get_school_operational_readiness(p_escola_id,v_target),'{}'::jsonb);
   IF v_ready->>'ok' IS DISTINCT FROM 'true' OR v_ready->'badges'->>'curriculo_published_ok' IS DISTINCT FROM 'true' OR v_ready->'badges'->>'turmas_ok' IS DISTINCT FROM 'true' OR v_ready->'badges'->>'precos_ok' IS DISTINCT FROM 'true'
   THEN RAISE EXCEPTION 'GOVERNANCE_READINESS_INCOMPLETE' USING ERRCODE='PT409'; END IF;
  END IF;
 ELSIF v_recover OR p_action='joint' THEN RAISE EXCEPTION 'GOVERNANCE_WINDOW_INVALID' USING ERRCODE='22023';
 END IF;
 IF p_action='joint' AND v_target<>v_active.ano+1 THEN RAISE EXCEPTION 'GOVERNANCE_WINDOW_YEAR_INVALID' USING ERRCODE='PT409'; END IF;
 IF v_new THEN
  INSERT INTO public.rematricula_janelas(escola_id,ano_letivo,data_inicio,data_fim,ativa,observacao,created_by,updated_by)
  VALUES(p_escola_id,v_target,v_start,v_end,v_enabled,v_reason,v_actor,v_actor) RETURNING * INTO v_window;
 ELSE
  UPDATE public.rematricula_janelas SET ano_letivo=v_target,data_inicio=v_start,data_fim=v_end,ativa=v_enabled,observacao=v_reason,updated_by=v_actor,updated_at=clock_timestamp()
  WHERE id=v_before.id AND escola_id=p_escola_id RETURNING * INTO v_window;
 END IF;
 v_action:=CASE WHEN v_recover THEN 'REMATRICULA_WINDOW_RECOVERED' ELSE 'REMATRICULA_WINDOW_CHANGED' END;
 INSERT INTO public.audit_logs(escola_id,actor_id,action,entity,entity_id,portal,details)
 VALUES(p_escola_id,v_actor,v_action,'rematricula_janelas',v_window.id::text,'secretaria',jsonb_build_object('role',v_role,'reason',v_reason,'before',CASE WHEN v_new THEN NULL ELSE to_jsonb(v_before) END,'after',to_jsonb(v_window)));
 IF p_action='joint' THEN
  v_cutover:=v_old->'public_admission_cutover';
  IF jsonb_typeof(v_cutover)='object' AND v_cutover->'year'=to_jsonb(v_target) THEN
   IF NOT coalesce(pg_catalog.pg_input_is_valid(v_cutover->>'starts_on','date'),false) THEN RAISE EXCEPTION 'GOVERNANCE_SCHEDULE_INVALID' USING ERRCODE='22023'; END IF;
   v_day:=(v_cutover->>'starts_on')::date;
  ELSE
   IF v_school.status::text IS DISTINCT FROM 'ativa' THEN RAISE EXCEPTION 'GOVERNANCE_PORTAL_INACTIVE' USING ERRCODE='PT409'; END IF;
   v_next:=(v_old-'public_admission_cutover')||jsonb_build_object('ano_letivo_admissoes',v_target,'ano_letivo_formais_aberto',v_target,'modo_portal_admissoes','ingresso_imediato');
   UPDATE public.escolas SET config_portal_admissao=v_next WHERE id=p_escola_id;
   INSERT INTO public.audit_logs(escola_id,actor_id,action,entity,entity_id,portal,details)
   VALUES(p_escola_id,v_actor,'ADMISSION_CONFIG_CHANGED','escolas',p_escola_id::text,'admin',jsonb_build_object('role',v_role,'before',v_old,'after',v_next));
  END IF;
  RETURN jsonb_build_object('ok',true,'ano_letivo',v_target,'data_inicio',v_start,'data_fim',v_end,'candidaturas_formais_abertas',v_day IS NULL OR v_day<=v_today,'candidaturas_agendadas',coalesce(v_day>v_today,false),'rematriculas_abertas',v_start<=now(),'janela_agendada',v_start>now(),'janela_id',v_window.id);
 END IF;
 RETURN jsonb_build_object('ok',true,'item',to_jsonb(v_window),'audit_warning',false);
EXCEPTION WHEN no_data_found OR too_many_rows THEN
 RAISE EXCEPTION 'GOVERNANCE_SCOPE_UNAVAILABLE' USING ERRCODE='PT409';
END $$;
REVOKE ALL ON FUNCTION public.klasse_governance_write_v1(uuid,text,jsonb,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.klasse_governance_write_v1(uuid,text,jsonb,jsonb) TO authenticated;

-- Protect only the admission configuration column; other school editors keep their ACLs.
CREATE FUNCTION public.klasse_guard_admission_config_writer_v1()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
BEGIN
 IF NEW.config_portal_admissao IS DISTINCT FROM OLD.config_portal_admissao
 AND current_user IN ('authenticated','anon','service_role')
 THEN RAISE EXCEPTION 'GOVERNANCE_USE_CANONICAL_WRITER' USING ERRCODE='42501'; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.klasse_guard_admission_config_writer_v1() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER a_00_klasse_admission_config_writer BEFORE UPDATE OF config_portal_admissao ON public.escolas
FOR EACH ROW EXECUTE FUNCTION public.klasse_guard_admission_config_writer_v1();
REVOKE INSERT,UPDATE,DELETE ON public.rematricula_janelas FROM PUBLIC,anon,authenticated,service_role;

-- Legacy entry point is a thin compatibility adapter to the same authority.
CREATE OR REPLACE FUNCTION public.klasse_abrir_ingresso_proximo_ano_v1(p_escola_id uuid,p_ano_letivo integer,p_data_inicio timestamptz,p_data_fim timestamptz)
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$
 SELECT public.klasse_governance_write_v1(p_escola_id,'joint',jsonb_build_object('ano_letivo',p_ano_letivo,'data_inicio',p_data_inicio,'data_fim',p_data_fim,'ativa',true),NULL)
$$;
REVOKE ALL ON FUNCTION public.klasse_abrir_ingresso_proximo_ano_v1(uuid,integer,timestamptz,timestamptz) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.klasse_abrir_ingresso_proximo_ano_v1(uuid,integer,timestamptz,timestamptz) TO authenticated;

-- Enforce reasons at the database boundary without replacing the installed transition writer.
CREATE FUNCTION public.klasse_guard_reopening_decision_reason_v1()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
BEGIN
 IF NEW.status IN ('APROVADO','REJEITADO','EXPIRADO')
 AND (TG_OP='INSERT' OR NEW.status IS DISTINCT FROM OLD.status)
 AND length(btrim(coalesce(NEW.decisao_motivo,''))) NOT BETWEEN 5 AND 1000
 THEN RAISE EXCEPTION 'DECISION_REASON_REQUIRED' USING ERRCODE='22023'; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.klasse_guard_reopening_decision_reason_v1() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER a_00_klasse_reopening_decision_reason
BEFORE INSERT OR UPDATE ON public.excecoes_pauta
FOR EACH ROW EXECUTE FUNCTION public.klasse_guard_reopening_decision_reason_v1();

-- Integrate the saved next-year plan into the existing structure-clone authority.
-- Never copy source-year curriculum/teacher links when a reviewed plan exists.
ALTER TABLE public.school_next_year_class_plans
 ADD COLUMN applied_rev integer,
 ADD COLUMN applied_at timestamptz,
 ADD CONSTRAINT school_class_plan_applied_revision CHECK (
   (applied_rev IS NULL AND applied_at IS NULL) OR
   (applied_rev=rev AND applied_at IS NOT NULL)
 );
REVOKE ALL ON public.school_next_year_class_plans FROM PUBLIC,anon,authenticated,service_role;

-- The draft writer and clone now share the school lock; an applied plan is immutable.
DO $patch_plan$
DECLARE v text; n text; b text;
BEGIN
 SELECT pg_get_functiondef(oid),prosrc INTO STRICT v,b FROM pg_proc WHERE oid='public.school_next_year_class_plan(uuid,integer,integer,jsonb)'::regprocedure;
 IF md5(b)<>'987c8452d8f0ee7ff8f1de398e75a5e6' THEN RAISE EXCEPTION 'PLAN_SOURCE_DRIFT'; END IF;
 n:=replace(v,'  -- This draft may exist before the new academic year is configured.',
 '  IF p_rev IS NOT NULL OR p_turmas IS NOT NULL THEN
    PERFORM 1 FROM public.escolas WHERE id=p_escola_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION ''PLAN_FORBIDDEN'' USING ERRCODE=''42501''; END IF;
  END IF;
  -- This draft may exist before the new academic year is configured.');
 IF n=v THEN RAISE EXCEPTION 'PLAN_WRITER_SOURCE_DRIFT'; END IF;
 v:=n;
 n:=replace(v,'''turmas'', coalesce(v_plan.turmas,''[]''::jsonb))','''turmas'', coalesce(v_plan.turmas,''[]''::jsonb), ''applied_rev'',v_plan.applied_rev)');
 IF n=v THEN RAISE EXCEPTION 'PLAN_READER_SOURCE_DRIFT'; END IF;
 v:=n;
 n:=replace(v,'AND rev = p_rev','AND rev = p_rev AND applied_rev IS NULL');
 IF n=v THEN RAISE EXCEPTION 'PLAN_REVISION_SOURCE_DRIFT'; END IF;
 EXECUTE n;
END $patch_plan$;

CREATE FUNCTION public.klasse_materialize_next_year_class_plan_v1(
 p_escola_id uuid,p_source uuid,p_target uuid,p_target_year integer
) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE
 v_plan public.school_next_year_class_plans%ROWTYPE;
 v_class public.classes%ROWTYPE; v_dest public.classes%ROWTYPE;
 v_turma public.turmas%ROWTYPE; v_row jsonb; v_shift text;
 v_curriculum uuid; v_name text; v_room text; v_capacity integer;
 v_created integer:=0; v_reused integer:=0; v_subjects integer:=0;
 v_seen uuid[]:=ARRAY[]::uuid[];
BEGIN
 SELECT * INTO STRICT v_plan FROM public.school_next_year_class_plans
 WHERE escola_id=p_escola_id AND ano_letivo=p_target_year FOR UPDATE;
 IF jsonb_array_length(v_plan.turmas)=0 THEN RAISE EXCEPTION 'PLAN_EMPTY' USING ERRCODE='PT409'; END IF;
 FOR v_row IN SELECT value FROM jsonb_array_elements(v_plan.turmas) LOOP
  SELECT * INTO STRICT v_class FROM public.classes WHERE id=(v_row->>'classe_id')::uuid AND escola_id=p_escola_id FOR SHARE;
  IF v_class.ano_letivo_id IS NULL OR v_class.ano_letivo_id=p_target THEN
   v_dest:=v_class;
  ELSIF v_class.ano_letivo_id=p_source THEN
   -- Match only an exact course/class identity in the destination; never guess.
   SELECT * INTO STRICT v_dest FROM public.classes WHERE escola_id=p_escola_id AND ano_letivo_id=p_target
   AND curso_id=v_class.curso_id AND numero IS NOT DISTINCT FROM v_class.numero
   AND lower(btrim(nome))=lower(btrim(v_class.nome)) FOR SHARE;
  ELSE RAISE EXCEPTION 'PLAN_CLASS_SCOPE_CHANGED' USING ERRCODE='PT409';
  END IF;
  SELECT cc.id INTO STRICT v_curriculum FROM public.curso_curriculos cc
  WHERE cc.escola_id=p_escola_id AND cc.ano_letivo_id=p_target AND cc.curso_id=v_dest.curso_id
  AND cc.classe_id=v_dest.id AND cc.status='published' FOR SHARE;
  IF NOT EXISTS(SELECT 1 FROM public.curso_matriz cm WHERE cm.escola_id=p_escola_id AND cm.curso_curriculo_id=v_curriculum
   AND cm.curso_id=v_dest.curso_id AND cm.classe_id=v_dest.id AND cm.ativo)
  THEN RAISE EXCEPTION 'PLAN_CURRICULUM_REQUIRED' USING ERRCODE='PT409'; END IF;
  v_shift:=CASE v_row->>'turno' WHEN 'Manhã' THEN 'M' WHEN 'Tarde' THEN 'T' WHEN 'Noite' THEN 'N' END;
  v_name:=btrim(v_row->>'nome'); v_room:=nullif(btrim(v_row->>'sala'),''); v_capacity:=(v_row->>'vagas')::int;
  IF (SELECT count(*) FROM public.turmas t WHERE t.escola_id=p_escola_id AND t.session_id=p_target
       AND t.classe_id=v_dest.id AND t.turno=v_shift AND lower(btrim(t.nome))=lower(v_name))>1
  THEN RAISE EXCEPTION 'PLAN_TURMA_AMBIGUOUS' USING ERRCODE='PT409'; END IF;
  SELECT * INTO v_turma FROM public.turmas t WHERE t.escola_id=p_escola_id AND t.session_id=p_target
    AND t.classe_id=v_dest.id AND t.turno=v_shift AND lower(btrim(t.nome))=lower(v_name) FOR UPDATE;
  IF FOUND THEN
   IF v_turma.ano_letivo_id IS DISTINCT FROM p_target OR v_turma.ano_letivo IS DISTINCT FROM p_target_year
   OR v_turma.curso_id IS DISTINCT FROM v_dest.curso_id OR v_turma.status_validacao IS DISTINCT FROM 'ativo'
   OR v_turma.capacidade_maxima IS DISTINCT FROM v_capacity OR nullif(btrim(v_turma.sala),'') IS DISTINCT FROM v_room
   THEN RAISE EXCEPTION 'PLAN_EXISTING_TURMA_DIVERGENCE' USING ERRCODE='PT409'; END IF;
   v_reused:=v_reused+1;
  ELSE
   -- Same canonical table and installed class/curriculum hydration triggers as the existing clone.
   INSERT INTO public.turmas(escola_id,curso_id,classe_id,ano_letivo,session_id,ano_letivo_id,nome,turno,capacidade_maxima,status_validacao,sala)
   VALUES(p_escola_id,v_dest.curso_id,v_dest.id,p_target_year,p_target,p_target,v_name,v_shift,v_capacity,'ativo',v_room)
   RETURNING * INTO v_turma;
   v_created:=v_created+1;
  END IF;
  IF v_turma.id=ANY(v_seen) THEN RAISE EXCEPTION 'PLAN_DUPLICATE_DESTINATION' USING ERRCODE='PT409'; END IF;
  v_seen:=array_append(v_seen,v_turma.id);
  -- Fail closed if the installed hydration did not produce the target curriculum.
  IF EXISTS(SELECT 1 FROM public.turma_disciplinas td LEFT JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id
   WHERE td.escola_id=p_escola_id AND td.turma_id=v_turma.id
   AND (cm.escola_id IS DISTINCT FROM p_escola_id OR cm.curso_curriculo_id IS DISTINCT FROM v_curriculum))
  OR EXISTS(SELECT 1 FROM public.curso_matriz cm WHERE cm.escola_id=p_escola_id AND cm.curso_curriculo_id=v_curriculum
    AND cm.ativo AND NOT EXISTS(SELECT 1 FROM public.turma_disciplinas td WHERE td.escola_id=p_escola_id
      AND td.turma_id=v_turma.id AND td.curso_matriz_id=cm.id))
  THEN RAISE EXCEPTION 'PLAN_TARGET_HYDRATION_INCOMPLETE' USING ERRCODE='PT409'; END IF;
  v_subjects:=v_subjects+(SELECT count(*) FROM public.turma_disciplinas WHERE escola_id=p_escola_id AND turma_id=v_turma.id);
 END LOOP;
 IF EXISTS(SELECT 1 FROM public.turmas t WHERE t.escola_id=p_escola_id AND t.session_id=p_target
   AND t.status_validacao='ativo' AND NOT(t.id=ANY(v_seen)))
 THEN RAISE EXCEPTION 'PLAN_UNREVIEWED_EXISTING_TURMAS' USING ERRCODE='PT409'; END IF;
 IF v_plan.applied_rev IS NULL THEN
  UPDATE public.school_next_year_class_plans SET applied_rev=rev,applied_at=now()
  WHERE escola_id=p_escola_id AND ano_letivo=p_target_year AND rev=v_plan.rev;
  INSERT INTO public.audit_logs(escola_id,actor_id,action,entity,entity_id,portal,details)
  VALUES(p_escola_id,auth.uid(),'NEXT_YEAR_CLASS_PLAN_APPLIED','anos_letivos',p_target::text,'admin',
    jsonb_build_object('revision',v_plan.rev,'created',v_created,'reused',v_reused,'turma_ids',to_jsonb(v_seen)));
 END IF;
 RETURN jsonb_build_object('created',v_created,'reused',v_reused,'subjects',v_subjects,'revision',v_plan.rev);
EXCEPTION WHEN no_data_found OR too_many_rows THEN
 RAISE EXCEPTION 'PLAN_CLASS_OR_CURRICULUM_REVIEW_REQUIRED' USING ERRCODE='PT409';
END $$;
REVOKE ALL ON FUNCTION public.klasse_materialize_next_year_class_plan_v1(uuid,uuid,uuid,integer) FROM PUBLIC,anon,authenticated,service_role;

-- Byte-check the actually installed clone body; retain existing period and price writers.
DO $clone_patch$
DECLARE v text; b text; a integer; z integer; old_block text; new_block text;
BEGIN
 SELECT pg_get_functiondef(p.oid),p.prosrc INTO STRICT v,b
 FROM pg_proc p WHERE p.oid='public.clone_academic_structure_v1(uuid,uuid,uuid,numeric)'::regprocedure;
 IF md5(b)<>'b2f805e610999e5b744a17c5474cbf9c' THEN RAISE EXCEPTION 'CLONE_STRUCTURE_SOURCE_DRIFT'; END IF;
 a:=strpos(v,'    -- 5. Clonar Turmas'); z:=strpos(v,'    -- 7. Auditoria');
 IF a=0 OR z<=a THEN RAISE EXCEPTION 'CLONE_STRUCTURE_ANCHOR_DRIFT'; END IF;
 old_block:=substring(v from a for z-a);
 new_block:='    IF EXISTS(SELECT 1 FROM public.school_next_year_class_plans p WHERE p.escola_id=p_escola_id AND p.ano_letivo=v_to_ano) THEN
      v_plan_result:=public.klasse_materialize_next_year_class_plan_v1(p_escola_id,p_from_session_id,p_to_session_id,v_to_ano);
      v_count_turmas:=(v_plan_result->>''created'')::int;
      v_count_disciplinas:=(v_plan_result->>''subjects'')::int;
    ELSE
'||old_block||'    END IF;
';
 v:=replace(v,old_block,new_block);
 a:=strpos(v,'    -- 3. Clonar Períodos Letivos'); z:=strpos(v,'    -- 4. Clonar Tabela de Preços');
 IF a=0 OR z<=a THEN RAISE EXCEPTION 'CLONE_PERIOD_ANCHOR_DRIFT'; END IF;
 old_block:=substring(v from a for z-a);
 v:=replace(v,old_block,'    IF v_to_ano<2026 THEN
'||old_block||'    END IF;
');

 v:=replace(v,'    v_to_ano int;','    v_plan_result jsonb;
    v_to_ano int;');
 v:=replace(v,'ARRAY[''admin'', ''admin_escola'']','ARRAY[''admin'', ''admin_escola'', ''diretor'']');
 EXECUTE v;
END $clone_patch$;

CREATE FUNCTION public.klasse_clone_academic_structure_v3(
 p_escola_id uuid,p_from_session_id uuid,p_to_session_id uuid,p_readjust_percent numeric,p_expected_plan_rev integer
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_source public.anos_letivos%ROWTYPE; v_target public.anos_letivos%ROWTYPE; v_plan public.school_next_year_class_plans%ROWTYPE; v_result jsonb;
BEGIN
 IF auth.uid() IS NULL OR p_escola_id IS NULL OR public.klasse_auth_session_live() IS DISTINCT FROM true
 OR p_escola_id IS DISTINCT FROM public.current_tenant_escola_id()
 OR NOT EXISTS(SELECT 1 FROM public.escola_users e JOIN public.profiles p ON p.user_id=e.user_id
   WHERE e.escola_id=p_escola_id AND e.user_id=auth.uid() AND e.tenant_type='k12' AND p.deleted_at IS NULL
   AND lower(trim(coalesce(e.papel::text,e.role::text))) IN ('admin','admin_escola','staff_admin','admin_financeiro','diretor'))
 THEN RAISE EXCEPTION 'PLAN_FORBIDDEN' USING ERRCODE='42501'; END IF;
 IF p_expected_plan_rev IS NULL OR p_expected_plan_rev<0 OR p_readjust_percent IS NULL OR p_readjust_percent NOT BETWEEN 0 AND 500
 THEN RAISE EXCEPTION 'PLAN_INPUT_INVALID' USING ERRCODE='22023'; END IF;
 PERFORM 1 FROM public.escolas WHERE id=p_escola_id FOR UPDATE;
 SELECT * INTO STRICT v_source FROM public.anos_letivos WHERE escola_id=p_escola_id AND id=p_from_session_id AND ativo FOR SHARE;
 SELECT * INTO STRICT v_target FROM public.anos_letivos WHERE escola_id=p_escola_id AND id=p_to_session_id AND NOT ativo AND ano=v_source.ano+1 FOR SHARE;
 SELECT * INTO v_plan FROM public.school_next_year_class_plans WHERE escola_id=p_escola_id AND ano_letivo=v_target.ano FOR UPDATE;
 IF v_target.ano>=2026 AND internal.med_year_readiness(p_escola_id,p_to_session_id)->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'PLAN_CALENDAR_NOT_READY' USING ERRCODE='PT409'; END IF;
 IF coalesce(v_plan.rev,0)<>p_expected_plan_rev THEN RAISE EXCEPTION 'PLAN_STALE' USING ERRCODE='PT409'; END IF;
 IF v_target.ano>=2026 AND v_plan.rev IS NULL THEN RAISE EXCEPTION 'PLAN_REQUIRED' USING ERRCODE='PT409'; END IF;
 IF v_plan.rev IS NOT NULL THEN
  -- The canonical target curriculum must already be published; do not clone legacy model metadata.
  v_result:=public.clone_academic_structure_v1(p_escola_id,p_from_session_id,p_to_session_id,p_readjust_percent);
 ELSE
  v_result:=public.clone_academic_structure_v2(p_escola_id,p_from_session_id,p_to_session_id,p_readjust_percent);
 END IF;
 IF v_result->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'PLAN_PREPARATION_FAILED' USING ERRCODE='PT409'; END IF;
 RETURN v_result||jsonb_build_object('class_plan_revision',v_plan.rev);
EXCEPTION WHEN no_data_found OR too_many_rows THEN
 RAISE EXCEPTION 'PLAN_YEAR_CHANGED' USING ERRCODE='PT409';
END $$;
REVOKE ALL ON FUNCTION public.klasse_clone_academic_structure_v3(uuid,uuid,uuid,numeric,integer) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.klasse_clone_academic_structure_v3(uuid,uuid,uuid,numeric,integer) TO authenticated;
REVOKE ALL ON FUNCTION public.clone_academic_structure_v1(uuid,uuid,uuid,numeric),public.clone_academic_structure_v2(uuid,uuid,uuid,numeric) FROM PUBLIC,anon,authenticated,service_role;

COMMIT;
