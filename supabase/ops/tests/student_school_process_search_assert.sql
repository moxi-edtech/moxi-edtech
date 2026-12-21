-- Run on a disposable copy only, after student_school_process_search_fixture.sql, the six verified predecessor definitions, and the candidate.
DO $fixture$
DECLARE s uuid:='10000000-0000-4000-8000-000000000001';
  oficial uuid:='10000000-0000-4000-8000-000000000001';
  interno uuid:='10000000-0000-4000-8000-000000000002';
  sem_legado uuid:='10000000-0000-4000-8000-000000000004';
  hit record; page jsonb;
BEGIN
  SELECT * INTO hit FROM public.search_alunos_global(s,'4001',1);
  IF hit.id IS DISTINCT FROM oficial OR hit.processo IS DISTINCT FROM '4001' THEN RAISE EXCEPTION 'global exact school process must win'; END IF;
  SELECT * INTO hit FROM public.search_alunos_global(s,'9004',1);
  IF hit.id IS DISTINCT FROM sem_legado OR hit.processo IS DISTINCT FROM '9004' THEN RAISE EXCEPTION 'internal fallback missing'; END IF;
  SELECT * INTO hit FROM public.search_alunos_global(s,'Nome Oficial',1);
  IF hit.id IS DISTINCT FROM oficial THEN RAISE EXCEPTION 'name lookup changed'; END IF;
  SELECT * INTO hit FROM public.secretaria_list_alunos_kf2(s,'ativo','4001',2026,1,0,NULL,NULL);
  IF hit.id IS DISTINCT FROM oficial OR hit.numero_processo IS DISTINCT FROM '4001' THEN RAISE EXCEPTION 'secretary exact school process must win'; END IF;
  SELECT * INTO hit FROM public.secretaria_list_alunos_kf2(s,'ativo','4001',2026,1,0,hit.created_at,hit.id);
  IF hit.id IS DISTINCT FROM interno THEN RAISE EXCEPTION 'secretary cursor must continue after priority match'; END IF;
  SELECT * INTO hit FROM public.search_alunos_global_min(s,'4001',1,NULL,NULL,NULL,NULL);
  IF hit.id IS DISTINCT FROM oficial OR hit.highlight IS DISTINCT FROM hit.label THEN RAISE EXCEPTION 'minimal search must match without widening the returned identity data'; END IF;
  SELECT * INTO hit FROM public.search_alunos_global_min(s,'4001',1,hit.score,hit.updated_at,hit.created_at,hit.id);
  IF hit.id IS DISTINCT FROM interno THEN RAISE EXCEPTION 'global cursor must continue after priority match'; END IF;
  BEGIN
    PERFORM public.search_alunos_global('10000000-0000-4000-8000-000000000002','4001',1);
    RAISE EXCEPTION 'other-school guard did not reject';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM <> 'forbidden' THEN RAISE; END IF; END;
  PERFORM set_config('fixture.restricted','on',true);
  SELECT * INTO hit FROM public.search_alunos_global_min(s,'4001',1,NULL,NULL,NULL,NULL);
  IF hit.id IS DISTINCT FROM oficial THEN RAISE EXCEPTION 'scoped academic legacy match missing'; END IF;
  IF EXISTS(SELECT 1 FROM public.search_alunos_global_min(s,'4008',1,NULL,NULL,NULL,NULL)) THEN RAISE EXCEPTION 'scoped search bypassed polo guard'; END IF;
  page:=public.klasse_pedagogical_students_page_v1(s,'20000000-0000-4000-8000-000000000001','{"q":"4001","limit":20}');
  IF NOT EXISTS(SELECT 1 FROM jsonb_array_elements(page->'items') x WHERE x->>'id'=oficial::text AND x->>'numero_processo'='4001') THEN RAISE EXCEPTION 'scoped academic list did not display school process'; END IF;
  IF (SELECT numero_processo FROM public.alunos WHERE id=oficial) <> '9001' THEN RAISE EXCEPTION 'search renumbered a student'; END IF;
END $fixture$;
