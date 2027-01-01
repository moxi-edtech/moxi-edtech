-- Candidate only. Exact live predecessor verified production + homologation.
-- No data changes, no policy changes, no activation by this file.
BEGIN;
DO $preflight$
BEGIN
 IF md5(pg_get_functiondef('public.transferir_aluno_turma(uuid,uuid,text)'::regprocedure)) IS DISTINCT FROM '6332754bd96d32c26b609f797901d9fd' THEN RAISE EXCEPTION 'CLASS_ORGANIZATION_BASELINE_CHANGED: public.transferir_aluno_turma(uuid,uuid,text)'; END IF;
 IF md5(pg_get_functiondef('public.transferir_turma_em_lote(uuid,uuid,uuid,text)'::regprocedure)) IS DISTINCT FROM 'd0b0717b7161c718177eaade2ebe23c9' THEN RAISE EXCEPTION 'CLASS_ORGANIZATION_BASELINE_CHANGED: public.transferir_turma_em_lote(uuid,uuid,uuid,text)'; END IF;
 IF md5(pg_get_functiondef('public.retificar_classe_matricula(uuid,uuid,text,boolean)'::regprocedure)) IS DISTINCT FROM '7b1ba4c7de7186be4a964b27362585d9' THEN RAISE EXCEPTION 'CLASS_ORGANIZATION_BASELINE_CHANGED: public.retificar_classe_matricula(uuid,uuid,text,boolean)'; END IF;
 IF md5(pg_get_functiondef('public.turma_transfer_academic_evidence_v1(uuid)'::regprocedure)) IS DISTINCT FROM '4dec5b22c4bff2dcd249c23fed279d06' THEN RAISE EXCEPTION 'CLASS_ORGANIZATION_BASELINE_CHANGED: public.turma_transfer_academic_evidence_v1(uuid)'; END IF;
 IF md5(pg_get_functiondef('public.klasse_guard_matricula_turma_context_v1()'::regprocedure)) IS DISTINCT FROM '6bdd8d82a49e8f82c52c7b8518f5e613' THEN RAISE EXCEPTION 'CLASS_ORGANIZATION_BASELINE_CHANGED: public.klasse_guard_matricula_turma_context_v1()'; END IF;
 IF md5(pg_get_functiondef('internal.matricula_curricular_move_guard_v1()'::regprocedure)) IS DISTINCT FROM '5db60a6200e67f50236fe2c1cf387b02' THEN RAISE EXCEPTION 'CLASS_ORGANIZATION_BASELINE_CHANGED: internal.matricula_curricular_move_guard_v1()'; END IF;
END $preflight$;
ALTER TABLE klasse_presence_private.institutional_staff_rollout
 ADD COLUMN pedagogical_class_organization_enabled boolean NOT NULL DEFAULT false;

