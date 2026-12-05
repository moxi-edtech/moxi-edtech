-- CANDIDATE ONLY. After raa_professional_model_execution_v1.
-- Exact existing writer from 20271204033000, with typed stage branch.
-- No new RPC or historical migration change; existing activation gates remain.
BEGIN;
CREATE OR REPLACE FUNCTION public.lancar_notas_batch(p_escola_id uuid, p_turma_id uuid, p_disciplina_id uuid, p_turma_disciplina_id uuid, p_trimestre integer, p_tipo_avaliacao text, p_notas jsonb, p_is_isento boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'auth'
AS $function$
DECLARE
  v_actor_id uuid := public.safe_auth_uid();
  v_claims jsonb := '{}'::jsonb;
  v_is_service_role boolean := false;
  v_is_staff boolean := false;
  v_can_write_pending boolean := false;
  v_professor_id uuid;
  v_turma record;
  v_turma_disciplina record;
  v_assessment_type text;
  v_stage_snapshot jsonb;
  v_disciplina_matriz_id uuid;
  v_ano_ativo boolean := false;
  v_hist_mat uuid;
  v_periodo_letivo_id uuid;
  v_regime jsonb;
  v_escala text;
  v_nota_max numeric(6,2);
  v_avaliacao_id uuid;
  v_matricula_id uuid;
  v_aluno_id uuid;
  v_valor numeric;
  v_rows_to_upsert jsonb[] := '{}';
  nota_record jsonb;
  v_inserted_count bigint := 0;
  v_updated_count bigint := 0;
  v_portal text := 'professor';
  v_guarded boolean := false;
  v_versions jsonb := '{}'::jsonb;
BEGIN
  BEGIN
    v_claims := COALESCE(NULLIF(current_setting('request.jwt.claims', true), '')::jsonb, '{}'::jsonb);
  EXCEPTION WHEN OTHERS THEN
    v_claims := '{}'::jsonb;
  END;

  v_is_service_role :=
    COALESCE(NULLIF(current_setting('request.jwt.claim.role', true), ''), '') = 'service_role'
    OR COALESCE(v_claims->>'role', '') = 'service_role';

  IF p_notas IS NULL OR jsonb_typeof(p_notas) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'DATA: O lote de notas deve ser um array.';
  END IF;

  IF jsonb_array_length(p_notas) < 1 OR jsonb_array_length(p_notas) > 50 THEN
    RAISE EXCEPTION 'DATA: O lote de notas deve conter entre 1 e 50 alunos.';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM (
      SELECT item->>'aluno_id' AS aluno_id
      FROM jsonb_array_elements(p_notas) AS item
      GROUP BY item->>'aluno_id'
      HAVING count(*) > 1
    ) duplicated
  ) THEN
    RAISE EXCEPTION 'DATA: O lote contém aluno_id duplicado.';
  END IF;

  SELECT COALESCE(bool_or(value ? 'expected'), false) INTO v_guarded FROM jsonb_array_elements(p_notas);

  IF p_trimestre NOT BETWEEN 1 AND 3 THEN
    RAISE EXCEPTION 'DATA: Trimestre inválido.';
  END IF;

  IF NULLIF(btrim(COALESCE(p_tipo_avaliacao, '')), '') IS NULL
     OR length(btrim(p_tipo_avaliacao)) > 40 THEN
    RAISE EXCEPTION 'DATA: Tipo de avaliação inválido.';
  END IF;

  IF NOT v_is_service_role THEN
    IF v_actor_id IS NULL THEN
      RAISE EXCEPTION 'AUTH: Utilizador não autenticado.';
    END IF;

    IF public.current_tenant_escola_id() IS DISTINCT FROM p_escola_id THEN
      RAISE EXCEPTION 'AUTH: Escola fora do tenant ativo.';
    END IF;

    v_is_staff := public.user_has_role_in_school(
      p_escola_id,
      ARRAY[
        'secretaria',
        'secretaria_financeiro',
        'admin_financeiro',
        'admin_secretaria',
        'admin_secretario',
        'admin',
        'admin_escola',
        'staff_admin',
        'diretor'
      ]
    );

    -- The existing staff set includes financial roles. Those roles must
    -- NOT gain new powers over a pending academic record.
    -- user_has_role_in_school expands 'secretaria' to financial roles.
    -- For an exceptional pending-grade write we intentionally use exact roles.
    v_can_write_pending := EXISTS (
      SELECT 1 FROM public.escola_users eu
      WHERE eu.escola_id = p_escola_id AND eu.user_id = v_actor_id
        AND eu.papel IN ('secretaria','admin_secretaria','admin_secretario','admin_financeiro','admin','admin_escola','staff_admin','diretor')
    );

    IF NOT v_is_staff THEN
      SELECT p.id
      INTO v_professor_id
      FROM public.professores p
      WHERE p.profile_id = v_actor_id
        AND p.escola_id = p_escola_id
      LIMIT 1;

      IF v_professor_id IS NULL THEN
        RAISE EXCEPTION 'AUTH: Professor não encontrado para este utilizador.';
      END IF;
    ELSE
      v_portal := 'secretaria';
    END IF;
  ELSE
    v_portal := 'service_role';
  END IF;

  SELECT
    t.id,
    t.escola_id,
    t.session_id,
    t.ano_letivo,
    t.status_fecho
  INTO v_turma
  FROM public.turmas t
  WHERE t.id = p_turma_id
    AND t.escola_id = p_escola_id;

  IF v_turma.id IS NULL THEN
    RAISE EXCEPTION 'DATA: Turma não encontrada.';
  END IF;

  IF v_turma.session_id IS NULL THEN
    RAISE EXCEPTION 'DATA: Turma sem vínculo ao ano letivo canónico.';
  END IF;

  SELECT COALESCE(al.ativo, false)
  INTO v_ano_ativo
  FROM public.anos_letivos al
  WHERE al.id = v_turma.session_id
    AND al.escola_id = p_escola_id
    AND al.ano = v_turma.ano_letivo;

  IF NOT COALESCE(v_ano_ativo, false) THEN
    IF jsonb_array_length(p_notas) <> 1 OR v_is_service_role THEN
      RAISE EXCEPTION 'ACADEMIC_YEAR_READ_ONLY: só correção histórica individual autorizada'
        USING ERRCODE='42501';
    END IF;
    SELECT m.id INTO v_hist_mat
    FROM public.matriculas m
    WHERE m.escola_id=p_escola_id AND m.turma_id=p_turma_id
      AND m.session_id=v_turma.session_id
      AND m.aluno_id=(p_notas->0->>'aluno_id')::uuid
      AND public.can_write_historical_grade(p_escola_id,m.id,v_actor_id)
    LIMIT 1;
    IF v_hist_mat IS NULL THEN
      RAISE EXCEPTION 'ACADEMIC_YEAR_READ_ONLY: autorização histórica individual inexistente'
        USING ERRCODE='42501';
    END IF;
  END IF;

  SELECT
    td.id,
    td.professor_id,
    td.curso_matriz_id,
    td.periodos_ativos
  INTO v_turma_disciplina
  FROM public.turma_disciplinas td
  WHERE td.id = p_turma_disciplina_id
    AND td.escola_id = p_escola_id
    AND td.turma_id = p_turma_id;

  IF v_turma_disciplina.id IS NULL THEN
    RAISE EXCEPTION 'DATA: Disciplina não atribuída a esta turma.';
  END IF;
  IF COALESCE(cardinality(v_turma_disciplina.periodos_ativos),0) > 0
     AND NOT p_trimestre = ANY(v_turma_disciplina.periodos_ativos) THEN
    RAISE EXCEPTION 'DATA: Disciplina não lecionada neste trimestre.';
  END IF;

  SELECT cm.disciplina_id
  INTO v_disciplina_matriz_id
  FROM public.curso_matriz cm
  WHERE cm.id = v_turma_disciplina.curso_matriz_id
    AND cm.escola_id = p_escola_id;

  IF v_disciplina_matriz_id IS DISTINCT FROM p_disciplina_id THEN
    RAISE EXCEPTION 'DATA: A disciplina não corresponde à matriz atribuída à turma.';
  END IF;

  IF NOT v_is_service_role AND NOT v_is_staff THEN
    IF v_turma_disciplina.professor_id IS DISTINCT FROM v_professor_id THEN
      IF NOT EXISTS (
        SELECT 1
        FROM public.turma_disciplinas_professores tdp
        WHERE tdp.escola_id = p_escola_id
          AND tdp.turma_id = p_turma_id
          AND tdp.disciplina_id = p_disciplina_id
          AND tdp.professor_id = v_professor_id
      ) THEN
        RAISE EXCEPTION 'AUTH: Professor não atribuído a esta disciplina/turma.';
      END IF;
    END IF;
  END IF;

  IF NOT v_is_service_role AND NOT v_is_staff AND NOT v_guarded THEN
    RAISE EXCEPTION 'GRADE_REVISION_REQUIRED: recarregue a pauta antes de guardar.' USING ERRCODE = '40001';
  END IF;

  -- Stage is a typed curricular offering, never a caller-selected grade type.
  v_assessment_type := internal.raa_offering_assessment_type_v1(p_escola_id,v_turma_disciplina.curso_matriz_id);
  IF v_assessment_type = 'estagio' THEN
    IF EXISTS(SELECT 1 FROM pg_catalog.pg_constraint
      WHERE conrelid='public.modelos_avaliacao'::regclass
        AND conname='raa_typed_model_default_activation_gate_v1') THEN
      RAISE EXCEPTION 'RAA_STAGE_ACTIVATION_PENDING' USING ERRCODE='23514';
    END IF;
    -- Match preparation lock order: turma then offering. Recheck the context
    -- and assignment after waiting; no stale snapshot may authorize a grade.
    PERFORM 1 FROM public.turmas t JOIN public.anos_letivos y
      ON y.id=t.session_id AND y.escola_id=t.escola_id
      WHERE t.id=p_turma_id AND t.escola_id=p_escola_id
        AND t.session_id=v_turma.session_id AND t.ano_letivo=v_turma.ano_letivo
        AND t.status_fecho='ABERTO' AND y.ativo IS TRUE
      FOR SHARE OF t,y;
    IF NOT FOUND THEN RAISE EXCEPTION 'RAA_STAGE_YEAR_LOCKED' USING ERRCODE='23514'; END IF;
    SELECT td.avaliacao_modelo_snapshot INTO v_stage_snapshot
      FROM public.turma_disciplinas td
      WHERE td.id=p_turma_disciplina_id AND td.escola_id=p_escola_id AND td.turma_id=p_turma_id
        AND td.curso_matriz_id=v_turma_disciplina.curso_matriz_id
        AND td.professor_id IS NOT DISTINCT FROM v_turma_disciplina.professor_id
        AND td.periodos_ativos IS NOT DISTINCT FROM v_turma_disciplina.periodos_ativos
      FOR SHARE;
    IF NOT FOUND OR v_stage_snapshot->>'tipo' IS DISTINCT FROM 'estagio'
      OR v_stage_snapshot->>'estado' IS DISTINCT FROM 'resolvido'
      OR internal.raa_offering_assessment_type_v1(p_escola_id,v_turma_disciplina.curso_matriz_id) IS DISTINCT FROM 'estagio'
    THEN RAISE EXCEPTION 'RAA_STAGE_MODEL_REQUIRED' USING ERRCODE='23514'; END IF;
    -- Professional records are not an extension of financial permissions.
    IF v_is_service_role OR (v_is_staff AND NOT EXISTS(
      SELECT 1 FROM public.escola_users eu WHERE eu.escola_id=p_escola_id AND eu.user_id=v_actor_id
      AND eu.papel IN ('secretaria','admin_secretaria','admin_secretario','admin','admin_escola','staff_admin','diretor')
    )) THEN RAISE EXCEPTION 'RAA_STAGE_FORBIDDEN' USING ERRCODE='42501'; END IF;
    -- Stage preparation requires active enrolment; do not inherit the generic
    -- pending/historical staff exception for this new professional path.
    v_can_write_pending := false;
  ELSIF EXISTS(SELECT 1 FROM public.turma_disciplinas td WHERE td.id=p_turma_disciplina_id
    AND td.escola_id=p_escola_id AND td.avaliacao_modelo_snapshot->>'tipo'='estagio') THEN
    RAISE EXCEPTION 'RAA_STAGE_CONTEXT_INVALID' USING ERRCODE='23514';
  END IF;

  SELECT pl.id
  INTO v_periodo_letivo_id
  FROM public.periodos_letivos pl
  WHERE pl.escola_id = p_escola_id
    AND pl.ano_letivo_id = v_turma.session_id
    AND pl.tipo = 'TRIMESTRE'
    AND pl.numero = p_trimestre
    AND pl.offering_id IS NULL
  LIMIT 1;

  IF v_periodo_letivo_id IS NULL THEN
    RAISE EXCEPTION 'DATA: Período letivo não encontrado para o ano selecionado.';
  END IF;

  v_regime := public.resolve_regime_academico(p_turma_id);
  v_escala := COALESCE(v_regime->>'escala', '');

  IF v_escala = 'quantitativa_primario' THEN
    v_nota_max := 10;
  ELSIF v_escala = 'quantitativa_secundario' THEN
    v_nota_max := 20;
  ELSE
    RAISE EXCEPTION 'DATA: A escala académica % não aceita lançamento numérico neste fluxo.', NULLIF(v_escala, '');
  END IF;

  IF v_assessment_type = 'estagio' THEN
    IF v_nota_max IS DISTINCT FROM 20::numeric THEN
      RAISE EXCEPTION 'RAA_STAGE_SCALE_INVALID' USING ERRCODE='23514';
    END IF;
    -- Reject incomplete or mixed instrument sets, not just the requested code.
    IF EXISTS(SELECT 1 FROM public.avaliacoes a
      LEFT JOIN internal.raa_stage_instruments_v1(v_stage_snapshot) k ON k.code=a.tipo
      WHERE a.escola_id=p_escola_id AND a.turma_disciplina_id=p_turma_disciplina_id
        AND a.ano_letivo=v_turma.ano_letivo
        AND (a.periodo_letivo_id IS DISTINCT FROM v_periodo_letivo_id OR a.trimestre IS DISTINCT FROM p_trimestre
          OR k.code IS NULL OR a.peso IS DISTINCT FROM k.peso OR a.nota_max IS DISTINCT FROM 20::numeric))
      OR EXISTS(SELECT 1 FROM internal.raa_stage_instruments_v1(v_stage_snapshot) k
        WHERE NOT EXISTS(SELECT 1 FROM public.avaliacoes a WHERE a.escola_id=p_escola_id
          AND a.turma_disciplina_id=p_turma_disciplina_id AND a.ano_letivo=v_turma.ano_letivo
          AND a.periodo_letivo_id=v_periodo_letivo_id AND a.trimestre=p_trimestre
          AND a.tipo=k.code AND a.peso=k.peso AND a.nota_max=20))
    THEN RAISE EXCEPTION 'RAA_STAGE_INSTRUMENT_CONFLICT' USING ERRCODE='23514'; END IF;
    -- Do not upsert an instrument for a professional offering. Reuse the
    -- prepared row and its frozen weights; a caller cannot create a code.
    SELECT a.id INTO v_avaliacao_id
      FROM public.avaliacoes a
      JOIN internal.raa_stage_instruments_v1(v_stage_snapshot) k ON k.code=a.tipo AND k.peso=a.peso
      WHERE a.escola_id=p_escola_id AND a.turma_disciplina_id=p_turma_disciplina_id
        AND a.ano_letivo=v_turma.ano_letivo AND a.periodo_letivo_id=v_periodo_letivo_id
        AND a.trimestre=p_trimestre AND a.tipo=btrim(p_tipo_avaliacao) AND a.nota_max=20
      FOR SHARE OF a;
    IF NOT FOUND THEN RAISE EXCEPTION 'RAA_STAGE_INSTRUMENT_REQUIRED' USING ERRCODE='23514'; END IF;
  ELSE
  INSERT INTO public.avaliacoes (
    escola_id,
    turma_disciplina_id,
    periodo_letivo_id,
    ano_letivo,
    trimestre,
    nome,
    tipo,
    peso,
    nota_max
  )
  VALUES (
    p_escola_id,
    p_turma_disciplina_id,
    v_periodo_letivo_id,
    v_turma.ano_letivo,
    p_trimestre,
    btrim(p_tipo_avaliacao),
    btrim(p_tipo_avaliacao),
    1,
    v_nota_max
  )
  ON CONFLICT (escola_id, turma_disciplina_id, ano_letivo, trimestre, tipo)
  DO UPDATE SET
    nome = EXCLUDED.nome,
    periodo_letivo_id = EXCLUDED.periodo_letivo_id,
    nota_max = EXCLUDED.nota_max
  RETURNING id INTO v_avaliacao_id;
  END IF;

  FOR nota_record IN SELECT value FROM jsonb_array_elements(p_notas)
  LOOP
    IF jsonb_typeof(nota_record) IS DISTINCT FROM 'object'
       OR NULLIF(nota_record->>'aluno_id', '') IS NULL THEN
      RAISE EXCEPTION 'DATA: aluno_id é obrigatório em todas as notas.';
    END IF;

    BEGIN
      v_aluno_id := (nota_record->>'aluno_id')::uuid;
    EXCEPTION WHEN OTHERS THEN
      RAISE EXCEPTION 'DATA: aluno_id inválido: %.', nota_record->>'aluno_id';
    END;

    IF p_is_isento THEN
      v_valor := NULL;
    ELSIF nota_record->'valor' IS NULL OR jsonb_typeof(nota_record->'valor') = 'null' THEN
      v_valor := NULL;
    ELSE
      BEGIN
        v_valor := (nota_record->>'valor')::numeric;
      EXCEPTION WHEN OTHERS THEN
        RAISE EXCEPTION 'DATA: Nota inválida para o aluno %.', nota_record->>'aluno_id';
      END;

      IF v_valor < 0 OR v_valor > v_nota_max THEN
        RAISE EXCEPTION 'DATA: Nota deve estar entre 0 e % para esta turma.', v_nota_max;
      END IF;
    END IF;

    SELECT m.id
    INTO v_matricula_id
    FROM public.matriculas m
    WHERE m.escola_id = p_escola_id
      AND m.turma_id = p_turma_id
      AND m.aluno_id = v_aluno_id
      AND m.session_id = v_turma.session_id
      AND (
        m.ativo IS TRUE
        OR (
          v_hist_mat=m.id
          AND public.can_write_historical_grade(p_escola_id,m.id,v_actor_id)
        )
        OR (
          v_can_write_pending
          AND m.status = 'pendente'
          AND m.ativo IS FALSE
          AND m.status_fecho_origem IS NULL
          AND NOT EXISTS (
            SELECT 1 FROM public.historico_anos h
            WHERE h.escola_id = m.escola_id AND h.matricula_id = m.id
              AND h.resultado_final IS NOT NULL
          )
        )
      )
    ORDER BY m.ativo DESC, m.created_at DESC
    LIMIT 1;

    IF v_matricula_id IS NULL THEN
      RAISE EXCEPTION 'DATA: Aluno % não possui matrícula ativa nesta turma e ano letivo.', nota_record->>'aluno_id';
    END IF;

    IF v_guarded AND (
      NOT (nota_record ? 'expected') OR
      (nota_record->>'matricula_id') IS DISTINCT FROM v_matricula_id::text OR
      (nota_record->'expected' <> 'null'::jsonb AND (
        jsonb_typeof(nota_record->'expected') IS DISTINCT FROM 'object' OR
        NOT ((nota_record->'expected') ?& ARRAY['id','updated_at','valor','is_isento']) OR
        NULLIF(nota_record->'expected'->>'id','') IS NULL
      ))
    ) THEN
      RAISE EXCEPTION 'GRADE_CONFLICT: a matrícula ou revisão da nota mudou; recarregue a pauta.' USING ERRCODE = '40001';
    END IF;

    v_rows_to_upsert := array_append(
      v_rows_to_upsert,
      jsonb_build_object(
        'escola_id', p_escola_id,
        'avaliacao_id', v_avaliacao_id,
        'matricula_id', v_matricula_id,
        'valor', v_valor,
        'is_isento', COALESCE(p_is_isento, false),
        'expected', nota_record->'expected'
      )
    );
  END LOOP;

  IF v_guarded THEN
    -- UPDATE checks the revision after acquiring the actual row lock. INSERT
    -- accepts only a previously absent row; a concurrent insert is a conflict.
    -- A mismatch rolls back every write in this component batch and its audit.
    WITH incoming AS MATERIALIZED (
      SELECT (value->>'escola_id')::uuid AS escola_id,
             (value->>'avaliacao_id')::uuid AS avaliacao_id,
             (value->>'matricula_id')::uuid AS matricula_id,
             (value->>'valor')::numeric AS valor,
             (value->>'is_isento')::boolean AS is_isento,
             value->'expected' AS expected
      FROM unnest(v_rows_to_upsert) AS value
    ), updated AS (
      UPDATE public.notas n SET valor = i.valor, is_isento = i.is_isento, updated_at = clock_timestamp()
      FROM incoming i
      WHERE i.expected <> 'null'::jsonb
        AND n.escola_id=i.escola_id AND n.avaliacao_id=i.avaliacao_id AND n.matricula_id=i.matricula_id
        AND n.id=(i.expected->>'id')::uuid
        AND n.updated_at IS NOT DISTINCT FROM (i.expected->>'updated_at')::timestamptz
        AND n.valor IS NOT DISTINCT FROM (i.expected->>'valor')::numeric
        AND n.is_isento IS NOT DISTINCT FROM (i.expected->>'is_isento')::boolean
      RETURNING n.id,n.matricula_id,n.valor,n.is_isento,n.updated_at,false AS inserted
    ), inserted AS (
      INSERT INTO public.notas(escola_id,avaliacao_id,matricula_id,valor,is_isento)
      SELECT escola_id,avaliacao_id,matricula_id,valor,is_isento FROM incoming WHERE expected = 'null'::jsonb
      ON CONFLICT (escola_id,matricula_id,avaliacao_id) DO NOTHING
      RETURNING id,matricula_id,valor,is_isento,updated_at,true AS inserted
    ), written AS (
      SELECT * FROM updated UNION ALL SELECT * FROM inserted
    )
    SELECT count(*) FILTER (WHERE inserted), count(*) FILTER (WHERE NOT inserted),
      COALESCE(jsonb_object_agg(matricula_id::text,jsonb_build_object('id',id,'updated_at',updated_at,'valor',valor,'is_isento',is_isento)), '{}'::jsonb)
    INTO v_inserted_count,v_updated_count,v_versions FROM written;
    IF v_inserted_count + v_updated_count <> cardinality(v_rows_to_upsert) THEN
      RAISE EXCEPTION 'GRADE_CONFLICT: outra sessão alterou a pauta; recarregue e reveja a nota.' USING ERRCODE = '40001';
    END IF;
  ELSE
  WITH upserted AS (
    INSERT INTO public.notas (
      escola_id,
      avaliacao_id,
      matricula_id,
      valor,
      is_isento
    )
    SELECT
      (value->>'escola_id')::uuid,
      (value->>'avaliacao_id')::uuid,
      (value->>'matricula_id')::uuid,
      (value->>'valor')::numeric,
      (value->>'is_isento')::boolean
    FROM unnest(v_rows_to_upsert) AS value
    ON CONFLICT (escola_id, matricula_id, avaliacao_id)
    DO UPDATE SET
      valor = EXCLUDED.valor,
      is_isento = EXCLUDED.is_isento,
      updated_at = now()
    RETURNING (xmax = 0) AS inserted
  )
  SELECT
    count(*) FILTER (WHERE inserted),
    count(*) FILTER (WHERE NOT inserted)
  INTO v_inserted_count, v_updated_count
  FROM upserted;
  END IF;

  INSERT INTO public.audit_logs (
    escola_id,
    actor_id,
    action,
    entity,
    entity_id,
    portal,
    details
  )
  VALUES (
    p_escola_id,
    v_actor_id,
    'NOTA_LANCADA_BATCH',
    'notas',
    v_avaliacao_id::text,
    v_portal,
    jsonb_build_object(
      'is_isento', COALESCE(p_is_isento, false),
      'trimestre', p_trimestre,
      'tipo', btrim(p_tipo_avaliacao),
      'turma_id', p_turma_id,
      'disciplina_id', p_disciplina_id,
      'session_id', v_turma.session_id,
      'escala', v_escala,
      'nota_max', v_nota_max,
      'inserted', v_inserted_count,
      'updated', v_updated_count
    )
  );

  RETURN jsonb_build_object(
    'ok', true,
    'inserted', v_inserted_count,
    'updated', v_updated_count,
    'escala', v_escala,
    'nota_max', v_nota_max,
    'versions', v_versions
  );
