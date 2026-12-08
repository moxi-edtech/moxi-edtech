-- Sprint 1 homologation check for set-based timetable generation.
--
-- Read/write inside one transaction, rolled back at the end. Requires a school
-- with at least one unpublished turma, one eligible subject and one non-break
-- slot. Never run against production.
--
--   psql "$DATABASE_URL" \
--     -v escola_id=<uuid> \
--     -f supabase/ops/tests/school_base_horarios_bulk_homolog.sql

\set ON_ERROR_STOP on

\if :{?escola_id}
\else
  \echo 'Falta -v escola_id=<uuid>'
  \quit
\endif

BEGIN;

CREATE TEMP TABLE perf_input AS
SELECT :'escola_id'::uuid AS escola_id;
GRANT SELECT ON perf_input TO service_role;
SET LOCAL ROLE service_role;

DO $$
DECLARE
  v_escola uuid;
  v_prep jsonb;
  v_turma_id uuid;
  v_turno text;
  v_turno_id text;
  v_subject jsonb;
  v_slot jsonb;
  v_payload jsonb;
  v_first jsonb;
  v_second jsonb;
  v_published integer;
BEGIN
  SELECT escola_id INTO v_escola FROM perf_input;
  PERFORM set_config('request.jwt.claims', '{"role":"service_role"}', true);

  v_prep := public.prepare_base_horarios(v_escola);

  SELECT t->>'id'
    INTO v_turma_id
  FROM jsonb_array_elements(v_prep->'turmas') t
  WHERE NOT (v_prep->'published_turma_ids' @> jsonb_build_array(t->>'id'))
  LIMIT 1;

  IF v_turma_id IS NULL THEN
    RAISE EXCEPTION 'fixture insuficiente: nenhuma turma sem horário publicado';
  END IF;

  SELECT t->>'turno'
    INTO v_turno
  FROM jsonb_array_elements(v_prep->'turmas') t
  WHERE t->>'id' = v_turma_id::text;

  v_turno_id := CASE upper(COALESCE(v_turno, 'M'))
    WHEN 'T' THEN 'tarde'
    WHEN 'N' THEN 'noite'
    ELSE 'matinal'
  END;

  SELECT s
    INTO v_subject
  FROM jsonb_array_elements(v_prep->'subjects') s
  WHERE s->>'turma_id' = v_turma_id::text
  LIMIT 1;

  SELECT s
    INTO v_slot
  FROM jsonb_array_elements(v_prep->'slots') s
  WHERE s->>'turno_id' = v_turno_id
    AND COALESCE((s->>'is_intervalo')::boolean, false) = false
  ORDER BY (s->>'dia_semana')::int, (s->>'ordem')::int
  LIMIT 1;

  IF v_subject IS NULL OR v_slot IS NULL THEN
    RAISE EXCEPTION 'fixture insuficiente: falta disciplina elegível ou slot do turno %', v_turno_id;
  END IF;

  v_payload := jsonb_build_object(
    'turmas', jsonb_build_array(jsonb_build_object(
      'turma_id', v_turma_id,
      'items', jsonb_build_array(jsonb_build_object(
        'slot_id', v_slot->>'id',
        'disciplina_id', v_subject->>'disciplina_id',
        'professor_id', v_subject->>'professor_id'
      ))
    ))
  );

  v_first := public.apply_base_horarios_bulk(v_escola, v_payload);
  IF COALESCE((v_first->>'generated')::int, 0) <> 1 THEN
    RAISE EXCEPTION 'esperado generated=1, recebido %', v_first;
  END IF;

  SELECT count(*)::int
    INTO v_published
  FROM public.horario_versoes hv
  WHERE hv.escola_id = v_escola
    AND hv.turma_id = v_turma_id
    AND hv.status = 'publicada';

  IF v_published <> 1 THEN
    RAISE EXCEPTION 'esperada uma versão publicada, recebidas %', v_published;
  END IF;

  v_second := public.apply_base_horarios_bulk(v_escola, v_payload);
  IF COALESCE((v_second->>'generated')::int, 0) <> 0
     OR COALESCE((v_second->>'skipped')::int, 0) <> 1 THEN
    RAISE EXCEPTION 'segunda execução não foi idempotente: %', v_second;
  END IF;

  SELECT count(*)::int
    INTO v_published
  FROM public.horario_versoes hv
  WHERE hv.escola_id = v_escola
    AND hv.turma_id = v_turma_id
    AND hv.status = 'publicada';

  IF v_published <> 1 THEN
    RAISE EXCEPTION 'duplicação de versão publicada após segunda execução: %', v_published;
  END IF;

  RAISE NOTICE 'PASS: prepare/apply geraram e publicaram uma turma; segunda execução foi idempotente.';
END;
$$;

ROLLBACK;
