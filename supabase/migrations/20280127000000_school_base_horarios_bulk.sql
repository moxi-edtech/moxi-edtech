-- Sprint 1: set-based base timetable generation.
--
-- The application used to call Supabase five times per turma. These two RPCs
-- replace that with one preparation read and one transactional write, reusing
-- the existing canonical writer (ensure_horario_versao +
-- upsert_quadro_horarios_versao_atomic) so locks, triggers and authorization
-- stay exactly where they already were.

BEGIN;

CREATE OR REPLACE FUNCTION public.prepare_base_horarios(p_escola_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_turmas jsonb;
  v_published jsonb;
  v_subjects jsonb;
  v_slots jsonb;
BEGIN
  PERFORM public.horario_assert_writer(p_escola_id);
  -- Same school-level exclusion used by the canonical timetable writer.
  PERFORM public.horario_guard_row_lock(p_escola_id);

  -- Create the default week once per turno that still has no slots. The
  -- previous route did this inside the per-turma loop.
  WITH turnos AS (
    SELECT DISTINCT
      CASE upper(COALESCE(t.turno, 'M'))
        WHEN 'T' THEN 'tarde'
        WHEN 'N' THEN 'noite'
        ELSE 'matinal'
      END AS turno_id
    FROM public.turmas t
    WHERE t.escola_id = p_escola_id
  ),
  missing AS (
    SELECT tu.turno_id
    FROM turnos tu
    WHERE NOT EXISTS (
      SELECT 1
      FROM public.horario_slots hs
      WHERE hs.escola_id = p_escola_id
        AND hs.turno_id = tu.turno_id
    )
  ),
  cfg(turno_id, ordem, inicio, fim, is_intervalo) AS (
    VALUES
      ('matinal', 1, '07:30'::time, '08:20'::time, false),
      ('matinal', 2, '08:20'::time, '09:10'::time, false),
      ('matinal', 3, '09:10'::time, '10:00'::time, false),
      ('matinal', 4, '10:00'::time, '10:20'::time, true),
      ('matinal', 5, '10:20'::time, '11:10'::time, false),
      ('matinal', 6, '11:10'::time, '12:00'::time, false),
      ('tarde', 1, '13:00'::time, '13:50'::time, false),
      ('tarde', 2, '13:50'::time, '14:40'::time, false),
      ('tarde', 3, '14:40'::time, '15:30'::time, false),
      ('tarde', 4, '15:30'::time, '15:50'::time, true),
      ('tarde', 5, '15:50'::time, '16:40'::time, false),
      ('tarde', 6, '16:40'::time, '17:30'::time, false),
      ('noite', 1, '18:00'::time, '18:50'::time, false),
      ('noite', 2, '18:50'::time, '19:40'::time, false),
      ('noite', 3, '19:40'::time, '20:30'::time, false),
      ('noite', 4, '20:30'::time, '20:45'::time, true),
      ('noite', 5, '20:45'::time, '21:35'::time, false),
      ('noite', 6, '21:35'::time, '22:25'::time, false)
  )
  INSERT INTO public.horario_slots (
    escola_id, turno_id, dia_semana, ordem, inicio, fim, is_intervalo
  )
  SELECT
    p_escola_id, m.turno_id, d.dia, c.ordem, c.inicio, c.fim, c.is_intervalo
  FROM cfg c
  JOIN missing m ON m.turno_id = c.turno_id
  CROSS JOIN generate_series(1, 5) AS d(dia);

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object('id', t.id, 'nome', t.nome, 'turno', t.turno)
      ORDER BY t.nome, t.id
    ),
    '[]'::jsonb
  )
  INTO v_turmas
  FROM public.turmas t
  WHERE t.escola_id = p_escola_id;

  SELECT COALESCE(jsonb_agg(DISTINCT hv.turma_id), '[]'::jsonb)
  INTO v_published
  FROM public.horario_versoes hv
  WHERE hv.escola_id = p_escola_id
    AND hv.status = 'publicada';

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'turma_id', td.turma_id,
        'disciplina_id', cm.disciplina_id,
        'professor_id', td.professor_id,
        'carga_semanal', COALESCE(td.carga_horaria_semanal, cm.carga_horaria_semanal, 0),
        'disciplina_nome', d.nome
      )
      ORDER BY td.turma_id, cm.disciplina_id
    ),
    '[]'::jsonb
  )
  INTO v_subjects
  FROM public.turma_disciplinas td
  JOIN public.turmas t
    ON t.id = td.turma_id
   AND t.escola_id = td.escola_id
  LEFT JOIN public.curso_matriz cm
    ON cm.id = td.curso_matriz_id
   AND cm.escola_id = td.escola_id
  LEFT JOIN public.disciplinas_catalogo d
    ON d.id = cm.disciplina_id
  WHERE td.escola_id = p_escola_id
    AND COALESCE(td.entra_no_horario, cm.entra_no_horario, true)
    AND cm.disciplina_id IS NOT NULL;

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'id', hs.id,
        'turno_id', hs.turno_id,
        'dia_semana', hs.dia_semana,
        'ordem', hs.ordem,
        'is_intervalo', COALESCE(hs.is_intervalo, false)
      )
      ORDER BY hs.turno_id, hs.dia_semana, hs.ordem
    ),
    '[]'::jsonb
  )
  INTO v_slots
  FROM public.horario_slots hs
  WHERE hs.escola_id = p_escola_id;

  RETURN jsonb_build_object(
    'ok', true,
    'turmas', v_turmas,
    'published_turma_ids', v_published,
    'subjects', v_subjects,
    'slots', v_slots
  );