END;
$function$;
REVOKE EXECUTE ON FUNCTION public.lancar_notas_batch(uuid,uuid,uuid,uuid,integer,text,jsonb,boolean) FROM PUBLIC,anon;

-- Enforce the typed model at the data boundary, including legacy SECURITY
-- DEFINER writers and direct DML. Never authorize deletion of a legacy
-- instrument here: a reference-safe reconciliation must be a separate
-- coordinated extension of raa_prepare_stage_v1.
CREATE FUNCTION internal.raa_stage_offering_snapshot_for_write_v1(p_school uuid,p_offering uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $
DECLARE v_matrix uuid; v_snapshot jsonb; v_type text;
BEGIN
 SELECT td.curso_matriz_id,td.avaliacao_modelo_snapshot INTO v_matrix,v_snapshot
 FROM public.turma_disciplinas td WHERE td.id=p_offering AND td.escola_id=p_school FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'RAA_STAGE_CONTEXT_INVALID' USING ERRCODE='23514'; END IF;
 -- Unbound legacy general offerings retain their existing write contract.
 IF v_matrix IS NOT NULL THEN
   v_type:=internal.raa_offering_assessment_type_v1(p_school,v_matrix);
 END IF;
 IF v_type='estagio' OR v_snapshot->>'tipo'='estagio' THEN
   IF v_type IS DISTINCT FROM 'estagio' THEN
     RAISE EXCEPTION 'RAA_STAGE_CONTEXT_INVALID' USING ERRCODE='23514';
   END IF;
   -- SQL NULL means non-stage; a JSON marker represents unresolved stage.
   RETURN coalesce(v_snapshot,'{"tipo":"estagio","estado":"pendente_modelo"}'::jsonb);
 END IF;
 RETURN NULL;
END $;
REVOKE ALL ON FUNCTION internal.raa_stage_offering_snapshot_for_write_v1(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION internal.raa_assert_stage_instrument_write_v1(p_snapshot jsonb,p_school uuid,p_offering uuid,
 p_period uuid,p_year integer,p_trimester integer,p_type text,p_weight numeric,p_scale numeric)
RETURNS void LANGUAGE plpgsql SET search_path='' AS $
BEGIN
 IF EXISTS(SELECT 1 FROM pg_catalog.pg_constraint
  WHERE conrelid='public.modelos_avaliacao'::regclass AND conname='raa_typed_model_default_activation_gate_v1')
 THEN RAISE EXCEPTION 'RAA_STAGE_ACTIVATION_PENDING' USING ERRCODE='23514'; END IF;
 IF p_snapshot->>'tipo' IS DISTINCT FROM 'estagio' OR p_snapshot->>'estado' IS DISTINCT FROM 'resolvido'
 THEN RAISE EXCEPTION 'RAA_STAGE_MODEL_REQUIRED' USING ERRCODE='23514'; END IF;
 IF p_scale IS DISTINCT FROM 20::numeric OR NOT EXISTS(
 SELECT 1 FROM internal.raa_stage_instruments_v1(p_snapshot) k WHERE k.code=p_type AND k.peso=p_weight)
 THEN RAISE EXCEPTION 'RAA_STAGE_INSTRUMENT_REQUIRED' USING ERRCODE='23514'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.turma_disciplinas td
 JOIN public.turmas t ON t.id=td.turma_id AND t.escola_id=td.escola_id
 JOIN public.anos_letivos y ON y.id=t.ano_letivo_id AND y.escola_id=t.escola_id
 JOIN public.periodos_letivos p ON p.id=p_period AND p.escola_id=td.escola_id AND p.ano_letivo_id=y.id
 WHERE td.id=p_offering AND td.escola_id=p_school AND y.ano=p_year AND p.tipo='TRIMESTRE'
 AND p.numero=p_trimester AND p.offering_id IS NULL AND p.numero=ANY(coalesce(td.periodos_ativos,ARRAY[1,2,3]))
 AND y.ativo IS TRUE AND t.status_fecho='ABERTO' AND (p.trava_notas_em IS NULL OR p.trava_notas_em>now())
 FOR SHARE OF td,t,y,p)
 THEN RAISE EXCEPTION 'RAA_STAGE_PERIOD_INVALID' USING ERRCODE='23514'; END IF;
END $;
REVOKE ALL ON FUNCTION internal.raa_assert_stage_instrument_write_v1(jsonb,uuid,uuid,uuid,integer,integer,text,numeric,numeric) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION internal.raa_guard_stage_assessment_write_v1()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $
DECLARE old_snapshot jsonb; new_snapshot jsonb;
BEGIN
 IF TG_OP<>'INSERT' THEN
   old_snapshot:=internal.raa_stage_offering_snapshot_for_write_v1(OLD.escola_id,OLD.turma_disciplina_id);
   IF old_snapshot IS NOT NULL THEN
     IF TG_OP='DELETE' THEN
       RAISE EXCEPTION 'RAA_STAGE_DELETE_REQUIRES_RECONCILIATION' USING ERRCODE='23514';
     END IF;
     IF to_jsonb(OLD) IS DISTINCT FROM to_jsonb(NEW) THEN
       RAISE EXCEPTION 'RAA_STAGE_INSTRUMENT_IMMUTABLE' USING ERRCODE='23514';
     END IF;
   END IF;
 END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;
 new_snapshot:=internal.raa_stage_offering_snapshot_for_write_v1(NEW.escola_id,NEW.turma_disciplina_id);
 IF new_snapshot IS NOT NULL THEN
   IF TG_OP='UPDATE' AND old_snapshot IS NULL THEN
     RAISE EXCEPTION 'RAA_STAGE_INSTRUMENT_IMMUTABLE' USING ERRCODE='23514';
   END IF;
   -- Serialize competing periods at the same offering. A deadlock with a
   -- legacy writer aborts the transaction; never accept a mixed set.
   PERFORM 1 FROM public.turma_disciplinas td WHERE td.id=NEW.turma_disciplina_id
     AND td.escola_id=NEW.escola_id FOR UPDATE;
   new_snapshot:=internal.raa_stage_offering_snapshot_for_write_v1(NEW.escola_id,NEW.turma_disciplina_id);
   IF new_snapshot IS NULL OR current_setting('role',true)='service_role'
   THEN RAISE EXCEPTION 'RAA_STAGE_FORBIDDEN' USING ERRCODE='42501'; END IF;
   PERFORM internal.raa_documentary_require_actor_v1(NEW.escola_id);
   PERFORM internal.raa_assert_stage_instrument_write_v1(new_snapshot,NEW.escola_id,NEW.turma_disciplina_id,
     NEW.periodo_letivo_id,NEW.ano_letivo,NEW.trimestre,NEW.tipo,NEW.peso,NEW.nota_max);
   IF EXISTS(SELECT 1 FROM public.avaliacoes a WHERE a.escola_id=NEW.escola_id
     AND a.turma_disciplina_id=NEW.turma_disciplina_id AND a.ano_letivo=NEW.ano_letivo
     AND (a.periodo_letivo_id IS DISTINCT FROM NEW.periodo_letivo_id OR a.trimestre IS DISTINCT FROM NEW.trimestre))
   THEN RAISE EXCEPTION 'RAA_STAGE_INSTRUMENT_CONFLICT' USING ERRCODE='23514'; END IF;
 END IF;
 RETURN NEW;
END $;
REVOKE ALL ON FUNCTION internal.raa_guard_stage_assessment_write_v1() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER raa_guard_stage_assessment_write_v1 BEFORE INSERT OR UPDATE OR DELETE ON public.avaliacoes
 FOR EACH ROW EXECUTE FUNCTION internal.raa_guard_stage_assessment_write_v1();

-- Validate a reference independently of the RPC that produced it. Lock the
-- actual assessment before accepting the grade. Existing tenant, RLS, period
-- and audit triggers remain in place.
CREATE FUNCTION internal.raa_guard_stage_grade_reference_v1()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $
DECLARE a public.avaliacoes%ROWTYPE; old_a public.avaliacoes%ROWTYPE; snap jsonb; actor uuid; v_td public.turma_disciplinas%ROWTYPE;
BEGIN
 IF TG_OP='UPDATE' THEN
   IF OLD.avaliacao_id IS DISTINCT FROM NEW.avaliacao_id OR OLD.matricula_id IS DISTINCT FROM NEW.matricula_id THEN
     SELECT * INTO old_a FROM public.avaliacoes WHERE id=OLD.avaliacao_id FOR SHARE;
     IF FOUND AND internal.raa_stage_offering_snapshot_for_write_v1(old_a.escola_id,old_a.turma_disciplina_id) IS NOT NULL
     THEN RAISE EXCEPTION 'RAA_STAGE_GRADE_IDENTITY_IMMUTABLE' USING ERRCODE='23514'; END IF;
   END IF;
 END IF;
 SELECT * INTO a FROM public.avaliacoes WHERE id=NEW.avaliacao_id FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'RAA_GRADE_ASSESSMENT_INVALID' USING ERRCODE='23503'; END IF;
 snap:=internal.raa_stage_offering_snapshot_for_write_v1(a.escola_id,a.turma_disciplina_id);
 IF snap IS NULL THEN RETURN NEW; END IF;
 -- Legacy ledgers are not a supported professional grade writer.
 IF TG_TABLE_NAME<>'notas' THEN
   RAISE EXCEPTION 'RAA_STAGE_LEGACY_WRITER_FORBIDDEN' USING ERRCODE='23514';
 END IF;
 IF NEW.escola_id IS DISTINCT FROM a.escola_id THEN RAISE EXCEPTION 'RAA_STAGE_FORBIDDEN' USING ERRCODE='42501'; END IF;
 PERFORM internal.raa_assert_stage_instrument_write_v1(snap,a.escola_id,a.turma_disciplina_id,
   a.periodo_letivo_id,a.ano_letivo,a.trimestre,a.tipo,a.peso,a.nota_max);
 actor:=public.safe_auth_uid();
 SELECT * INTO v_td FROM public.turma_disciplinas WHERE id=a.turma_disciplina_id AND escola_id=a.escola_id;
 IF actor IS NULL OR current_setting('role',true)='service_role' OR current_setting('request.jwt.claim.role',true)='service_role'
  OR public.current_tenant_escola_id() IS DISTINCT FROM a.escola_id
  OR NOT (
    EXISTS(SELECT 1 FROM public.escola_users eu WHERE eu.escola_id=a.escola_id AND eu.user_id=actor
      AND eu.papel IN ('secretaria','admin_secretaria','admin_secretario','admin','admin_escola','staff_admin','diretor'))
    OR EXISTS(SELECT 1 FROM public.professores pr JOIN public.curso_matriz cm ON cm.id=v_td.curso_matriz_id AND cm.escola_id=a.escola_id
      WHERE pr.escola_id=a.escola_id AND pr.profile_id=actor AND (pr.id=v_td.professor_id OR EXISTS(
        SELECT 1 FROM public.turma_disciplinas_professores tdp WHERE tdp.escola_id=a.escola_id
         AND tdp.turma_id=v_td.turma_id AND tdp.disciplina_id=cm.disciplina_id AND tdp.professor_id=pr.id)))
  )
 THEN RAISE EXCEPTION 'RAA_STAGE_FORBIDDEN' USING ERRCODE='42501'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.matriculas m JOIN public.turmas t ON t.id=v_td.turma_id AND t.escola_id=a.escola_id
   WHERE m.id=NEW.matricula_id AND m.escola_id=a.escola_id AND m.turma_id=v_td.turma_id
   AND m.session_id=t.ano_letivo_id AND m.ativo IS TRUE AND m.status='ativo' FOR SHARE OF m)
 THEN RAISE EXCEPTION 'RAA_STAGE_CONTEXT_INVALID' USING ERRCODE='23514'; END IF;
 IF EXISTS(SELECT 1 FROM internal.raa_stage_instruments_v1(snap) k WHERE NOT EXISTS(
   SELECT 1 FROM public.avaliacoes ax WHERE ax.escola_id=a.escola_id AND ax.turma_disciplina_id=a.turma_disciplina_id
   AND ax.ano_letivo=a.ano_letivo AND ax.periodo_letivo_id=a.periodo_letivo_id AND ax.trimestre=a.trimestre
   AND ax.tipo=k.code AND ax.peso=k.peso AND ax.nota_max=20))
 OR EXISTS(SELECT 1 FROM public.avaliacoes ax LEFT JOIN internal.raa_stage_instruments_v1(snap) k ON k.code=ax.tipo
   WHERE ax.escola_id=a.escola_id AND ax.turma_disciplina_id=a.turma_disciplina_id AND ax.ano_letivo=a.ano_letivo
   AND (k.code IS NULL OR ax.peso IS DISTINCT FROM k.peso OR ax.nota_max IS DISTINCT FROM 20::numeric
     OR ax.periodo_letivo_id IS DISTINCT FROM a.periodo_letivo_id OR ax.trimestre IS DISTINCT FROM a.trimestre))
 THEN RAISE EXCEPTION 'RAA_STAGE_INSTRUMENT_CONFLICT' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $;
