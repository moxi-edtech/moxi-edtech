-- OBS-09 — consistência temporal da paginação da observabilidade.
-- Executar após super_admin_school_observability_p0_fixture.sql e das migrações 0004..0006.
-- ATENÇÃO: não executado nesta passagem (requer schema Supabase completo). Validar em CI/homologação.
\set ON_ERROR_STOP on
BEGIN;

DO $$
DECLARE
  v_escola uuid := (SELECT id FROM public.escolas ORDER BY id LIMIT 1);
  v_first jsonb;
  v_as_of timestamptz;
  v_page_before jsonb;
  v_page_after jsonb;
  v_state text;
BEGIN
  PERFORM set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-0000000000a0', true);

  -- 1) Página com cursor sem as_of tem de falhar de forma explícita (22023).
  BEGIN
    PERFORM klasse_super_admin_private.school_observability_v1(
      v_escola, 'adoption', 30, 10, now(), '00000000-0000-4000-8000-0000000000ff');
    RAISE EXCEPTION 'cursor sem as_of devia falhar';
  EXCEPTION WHEN SQLSTATE '22023' THEN
    NULL;
  END;

  -- 2) Primeira página devolve a referência temporal.
  v_first := klasse_super_admin_private.school_observability_v1(v_escola, 'adoption', 30, 1);
  v_as_of := (v_first->>'as_of')::timestamptz;
  IF v_as_of IS NULL THEN RAISE EXCEPTION 'primeira página sem as_of'; END IF;

  -- 3) Uma página seguinte com o mesmo as_of é estável mesmo depois de nova actividade.
  v_page_before := klasse_super_admin_private.school_observability_v1(
    v_escola, 'adoption', 30, 50, NULL, NULL, NULL, NULL, v_as_of);

  INSERT INTO public.audit_logs (escola_id, action, actor_id, user_id, created_at)
  VALUES (v_escola, 'LOGIN', '00000000-0000-4000-8000-0000000000a0', '00000000-0000-4000-8000-0000000000a0', now());

  v_page_after := klasse_super_admin_private.school_observability_v1(
    v_escola, 'adoption', 30, 50, NULL, NULL, NULL, NULL, v_as_of);

  IF (v_page_before->'items') IS DISTINCT FROM (v_page_after->'items') THEN
    RAISE EXCEPTION 'itens mudaram entre chamadas com o mesmo as_of';
  END IF;
  IF (v_page_before->>'as_of')::timestamptz <> v_as_of OR (v_page_after->>'as_of')::timestamptz <> v_as_of THEN
    RAISE EXCEPTION 'as_of não preservado';
  END IF;

  -- 4) Sem as_of a janela avança: a nova actividade passa a contar.
  v_state := (klasse_super_admin_private.school_observability_v1(v_escola, 'adoption', 30, 50)->'summary')::text;
  RAISE NOTICE 'OBS-09 ok — summary sem as_of: %', v_state;
END
$$;

ROLLBACK;
