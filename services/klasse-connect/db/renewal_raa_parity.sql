-- Reviewed candidate: separate existing historical RAA data predicates from caller authorization.
-- Never remove historical locks, ratification, note evidence or tenant checks.
-- Fail closed if the installed definitions drifted since the read-only review.
BEGIN;
DO $preflight$
BEGIN
 IF (SELECT md5(p.prosrc) FROM pg_proc p WHERE p.oid=to_regprocedure('public.balcao_origem_percurso_elegivel(uuid,uuid)')) IS DISTINCT FROM 'ae7708460adc46a141958115835aeaca' THEN
  RAISE EXCEPTION 'RAA_PARITY_BASELINE_CHANGED: balcao_origem_percurso_elegivel' USING ERRCODE='55000';
 END IF;
 IF (SELECT md5(p.prosrc) FROM pg_proc p WHERE p.oid=to_regprocedure('public.curtume_2025_notas_conferidas_validas(uuid,uuid)')) IS DISTINCT FROM '446b7fece4d50267e168bca50716d997' THEN
  RAISE EXCEPTION 'RAA_PARITY_BASELINE_CHANGED: curtume_2025_notas_conferidas_validas' USING ERRCODE='55000';
 END IF;
 IF (SELECT md5(p.prosrc) FROM pg_proc p WHERE p.oid=to_regprocedure('internal.klasse_raw_resolve_raa_progression_for_matricula(uuid,uuid)')) IS DISTINCT FROM '2dfd171b432424dabde326260edaba2a' THEN
  RAISE EXCEPTION 'RAA_PARITY_BASELINE_CHANGED: klasse_raw_resolve_raa_progression_for_matricula' USING ERRCODE='55000';
 END IF;
 IF (SELECT md5(p.prosrc) FROM pg_proc p WHERE p.oid=to_regprocedure('internal.klasse_grade_trusted()')) IS DISTINCT FROM 'eb85c4e17da5da22d65be037ada951b0' THEN
  RAISE EXCEPTION 'RAA_PARITY_BASELINE_CHANGED: klasse_grade_trusted' USING ERRCODE='55000';
 END IF;
 IF (SELECT md5(p.prosrc) FROM pg_proc p WHERE p.oid=to_regprocedure('internal.klasse_progression_allowed(uuid,uuid)')) IS DISTINCT FROM '97eb28d4b338f71b2a7c76216c00883d' THEN
  RAISE EXCEPTION 'RAA_PARITY_BASELINE_CHANGED: klasse_progression_allowed' USING ERRCODE='55000';
 END IF;
 IF (SELECT md5(p.prosrc) FROM pg_proc p WHERE p.oid=to_regprocedure('internal.klasse_progression_projection(uuid,uuid,jsonb)')) IS DISTINCT FROM '223d3adcac7980fbdf8367e77ddfcf77' THEN
  RAISE EXCEPTION 'RAA_PARITY_BASELINE_CHANGED: klasse_progression_projection' USING ERRCODE='55000';
 END IF;
 IF (SELECT md5(p.prosrc) FROM pg_proc p WHERE p.oid=to_regprocedure('public.resolve_raa_progression_for_matricula(uuid,uuid)')) IS DISTINCT FROM '88e0e6c8c761362c57f918ce9808f14d' THEN
  RAISE EXCEPTION 'RAA_PARITY_BASELINE_CHANGED: resolve_raa_progression_for_matricula' USING ERRCODE='55000';
 END IF;
 IF (SELECT md5(p.prosrc) FROM pg_proc p WHERE p.oid=to_regprocedure('public.curtume_2025_fontes_hash(uuid,uuid,uuid)')) IS DISTINCT FROM '7c4e87e98095ab61bacba87d3c387e97' THEN
  RAISE EXCEPTION 'RAA_PARITY_BASELINE_CHANGED: curtume_2025_fontes_hash' USING ERRCODE='55000';
 END IF;
END;
$preflight$;

