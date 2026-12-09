-- Forward-only candidate: preserve public admission cutover under the existing school row lock.
-- Do not alter 20280129000000 or apply this without exact fiscal authorization.
BEGIN;
CREATE OR REPLACE FUNCTION public.klasse_abrir_ingresso_proximo_ano_v1(
 p_escola_id uuid,p_ano_letivo integer,p_data_inicio timestamptz,p_data_fim timestamptz
) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE v_actor uuid:=auth.uid(); v_active integer; v_year uuid; v_config jsonb;
 v_readiness jsonb; v_window uuid; v_year_end date;
 v_cutover jsonb; v_cutover_day date; v_formal_open boolean; v_public_scheduled boolean:=false;
BEGIN
 IF v_actor IS NULL OR p_escola_id IS NULL OR NOT coalesce(public.klasse_auth_session_live(),false)
 OR p_escola_id IS DISTINCT FROM public.current_tenant_escola_id()
 OR NOT coalesce(public.user_has_role_in_school(p_escola_id,ARRAY['admin','admin_escola','staff_admin','admin_financeiro','diretor']),false)
 THEN RAISE EXCEPTION 'INTAKE_FORBIDDEN' USING ERRCODE='42501'; END IF;
 IF p_data_inicio IS NULL OR p_data_fim IS NULL OR p_data_fim<=p_data_inicio OR p_data_fim<=now()
 THEN RAISE EXCEPTION 'INTAKE_DATES_INVALID' USING ERRCODE='22023'; END IF;
 -- Serialize against school config writers. Read the latest JSON after the row lock.
 SELECT coalesce(e.config_portal_admissao,'{}'::jsonb) INTO v_config FROM public.escolas e WHERE e.id=p_escola_id FOR UPDATE;
 IF NOT FOUND OR jsonb_typeof(v_config)<>'object' THEN RAISE EXCEPTION 'INTAKE_SCHOOL_UNAVAILABLE' USING ERRCODE='42501'; END IF;
 SELECT y.ano INTO STRICT v_active FROM public.anos_letivos y WHERE y.escola_id=p_escola_id AND y.ativo;
 IF p_ano_letivo IS DISTINCT FROM v_active+1 THEN RAISE EXCEPTION 'INTAKE_YEAR_INVALID' USING ERRCODE='22023'; END IF;
 SELECT y.id,y.data_fim INTO v_year,v_year_end FROM public.anos_letivos y WHERE y.escola_id=p_escola_id AND y.ano=p_ano_letivo;
 IF NOT FOUND OR v_year_end IS NULL OR (p_data_fim AT TIME ZONE 'Africa/Luanda')::date>v_year_end
 THEN RAISE EXCEPTION 'INTAKE_YEAR_NOT_READY' USING ERRCODE='22023'; END IF;
 v_cutover:=v_config->'public_admission_cutover';
 IF jsonb_typeof(v_cutover)='object' AND v_cutover->'year'=to_jsonb(p_ano_letivo) THEN
  IF jsonb_typeof(v_cutover->'starts_on') IS DISTINCT FROM 'string'
   OR coalesce(v_cutover->>'starts_on','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
   OR NOT pg_catalog.pg_input_is_valid(v_cutover->>'starts_on','date')
  THEN RAISE EXCEPTION 'INTAKE_CUTOVER_INVALID' USING ERRCODE='22023'; END IF;
  v_cutover_day:=(v_cutover->>'starts_on')::date;
  v_public_scheduled:=v_cutover_day>(now() AT TIME ZONE 'Africa/Luanda')::date;
  v_formal_open:=NOT v_public_scheduled;
 ELSE
  v_formal_open:=true;
 END IF;
 v_readiness:=public.get_school_operational_readiness(p_escola_id,p_ano_letivo);
 IF NOT coalesce((v_readiness->>'ok')::boolean,false)
 OR NOT coalesce((v_readiness->'badges'->>'curriculo_published_ok')::boolean,false)
 OR NOT coalesce((v_readiness->'badges'->>'turmas_ok')::boolean,false)
 OR NOT coalesce((v_readiness->'badges'->>'precos_ok')::boolean,false)
 THEN RAISE EXCEPTION 'INTAKE_READINESS_INCOMPLETE' USING ERRCODE='23514'; END IF;
 -- Only mutate an enabled window; historical disabled windows remain intact.
 SELECT j.id INTO v_window FROM public.rematricula_janelas j
 WHERE j.escola_id=p_escola_id AND j.ano_letivo=p_ano_letivo AND j.ativa FOR UPDATE;
 IF v_window IS NULL THEN
  INSERT INTO public.rematricula_janelas(escola_id,ano_letivo,data_inicio,data_fim,ativa,created_by,updated_by)
  VALUES(p_escola_id,p_ano_letivo,p_data_inicio,p_data_fim,true,v_actor,v_actor) RETURNING id INTO v_window;
 ELSE
  UPDATE public.rematricula_janelas SET data_inicio=p_data_inicio,data_fim=p_data_fim,updated_at=now(),updated_by=v_actor
  WHERE id=v_window AND escola_id=p_escola_id AND ativa;
  IF NOT FOUND THEN RAISE EXCEPTION 'INTAKE_WINDOW_CONFLICT' USING ERRCODE='40001'; END IF;
 END IF;
 -- Opening a rematriculation window must not advance a saved public cutover.
 -- Stale cutover keys are removed on an explicit new-year opening.
 IF v_cutover_day IS NULL THEN
  UPDATE public.escolas SET config_portal_admissao=(v_config-'public_admission_cutover')||jsonb_build_object(
   'ano_letivo_admissoes',p_ano_letivo,'ano_letivo_formais_aberto',p_ano_letivo,'modo_portal_admissoes','ingresso_imediato')
  WHERE id=p_escola_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'INTAKE_CONFIG_FORBIDDEN' USING ERRCODE='42501'; END IF;
 END IF;
 INSERT INTO public.audit_logs(escola_id,actor_id,action,entity,entity_id,portal,details)
 VALUES(p_escola_id,v_actor,'ABRIR_INSCRICOES_E_REMATRICULAS','anos_letivos',v_year::text,'secretaria',
 jsonb_build_object('janela_id',v_window,'ano_letivo',p_ano_letivo,'data_inicio',p_data_inicio,'data_fim',p_data_fim,'public_admissions_scheduled',v_public_scheduled,'public_admission_starts_on',v_cutover_day));
 RETURN jsonb_build_object('ok',true,'ano_letivo',p_ano_letivo,'data_inicio',p_data_inicio,'data_fim',p_data_fim,
 'candidaturas_formais_abertas',v_formal_open,'candidaturas_agendadas',v_public_scheduled,'rematriculas_abertas',p_data_inicio<=now(),'janela_agendada',p_data_inicio>now(),'janela_id',v_window);
END $$;
REVOKE ALL ON FUNCTION public.klasse_abrir_ingresso_proximo_ano_v1(uuid,integer,timestamptz,timestamptz) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.klasse_abrir_ingresso_proximo_ano_v1(uuid,integer,timestamptz,timestamptz) TO authenticated;
COMMIT;