END;
$$;

REVOKE ALL ON FUNCTION public.prepare_base_horarios(uuid)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.prepare_base_horarios(uuid)
  TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.apply_base_horarios_bulk(p_escola_id uuid, p_payload jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_turma jsonb;
  v_turma_id uuid;
  v_items jsonb;
  v_version uuid;
  v_result jsonb;
  v_generated integer := 0;
  v_skipped integer := 0;
  v_details jsonb := '[]'::jsonb;
BEGIN
  IF p_escola_id IS NULL THEN
    RAISE EXCEPTION 'HORARIO_UPSERT_FORBIDDEN' USING ERRCODE = '42501';
  END IF;
  IF p_payload IS NULL OR jsonb_typeof(p_payload->'turmas') IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'HORARIO_INVALID_ITEMS' USING ERRCODE = '23514';
  END IF;

  PERFORM public.horario_assert_writer(p_escola_id);
  -- One school-level exclusion for the whole batch. The canonical writer and
  -- its triggers re-enter the same transaction-scoped lock.
  PERFORM public.horario_guard_row_lock(p_escola_id);

  FOR v_turma IN SELECT value FROM jsonb_array_elements(p_payload->'turmas')
  LOOP
    v_turma_id := NULLIF(v_turma->>'turma_id', '')::uuid;
    IF v_turma_id IS NULL OR NOT EXISTS (
      SELECT 1 FROM public.turmas t
      WHERE t.id = v_turma_id AND t.escola_id = p_escola_id
    ) THEN
      RAISE EXCEPTION 'HORARIO_UPSERT_FORBIDDEN' USING ERRCODE = '42501';
    END IF;

    v_items := COALESCE(v_turma->'items', '[]'::jsonb);
    IF jsonb_typeof(v_items) IS DISTINCT FROM 'array' THEN
      RAISE EXCEPTION 'HORARIO_INVALID_ITEMS' USING ERRCODE = '23514';
    END IF;
    IF jsonb_array_length(v_items) = 0 THEN
      v_skipped := v_skipped + 1;
      v_details := v_details || jsonb_build_array(jsonb_build_object(
        'turma_id', v_turma_id, 'status', 'skipped', 'reason', 'empty'
      ));
      CONTINUE;
    END IF;
    IF jsonb_array_length(v_items) > 500 THEN
      RAISE EXCEPTION 'HORARIO_INVALID_ITEMS' USING ERRCODE = '23514';
    END IF;

    -- Idempotency: a version published between prepare and apply wins.
    IF EXISTS (
      SELECT 1 FROM public.horario_versoes hv
      WHERE hv.escola_id = p_escola_id
        AND hv.turma_id = v_turma_id
        AND hv.status = 'publicada'
    ) THEN
      v_skipped := v_skipped + 1;
      v_details := v_details || jsonb_build_array(jsonb_build_object(
        'turma_id', v_turma_id, 'status', 'skipped', 'reason', 'published'
      ));
      CONTINUE;
    END IF;

    SELECT hv.id INTO v_version
    FROM public.horario_versoes hv
    WHERE hv.escola_id = p_escola_id
      AND hv.turma_id = v_turma_id
      AND hv.status = 'draft'
    ORDER BY hv.created_at DESC
    LIMIT 1;

    IF v_version IS NULL THEN
      v_version := public.ensure_horario_versao(p_escola_id, v_turma_id, NULL, 'draft');
    END IF;

    v_result := public.upsert_quadro_horarios_versao_atomic(
      p_escola_id, v_turma_id, v_version, v_items, true
    );

    v_generated := v_generated + 1;
    v_details := v_details || jsonb_build_array(jsonb_build_object(
      'turma_id', v_turma_id,
      'status', 'generated',
      'versao_id', v_version,
      'inserted', COALESCE((v_result->>'inserted')::integer, 0)
    ));
  END LOOP;

  RETURN jsonb_build_object(
    'ok', true,
    'generated', v_generated,
    'skipped', v_skipped,
    'details', v_details
  );
END;
$$;

REVOKE ALL ON FUNCTION public.apply_base_horarios_bulk(uuid, jsonb)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.apply_base_horarios_bulk(uuid, jsonb)
  TO authenticated, service_role;

COMMIT;