CREATE FUNCTION internal.klasse_raa_historical_origin_data(p_escola_id uuid, p_matricula_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY INVOKER
 SET search_path TO ''
AS $function$
SELECT EXISTS(
 SELECT 1 FROM public.matriculas m JOIN public.anos_letivos y ON y.id=m.session_id AND y.escola_id=m.escola_id AND y.ano=m.ano_letivo
 WHERE m.id=p_matricula_id AND m.escola_id=p_escola_id AND m.turma_id IS NOT NULL AND y.ativo=false AND m.ativo=false
 AND (m.status='pendente' AND coalesce(m.status_fecho_origem,'manual')='manual' OR m.status='concluido' AND m.status_fecho_origem IN ('manual','override_admin'))
 AND (SELECT count(*) FROM public.anos_letivos a WHERE a.escola_id=p_escola_id AND a.ativo)=1
 AND EXISTS(SELECT 1 FROM public.anos_letivos a WHERE a.escola_id=p_escola_id AND a.ativo AND a.ano>y.ano)
 AND NOT EXISTS(SELECT 1 FROM public.matriculas other WHERE other.escola_id=m.escola_id AND other.aluno_id=m.aluno_id AND other.ano_letivo=m.ano_letivo AND other.id<>m.id));
$function$;
CREATE FUNCTION internal.klasse_raa_historical_review_data(p_escola_id uuid, p_matricula_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY INVOKER
 SET search_path TO ''
AS $function$
DECLARE v_h uuid; v_hash text;
BEGIN
  IF p_escola_id IS DISTINCT FROM '3744879f-2e19-4671-8995-78604302d8c5'::uuid
    OR p_matricula_id IS NULL THEN
    RETURN false;
  END IF;
  SELECT h.id INTO v_h
  FROM public.historico_anos h
  JOIN public.matriculas m ON m.id=h.matricula_id AND m.escola_id=h.escola_id
  WHERE h.escola_id=p_escola_id AND h.ano_letivo=2025
    AND h.matricula_id=p_matricula_id AND h.snapshot_status IN ('aberto','fechado')
    AND m.ano_letivo=2025 AND m.session_id=h.ano_letivo_id
    AND m.status='concluido' AND NOT m.ativo
    AND m.status_fecho_origem='override_admin';
  IF v_h IS NULL THEN RETURN false; END IF;
  SELECT r.fontes_hash INTO v_hash
    FROM public.curtume_2025_notas_conferidas r
   WHERE r.escola_id=p_escola_id AND r.matricula_id=p_matricula_id
     AND r.historico_ano_id=v_h;
  IF v_hash IS NULL THEN RETURN false; END IF;
  RETURN EXISTS(SELECT 1 FROM public.notas n
                 WHERE n.escola_id=p_escola_id AND n.matricula_id=p_matricula_id)
     AND v_hash=public.curtume_2025_fontes_hash(p_escola_id,p_matricula_id,v_h);
END;
$function$;
REVOKE ALL ON FUNCTION internal.klasse_raa_historical_origin_data(uuid,uuid), internal.klasse_raa_historical_review_data(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;

-- Existing public helpers retain their previous context guards and ACLs.
CREATE OR REPLACE FUNCTION public.balcao_origem_percurso_elegivel(p_escola_id uuid, p_matricula_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
SELECT public.safe_auth_uid() IS NOT NULL AND public.current_tenant_escola_id() IS NOT DISTINCT FROM p_escola_id
 AND internal.klasse_raa_historical_origin_data(p_escola_id,p_matricula_id);
$function$;
CREATE OR REPLACE FUNCTION public.curtume_2025_notas_conferidas_validas(p_escola_id uuid, p_matricula_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
BEGIN
 IF public.current_tenant_escola_id() IS DISTINCT FROM p_escola_id THEN RETURN false; END IF;
 RETURN internal.klasse_raa_historical_review_data(p_escola_id,p_matricula_id);
END;
$function$;

-- The existing public RAA RPC, authorization predicate and grade projection stay unchanged.
CREATE OR REPLACE FUNCTION internal.klasse_raw_resolve_raa_progression_for_matricula(p_escola_id uuid, p_matricula_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_legal jsonb;
  v_authorized record;
  v_historic record;
  v_regime jsonb;
  v_terminale boolean;
BEGIN
  -- The final legal snapshot is the authority only for a documented
  -- school decision in a valid, approved 2025->2026 historical cohort.
  -- This branch never changes grades or automatically decides an outcome.
  -- The public RAA boundary already authorizes this exact school/enrolment.
  -- Background service has its own existing trusted role, not a fabricated
  -- human context. Preserve the original human tenant check.
  IF (public.safe_auth_uid() IS NOT NULL
      AND public.current_tenant_escola_id() IS NOT DISTINCT FROM p_escola_id)
     OR (internal.klasse_grade_trusted() AND current_setting('role',true)='service_role'
         AND auth.uid() IS NULL)
  THEN
    SELECT m.id AS matricula_id, m.turma_id, h.id AS historico_id,
           h.resultado_final AS resultado
      INTO v_historic
    FROM public.matriculas m
    JOIN public.historico_anos h
      ON h.escola_id=m.escola_id AND h.aluno_id=m.aluno_id
      AND h.matricula_id=m.id AND h.ano_letivo=m.ano_letivo
      AND h.ano_letivo_id=m.session_id
    WHERE m.escola_id=p_escola_id AND m.id=p_matricula_id
      AND m.status='concluido' AND m.ativo=false
      AND m.status_fecho_origem='override_admin'
      AND h.snapshot_status='fechado'
      AND h.resultado_final IN ('aprovado','reprovado','concluido')
      AND EXISTS (
        SELECT 1 FROM public.historico_snapshot_locks sl
        WHERE sl.escola_id=p_escola_id AND sl.matricula_id=m.id
          AND sl.ano_letivo_id=m.session_id AND sl.status='fechado'
          AND sl.historico_ano_id=h.id
      )
      AND (internal.klasse_raa_historical_origin_data(p_escola_id,p_matricula_id) OR EXISTS (
        SELECT 1 FROM public.academic_transition_cohort_members cm
        JOIN public.academic_transition_cohorts c
          ON c.id=cm.cohort_id AND c.escola_id=cm.escola_id
        WHERE cm.escola_id=p_escola_id
          AND cm.matricula_origem_id=m.id
          AND cm.aluno_id=m.aluno_id AND cm.status='elegivel'
          AND c.ativo AND c.modo='virada_assistida_sem_notas'
          AND c.ano_origem=m.ano_letivo
          AND c.ano_destino=m.ano_letivo+1
          AND (c.expira_em IS NULL OR c.expira_em >= (now() AT TIME ZONE 'Africa/Luanda')::date)
      ))
      AND (NOT EXISTS (
        SELECT 1 FROM public.notas n
        WHERE n.escola_id=p_escola_id AND n.matricula_id=m.id
          AND NOT public.curtume_2025_mfd_mirror_valid(
            n.escola_id,n.matricula_id,n.avaliacao_id,n.valor,n.metadata)
      ) OR internal.klasse_raa_historical_review_data(p_escola_id,m.id))
      AND EXISTS (
        SELECT 1 FROM public.audit_logs a
        WHERE a.escola_id=p_escola_id
          AND a.entity_id=m.id::text
          AND a.actor_id IS NOT NULL
          AND a.action='MATRICULA_ORIGEM_RESULTADO_ACADEMICO_REGISTADO'
          AND a.details->>'fonte'='declaracao_administrativa_escola'
          AND a.details->>'ratificacao'='true'
          AND a.details->>'papel_autorizado' IN ('secretaria','admin_secretaria','admin_secretario','admin_financeiro','admin','admin_escola','staff_admin','diretor')
          AND a.details->>'historico_ano_id'=h.id::text
          AND a.details->>'resultado_final'=h.resultado_final
          AND length(btrim(coalesce(a.details->>'referencia_documental','')))>=8
          AND length(btrim(coalesce(a.details->>'motivo','')))>=12
      )
    LIMIT 1;
    IF v_historic.matricula_id IS NOT NULL THEN
      v_regime := public.resolve_regime_academico(v_historic.turma_id);
      -- Approved final-cycle learners have completed the cycle: do not
      -- reinterpret their ratified 9th-class approval as an ordinary move.
      v_terminale := v_historic.resultado = 'aprovado' AND (
        COALESCE((v_regime->>'eh_classe_exame')::boolean,false)
        OR (v_regime->>'nivel_ensino'='primario'
            AND (v_regime->>'classe_num')::integer=6)
        OR (v_regime->>'nivel_ensino'='secundario'
            AND (v_regime->>'classe_num')::integer=12)
        OR (v_regime->>'nivel_ensino'='eja'
            AND (COALESCE((v_regime->>'modulo_numero')::integer,0)=3
                 OR COALESCE((v_regime->>'ano_numero')::integer,0)=2))
      );
      -- Many schools mark 6ª as an exam class. The exam flag must not
      -- suppress an explicitly configured, open 7ª secondary continuation.
      IF v_historic.resultado='aprovado'
         AND v_regime->>'nivel_ensino'='primario'
         AND (v_regime->>'classe_num')::integer=6
         AND EXISTS (
           SELECT 1 FROM public.matriculas src
           JOIN public.anos_letivos ay ON ay.escola_id=src.escola_id
             AND ay.ano=src.ano_letivo+1 AND ay.ativo=true
           JOIN public.turmas dt ON dt.escola_id=src.escola_id
             AND dt.session_id=ay.id AND dt.ano_letivo=ay.ano
             AND dt.nivel_ensino='secundario'
             AND lower(coalesce(dt.status_fecho,'aberto'))='aberto'
           JOIN public.classes dc ON dc.id=dt.classe_id
             AND dc.escola_id=dt.escola_id AND dc.numero=7
           WHERE src.id=p_matricula_id AND src.escola_id=p_escola_id
         )
      THEN v_terminale := false; END IF;
      RETURN jsonb_build_object(
        'decision', CASE WHEN v_terminale THEN 'concluiu' ELSE
          CASE v_historic.resultado WHEN 'aprovado' THEN 'transitou'
               WHEN 'reprovado' THEN 'retido' ELSE 'concluiu' END END,
        'destino', CASE WHEN v_terminale THEN 'conclusao' ELSE
          CASE v_historic.resultado WHEN 'aprovado' THEN 'proxima_etapa'
               WHEN 'reprovado' THEN 'mesma_etapa' ELSE 'conclusao' END END,
        'motivo','historico_documental_ratificado',
        'fonte_decisao','historico_documental_ratificado',
        'historico_ano_id',v_historic.historico_id,
        'disciplina_ids_pendentes','[]'::jsonb,
        'regime',v_regime,
        'etapa_destino',null,
        'efetivacao_matricula_bloqueada',false
      );
    END IF;
  END IF;

  SELECT id, pendencias, motivo INTO v_authorized
  FROM public.promocoes_com_pendencias
  WHERE escola_id = p_escola_id
    AND matricula_origem_id = p_matricula_id
    AND status = 'autorizada'
  ORDER BY created_at DESC
  LIMIT 1;

  IF v_authorized.id IS NOT NULL THEN
    RETURN jsonb_build_object(
      'decision', 'transitou',
      'destino', 'proxima_etapa',
      'motivo', 'promovido_com_pendencias',
      'autorizacao_id', v_authorized.id,
      'disciplina_ids_pendentes', v_authorized.pendencias,
      'proximo_passo', 'Lançar e fechar as notas pendentes da matrícula de origem.'
    );
  END IF;

  v_legal := internal.klasse_raw_resolve_raa_decreto_for_matricula(p_escola_id, p_matricula_id);
  IF v_legal IS NOT NULL THEN
    RETURN v_legal;
  END IF;

  BEGIN
    RETURN internal.klasse_raw_resolve_raa_progression_for_matricula_generic(p_escola_id, p_matricula_id);
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM LIKE '%RAA_PROGRESSION_POLICY_NOT_CONFIGURED%' THEN
      RETURN jsonb_build_object(
        'decision', 'pendente', 'destino', 'aguardar_dados', 'motivo', 'dados_pendentes',
        'disciplina_ids_pendentes', '[]'::jsonb,
        'proximo_passo', 'Configurar a política de progressão e concluir as notas finais da matrícula.'
      );
    END IF;
    RAISE;
  END;
END;
$function$;

COMMIT;
