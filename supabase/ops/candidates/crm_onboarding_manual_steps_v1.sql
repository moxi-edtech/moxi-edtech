-- Incremento candidato: a equipa conclui, na ficha, as etapas que nenhum documento conclui.
-- Sem isto, configuração, treinamento e go-live ficam pendentes e "Preparar escola" nunca abre.
-- Aplicar ANTES do deploy do apps/web que usa crm_set_onboarding_step. Idempotente.
-- Não altera dados, assinaturas nem permissões existentes. As restantes validações do provisionamento mantêm-se.
BEGIN;
SET LOCAL lock_timeout='5s';

-- Única alteração face à versão instalada: preservar 'config' já concluída.
CREATE OR REPLACE FUNCTION public.seed_onboarding_steps_v2(
  p_onboarding_id uuid,
  p_created_at timestamptz,
  p_request_status text DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog, pg_temp
AS $$
DECLARE
  v_created_at timestamptz := coalesce(p_created_at, now());
  v_request_status text := coalesce(p_request_status, 'pendente');
  v_crm_lead_id uuid;
  v_planilhas public.onboarding_steps%ROWTYPE;
  v_treinamento public.onboarding_steps%ROWTYPE;
  v_ativacao public.onboarding_steps%ROWTYPE;
  v_config public.onboarding_steps%ROWTYPE;
  v_has_planilhas_upload boolean := false;
  v_has_live_upload boolean := false;
  v_first_progress_at timestamptz := NULL;
  v_has_progress boolean := false;
  v_has_validation_inputs boolean := false;
  v_diag_status text := 'pendente';
  v_diag_completed_at timestamptz := NULL;
  v_plan_status text := 'pendente';
  v_plan_completed_at timestamptz := NULL;
  v_validacao_status text := 'pendente';
  v_validacao_completed_at timestamptz := NULL;
  v_config_status text := 'pendente';
  v_config_completed_at timestamptz := NULL;
  v_treinamento_status text := 'pendente';
  v_treinamento_completed_at timestamptz := NULL;
  v_live_status text := 'pendente';
  v_live_completed_at timestamptz := NULL;
BEGIN
  SELECT crm_lead_id
    INTO v_crm_lead_id
  FROM public.onboarding_requests
  WHERE id = p_onboarding_id;

  SELECT *
    INTO v_planilhas
  FROM public.onboarding_steps
  WHERE onboarding_id = p_onboarding_id
    AND step_code = 'planilhas'
  LIMIT 1;

  SELECT *
    INTO v_treinamento
  FROM public.onboarding_steps
  WHERE onboarding_id = p_onboarding_id
    AND step_code = 'treinamento'
  LIMIT 1;

  SELECT *
    INTO v_ativacao
  FROM public.onboarding_steps
  WHERE onboarding_id = p_onboarding_id
    AND step_code = 'live'
  LIMIT 1;

  SELECT *
    INTO v_config
  FROM public.onboarding_steps
  WHERE onboarding_id = p_onboarding_id
    AND step_code = 'config'
  LIMIT 1;

  SELECT
    bool_or(step_code = 'planilhas') FILTER (WHERE step_code = 'planilhas'),
    bool_or(step_code = 'live') FILTER (WHERE step_code = 'live'),
    min(created_at)
    INTO v_has_planilhas_upload, v_has_live_upload, v_first_progress_at
  FROM public.onboarding_uploads
  WHERE onboarding_id = p_onboarding_id
    AND step_code IN ('planilhas', 'live');

  v_has_progress := (
    v_request_status = 'activo'
    OR v_crm_lead_id IS NOT NULL
    OR coalesce(v_has_planilhas_upload, false)
    OR coalesce(v_has_live_upload, false)
    OR coalesce(v_planilhas.status, 'pendente') <> 'pendente'
    OR coalesce(v_treinamento.status, 'pendente') <> 'pendente'
    OR coalesce(v_ativacao.status, 'pendente') <> 'pendente'
  );

  v_has_validation_inputs := (
    coalesce(v_has_planilhas_upload, false)
    OR coalesce(v_planilhas.status, 'pendente') <> 'pendente'
  );

  IF v_request_status = 'activo' THEN
    v_diag_status := 'concluido';
    v_plan_status := 'concluido';
    v_validacao_status := 'concluido';
    v_config_status := 'concluido';
    v_treinamento_status := 'concluido';
    v_live_status := 'concluido';

    v_diag_completed_at := coalesce(v_planilhas.completed_at, v_treinamento.completed_at, v_ativacao.completed_at, v_first_progress_at, v_created_at);
    v_plan_completed_at := coalesce(v_planilhas.completed_at, v_first_progress_at, v_created_at);
    v_validacao_completed_at := coalesce(v_plan_completed_at, v_first_progress_at, v_created_at);
    v_config_completed_at := coalesce(v_treinamento.completed_at, v_ativacao.completed_at, v_created_at);
    v_treinamento_completed_at := coalesce(v_treinamento.completed_at, v_config_completed_at, v_created_at);
    v_live_completed_at := coalesce(v_ativacao.completed_at, v_treinamento.completed_at, v_first_progress_at, v_created_at);
  ELSE
    IF v_has_progress THEN
      v_diag_status := 'concluido';
      v_diag_completed_at := coalesce(v_planilhas.completed_at, v_first_progress_at, v_created_at);
    END IF;

    IF v_planilhas.id IS NOT NULL THEN
      v_plan_status := v_planilhas.status;
      v_plan_completed_at := v_planilhas.completed_at;
    END IF;

    IF v_plan_status = 'concluido' THEN
      v_validacao_status := 'concluido';
      v_validacao_completed_at := coalesce(v_plan_completed_at, v_first_progress_at, v_created_at);
    ELSIF v_has_validation_inputs THEN
      v_validacao_status := 'em_progresso';
    END IF;

    IF v_treinamento.id IS NOT NULL THEN
      v_treinamento_status := v_treinamento.status;
      v_treinamento_completed_at := v_treinamento.completed_at;
    END IF;

    IF v_ativacao.id IS NOT NULL THEN
      v_live_status := v_ativacao.status;
      v_live_completed_at := v_ativacao.completed_at;
    END IF;

    IF v_treinamento.status = 'concluido' OR v_ativacao.status = 'concluido' THEN
      v_config_status := 'concluido';
      v_config_completed_at := coalesce(v_treinamento.completed_at, v_ativacao.completed_at, v_created_at);
    ELSIF v_treinamento.status = 'em_progresso' OR v_ativacao.status = 'em_progresso' THEN
      v_config_status := 'em_progresso';
    END IF;

    -- Uma configuração concluída pela equipa não volta a pendente na sincronização.
    IF v_config.status = 'concluido' THEN
      v_config_status := 'concluido';
      v_config_completed_at := coalesce(v_config.completed_at, v_config_completed_at, v_created_at);
    END IF;
  END IF;

  -- Delete docs_legais step if it exists
  DELETE FROM public.onboarding_steps
  WHERE onboarding_id = p_onboarding_id
    AND step_code = 'docs_legais';

  INSERT INTO public.onboarding_steps (onboarding_id, step_code, title, status, owner_type, sla_days, deadline_at, completed_at)
  VALUES
    (p_onboarding_id, 'diagnostico', 'Diagnóstico inicial da escola', v_diag_status, 'parceiro', 3, v_created_at + interval '3 days', v_diag_completed_at),
    (p_onboarding_id, 'planilhas', 'Upload de planilhas operacionais', v_plan_status, 'escola', 5, v_created_at + interval '8 days', v_plan_completed_at),
    (p_onboarding_id, 'validacao', 'Validação técnica de dados', v_validacao_status, 'klasse', 2, v_created_at + interval '10 days', v_validacao_completed_at),
    (p_onboarding_id, 'config', 'Configuração operacional da escola', v_config_status, 'parceiro', 2, v_created_at + interval '12 days', v_config_completed_at),
    (p_onboarding_id, 'treinamento', 'Treinamento da equipa escolar', v_treinamento_status, 'parceiro', 3, v_created_at + interval '15 days', v_treinamento_completed_at),
    (p_onboarding_id, 'live', 'Go-live e abertura oficial', v_live_status, 'klasse', 1, v_created_at + interval '16 days', v_live_completed_at)
  ON CONFLICT (onboarding_id, step_code) DO UPDATE
  SET
    title = EXCLUDED.title,
    owner_type = EXCLUDED.owner_type,
    sla_days = EXCLUDED.sla_days,
    deadline_at = EXCLUDED.deadline_at,
    status = EXCLUDED.status,
    completed_at = EXCLUDED.completed_at,
    updated_at = now();
END;
$$;

CREATE OR REPLACE FUNCTION klasse_private.crm_set_onboarding_step(p_onboarding_id uuid,p_step_code text,p_done boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
 manual constant text[]:=ARRAY['config','treinamento','live'];
 r public.onboarding_requests%ROWTYPE; s public.onboarding_steps%ROWTYPE;
 linked_id uuid; pos integer; stamp timestamptz;
BEGIN
 IF klasse_private.crm_admin() IS DISTINCT FROM true THEN RAISE EXCEPTION 'forbidden' USING ERRCODE='42501'; END IF;
 pos:=array_position(manual,p_step_code);
 IF p_onboarding_id IS NULL OR pos IS NULL OR p_done IS NULL THEN RAISE EXCEPTION 'invalid step' USING ERRCODE='22023'; END IF;
 -- Mesma ordem de bloqueio da revisão de documentos: lead e depois pedido.
 SELECT crm_lead_id INTO linked_id FROM public.onboarding_requests WHERE id=p_onboarding_id;
 IF linked_id IS NOT NULL THEN
  PERFORM 1 FROM public.crm_leads WHERE id=linked_id AND onboarding_request_id=p_onboarding_id AND archived_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'CRM link unavailable' USING ERRCODE='40001'; END IF;
 END IF;
 SELECT * INTO r FROM public.onboarding_requests WHERE id=p_onboarding_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'request unavailable' USING ERRCODE='P0002'; END IF;
 IF r.crm_lead_id IS DISTINCT FROM linked_id OR r.crm_intake_only OR r.status NOT IN ('pendente','em_configuracao')
 THEN RAISE EXCEPTION 'request closed' USING ERRCODE='40001'; END IF;
 SELECT * INTO s FROM public.onboarding_steps WHERE onboarding_id=r.id AND step_code=p_step_code FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'step unavailable' USING ERRCODE='P0002'; END IF;
 IF (s.status='concluido')=p_done THEN RETURN jsonb_build_object('ok',true,'status',s.status,'idempotent',true); END IF;
 -- Concluir por ordem; reabrir pela ordem inversa.
 IF p_done AND pos>1 AND NOT EXISTS(SELECT 1 FROM public.onboarding_steps WHERE onboarding_id=r.id AND step_code=manual[pos-1] AND status='concluido')
  OR NOT p_done AND EXISTS(SELECT 1 FROM public.onboarding_steps WHERE onboarding_id=r.id AND step_code=ANY(manual[pos+1:]) AND status='concluido')
 THEN RAISE EXCEPTION 'step order' USING ERRCODE='23514'; END IF;
 stamp:=clock_timestamp();
 UPDATE public.onboarding_steps SET status=CASE WHEN p_done THEN 'concluido' ELSE 'pendente' END,
  started_at=CASE WHEN p_done THEN coalesce(started_at,stamp) ELSE started_at END,
  completed_at=CASE WHEN p_done THEN stamp END,updated_at=stamp WHERE id=s.id;
 INSERT INTO public.audit_logs(user_id,acao,entity,entity_id,details)
 VALUES(auth.uid(),CASE WHEN p_done THEN 'CRM_ONBOARDING_STEP_COMPLETED' ELSE 'CRM_ONBOARDING_STEP_REOPENED' END,
  CASE WHEN linked_id IS NULL THEN 'onboarding_requests' ELSE 'crm_leads' END,coalesce(linked_id,r.id)::text,
  jsonb_build_object('notes',s.title,'onboarding_id',r.id,'step_code',p_step_code,'previous_status',s.status));
 RETURN jsonb_build_object('ok',true,'status',CASE WHEN p_done THEN 'concluido' ELSE 'pendente' END);
END $$;
CREATE OR REPLACE FUNCTION public.crm_set_onboarding_step(p_onboarding_id uuid,p_step_code text,p_done boolean)
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$ SELECT klasse_private.crm_set_onboarding_step(p_onboarding_id,p_step_code,p_done) $$;
REVOKE ALL ON FUNCTION klasse_private.crm_set_onboarding_step(uuid,text,boolean),public.crm_set_onboarding_step(uuid,text,boolean) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION klasse_private.crm_set_onboarding_step(uuid,text,boolean),public.crm_set_onboarding_step(uuid,text,boolean) TO authenticated;
COMMIT;
