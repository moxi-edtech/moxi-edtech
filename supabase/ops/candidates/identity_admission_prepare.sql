-- CANDIDATE: preparation and finalization use the SAME existing calculation.
-- Fail closed on installed source drift. No history replay, no client GUC.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $patch$
DECLARE
 sig regprocedure:='public.admissao_finalizar_matricula(uuid,uuid,uuid,jsonb,text,text,boolean,text)'::regprocedure;
 src text;
 head text;
 body text;
 needle text;
 wrapper text;
BEGIN
 SELECT pg_get_functiondef(sig),prosrc INTO src,body FROM pg_proc WHERE oid=sig AND pg_get_userbyid(proowner)=current_user;
 IF src IS NULL OR to_regprocedure('internal.guard_admission_separation()') IS NULL
 OR to_regprocedure('klasse_identity.sod_required(uuid,text)') IS NULL
 THEN RAISE EXCEPTION 'SOD_FINALIZER_OWNER_OR_FOUNDATION_DRIFT'; END IF;
 -- Exact source-body fingerprint of the repository installed fixture; verify
 -- the hosted hash separately before promotion.
 IF md5(body) NOT IN ('65adcbb5557d4c070be4b8b1aa6dd0f5','47912c0b69524a186dacb036e6e3b985') THEN RAISE EXCEPTION 'SOD_FINALIZER_BASELINE_DRIFT'; END IF;
 -- Preserve the sole implementation, including every guard and downstream call.
 head:=substring(split_part(src,'AS $function$',1) from strpos(src,' RETURNS jsonb'))||'AS $function$';
 IF head IS NULL THEN RAISE EXCEPTION 'SOD_FINALIZER_HEADER_DRIFT'; END IF;
 body:=replace(body,'  IF p_escola_id IS NULL OR p_escola_id <> v_tenant THEN',
 '  IF p_prepare_only IS NULL OR (p_prepare_only AND (p_idempotency_key IS NOT NULL OR NOT klasse_identity.sod_required(p_escola_id,''enrollment'')))
      OR (klasse_identity.sod_required(p_escola_id,''enrollment'') AND public.klasse_auth_session_live() IS DISTINCT FROM true) THEN
     RAISE EXCEPTION ''AUTH: SOD_PREPARATION_CONTEXT_INVALID'' USING ERRCODE=''42501'';
   END IF;
   IF p_escola_id IS NULL OR p_escola_id <> v_tenant THEN');
 needle:='  UPDATE public.candidaturas
  SET
    curso_id = v_turma.curso_id,';
 IF strpos(body,needle)=0 THEN RAISE EXCEPTION 'SOD_FINALIZER_UPDATE_DRIFT'; END IF;
 body:=replace(body,needle,
 '  IF p_prepare_only AND v_status NOT IN (''rascunho'',''submetida'',''em_analise'',''pendente'',''lista_espera'') THEN
     RAISE EXCEPTION ''STATE: SOD_PREPARATION_STATE_INVALID'' USING ERRCODE=''23514'';
   END IF;
   IF NOT p_prepare_only AND klasse_identity.sod_required(p_escola_id,''enrollment'') AND (
      v_cand.curso_id IS DISTINCT FROM v_turma.curso_id OR v_cand.classe_id IS DISTINCT FROM v_turma.classe_id
      OR v_cand.turma_preferencial_id IS DISTINCT FROM v_turma.id OR v_cand.ano_letivo IS DISTINCT FROM v_turma.ano_letivo
      OR v_cand.turno IS DISTINCT FROM v_turma.turno OR v_cand.dados_candidato IS DISTINCT FROM v_dados
   ) THEN RAISE EXCEPTION ''STATE: SOD_PREPARED_SNAPSHOT_CHANGED'' USING ERRCODE=''40001''; END IF;
   UPDATE public.candidaturas
  SET
    curso_id = v_turma.curso_id,');
 needle:='  IF v_status = ''rascunho'' THEN
    INSERT INTO public.candidaturas_status_log';
 IF strpos(body,needle)=0 THEN RAISE EXCEPTION 'SOD_FINALIZER_SUBMIT_DRIFT'; END IF;
 -- Preparation records a maker via the existing trigger. A no-op prepared
 -- draft is still submitted below; a draft must never be finalized directly.
 body:=replace(body,needle,
 '  IF NOT p_prepare_only AND klasse_identity.sod_required(p_escola_id,''enrollment'') AND v_status=''rascunho'' THEN
     RAISE EXCEPTION ''STATE: SOD_SUBMIT_BEFORE_DECISION'' USING ERRCODE=''23514'';
   END IF;
   IF v_status = ''rascunho'' THEN
    INSERT INTO public.candidaturas_status_log');
 needle:='  IF v_status IN (''submetida'', ''em_analise'', ''pendente'', ''lista_espera'') THEN';
 IF strpos(body,needle)=0 THEN RAISE EXCEPTION 'SOD_FINALIZER_APPROVAL_DRIFT'; END IF;
 body:=replace(body,needle,
 '  IF p_prepare_only THEN
     -- Intake itself is material responsibility even when canonical fields
     -- were already identical. Transition to em_analise is captured by guard.
     PERFORM set_config(''app.rpc_internal'', ''on'', true);
     UPDATE public.candidaturas SET status=''em_analise'' WHERE id=p_candidatura_id
      AND escola_id=p_escola_id AND status IN (''submetida'',''lista_espera'',''pendente'');
     RETURN jsonb_build_object(''ok'',true,''prepared'',true,''candidatura_id'',p_candidatura_id);
   END IF;
   IF v_status IN (''submetida'', ''em_analise'', ''pendente'', ''lista_espera'') THEN');
 -- Internal function retains the existing writer's SECURITY DEFINER owner and
 -- guards; API roles cannot execute it directly. No new privileged grant.
 EXECUTE 'CREATE FUNCTION internal.admission_finalize_canonical(p_escola_id uuid,p_candidatura_id uuid,p_turma_id uuid,p_pagamento jsonb,p_idempotency_key text,p_observacao text,p_override_capacidade boolean,p_override_motivo text,p_prepare_only boolean)'||head||body||'$function$;';
 EXECUTE 'REVOKE ALL ON FUNCTION internal.admission_finalize_canonical(uuid,uuid,uuid,jsonb,text,text,boolean,text,boolean) FROM PUBLIC,anon,authenticated,service_role';
 -- Replace original body only; preserve its signature, owner and ACL.
 wrapper:=split_part(src,'AS $function$',1)||'AS $function$
 BEGIN
  RETURN internal.admission_finalize_canonical(p_escola_id,p_candidatura_id,p_turma_id,p_pagamento,p_idempotency_key,p_observacao,p_override_capacidade,p_override_motivo,false);
 END;
 $function$;';
 EXECUTE wrapper;
END $patch$;

-- Same authorization as finalizer, no side effects beyond preparation.
CREATE FUNCTION public.admissao_preparar_matricula_sod(p_escola_id uuid,p_candidatura_id uuid,p_turma_id uuid,p_pagamento jsonb,p_observacao text DEFAULT NULL,p_override_capacidade boolean DEFAULT false,p_override_motivo text DEFAULT NULL)
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
 SELECT internal.admission_finalize_canonical(p_escola_id,p_candidatura_id,p_turma_id,p_pagamento,NULL,p_observacao,p_override_capacidade,p_override_motivo,true)
$$;
REVOKE ALL ON FUNCTION public.admissao_preparar_matricula_sod(uuid,uuid,uuid,jsonb,text,boolean,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.admissao_preparar_matricula_sod(uuid,uuid,uuid,jsonb,text,boolean,text) TO authenticated;
COMMIT;