-- New authority is strictly scoped and deliberately independent of legacy role aliases.
CREATE FUNCTION klasse_private.class_organization_allowed(p_school uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO ''
AS $$
 SELECT coalesce(p_school=public.current_tenant_escola_id()
   AND public.klasse_auth_session_live() IS TRUE
   AND a->>'user_id'=auth.uid()::text AND a->>'school_id'=p_school::text
   AND CASE
     WHEN a->>'membership_role'='diretor_pedagogico' THEN
       klasse_private.has_academic_capability(p_school,'classes.edit')
       AND klasse_private.has_academic_capability(p_school,'students.read')
     WHEN a->>'membership_role'='diretor' THEN a->'capabilities' ? 'classes.edit'
     WHEN a->>'membership_role'='admin_financeiro' THEN a->>'portal'='operacoes'
     WHEN a->>'membership_role' IN ('admin','admin_escola','staff_admin') THEN a->>'portal'='admin'
     WHEN a->>'membership_role' IN ('secretaria','admin_secretaria','admin_secretario','secretaria_financeiro') THEN a->>'portal'='secretaria'
     ELSE false
   END
   AND EXISTS(SELECT 1 FROM klasse_presence_private.institutional_staff_rollout g
    WHERE g.school_id=p_school AND g.enabled AND g.pedagogical_class_organization_enabled),false)
 FROM (SELECT public.klasse_institutional_membership_authority(p_school) a) q
$$;
REVOKE ALL ON FUNCTION klasse_private.class_organization_allowed(uuid) FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION public.klasse_class_organization_ready_v1(p_school uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO ''
AS $$ SELECT klasse_private.class_organization_allowed(p_school) $$;
REVOKE ALL ON FUNCTION public.klasse_class_organization_ready_v1(uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.klasse_class_organization_ready_v1(uuid) TO authenticated;

CREATE FUNCTION klasse_private.class_organization_assert_scope(p_school uuid,p_source uuid,p_target uuid,p_year uuid,p_student uuid DEFAULT NULL)
RETURNS void LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO ''
AS $$
BEGIN
 IF NOT klasse_private.class_organization_allowed(p_school)
 OR NOT EXISTS(SELECT 1 FROM public.anos_letivos y WHERE y.id=p_year AND y.escola_id=p_school AND y.ativo AND y.arquivado_em IS NULL)
 OR NOT EXISTS(SELECT 1 FROM public.turmas t WHERE t.id=p_source AND t.escola_id=p_school AND t.session_id=p_year AND t.ano_letivo_id=p_year
   AND cc_security.allowed_turma(p_school,t.id,t.ano_letivo))
 OR (p_target IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.turmas t WHERE t.id=p_target AND t.escola_id=p_school AND t.session_id=p_year AND t.ano_letivo_id=p_year
   AND cc_security.allowed_turma(p_school,t.id,t.ano_letivo)))
 OR (p_student IS NOT NULL AND NOT coalesce(cc_security.allowed_aluno(p_school,p_student),false))
 THEN RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='Sem permissão para esta operação académica.'; END IF;
END $$;
REVOKE ALL ON FUNCTION klasse_private.class_organization_assert_scope(uuid,uuid,uuid,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;

-- Transaction-local, inaccessible to application roles; no session GUC
-- can be forged to invoke a DP writer without confirmed preview.
CREATE TABLE klasse_private.class_organization_nonce_v1 (
 tx bigint NOT NULL, actor uuid NOT NULL, school uuid NOT NULL, source uuid NOT NULL,
 target uuid NOT NULL, kind text NOT NULL, PRIMARY KEY(tx,actor)
);
REVOKE ALL ON TABLE klasse_private.class_organization_nonce_v1 FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION klasse_private.class_organization_assert_execution(p_school uuid,p_source uuid,p_target uuid,p_kind text)
RETURNS void LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO '' AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM klasse_private.class_organization_nonce_v1 n
   WHERE n.tx=txid_current() AND n.actor=auth.uid() AND n.school=p_school AND n.source=p_source AND n.target=p_target AND n.kind=p_kind)
 THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='Confirme a prévia da operação académica.'; END IF;
END $$;
REVOKE ALL ON FUNCTION klasse_private.class_organization_assert_execution(uuid,uuid,uuid,text) FROM PUBLIC,anon,authenticated,service_role;


CREATE OR REPLACE FUNCTION public.transferir_aluno_turma(p_matricula_origem_id uuid, p_turma_destino_id uuid, p_motivo text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_actor uuid := auth.uid();
  v_school uuid := public.current_tenant_escola_id();
  v_enrollment public.matriculas%ROWTYPE;
  v_source public.turmas%ROWTYPE;
  v_target public.turmas%ROWTYPE;
  v_reason text := nullif(btrim(p_motivo),'');
  v_locked integer := 0;
  v_occupancy integer := 0;
  v_changed integer := 0;
  v_scoped boolean := false;
BEGIN
  v_scoped := NOT coalesce(public.user_has_role_in_school(v_school,ARRAY['secretaria','admin','admin_escola','staff_admin']),false);
  IF v_actor IS NULL OR v_school IS NULL OR (v_scoped AND NOT klasse_private.class_organization_allowed(v_school)) THEN
    RAISE EXCEPTION 'AUTH: Permissão negada.';
  END IF;
  IF p_matricula_origem_id IS NULL OR p_turma_destino_id IS NULL
     OR v_reason IS NULL OR char_length(v_reason) NOT BETWEEN 10 AND 300 THEN
    RAISE EXCEPTION 'DATA: Informe matrícula, turma destino e motivo de 10 a 300 caracteres.';
  END IF;

  -- Apenas descobrir a origem; não bloquear matrícula antes das turmas.
  SELECT * INTO v_enrollment FROM public.matriculas
  WHERE id=p_matricula_origem_id AND escola_id=v_school;
  IF NOT FOUND OR v_enrollment.turma_id IS NULL
     OR v_enrollment.ativo IS DISTINCT FROM TRUE
     OR public.canonicalize_matricula_status_text(v_enrollment.status) <> 'ativo' THEN
    RAISE EXCEPTION 'DATA: Matrícula não encontrada ou inativa.';
  END IF;
  IF v_scoped THEN
    PERFORM klasse_private.class_organization_assert_scope(v_school,v_enrollment.turma_id,p_turma_destino_id,v_enrollment.session_id,v_enrollment.aluno_id);
    PERFORM klasse_private.class_organization_assert_execution(v_school,v_enrollment.turma_id,p_turma_destino_id,'individual');
  END IF;
  IF v_enrollment.turma_id=p_turma_destino_id THEN
    RAISE EXCEPTION 'DATA: Escolha uma turma de destino diferente.';
  END IF;

  PERFORM 1 FROM public.turmas t
  WHERE t.escola_id=v_school
    AND t.id IN (v_enrollment.turma_id,p_turma_destino_id)
  ORDER BY t.id FOR UPDATE;
  GET DIAGNOSTICS v_locked = ROW_COUNT;
  IF v_locked<>2 THEN
    RAISE EXCEPTION 'DATA: Turmas não encontradas nesta escola.';
  END IF;

  SELECT * INTO v_source FROM public.turmas
  WHERE id=v_enrollment.turma_id AND escola_id=v_school;
  SELECT * INTO v_target FROM public.turmas
  WHERE id=p_turma_destino_id AND escola_id=v_school;
  IF v_source.status_validacao IS DISTINCT FROM 'ativo'
    OR v_target.status_validacao IS DISTINCT FROM 'ativo'
    OR v_source.status_fecho IS DISTINCT FROM 'ABERTO'
    OR v_target.status_fecho IS DISTINCT FROM 'ABERTO' THEN
    RAISE EXCEPTION 'DATA: As turmas devem estar ativas e abertas.';
  END IF;
  IF v_source.session_id IS NULL
    OR v_source.session_id IS DISTINCT FROM v_target.session_id
    OR v_source.ano_letivo_id IS DISTINCT FROM v_source.session_id
    OR v_target.ano_letivo_id IS DISTINCT FROM v_target.session_id
    OR v_source.ano_letivo IS DISTINCT FROM v_target.ano_letivo
    OR v_source.curso_id IS DISTINCT FROM v_target.curso_id
    OR v_source.classe_id IS DISTINCT FROM v_target.classe_id THEN
    RAISE EXCEPTION 'DATA: Ano letivo, curso ou classe incompatível.';
  END IF;

  SELECT * INTO v_enrollment FROM public.matriculas
  WHERE id=p_matricula_origem_id AND escola_id=v_school
    AND turma_id=v_source.id AND session_id=v_source.session_id
    AND ano_letivo=v_source.ano_letivo AND ativo IS TRUE
    AND public.canonicalize_matricula_status_text(status)='ativo'
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'CONFLICT: Matrícula alterada; atualize antes de repetir.';
  END IF;
  IF v_scoped THEN
    PERFORM klasse_private.class_organization_assert_scope(v_school,v_source.id,v_target.id,v_enrollment.session_id,v_enrollment.aluno_id);
  END IF;
  IF v_target.capacidade_maxima IS NULL OR v_target.capacidade_maxima<=0 THEN
    RAISE EXCEPTION 'DATA: Configure a capacidade da turma de destino.';
  END IF;
  SELECT count(*) INTO v_occupancy
  FROM public.matriculas m
  WHERE m.escola_id=v_school AND m.turma_id=v_target.id
    AND m.session_id=v_target.session_id AND m.ativo IS TRUE
    AND public.canonicalize_matricula_status_text(m.status)='ativo';
  IF v_occupancy>=v_target.capacidade_maxima THEN
    RAISE EXCEPTION 'DATA: Turma destino sem vagas.';
  END IF;

  -- O BEFORE UPDATE global rejeita presença, exame e notas existentes,
  -- preservando a matrícula e todas as obrigações financeiras associadas.
  UPDATE public.matriculas
  SET turma_id=v_target.id,updated_at=now(),updated_by=v_actor
  WHERE id=v_enrollment.id AND escola_id=v_school
    AND turma_id=v_source.id AND session_id=v_source.session_id AND ativo IS TRUE;
  GET DIAGNOSTICS v_changed = ROW_COUNT;
  IF v_changed<>1 THEN
    RAISE EXCEPTION 'CONFLICT: Matrícula modificada durante a operação.';
  END IF;
  INSERT INTO public.audit_logs(
    escola_id,actor_id,action,entity,entity_id,portal,details,before,after
  ) VALUES(
    v_school,v_actor,'MATRICULA_TRANSFERIDA','matriculas',
    v_enrollment.id::text,'secretaria',
    jsonb_build_object('motivo',v_reason,'tipo','correcao_turma'),
    jsonb_build_object('turma_id',v_source.id,'session_id',v_source.session_id),
    jsonb_build_object('turma_id',v_target.id,'session_id',v_target.session_id)
  );
  RETURN v_enrollment.id;
END;
$function$;

CREATE OR REPLACE FUNCTION public.transferir_turma_em_lote(p_turma_origem_id uuid, p_turma_destino_id uuid, p_ano_letivo_id uuid, p_motivo text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_actor uuid := auth.uid();
  v_escola_id uuid := public.current_tenant_escola_id();
  v_origem public.turmas%ROWTYPE;
  v_destino public.turmas%ROWTYPE;
  v_motivo text := nullif(btrim(p_motivo), '');
  v_locked_turmas integer := 0;
  v_matriculas uuid[];
  v_quantidade integer := 0;
  v_ocupacao_destino integer := 0;
  v_atualizadas integer := 0;
  v_scoped boolean := false;
BEGIN
  -- SECURITY DEFINER nunca pode confiar em uma escola enviada pelo cliente.
  v_scoped := NOT coalesce(public.user_has_role_in_school(v_escola_id,ARRAY['secretaria','admin','admin_escola','staff_admin']),false);
  IF v_actor IS NULL OR v_escola_id IS NULL
     OR (v_scoped AND NOT klasse_private.class_organization_allowed(v_escola_id)) THEN
    RAISE EXCEPTION 'AUTH: Sem permissão para transferir matrículas.';
  END IF;
  IF p_turma_origem_id IS NULL OR p_turma_destino_id IS NULL
     OR p_turma_origem_id = p_turma_destino_id THEN
    RAISE EXCEPTION 'DATA: Escolha duas turmas diferentes.';
  END IF;
  IF p_ano_letivo_id IS NULL THEN
    RAISE EXCEPTION 'DATA: Informe o ano letivo da operação.';
  END IF;
  IF v_motivo IS NULL OR char_length(v_motivo) < 10
     OR char_length(v_motivo) > 300 THEN
    RAISE EXCEPTION 'DATA: O motivo deve conter entre 10 e 300 caracteres.';
  END IF;

  IF v_scoped THEN
    PERFORM klasse_private.class_organization_assert_scope(v_escola_id,p_turma_origem_id,p_turma_destino_id,p_ano_letivo_id,NULL);
    PERFORM klasse_private.class_organization_assert_execution(v_escola_id,p_turma_origem_id,p_turma_destino_id,'batch');
  END IF;
  -- Mesmo padrão de bloqueio da RPC individual (UUID crescente).
  -- Impede concorrência entre transferências que sigam esse contrato.
  PERFORM 1
  FROM public.turmas t
  WHERE t.escola_id = v_escola_id
    AND t.id IN (p_turma_origem_id, p_turma_destino_id)
  ORDER BY t.id
  FOR UPDATE;
  GET DIAGNOSTICS v_locked_turmas = ROW_COUNT;
  IF v_locked_turmas <> 2 THEN
    RAISE EXCEPTION 'DATA: Turma não encontrada nesta escola.';
  END IF;

  SELECT * INTO v_origem FROM public.turmas
  WHERE id = p_turma_origem_id AND escola_id = v_escola_id;
  SELECT * INTO v_destino FROM public.turmas
  WHERE id = p_turma_destino_id AND escola_id = v_escola_id;

  IF v_origem.status_validacao IS DISTINCT FROM 'ativo'
     OR v_destino.status_validacao IS DISTINCT FROM 'ativo'
     OR v_origem.status_fecho IS DISTINCT FROM 'ABERTO'
     OR v_destino.status_fecho IS DISTINCT FROM 'ABERTO' THEN
    RAISE EXCEPTION 'DATA: As turmas devem estar ativas e abertas.';
  END IF;

  IF v_origem.session_id IS NULL
     OR v_origem.session_id IS DISTINCT FROM p_ano_letivo_id
     OR v_destino.session_id IS DISTINCT FROM p_ano_letivo_id
     OR v_origem.ano_letivo_id IS DISTINCT FROM p_ano_letivo_id
     OR v_destino.ano_letivo_id IS DISTINCT FROM p_ano_letivo_id
     OR v_origem.ano_letivo IS DISTINCT FROM v_destino.ano_letivo THEN
    RAISE EXCEPTION 'DATA: As turmas devem pertencer ao mesmo ano letivo.';
  END IF;

  IF v_origem.curso_id IS DISTINCT FROM v_destino.curso_id
     OR v_origem.classe_id IS DISTINCT FROM v_destino.classe_id THEN
    RAISE EXCEPTION 'DATA: A transferência exige o mesmo curso e classe.';
  END IF;

  -- Bloquear as matrículas de origem em ordem estável. Todo o grupo é
  -- validado antes de qualquer UPDATE; nenhuma alteração parcial é aceite.
  SELECT coalesce(array_agg(locked.id ORDER BY locked.id), '{}'::uuid[])
  INTO v_matriculas
  FROM (
    SELECT m.id
    FROM public.matriculas m
    WHERE m.escola_id = v_escola_id
      AND m.turma_id = p_turma_origem_id
      AND m.session_id = p_ano_letivo_id
      AND m.ativo IS TRUE
      AND public.canonicalize_matricula_status_text(m.status) = 'ativo'
    ORDER BY m.id
    FOR UPDATE
  ) locked;

  IF v_scoped THEN
    PERFORM klasse_private.class_organization_assert_scope(v_escola_id,v_origem.id,v_destino.id,p_ano_letivo_id,NULL);
    IF EXISTS(SELECT 1 FROM public.matriculas m WHERE m.id=ANY(v_matriculas)
      AND NOT coalesce(cc_security.allowed_aluno(v_escola_id,m.aluno_id),false))
    THEN RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='A turma contém alunos fora do seu âmbito.'; END IF;
  END IF;
  v_quantidade := cardinality(v_matriculas);
  IF v_quantidade = 0 THEN
    RAISE EXCEPTION 'DATA: A turma não possui matrículas ativas para transferir.';
  END IF;

  -- Notas, exames e frequência podem referir avaliações/disciplina/turma
  -- antigas. O vínculo da matrícula sozinho não reconcilia esses registos.
  -- Até existir uma transferência académica específica, falhar sem escrita.
  IF EXISTS (
    SELECT 1 FROM public.notas n
    WHERE n.escola_id = v_escola_id AND n.matricula_id = ANY(v_matriculas)
  ) OR EXISTS (
    SELECT 1 FROM public.exame_resultados er
    WHERE er.escola_id = v_escola_id AND er.matricula_id = ANY(v_matriculas)
  ) OR EXISTS (
    SELECT 1 FROM public.frequencias f
    WHERE f.escola_id = v_escola_id AND f.matricula_id = ANY(v_matriculas)
  ) OR EXISTS (
    SELECT 1 FROM public.frequencia_status_periodo fp
    WHERE fp.escola_id = v_escola_id AND fp.matricula_id = ANY(v_matriculas)
  ) OR EXISTS (
    SELECT 1 FROM public.presencas p
    JOIN public.matriculas m ON m.aluno_id = p.aluno_id
       AND m.escola_id = p.escola_id
    WHERE p.escola_id = v_escola_id
      AND p.turma_id = p_turma_origem_id
      AND m.id = ANY(v_matriculas)
  ) THEN
    RAISE EXCEPTION USING
      ERRCODE = 'P1050',
      MESSAGE = 'Existem notas, exames ou frequência na turma de origem. A transferência em massa requer conciliação académica para preservar as pautas.';
  END IF;

  IF v_destino.capacidade_maxima IS NULL OR v_destino.capacidade_maxima <= 0 THEN
    RAISE EXCEPTION 'DATA: Defina uma capacidade válida para a turma de destino.';
  END IF;
  SELECT count(*) INTO v_ocupacao_destino
  FROM public.matriculas m
  WHERE m.escola_id = v_escola_id
    AND m.turma_id = p_turma_destino_id
    AND m.session_id = p_ano_letivo_id
    AND m.ativo IS TRUE
    AND public.canonicalize_matricula_status_text(m.status) = 'ativo';

  IF v_ocupacao_destino + v_quantidade > v_destino.capacidade_maxima THEN
    RAISE EXCEPTION 'DATA: Turma destino sem vagas suficientes (% livres, % alunos).',
      v_destino.capacidade_maxima - v_ocupacao_destino, v_quantidade;
  END IF;

  UPDATE public.matriculas m
  SET turma_id = p_turma_destino_id,
      updated_at = now(),
      updated_by = v_actor
  WHERE m.id = ANY (v_matriculas)
    AND m.escola_id = v_escola_id
    AND m.session_id = p_ano_letivo_id
    AND m.turma_id = p_turma_origem_id
    AND m.ativo IS TRUE
    AND public.canonicalize_matricula_status_text(m.status) = 'ativo';
  GET DIAGNOSTICS v_atualizadas = ROW_COUNT;
  IF v_atualizadas <> v_quantidade THEN
    RAISE EXCEPTION 'CONFLICT: As matrículas mudaram durante a operação. Nenhuma alteração foi gravada.';
  END IF;

  -- O histórico de cada transferência é gravado na mesma transação.
  INSERT INTO public.audit_logs (
    escola_id, actor_id, action, entity, entity_id, portal,
    details, before, after
  )
  SELECT v_escola_id, v_actor, 'MATRICULA_TRANSFERIDA',
         'matriculas', m.id::text, 'secretaria',
         jsonb_build_object('tipo', 'transferencia_turma_em_lote', 'motivo', v_motivo,
                            'quantidade', v_quantidade),
         jsonb_build_object('turma_id', p_turma_origem_id,
                            'session_id', p_ano_letivo_id),
         jsonb_build_object('turma_id', p_turma_destino_id,
                            'session_id', p_ano_letivo_id)
  FROM unnest(v_matriculas) AS m(id);

  RETURN jsonb_build_object(
    'transferred', v_quantidade,
    'source_turma_id', p_turma_origem_id,
    'target_turma_id', p_turma_destino_id,
    'ano_letivo_id', p_ano_letivo_id
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.turma_transfer_academic_evidence_v1(p_matricula_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_actor uuid := auth.uid();
  v_escola uuid := public.current_tenant_escola_id();
  v_m public.matriculas%ROWTYPE;
  v_blocked boolean;
  v_scoped boolean := false;
BEGIN
  v_scoped := NOT coalesce(public.user_has_role_in_school(v_escola,ARRAY['secretaria','admin_secretaria','admin_secretario','admin_financeiro','admin','admin_escola','staff_admin','diretor']),false);
  IF v_actor IS NULL OR v_escola IS NULL OR (v_scoped AND NOT klasse_private.class_organization_allowed(v_escola)) THEN
    RAISE EXCEPTION USING ERRCODE='42501',
      MESSAGE='Sem permissão para consultar transferências académicas.';
  END IF;
  SELECT * INTO v_m FROM public.matriculas
    WHERE id=p_matricula_id AND escola_id=v_escola;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE='P0002',
      MESSAGE='Matrícula não encontrada nesta escola.';
  END IF;
  IF v_scoped THEN
    PERFORM klasse_private.class_organization_assert_scope(v_escola,v_m.turma_id,NULL,v_m.session_id,v_m.aluno_id);
  END IF;
  SELECT (
    EXISTS (SELECT 1 FROM public.notas WHERE escola_id=v_escola AND matricula_id=v_m.id)
    OR EXISTS (SELECT 1 FROM public.exame_resultados WHERE escola_id=v_escola AND matricula_id=v_m.id)
    OR EXISTS (SELECT 1 FROM public.frequencias WHERE escola_id=v_escola AND matricula_id=v_m.id)
    OR EXISTS (SELECT 1 FROM public.frequencia_status_periodo WHERE escola_id=v_escola AND matricula_id=v_m.id)
    OR public.turma_transfer_has_secondary_evidence_v1(
         v_escola, v_m.id, v_m.turma_id, v_m.aluno_id, v_m.ano_letivo)
  ) INTO v_blocked;
  RETURN jsonb_build_object(
    'has_evidence', v_blocked,
    'requires_reconciliation', v_blocked
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.retificar_classe_matricula(p_matricula_id uuid, p_turma_destino_id uuid, p_motivo text, p_confirmar_historico boolean DEFAULT false)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
 v_escola uuid := public.current_tenant_escola_id();
 v_m public.matriculas%ROWTYPE;
 v_origem public.turmas%ROWTYPE;
 v_destino public.turmas%ROWTYPE;
 v_motivo text := nullif(btrim(p_motivo),'');
 v_historico jsonb;
 v_historico_apos jsonb;
 v_m_apos public.matriculas%ROWTYPE;
 v_observed public.matriculas%ROWTYPE;
 v_locked_turmas integer;
 v_tabela_destino uuid;
 v_valor_destino numeric;
 v_abertas integer := 0;
 v_reprecificadas integer := 0;
 v_revisao_manual integer := 0;
 v_scoped boolean := false;
BEGIN
 v_scoped := NOT coalesce(public.user_has_role_in_school(v_escola,ARRAY['secretaria','admin_secretaria','admin_secretario','admin_financeiro','admin','admin_escola','staff_admin','diretor']),false);
 IF auth.uid() IS NULL OR v_escola IS NULL OR (v_scoped AND NOT klasse_private.class_organization_allowed(v_escola))
 THEN RAISE EXCEPTION 'AUTH: Sem permissão para corrigir esta matrícula.'; END IF;
 IF v_motivo IS NULL OR length(v_motivo) NOT BETWEEN 10 AND 300 THEN RAISE EXCEPTION 'DATA: Motivo deve ter entre 10 e 300 caracteres.'; END IF;
 -- Follow the existing transfer writer's lock order: both turmas first,
 -- then the enrollment. This serialises publication of turma-only pautas
 -- and avoids a deadlock with concurrent transfers and academic evidence.
 SELECT * INTO v_observed FROM public.matriculas
 WHERE id=p_matricula_id AND escola_id=v_escola;
 IF NOT FOUND OR v_observed.turma_id IS NULL OR v_observed.turma_id=p_turma_destino_id
 THEN RAISE EXCEPTION 'DATA: Escolha uma turma de destino diferente.'; END IF;
 IF v_scoped THEN
   PERFORM klasse_private.class_organization_assert_scope(v_escola,v_observed.turma_id,p_turma_destino_id,v_observed.session_id,v_observed.aluno_id);
   PERFORM klasse_private.class_organization_assert_execution(v_escola,v_observed.turma_id,p_turma_destino_id,'class');
 END IF;
 PERFORM 1 FROM public.turmas t
 WHERE t.escola_id=v_escola AND t.id IN (v_observed.turma_id,p_turma_destino_id)
 ORDER BY t.id FOR UPDATE;
 GET DIAGNOSTICS v_locked_turmas = ROW_COUNT;
 IF v_locked_turmas <> 2
 THEN RAISE EXCEPTION 'DATA: Turma atual ou destino inválida.'; END IF;
 SELECT * INTO v_m FROM public.matriculas
 WHERE id=p_matricula_id AND escola_id=v_escola FOR UPDATE;
 IF NOT FOUND OR v_m.turma_id IS DISTINCT FROM v_observed.turma_id
    OR v_m.session_id IS DISTINCT FROM v_observed.session_id
    OR v_m.ano_letivo IS DISTINCT FROM v_observed.ano_letivo
 THEN RAISE EXCEPTION 'CONFLICT: Matrícula alterada; atualize antes de repetir.'
    USING ERRCODE='40001'; END IF;
 IF v_m.ativo IS DISTINCT FROM true
    OR public.canonicalize_matricula_status_text(v_m.status) <> 'ativo'
 THEN RAISE EXCEPTION 'DATA: Matrícula inativa ou inexistente.'; END IF;
 SELECT * INTO v_origem FROM public.turmas WHERE id=v_m.turma_id AND escola_id=v_escola;
 IF NOT FOUND THEN RAISE EXCEPTION 'DATA: Turma atual inválida.'; END IF;
 SELECT * INTO v_destino FROM public.turmas WHERE id=p_turma_destino_id AND escola_id=v_escola;
 IF NOT FOUND THEN RAISE EXCEPTION 'DATA: Turma destino inválida.'; END IF;
 IF v_scoped THEN
   PERFORM klasse_private.class_organization_assert_scope(v_escola,v_origem.id,v_destino.id,v_m.session_id,v_m.aluno_id);
   IF v_origem.curso_id IS DISTINCT FROM v_destino.curso_id OR v_origem.status_fecho IS DISTINCT FROM 'ABERTO' OR v_destino.status_fecho IS DISTINCT FROM 'ABERTO'
   THEN RAISE EXCEPTION USING ERRCODE='P1052',MESSAGE='Corrija a classe dentro do mesmo curso e em turmas abertas.'; END IF;
 END IF;
 IF v_origem.classe_id IS NOT DISTINCT FROM v_destino.classe_id THEN RAISE EXCEPTION 'DATA: Use transferência de turma para a mesma classe.'; END IF;
 IF v_origem.ano_letivo IS DISTINCT FROM v_destino.ano_letivo OR v_origem.session_id IS DISTINCT FROM v_destino.session_id
 THEN RAISE EXCEPTION 'DATA: As turmas devem pertencer ao mesmo ano e sessão.'; END IF;
 IF v_destino.capacidade_maxima IS NULL OR v_destino.capacidade_maxima <= 0 THEN RAISE EXCEPTION 'DATA: Configure a capacidade da turma destino.'; END IF;
 IF (SELECT count(*) FROM public.matriculas m WHERE m.turma_id=v_destino.id AND m.escola_id=v_escola AND public.canonicalize_matricula_status_text(m.status)='ativo') >= v_destino.capacidade_maxima
 THEN RAISE EXCEPTION 'DATA: Turma sem vagas.'; END IF;
 -- Corrigir matrícula não é progressão: apenas o ano atualmente ativo,
 -- sem alterar ligações de turma para avaliações ou pautas já emitidas.
 IF v_m.session_id IS NULL OR v_m.session_id IS DISTINCT FROM v_origem.session_id
    OR v_m.ano_letivo IS DISTINCT FROM v_origem.ano_letivo
    OR v_destino.ano_letivo_id IS DISTINCT FROM v_destino.session_id
    OR v_origem.status_validacao IS DISTINCT FROM 'ativo'
    OR v_destino.status_validacao IS DISTINCT FROM 'ativo'
    OR NOT EXISTS (SELECT 1 FROM public.anos_letivos y
                   WHERE y.id=v_m.session_id AND y.escola_id=v_escola
                     AND y.ativo IS TRUE AND y.ano=v_m.ano_letivo)
 THEN RAISE EXCEPTION 'DATA: Matrícula ou turmas não pertencem ao ano ativo.'; END IF;
 IF coalesce((public.turma_transfer_academic_evidence_v1(v_m.id)->>'has_evidence')::boolean,true)
 THEN RAISE EXCEPTION 'HISTORICO: Existem notas, pautas ou frequência. Regularize antes de corrigir a classe.'
   USING ERRCODE='P1050'; END IF;
 -- Existing records stay intact and retain their original references.
 SELECT jsonb_build_object(
  'notas',(SELECT count(*) FROM public.notas WHERE matricula_id=v_m.id),
  'avaliacoes',(SELECT count(*) FROM public.notas_avaliacoes WHERE matricula_id=v_m.id),
  'pedidos_melhoria',(SELECT count(*) FROM public.melhoria_nota_pedidos WHERE matricula_id=v_m.id),
  'pautas_turma_origem',(SELECT count(*) FROM public.pautas_oficiais WHERE turma_id=v_origem.id),
  'pagamentos',(SELECT count(*) FROM public.pagamentos WHERE aluno_id=v_m.aluno_id AND escola_id=v_escola),
  'cobrancas',(SELECT count(*) FROM public.financeiro_cobrancas WHERE aluno_id=v_m.aluno_id AND escola_id=v_escola),
  'mensalidades',(SELECT count(*) FROM public.mensalidades WHERE matricula_id=v_m.id),
  'contratos',(SELECT count(*) FROM public.financeiro_contratos WHERE matricula_id=v_m.id),
  'lancamentos',(SELECT count(*) FROM public.financeiro_lancamentos WHERE matricula_id=v_m.id),
  'exames',(SELECT count(*) FROM public.exame_resultados WHERE matricula_id=v_m.id),
  'frequencia',(SELECT count(*) FROM public.frequencia_status_periodo WHERE matricula_id=v_m.id)
 ) INTO v_historico;
 IF EXISTS(SELECT 1 FROM jsonb_each_text(v_historico) AS h(k,v) WHERE v::integer>0) AND NOT coalesce(p_confirmar_historico,false)
 THEN RAISE EXCEPTION 'CONFIRMACAO: Revise o histórico e confirme a preservação dos registos anteriores.'; END IF;
 IF NOT pg_try_advisory_xact_lock(hashtextextended('financeiro:student:'||v_m.escola_id::text||':'||v_m.aluno_id::text,0))
 THEN RAISE EXCEPTION 'FINANCEIRO: pagamento em processamento; tente novamente.' USING ERRCODE='40001'; END IF;
 -- Lock all monthly records (including paid ones) before moving the enrollment.
 -- Settlements racing with this correction must finish first or see the new price.
 PERFORM 1 FROM public.mensalidades mn
 WHERE mn.matricula_id = v_m.id AND mn.escola_id = v_escola
 ORDER BY mn.id FOR UPDATE;

 SELECT count(*) INTO v_abertas FROM public.mensalidades mn
 WHERE mn.matricula_id = v_m.id AND mn.escola_id = v_escola
   AND mn.status IN ('pendente','atrasado','parcial','pago_parcial');

 -- Contexto temporário acessível só à função, eliminado na mesma transação.
 -- Os guards globais preservam as regras para qualquer outro UPDATE.
 INSERT INTO public.balcao_pauta_turma_correction_nonce(
   escola_id,matricula_id,actor_id,turma_origem_id,turma_destino_id
 ) VALUES(v_escola,v_m.id,auth.uid(),v_origem.id,v_destino.id);
 UPDATE public.matriculas SET turma_id=v_destino.id, updated_at=now(), updated_by=auth.uid() WHERE id=v_m.id AND escola_id=v_escola;
 DELETE FROM public.balcao_pauta_turma_correction_nonce
 WHERE escola_id=v_escola AND matricula_id=v_m.id AND actor_id=auth.uid();

 -- The synchronous enrollment trigger owns the financial write.
 SELECT (al.details->>'sincronizadas')::integer,
        (al.details->>'pendentes_protegidas')::integer,
        (al.details->>'tabela_destino_id')::uuid,
        (al.details->>'propina_destino')::numeric
 INTO v_reprecificadas,v_revisao_manual,v_tabela_destino,v_valor_destino
 FROM public.audit_logs al
 WHERE al.escola_id=v_escola AND al.entity_id=v_m.id::text
   AND al.action='MATRICULA_FINANCEIRO_SINCRONIZADO'
   AND al.details->>'txid'=txid_current()::text
   AND al.details->>'turma_origem_id'=v_origem.id::text AND al.details->>'turma_destino_id'=v_destino.id::text
 ORDER BY al.created_at DESC, al.id DESC LIMIT 1;
 IF NOT FOUND THEN RAISE EXCEPTION 'INTEGRIDADE: sincronização financeira não executada.'; END IF;

 -- Transactional postconditions: any broken link aborts the correction and rolls back.
 SELECT * INTO v_m_apos FROM public.matriculas WHERE id=v_m.id AND escola_id=v_escola;
 IF NOT FOUND OR v_m_apos.aluno_id IS DISTINCT FROM v_m.aluno_id
   OR v_m_apos.session_id IS DISTINCT FROM v_m.session_id
   OR v_m_apos.ano_letivo IS DISTINCT FROM v_m.ano_letivo
   OR v_m_apos.data_inicio_financeiro IS DISTINCT FROM v_m.data_inicio_financeiro
   OR v_m_apos.turma_id IS DISTINCT FROM v_destino.id
 THEN RAISE EXCEPTION 'INTEGRIDADE: matrícula, aluno ou contexto académico alterado indevidamente.'; END IF;
 SELECT jsonb_build_object(
  'notas',(SELECT count(*) FROM public.notas WHERE matricula_id=v_m.id),
  'avaliacoes',(SELECT count(*) FROM public.notas_avaliacoes WHERE matricula_id=v_m.id),
  'pedidos_melhoria',(SELECT count(*) FROM public.melhoria_nota_pedidos WHERE matricula_id=v_m.id),
  'pautas_turma_origem',(SELECT count(*) FROM public.pautas_oficiais WHERE turma_id=v_origem.id),
  'pagamentos',(SELECT count(*) FROM public.pagamentos WHERE aluno_id=v_m.aluno_id AND escola_id=v_escola),
  'cobrancas',(SELECT count(*) FROM public.financeiro_cobrancas WHERE aluno_id=v_m.aluno_id AND escola_id=v_escola),
  'mensalidades',(SELECT count(*) FROM public.mensalidades WHERE matricula_id=v_m.id),
  'contratos',(SELECT count(*) FROM public.financeiro_contratos WHERE matricula_id=v_m.id),
  'lancamentos',(SELECT count(*) FROM public.financeiro_lancamentos WHERE matricula_id=v_m.id),
  'exames',(SELECT count(*) FROM public.exame_resultados WHERE matricula_id=v_m.id),
  'frequencia',(SELECT count(*) FROM public.frequencia_status_periodo WHERE matricula_id=v_m.id)
 ) INTO v_historico_apos;
 IF v_historico_apos IS DISTINCT FROM v_historico THEN
  RAISE EXCEPTION 'INTEGRIDADE: alteração inesperada nos vínculos académicos ou financeiros.';
 END IF;
 INSERT INTO public.audit_logs(escola_id,actor_id,action,entity,entity_id,portal,details,before,after)
 VALUES(v_escola,auth.uid(),'MATRICULA_CLASSE_RETIFICADA','matriculas',v_m.id::text,'secretaria',jsonb_build_object('motivo',v_motivo,'tipo','retificacao_classe','historico_preservado',v_historico,'matricula_id_preservado',v_m.id,'aluno_id_preservado',v_m.aluno_id,'sessao_preservada',v_m.session_id,'confirmacao_historico',p_confirmar_historico,'mensalidades_abertas',v_abertas,'mensalidades_reprecificadas',v_reprecificadas,'mensalidades_para_revisao',v_revisao_manual,'tabela_destino_id',v_tabela_destino,'propina_destino',v_valor_destino),jsonb_build_object('turma_id',v_origem.id,'classe_id',v_origem.classe_id),jsonb_build_object('turma_id',v_destino.id,'classe_id',v_destino.classe_id));
 RETURN v_m.id;
END;
$function$;

CREATE OR REPLACE FUNCTION internal.matricula_curricular_move_guard_v1()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE old_t public.turmas%ROWTYPE; new_t public.turmas%ROWTYPE; rev uuid; expected int; matched int; old_choices jsonb; new_choices jsonb;
BEGIN
 IF NOT internal.matricula_curricular_enabled_v1() OR
 (NEW.turma_id,NEW.escola_id,NEW.session_id) IS NOT DISTINCT FROM (OLD.turma_id,OLD.escola_id,OLD.session_id)
 OR NOT EXISTS(SELECT 1 FROM internal.matricula_curricular_opcoes o WHERE o.matricula_id=OLD.id)
 THEN RETURN NEW; END IF;
 IF (NOT internal.student_private_access_v1(OLD.escola_id) AND NOT klasse_private.class_organization_allowed(OLD.escola_id)) OR NEW.escola_id IS DISTINCT FROM OLD.escola_id
 OR NEW.session_id IS DISTINCT FROM OLD.session_id THEN
 RAISE EXCEPTION 'CURRICULAR_TRANSFER_REQUIRES_RECONCILIATION' USING ERRCODE='23514'; END IF;
 -- Canonical transfer locks both classes before enrollment. Direct DML cannot
 -- wait in reverse order; NOWAIT rejects the competing transaction.
 PERFORM 1 FROM public.turmas WHERE escola_id=OLD.escola_id AND id IN(OLD.turma_id,NEW.turma_id) ORDER BY id FOR UPDATE NOWAIT;
 IF NOT internal.student_private_access_v1(OLD.escola_id) THEN
   PERFORM klasse_private.class_organization_assert_scope(OLD.escola_id,OLD.turma_id,NEW.turma_id,OLD.session_id,OLD.aluno_id);
   -- A new role is not a raw-table write grant. Non-legacy actors must
   -- have the canonical transaction's exact private confirmation context.
   IF NOT EXISTS(SELECT 1 FROM klasse_private.class_organization_nonce_v1 n
     WHERE n.tx=txid_current() AND n.actor=auth.uid() AND n.school=OLD.escola_id
       AND n.source=OLD.turma_id AND n.target=NEW.turma_id AND n.kind IN ('individual','batch','class'))
   THEN RAISE EXCEPTION 'CURRICULAR_TRANSFER_REQUIRES_RECONCILIATION' USING ERRCODE='42501'; END IF;
 END IF;
 SELECT * INTO old_t FROM public.turmas WHERE id=OLD.turma_id AND escola_id=OLD.escola_id;
 SELECT * INTO new_t FROM public.turmas WHERE id=NEW.turma_id AND escola_id=OLD.escola_id;
 IF old_t.id IS NULL OR new_t.id IS NULL OR old_t.classe_id IS DISTINCT FROM new_t.classe_id OR old_t.curso_id IS DISTINCT FROM new_t.curso_id
 OR new_t.session_id IS DISTINCT FROM OLD.session_id OR new_t.ano_letivo_id IS DISTINCT FROM OLD.session_id
 OR new_t.status_validacao IS DISTINCT FROM 'ativo' OR new_t.status_fecho IS DISTINCT FROM 'ABERTO'
 THEN RAISE EXCEPTION 'CURRICULAR_TRANSFER_REQUIRES_RECONCILIATION' USING ERRCODE='23514'; END IF;
 IF EXISTS(SELECT 1 FROM public.pauta_conclusoes p JOIN public.turma_disciplinas td ON td.id=p.turma_disciplina_id AND td.escola_id=p.escola_id
 JOIN public.periodos_letivos pl ON pl.id=p.periodo_letivo_id AND pl.escola_id=p.escola_id
 WHERE p.escola_id=OLD.escola_id AND td.turma_id IN(OLD.turma_id,NEW.turma_id) AND pl.ano_letivo_id=OLD.session_id)
 OR EXISTS(SELECT 1 FROM public.pautas_oficiais p JOIN public.periodos_letivos pl ON pl.id=p.periodo_letivo_id AND pl.escola_id=p.escola_id
 WHERE p.escola_id=OLD.escola_id AND p.turma_id IN(OLD.turma_id,NEW.turma_id) AND pl.ano_letivo_id=OLD.session_id AND p.status IN ('PROCESSING','SUCCESS'))
 THEN RAISE EXCEPTION 'CURRICULAR_PUBLICATION_EXISTS' USING ERRCODE='23514'; END IF;
 -- Fail closed on any old selection drift.
 PERFORM internal.matricula_curricular_eligible_v1(OLD.escola_id,OLD.id,o.turma_disciplina_id)
 FROM internal.matricula_curricular_opcoes o WHERE o.matricula_id=OLD.id;
 SELECT count(*),jsonb_agg(jsonb_build_object('offering_id',o.turma_disciplina_id,'selected',o.selected,'revision',o.revision))
 INTO expected,old_choices FROM internal.matricula_curricular_opcoes o WHERE o.matricula_id=OLD.id;
 PERFORM 1 FROM public.turma_disciplinas td JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=td.escola_id
 JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=cm.escola_id
 WHERE td.escola_id=OLD.escola_id AND td.turma_id=NEW.turma_id ORDER BY td.id FOR SHARE OF td,cm,cc;
 SELECT count(*) INTO matched FROM public.turma_disciplinas td
 JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=td.escola_id
 JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=cm.escola_id
 JOIN internal.matricula_curricular_opcoes o ON o.matricula_id=OLD.id AND o.curso_matriz_id=cm.id
 WHERE td.escola_id=OLD.escola_id AND td.turma_id=NEW.turma_id AND cm.obrigatoria=false AND cm.grupo_opcao_turma IS NULL AND cm.ativo
 AND cc.status='published' AND cc.ano_letivo_id=OLD.session_id AND cm.classe_id=new_t.classe_id AND cm.curso_id=new_t.curso_id;
 IF matched<>expected OR expected<>(SELECT count(*) FROM public.turma_disciplinas td JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=td.escola_id WHERE td.escola_id=OLD.escola_id AND td.turma_id=NEW.turma_id AND cm.obrigatoria=false AND cm.grupo_opcao_turma IS NULL)
 OR EXISTS(SELECT 1 FROM internal.matricula_curricular_opcoes o WHERE o.matricula_id=OLD.id AND 1<>(SELECT count(*) FROM public.turma_disciplinas td WHERE td.escola_id=OLD.escola_id AND td.turma_id=NEW.turma_id AND td.curso_matriz_id=o.curso_matriz_id))
 THEN RAISE EXCEPTION 'CURRICULAR_TRANSFER_REQUIRES_RECONCILIATION' USING ERRCODE='23514'; END IF;
 rev:=gen_random_uuid();
 UPDATE internal.matricula_curricular_opcoes o SET turma_disciplina_id=td.id,turma_id=NEW.turma_id,revision=rev
 FROM public.turma_disciplinas td WHERE o.matricula_id=OLD.id AND td.escola_id=OLD.escola_id AND td.turma_id=NEW.turma_id AND td.curso_matriz_id=o.curso_matriz_id;
 SELECT jsonb_agg(jsonb_build_object('offering_id',o.turma_disciplina_id,'selected',o.selected,'revision',o.revision)) INTO new_choices
 FROM internal.matricula_curricular_opcoes o WHERE o.matricula_id=OLD.id;
 INSERT INTO public.audit_logs(escola_id,user_id,actor_id,portal,acao,tabela,registro_id,action,entity,entity_id,before,after)
 VALUES(OLD.escola_id,auth.uid(),auth.uid(),'secretaria','MATRICULA_CURRICULAR_TRANSFER','matriculas',OLD.id::text,'MATRICULA_CURRICULAR_TRANSFER','matriculas',OLD.id::text,old_choices,new_choices);
 RETURN NEW;
END $function$;

CREATE OR REPLACE FUNCTION public.klasse_guard_matricula_turma_context_v1()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE v_turma record; v_ano record; v_ids uuid[]; v_validate boolean;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.alunos a
                 WHERE a.id=NEW.aluno_id AND a.escola_id=NEW.escola_id) THEN
    RAISE EXCEPTION 'ENROLLMENT_STUDENT_TENANT_MISMATCH'
      USING ERRCODE='23514';
  END IF;

  IF NEW.turma_id IS NULL THEN
    IF NEW.status IN ('ativo','ativa','active','concluido','transferido') THEN
      RAISE EXCEPTION 'ENROLLMENT_CLASS_REQUIRED: active/closed enrollment requires a class'
        USING ERRCODE='23514';
    END IF;
    IF NEW.session_id IS NOT NULL THEN
      SELECT id,ano,escola_id INTO v_ano FROM public.anos_letivos WHERE id=NEW.session_id;
      IF NOT FOUND OR v_ano.escola_id IS DISTINCT FROM NEW.escola_id
         OR (NEW.ano_letivo IS NOT NULL AND NEW.ano_letivo<>v_ano.ano) THEN
        RAISE EXCEPTION 'ENROLLMENT_YEAR_TENANT_MISMATCH'
          USING ERRCODE='23514';
      END IF;
      NEW.ano_letivo:=v_ano.ano;
    END IF;
    RETURN NEW;
  END IF;

  SELECT t.id,t.escola_id,t.curso_id,t.classe_id,t.ano_letivo,t.session_id,
         c.escola_id AS classe_escola_id,c.curso_id AS classe_curso_id,
         al.id AS ano_id,al.escola_id AS ano_escola_id,al.ano AS ano_numero
  INTO v_turma
  FROM public.turmas t
  LEFT JOIN public.classes c ON c.id=t.classe_id
  LEFT JOIN public.anos_letivos al ON al.id=t.session_id
  WHERE t.id=NEW.turma_id;

  IF NOT FOUND OR v_turma.escola_id IS DISTINCT FROM NEW.escola_id
     OR v_turma.classe_id IS NULL OR v_turma.curso_id IS NULL
     OR v_turma.classe_escola_id IS DISTINCT FROM NEW.escola_id
     OR v_turma.classe_curso_id IS DISTINCT FROM v_turma.curso_id THEN
    RAISE EXCEPTION 'ENROLLMENT_TURMA_CLASS_COURSE_MISMATCH'
      USING ERRCODE='23514';
  END IF;

  IF v_turma.ano_id IS NULL OR v_turma.ano_escola_id IS DISTINCT FROM NEW.escola_id
     OR v_turma.ano_letivo IS DISTINCT FROM v_turma.ano_numero THEN
    RAISE EXCEPTION 'ENROLLMENT_TURMA_YEAR_MISMATCH'
      USING ERRCODE='23514';
  END IF;

  IF NEW.session_id IS NOT NULL AND NEW.session_id IS DISTINCT FROM v_turma.session_id THEN
    RAISE EXCEPTION 'ENROLLMENT_SESSION_MISMATCH'
      USING ERRCODE='23514';
  END IF;
  IF NEW.ano_letivo IS NOT NULL AND NEW.ano_letivo IS DISTINCT FROM v_turma.ano_letivo THEN
    RAISE EXCEPTION 'ENROLLMENT_ACADEMIC_YEAR_MISMATCH'
      USING ERRCODE='23514';
  END IF;

  -- Reuse the canonical enrollment guard. A new enrollment or destination
  -- must have the cohort's complete effective offerings, under the same class
  -- row lock as publication. Do not re-evaluate historical status-only writes.
  IF TG_OP='INSERT' THEN
    v_validate:=true;
  ELSE
    v_validate:=(NEW.turma_id,NEW.session_id,NEW.escola_id,NEW.aluno_id)
      IS DISTINCT FROM (OLD.turma_id,OLD.session_id,OLD.escola_id,OLD.aluno_id)
      OR (NEW.status IN ('ativo','ativa','active','matriculado')
        AND coalesce(OLD.status,'') NOT IN ('ativo','ativa','active','matriculado'));
  END IF;
  IF v_validate THEN
    PERFORM 1 FROM public.turmas t WHERE t.id=NEW.turma_id AND t.escola_id=NEW.escola_id FOR SHARE NOWAIT;
    IF NOT FOUND THEN RAISE EXCEPTION 'ENROLLMENT_TURMA_CONTEXT_MISMATCH' USING ERRCODE='23514'; END IF;
    IF EXISTS(SELECT 1 FROM public.turmas t WHERE t.id=NEW.turma_id AND t.escola_id=NEW.escola_id AND t.status_validacao='arquivado')
    THEN RAISE EXCEPTION 'TURMA_ARQUIVADA' USING ERRCODE='23514'; END IF;
    IF EXISTS(SELECT 1 FROM public.turmas t WHERE t.id=NEW.turma_id AND t.escola_id=NEW.escola_id
      AND t.opcoes_curriculares_turma<>'{}'::jsonb)
      OR EXISTS(SELECT 1 FROM public.curso_matriz cm JOIN public.curso_curriculos cc
        ON cc.id=cm.curso_curriculo_id AND cc.escola_id=cm.escola_id
        AND cc.curso_id=v_turma.curso_id AND cc.ano_letivo_id=v_turma.session_id AND cc.status='published'
        AND (cc.classe_id IS NULL OR cc.classe_id=v_turma.classe_id)
        WHERE cm.escola_id=NEW.escola_id AND cm.curso_id=v_turma.curso_id AND cm.classe_id=v_turma.classe_id
          AND cm.ativo AND cm.grupo_opcao_turma IS NOT NULL) THEN
      v_ids:=internal.curricular_cohort_matrix_ids_v1(NEW.escola_id,NEW.turma_id,NULL);
      IF EXISTS(SELECT 1 FROM public.curso_matriz cm WHERE cm.id=ANY(v_ids) AND cm.escola_id=NEW.escola_id
        AND cm.grupo_opcao_turma IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.turma_disciplinas td
          WHERE td.escola_id=NEW.escola_id AND td.turma_id=NEW.turma_id AND td.curso_matriz_id=cm.id))
      OR EXISTS(SELECT 1 FROM public.turma_disciplinas td JOIN public.curso_matriz cm
          ON cm.id=td.curso_matriz_id AND cm.escola_id=td.escola_id
          WHERE td.escola_id=NEW.escola_id AND td.turma_id=NEW.turma_id
            AND cm.grupo_opcao_turma IS NOT NULL AND NOT cm.id=ANY(v_ids))
      THEN RAISE EXCEPTION 'ENROLLMENT_CURRICULAR_COHORT_OFFER_INCOMPLETE' USING ERRCODE='23514'; END IF;
    END IF;
  END IF;

  -- A turma is the SSOT; never accept a client-supplied year over it.
  NEW.session_id:=v_turma.session_id;
  NEW.ano_letivo:=v_turma.ano_letivo;
  RETURN NEW;
END;
$function$;

-- Guard the archive transition for all writers. The underlying tuple lock
-- conflicts with the canonical matriculation FOR SHARE NOWAIT fence.
CREATE FUNCTION klasse_private.guard_class_archive_v1()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
BEGIN
 IF NEW.status_validacao='arquivado' AND OLD.status_validacao IS DISTINCT FROM NEW.status_validacao
 AND EXISTS(SELECT 1 FROM public.matriculas m WHERE m.escola_id=OLD.escola_id AND m.turma_id=OLD.id)
 THEN RAISE EXCEPTION USING ERRCODE='23514', MESSAGE='A turma tem matrículas vinculadas; regularize antes de desactivar.'; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION klasse_private.guard_class_archive_v1() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER trg_class_archive_guard_v1 BEFORE UPDATE OF status_validacao ON public.turmas
 FOR EACH ROW EXECUTE FUNCTION klasse_private.guard_class_archive_v1();

CREATE FUNCTION public.klasse_archive_class_v1(p_school uuid,p_turma uuid,p_reason text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE t public.turmas%ROWTYPE; a jsonb; v_dp boolean;
BEGIN
 a:=public.klasse_institutional_membership_authority(p_school);
 v_dp:=coalesce(a->>'membership_role'='diretor_pedagogico',false);
 IF p_school IS DISTINCT FROM public.current_tenant_escola_id() OR NOT coalesce(public.klasse_auth_session_live(),false)
 OR NOT (CASE WHEN v_dp THEN klasse_private.class_organization_allowed(p_school)
    ELSE coalesce(a->>'membership_role' IN ('admin','admin_escola','staff_admin','admin_financeiro','admin_secretaria','admin_secretario','secretaria','secretaria_financeiro'),false)
      OR coalesce(a->>'membership_role'='diretor' AND a->'capabilities' ? 'classes.edit',false)
    END)
 THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='Sem permissão para desactivar turma.'; END IF;
 IF length(coalesce(btrim(p_reason),'')) NOT BETWEEN 10 AND 300 THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='Informe um motivo de 10 a 300 caracteres.'; END IF;
 SELECT * INTO t FROM public.turmas WHERE id=p_turma AND escola_id=p_school FOR UPDATE;
 IF NOT FOUND OR NOT coalesce(cc_security.allowed_turma(p_school,t.id,t.ano_letivo),false)
 THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='Turma indisponível.'; END IF;
 IF v_dp THEN PERFORM klasse_private.class_organization_assert_scope(p_school,t.id,NULL,t.session_id,NULL); END IF;
 IF t.status_validacao='arquivado' THEN RETURN jsonb_build_object('archived',true,'already_archived',true); END IF;
 IF t.status_validacao NOT IN ('ativo','rascunho') THEN RAISE EXCEPTION USING ERRCODE='23514', MESSAGE='Estado da turma não permite desactivação.'; END IF;
 IF EXISTS(SELECT 1 FROM public.matriculas m WHERE m.escola_id=p_school AND m.turma_id=t.id)
 THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='Esta turma tem matrículas vinculadas. Transfira ou regularize antes de desactivar.'; END IF;
 UPDATE public.turmas SET status_validacao='arquivado' WHERE id=t.id AND escola_id=p_school;
 INSERT INTO public.audit_logs(escola_id,actor_id,action,entity,entity_id,portal,details,before,after)
 VALUES(p_school,auth.uid(),'TURMA_ARQUIVADA','turmas',t.id::text,CASE WHEN v_dp THEN 'pedagogico' ELSE 'secretaria' END,
 jsonb_build_object('motivo',btrim(p_reason)),jsonb_build_object('status_validacao',t.status_validacao),jsonb_build_object('status_validacao','arquivado'));
 RETURN jsonb_build_object('archived',true,'already_archived',false);
END $$;
REVOKE ALL ON FUNCTION public.klasse_archive_class_v1(uuid,uuid,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.klasse_archive_class_v1(uuid,uuid,text) TO authenticated;

-- Private, minimal context for student dossier/class detail. No finance
-- fields or raw-table permission is released. Same scope is rechecked by
-- the existing writers after locking. The UI is never a write authority.
CREATE FUNCTION public.klasse_class_organization_preview_v1(p_school uuid,p_year uuid,p_student uuid,p_source uuid,p_target uuid,p_kind text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO '' AS $$
DECLARE y public.anos_letivos%ROWTYPE; src public.turmas%ROWTYPE; dst public.turmas%ROWTYPE; m public.matriculas%ROWTYPE;
 v_items jsonb; v_revision text; v_n integer; v_count integer; v_occupied integer; v_evidence boolean:=false; v_blockers text[]:='{}'; v_year uuid:=p_year;
BEGIN
 IF NOT klasse_private.class_organization_allowed(p_school) THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='Operação académica indisponível.'; END IF;
 IF p_kind IS NULL OR p_kind NOT IN ('individual','class','batch') OR (p_student IS NULL)=(p_source IS NULL)
    OR (p_kind='batch') IS DISTINCT FROM (p_source IS NOT NULL)
 THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='Contexto inválido.'; END IF;
 IF v_year IS NULL THEN
   SELECT count(*),min(id::text)::uuid INTO v_n,v_year FROM public.anos_letivos WHERE escola_id=p_school AND ativo AND arquivado_em IS NULL;
   IF v_n<>1 THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='Confirme o ano lectivo activo.'; END IF;
 END IF;
 SELECT * INTO y FROM public.anos_letivos WHERE id=v_year AND escola_id=p_school AND ativo AND arquivado_em IS NULL;
 IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='Seleccione o ano lectivo activo para alterar a matrícula.'; END IF;
 IF p_student IS NOT NULL THEN
   IF NOT coalesce(cc_security.allowed_aluno(p_school,p_student),false) THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='Aluno indisponível.'; END IF;
   SELECT count(*) INTO v_n FROM public.matriculas WHERE escola_id=p_school AND aluno_id=p_student AND session_id=y.id AND ativo AND status='ativo';
   IF v_n<>1 THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='O aluno não tem uma única matrícula activa neste ano lectivo.'; END IF;
   SELECT * INTO m FROM public.matriculas WHERE escola_id=p_school AND aluno_id=p_student AND session_id=y.id AND ativo AND status='ativo';
 END IF;
 SELECT * INTO src FROM public.turmas WHERE id=coalesce(p_source,m.turma_id) AND escola_id=p_school AND session_id=y.id;
 IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='Turma indisponível.'; END IF;
 PERFORM klasse_private.class_organization_assert_scope(p_school,src.id,p_target,y.id,p_student);
 IF src.status_validacao IS DISTINCT FROM 'ativo' OR src.status_fecho IS DISTINCT FROM 'ABERTO'
 THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='A turma de origem deve estar activa e aberta.'; END IF;
 SELECT count(*) INTO v_count FROM public.matriculas e WHERE e.escola_id=p_school AND e.turma_id=src.id AND e.session_id=y.id AND e.ativo AND e.status='ativo';
 IF p_kind='batch' AND EXISTS(SELECT 1 FROM public.matriculas e WHERE e.escola_id=p_school AND e.turma_id=src.id AND e.session_id=y.id AND e.ativo AND e.status='ativo' AND NOT coalesce(cc_security.allowed_aluno(p_school,e.aluno_id),false))
 THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='Turma fora do âmbito de operação.'; END IF;
 SELECT count(*),coalesce(jsonb_agg(jsonb_build_object('id',t.id,'nome',t.nome,'turma_codigo',t.turma_codigo,
   'curso_id',t.curso_id,'classe_id',t.classe_id,'classe_nome',c.nome,'turno',t.turno,'ano_letivo',t.ano_letivo) ORDER BY t.nome,t.id),'[]'::jsonb)
 INTO v_n,v_items
 FROM (SELECT * FROM public.turmas t WHERE t.escola_id=p_school AND t.session_id=y.id AND t.ano_letivo_id=y.id
   AND t.curso_id=src.curso_id AND t.status_validacao='ativo' AND t.status_fecho='ABERTO'
   AND (t.id=src.id OR (CASE WHEN p_kind='class' THEN t.classe_id IS DISTINCT FROM src.classe_id ELSE t.classe_id=src.classe_id END))
   AND cc_security.allowed_turma(p_school,t.id,t.ano_letivo) ORDER BY t.nome,t.id LIMIT 201) t
 LEFT JOIN public.classes c ON c.id=t.classe_id AND c.escola_id=p_school;
 IF v_n>200 THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='Há demasiadas turmas para esta operação. Refine a organização da oferta.'; END IF;
 SELECT md5(coalesce(string_agg(e.id::text||':'||coalesce(extract(epoch FROM e.updated_at)::text,''),',' ORDER BY e.id),'')||':'||src.id::text||':'||coalesce(p_target::text,'')||':'||y.id::text||':'||p_kind)
 INTO v_revision FROM public.matriculas e WHERE e.escola_id=p_school AND e.turma_id=src.id AND e.session_id=y.id AND e.ativo AND e.status='ativo' AND (p_kind='batch' OR e.id=m.id);
 IF p_target IS NULL THEN
   RETURN jsonb_build_object('ok',true,'items',v_items,'turma_atual_id',src.id,'matricula_id',m.id,'ano_letivo_id',y.id,'ano_letivo',y.ano,'total',v_count);
 END IF;
 SELECT * INTO dst FROM public.turmas WHERE id=p_target AND escola_id=p_school AND session_id=y.id AND ano_letivo_id=y.id;
 IF NOT FOUND OR dst.id=src.id OR dst.status_validacao IS DISTINCT FROM 'ativo' OR dst.status_fecho IS DISTINCT FROM 'ABERTO'
 OR dst.curso_id IS DISTINCT FROM src.curso_id OR (CASE WHEN p_kind='class' THEN dst.classe_id IS NOT DISTINCT FROM src.classe_id ELSE dst.classe_id IS DISTINCT FROM src.classe_id END)
 THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='Destino incompatível.'; END IF;
 SELECT count(*) INTO v_occupied FROM public.matriculas e WHERE e.escola_id=p_school AND e.session_id=y.id AND e.turma_id=dst.id AND e.ativo AND e.status='ativo';
 IF p_kind='batch' THEN
   IF v_count>200 THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='Turma acima do limite seguro para a transferência em lote.'; END IF;
   SELECT EXISTS(SELECT 1 FROM public.matriculas e WHERE e.escola_id=p_school AND e.session_id=y.id AND e.turma_id=src.id AND e.ativo AND e.status='ativo'
     AND coalesce((public.turma_transfer_academic_evidence_v1(e.id)->>'has_evidence')::boolean,true)) INTO v_evidence;
 ELSE v_evidence:=coalesce((public.turma_transfer_academic_evidence_v1(m.id)->>'has_evidence')::boolean,true);
 END IF;
 IF v_evidence THEN v_blockers:=array_append(v_blockers,'Há notas, exames, frequência ou pautas a conciliar antes da alteração.'); END IF;
 IF p_kind='batch' AND v_count=0 THEN v_blockers:=array_append(v_blockers,'Não há matrículas activas a transferir.'); END IF;
 IF dst.capacidade_maxima IS NULL OR dst.capacidade_maxima<=0 OR v_occupied+(CASE WHEN p_kind='batch' THEN v_count ELSE 1 END)>dst.capacidade_maxima
 THEN v_blockers:=array_append(v_blockers,'A turma de destino não tem vagas suficientes.'); END IF;
 RETURN jsonb_build_object('ok',true,'allow',cardinality(v_blockers)=0,'blockers',to_jsonb(v_blockers),
   'requer_conciliacao_academica',v_evidence,'lotada',coalesce(dst.capacidade_maxima,0)<v_occupied+(CASE WHEN p_kind='batch' THEN v_count ELSE 1 END),
   'vagas_restantes',greatest(0,coalesce(dst.capacidade_maxima,0)-v_occupied),'mudanca_turno',src.turno IS DISTINCT FROM dst.turno,
   'requer_confirmacao_historico',p_kind='class','avisos',CASE WHEN p_kind='class' THEN jsonb_build_array('A correcção preserva os registos anteriores; a sincronização de propinas segue as regras existentes.') ELSE '[]'::jsonb END,
   'revision',v_revision,'total',CASE WHEN p_kind='batch' THEN v_count ELSE 1 END,'matricula_id',m.id,'turma_atual_id',src.id,'ano_letivo_id',y.id,'ano_letivo',y.ano);
END $$;
REVOKE ALL ON FUNCTION public.klasse_class_organization_preview_v1(uuid,uuid,uuid,uuid,uuid,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.klasse_class_organization_preview_v1(uuid,uuid,uuid,uuid,uuid,text) TO authenticated;

-- One execution entrypoint for the confirmed preview. Locks before re-reading
-- revision; the legacy canonical writer performs the actual mutations.
CREATE FUNCTION public.klasse_class_organization_apply_v1(p_school uuid,p_year uuid,p_student uuid,p_source uuid,p_target uuid,p_kind text,p_revision text,p_reason text,p_confirm boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE plan jsonb; n integer; ret uuid; expected uuid; result jsonb;
BEGIN
 IF p_kind IS NULL OR p_kind NOT IN ('individual','class','batch') OR p_target IS NULL OR p_target=p_source
 OR p_revision IS NULL OR p_revision !~ '^[0-9a-f]{32}$' OR length(coalesce(btrim(p_reason),'')) NOT BETWEEN 10 AND 300
 OR (p_kind='class' AND p_confirm IS DISTINCT FROM true)
 THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='Confirme a operação e indique o motivo.'; END IF;
 PERFORM klasse_private.class_organization_assert_scope(p_school,p_source,p_target,p_year,p_student);
 PERFORM 1 FROM public.turmas WHERE escola_id=p_school AND id IN(p_source,p_target) ORDER BY id FOR UPDATE;
 GET DIAGNOSTICS n=ROW_COUNT;
 IF n<>2 THEN RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='Turmas indisponíveis.'; END IF;
 PERFORM 1 FROM public.matriculas e WHERE e.escola_id=p_school AND e.session_id=p_year AND e.turma_id=p_source AND e.ativo AND e.status='ativo'
  AND (p_kind='batch' OR e.aluno_id=p_student) ORDER BY e.id FOR UPDATE;
 plan:=public.klasse_class_organization_preview_v1(p_school,p_year,p_student,CASE WHEN p_kind='batch' THEN p_source ELSE NULL END,p_target,p_kind);
 IF plan->>'turma_atual_id' IS DISTINCT FROM p_source::text OR plan->>'revision' IS DISTINCT FROM p_revision
 THEN RAISE EXCEPTION USING ERRCODE='PT409',MESSAGE='A turma ou matrícula mudou. Reveja a transferência.'; END IF;
 IF plan->>'allow' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='A operação não é elegível. Reveja a prévia.'; END IF;
 INSERT INTO klasse_private.class_organization_nonce_v1(tx,actor,school,source,target,kind)
 VALUES(txid_current(),auth.uid(),p_school,p_source,p_target,p_kind);
 IF p_kind='batch' THEN
   result:=public.transferir_turma_em_lote(p_source,p_target,p_year,p_reason);
 ELSE
   expected:=(plan->>'matricula_id')::uuid;
   IF p_kind='class' THEN ret:=public.retificar_classe_matricula(expected,p_target,p_reason,p_confirm);
   ELSE ret:=public.transferir_aluno_turma(expected,p_target,p_reason); END IF;
   IF ret IS DISTINCT FROM expected THEN RAISE EXCEPTION 'CLASS_ORGANIZATION_INVALID_WRITE_RESULT'; END IF;
   result:=jsonb_build_object('matricula_id',ret,'transferred',1,'target_turma_id',p_target);
 END IF;
 DELETE FROM klasse_private.class_organization_nonce_v1 WHERE tx=txid_current() AND actor=auth.uid();
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.klasse_class_organization_apply_v1(uuid,uuid,uuid,uuid,uuid,text,text,text,boolean) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.klasse_class_organization_apply_v1(uuid,uuid,uuid,uuid,uuid,text,text,text,boolean) TO authenticated;
-- Additive class generation: preserve installed assessment writer in both environments.
DO $generation$
DECLARE v_sql text:=pg_get_functiondef('public.gerar_turmas_from_curriculo(uuid,uuid,integer,jsonb,text)'::regprocedure); v_hash text;
BEGIN
 v_hash:=md5(v_sql);
 IF v_hash NOT IN ('1acdf45d0677252bc8461ccf1e979703','be8216a9b789be915ac54d301fba9ad6') THEN RAISE EXCEPTION 'CLASS_GENERATION_BASELINE_CHANGED'; END IF;
 IF position($before$        v_identity_code := v_course_code || '-' || v_identity_class_token || '-' || upper(v_turno) || '-' || v_turma_letter;$before$ IN v_sql)=0 OR position($before$        ELSE
          IF v_dp AND EXISTS(SELECT 1 FROM public.turmas t WHERE t.escola_id=p_escola_id AND t.curso_id=p_curso_id$before$ IN v_sql)=0 THEN RAISE EXCEPTION 'CLASS_GENERATION_ANCHOR_MISSING'; END IF;
 v_sql:=replace(v_sql,$before$        v_identity_code := v_course_code || '-' || v_identity_class_token || '-' || upper(v_turno) || '-' || v_turma_letter;$before$,$after$        -- Explicit additive generation for the academic portal. Legacy desired-total semantics remain intact.
        IF v_dp AND p_generation_params->>'appendNew'='true' THEN
          SELECT candidate.letter INTO v_turma_letter
          FROM unnest(letters) WITH ORDINALITY AS candidate(letter,position)
          WHERE NOT EXISTS (
            SELECT 1 FROM public.turmas t
            WHERE t.escola_id=p_escola_id AND t.ano_letivo=p_ano_letivo
            AND (
              (t.curso_id=p_curso_id AND t.classe_id=(v_turma_data->>'classeId')::uuid
                AND t.session_id=v_ano_letivo_id AND t.turno=v_turno AND upper(t.letra)=candidate.letter)
              OR t.turma_codigo=v_course_code||'-'||v_identity_class_token||'-'||upper(v_turno)||'-'||candidate.letter
              OR t.turma_code=v_course_code||'-'||v_identity_class_token||'-'||upper(v_turno)||'-'||candidate.letter
              OR (t.curso_id=p_curso_id AND t.classe_id=(v_turma_data->>'classeId')::uuid AND t.turno=v_turno
                AND t.nome=v_course_code||'-'||v_class_number||'-'||upper(v_turno)||'-'||candidate.letter)
            )
          ) ORDER BY candidate.position LIMIT 1;
          IF v_turma_letter IS NULL THEN RAISE EXCEPTION 'Não há letras disponíveis nesta classe e turno.' USING ERRCODE='PT409'; END IF;
          v_turma_nome_final := v_course_code || '-' || v_class_number || '-' || upper(v_turno) || '-' || v_turma_letter;
        END IF;
        v_identity_code := v_course_code || '-' || v_identity_class_token || '-' || upper(v_turno) || '-' || v_turma_letter;$after$);
 v_sql:=replace(v_sql,$before$        ELSE
          IF v_dp AND EXISTS(SELECT 1 FROM public.turmas t WHERE t.escola_id=p_escola_id AND t.curso_id=p_curso_id$before$,$after$        ELSE
          IF v_dp AND p_generation_params->>'appendNew'='true' THEN RAISE EXCEPTION 'A turma mudou durante a criação. Actualize e tente novamente.' USING ERRCODE='PT409'; END IF;
          IF v_dp AND EXISTS(SELECT 1 FROM public.turmas t WHERE t.escola_id=p_escola_id AND t.curso_id=p_curso_id$after$);
 EXECUTE v_sql;
END $generation$;
COMMIT;
