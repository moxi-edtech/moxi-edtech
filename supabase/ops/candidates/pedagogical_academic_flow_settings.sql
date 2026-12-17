-- Candidate, never replay historical migrations. No role-wide grant.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $guard$
BEGIN
 IF md5(pg_get_functiondef('public.klasse_governance_write_v1(uuid,text,jsonb,jsonb)'::regprocedure)) IS DISTINCT FROM '8e54bb77599a607fb226e68eb7b4afb3'
 OR md5(pg_get_functiondef('public.get_school_operational_readiness(uuid,integer)'::regprocedure)) IS DISTINCT FROM '10273bc7ed21cfd67f2a841ffcc37055'
 THEN RAISE EXCEPTION 'ACADEMIC_FLOW_CONTRACT_DRIFT'; END IF;
END;
$guard$;
CREATE OR REPLACE FUNCTION public.klasse_pedagogical_flow_settings_allowed_v1(p_school uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO ''
AS $scope$
 SELECT coalesce(public.klasse_auth_session_live()
 AND klasse_private.has_academic_capability(p_school,'academic.settings.manage')
 AND (cc_security.is_enforced(p_school) IS FALSE OR (
   EXISTS(SELECT 1 FROM public.escola_polos p WHERE p.escola_id=p_school AND p.ativo)
   AND NOT EXISTS(SELECT 1 FROM public.escola_polos p WHERE p.escola_id=p_school AND p.ativo
       AND NOT EXISTS(SELECT 1 FROM public.escola_user_polos u WHERE u.escola_id=p_school AND u.polo_id=p.id AND u.user_id=auth.uid()))
   AND NOT EXISTS(SELECT 1 FROM public.turmas t JOIN public.anos_letivos y
       ON y.escola_id=t.escola_id AND y.id=t.session_id AND y.ativo AND y.arquivado_em IS NULL
       WHERE t.escola_id=p_school AND NOT coalesce(cc_security.allowed_turma(t.escola_id,t.id,t.ano_letivo),false))
 )),false)
$scope$;
REVOKE ALL ON FUNCTION public.klasse_pedagogical_flow_settings_allowed_v1(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.klasse_pedagogical_flow_settings_allowed_v1(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.klasse_governance_write_v1(p_escola_id uuid, p_action text, p_payload jsonb, p_expected jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
 IF v_role IS NULL OR (p_action IN ('config','joint') AND v_role NOT IN ('admin','admin_escola','staff_admin','admin_financeiro','diretor')
 AND NOT (v_role='diretor_pedagogico' AND p_action='config' AND public.klasse_pedagogical_flow_settings_allowed_v1(p_escola_id) IS TRUE))
 OR (p_action LIKE 'window_%' AND v_role NOT IN ('admin','admin_escola','staff_admin','admin_financeiro','diretor','secretaria','admin_secretaria','secretaria_financeiro'))
 THEN RAISE EXCEPTION 'GOVERNANCE_FORBIDDEN' USING ERRCODE='42501'; END IF;
 SELECT * INTO STRICT v_school FROM public.escolas WHERE id=p_escola_id FOR UPDATE;
 IF v_role='diretor_pedagogico' AND (p_action IS DISTINCT FROM 'config' OR public.klasse_pedagogical_flow_settings_allowed_v1(p_escola_id) IS DISTINCT FROM true)
 THEN RAISE EXCEPTION 'GOVERNANCE_FORBIDDEN' USING ERRCODE='42501'; END IF;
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
END $function$;
CREATE OR REPLACE FUNCTION public.get_school_operational_readiness(p_escola_id uuid, p_ano_letivo integer DEFAULT NULL::integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE v_ready jsonb;
BEGIN
  IF p_escola_id IS NULL THEN RAISE EXCEPTION 'forbidden' USING ERRCODE='42501'; END IF;
  IF current_setting('role', true) IS DISTINCT FROM 'service_role' THEN
    IF auth.uid() IS NULL OR NOT coalesce(public.klasse_auth_session_live(),false) THEN
      RAISE EXCEPTION 'forbidden' USING ERRCODE='42501';
    END IF;
    IF public.klasse_pedagogical_flow_settings_allowed_v1(p_escola_id) IS TRUE THEN
      v_ready:=klasse_private.school_operational_readiness_core(p_escola_id,p_ano_letivo);
      RETURN jsonb_build_object('ok',v_ready->'ok','badges',jsonb_build_object('curriculo_published_ok',v_ready->'badges'->'curriculo_published_ok','turmas_ok',v_ready->'badges'->'turmas_ok','precos_ok',v_ready->'badges'->'precos_ok'));
    END IF;
    IF NOT coalesce(public.check_super_admin_role(),false) AND
       (p_escola_id IS DISTINCT FROM public.current_tenant_escola_id() OR
       NOT coalesce(public.user_has_role_in_school(p_escola_id,ARRAY['admin_escola','admin','staff_admin','secretaria','admin_financeiro','diretor']),false)) THEN
      RAISE EXCEPTION 'forbidden' USING ERRCODE='42501';
    END IF;
  END IF;
  RETURN klasse_private.school_operational_readiness_core(p_escola_id,p_ano_letivo);
END;
$function$;
COMMIT;