REVOKE ALL ON FUNCTION internal.raa_guard_stage_grade_reference_v1() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER raa_guard_stage_grade_reference_v1 BEFORE INSERT OR UPDATE ON public.notas
 FOR EACH ROW EXECUTE FUNCTION internal.raa_guard_stage_grade_reference_v1();
CREATE TRIGGER raa_guard_stage_grade_reference_v1 BEFORE INSERT OR UPDATE ON public.lancamentos
 FOR EACH ROW EXECUTE FUNCTION internal.raa_guard_stage_grade_reference_v1();
CREATE TRIGGER raa_guard_stage_grade_reference_v1 BEFORE INSERT OR UPDATE ON public.notas_avaliacoes
 FOR EACH ROW EXECUTE FUNCTION internal.raa_guard_stage_grade_reference_v1();


-- The existing importer has no professional snapshot/period/revision contract.
-- Refuse new staging references to confirmed stage, including valid instruments,
-- rather than allowing the legacy importer to bypass the canonical batch.
CREATE FUNCTION internal.raa_guard_stage_import_reference_v1()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $
DECLARE v_ref text; a public.avaliacoes%ROWTYPE;
BEGIN
 v_ref:=NEW.normalized_data->>'avaliacao_id';
 IF v_ref IS NULL OR v_ref !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12} THEN
   RETURN NEW; -- existing import validation owns malformed/unresolved data
 END IF;
 SELECT * INTO a FROM public.avaliacoes WHERE id=v_ref::uuid FOR SHARE;
 IF FOUND AND internal.raa_stage_offering_snapshot_for_write_v1(a.escola_id,a.turma_disciplina_id) IS NOT NULL
 THEN RAISE EXCEPTION 'RAA_STAGE_LEGACY_WRITER_FORBIDDEN' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $;
REVOKE ALL ON FUNCTION internal.raa_guard_stage_import_reference_v1() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER raa_guard_stage_import_reference_v1 BEFORE INSERT OR UPDATE OF normalized_data ON public.virada_importacao_linhas
 FOR EACH ROW EXECUTE FUNCTION internal.raa_guard_stage_import_reference_v1();

COMMIT;
