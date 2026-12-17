\set ON_ERROR_STOP on
-- Disposable PostgreSQL 17 only. Reuse existing publication/tenant fixture.
\ir academic_integrity_pg17_fixture.sql
ALTER TABLE public.turmas ADD COLUMN status_validacao text DEFAULT 'ativo', ADD COLUMN status_fecho text DEFAULT 'ABERTO';
ALTER TABLE public.modelos_avaliacao ADD COLUMN tipo text DEFAULT 'trimestral', ADD COLUMN curso_id uuid;
ALTER TABLE public.curso_curriculos ADD COLUMN created_at timestamptz DEFAULT now();
ALTER TABLE public.turma_disciplinas ADD COLUMN created_at timestamptz DEFAULT now();
GRANT USAGE ON SCHEMA internal TO authenticated,service_role;
\ir ../../migration_drafts/academic_assessment_context_guard.sql
\ir ../../migration_drafts/curriculum_publication_integrity.sql
\ir ../../migration_candidates/curricular_cohort_resolution_v1.sql
-- Synthetic polo boundary, deliberately deny the configured turma.
CREATE SCHEMA IF NOT EXISTS cc_security;
CREATE FUNCTION cc_security.allowed_turma(uuid,uuid,integer) RETURNS boolean
LANGUAGE sql STABLE AS $polo$ SELECT $2::text IS DISTINCT FROM nullif(current_setting('app.denied_turma',true),'') $polo$;
\ir ../../migration_candidates/curricular_cohort_choice_writer_v1.sql
CREATE TRIGGER fill_turma_disciplinas_on_turma_insert AFTER INSERT ON public.turmas
FOR EACH ROW EXECUTE FUNCTION public.tg_fill_turma_disciplinas();

BEGIN;
SELECT set_config('app.school',aid(1)::text,true),set_config('app.uid',aid(1000)::text,true);
SET LOCAL ROLE authenticated;
-- New synthetic course and class, two curriculum versions, independent subject.
INSERT INTO public.curso_curriculos(id,escola_id,curso_id,ano_letivo_id,classe_id,version,status)
 VALUES(aid(700),aid(1),aid(701),aid(10),aid(702),1,'published'),
       (aid(703),aid(1),aid(701),aid(10),aid(702),2,'draft');
INSERT INTO public.curso_matriz(id,escola_id,curso_id,classe_id,disciplina_id,curso_curriculo_id,grupo_opcao_turma)
 SELECT aid(v.base+i),aid(1),aid(701),aid(702),aid(710+i),aid(v.curriculo),
 CASE WHEN i<2 THEN 'lingua_estrangeira' END
 FROM (VALUES (720,700),(730,703)) v(base,curriculo) CROSS JOIN generate_series(0,2) i;

INSERT INTO public.turmas(id,escola_id,curso_id,classe_id,ano_letivo_id,session_id,ano_letivo,opcoes_curriculares_turma)
 VALUES (aid(740),aid(1),aid(701),aid(702),aid(10),aid(10),2026,jsonb_build_object('lingua_estrangeira',aid(710))),
        (aid(741),aid(1),aid(701),aid(702),aid(10),aid(10),2026,jsonb_build_object('lingua_estrangeira',aid(711)));

-- Historical offering identities must survive republication, even when a
-- turma was archived within the same academic year.
INSERT INTO public.turmas(id,escola_id,curso_id,classe_id,ano_letivo_id,session_id,ano_letivo,opcoes_curriculares_turma)
 VALUES(aid(745),aid(1),aid(701),aid(702),aid(10),aid(10),2026,jsonb_build_object('lingua_estrangeira',aid(710)));
UPDATE public.turmas SET status_validacao='arquivado' WHERE id=aid(745);
DO $$
DECLARE before_a uuid; before_b uuid; r jsonb; published record;
BEGIN
 IF internal.curricular_cohort_matrix_ids_v1(aid(1),aid(740),NULL) IS DISTINCT FROM ARRAY[aid(720),aid(722)]
 OR internal.curricular_cohort_matrix_ids_v1(aid(1),aid(741),NULL) IS DISTINCT FROM ARRAY[aid(721),aid(722)]
 THEN RAISE EXCEPTION 'INITIAL_RESOLUTION_WRONG'; END IF;
 IF (SELECT count(*) FROM public.turma_disciplinas WHERE turma_id IN(aid(740),aid(741)))<>4
 OR EXISTS(SELECT 1 FROM public.turma_disciplinas WHERE (turma_id=aid(740) AND curso_matriz_id=aid(721)) OR (turma_id=aid(741) AND curso_matriz_id=aid(720)))
 THEN RAISE EXCEPTION 'HYDRATION_MIXED_COHORT'; END IF;
 SELECT id INTO before_a FROM public.turma_disciplinas WHERE turma_id=aid(740) AND curso_matriz_id=aid(720);
 SELECT id INTO before_b FROM public.turma_disciplinas WHERE turma_id=aid(741) AND curso_matriz_id=aid(721);
 -- Exercise the real wrapper; its underlying validator is the fixture stub.
 SELECT * INTO published FROM public.curriculo_publish_atomic_v2(aid(1),aid(701),aid(10),2,false,aid(702));
 IF NOT published.ok THEN RAISE EXCEPTION 'ATOMIC_PUBLISH_FAILED %',published.message; END IF;
 r:=published.sync_summary;
 IF (r->>'updated')::int<>4 OR (r->>'inserted')::int<>0
 OR (SELECT curso_matriz_id FROM public.turma_disciplinas WHERE id=before_a)<>aid(730)
 OR (SELECT curso_matriz_id FROM public.turma_disciplinas WHERE id=before_b)<>aid(731)
 THEN RAISE EXCEPTION 'REPUBLICATION_LOST_COHORT_OR_ID %',r; END IF;
 IF (SELECT array_agg(curso_matriz_id ORDER BY curso_matriz_id) FROM public.turma_disciplinas WHERE turma_id=aid(745)) IS DISTINCT FROM ARRAY[aid(720),aid(722)] THEN RAISE EXCEPTION 'ARCHIVED_OFFERINGS_CHANGED'; END IF;
 BEGIN
  PERFORM public.curriculo_set_turma_cohort_choice(aid(1),aid(745),aid(703),jsonb_build_object('lingua_estrangeira',aid(710)));
  RAISE EXCEPTION 'ARCHIVED_CHOICE_ACCEPTED';
 EXCEPTION WHEN check_violation THEN IF SQLERRM<>'CURRICULAR_TURMA_NOT_OPERATIONAL' THEN RAISE; END IF; END;
 r:=public.curriculo_sync_published_offerings(aid(1),aid(701),aid(10),aid(702));
 IF (r->>'updated')::int<>0 OR (r->>'inserted')::int<>0
 OR (SELECT count(*) FROM public.turma_disciplinas WHERE turma_id IN(aid(740),aid(741)))<>4
 THEN RAISE EXCEPTION 'REPUBLICATION_NOT_IDEMPOTENT %',r; END IF;
 -- Direct table UPDATE must fail even with a valid authenticated tenant.
 BEGIN
  UPDATE public.turmas SET opcoes_curriculares_turma=jsonb_build_object('lingua_estrangeira',aid(711))
   WHERE id=aid(740) AND escola_id=aid(1);
  RAISE EXCEPTION 'DIRECT_CHOICE_BYPASS_ACCEPTED';
 EXCEPTION WHEN insufficient_privilege THEN
  IF SQLERRM<>'CURRICULAR_COHORT_USE_CANONICAL_WRITER' THEN RAISE; END IF;
 END;
 -- Unchanged choices must not block ordinary updates.
 UPDATE public.turmas SET opcoes_curriculares_turma=opcoes_curriculares_turma
   WHERE id=aid(740) AND escola_id=aid(1);
 PERFORM set_config('app.denied_turma',aid(740)::text,true);
 BEGIN
  PERFORM public.curriculo_set_turma_cohort_choice(aid(1),aid(740),aid(703),
    jsonb_build_object('lingua_estrangeira',aid(710)));
  RAISE EXCEPTION 'WRITER_POLO_BYPASS_ACCEPTED';
 EXCEPTION WHEN insufficient_privilege THEN
  IF SQLERRM<>'CURRICULO_FORBIDDEN' THEN RAISE; END IF;
 END;
 PERFORM set_config('app.denied_turma','',true);
 -- Divergent choice is refused without altering the stored intent or offering.
 BEGIN
  PERFORM public.curriculo_set_turma_cohort_choice(aid(1),aid(740),aid(703),
    jsonb_build_object('lingua_estrangeira',aid(711)));
  RAISE EXCEPTION 'WRITER_DIVERGENT_CHOICE_ACCEPTED';
 EXCEPTION WHEN check_violation THEN
  IF SQLERRM<>'CURRICULAR_COHORT_OFFERING_REVIEW_REQUIRED' THEN RAISE; END IF;
 END;
 IF (SELECT opcoes_curriculares_turma->>'lingua_estrangeira' FROM public.turmas WHERE id=aid(740))<>aid(710)::text
   OR (SELECT count(*) FROM public.turma_disciplinas WHERE turma_id=aid(740))<>2
 THEN RAISE EXCEPTION 'WRITER_DIVERGENT_CHOICE_PARTIAL'; END IF;
 r:=public.curriculo_set_turma_cohort_choice(aid(1),aid(740),aid(703),
   jsonb_build_object('lingua_estrangeira',aid(710)));
 IF (r->>'requires_review')::boolean IS NOT FALSE
   OR (SELECT count(*) FROM public.turma_disciplinas WHERE turma_id=aid(740))<>2
 THEN RAISE EXCEPTION 'WRITER_MATCHING_CHOICE_WRONG %',r; END IF;
 r:=public.curriculo_set_turma_cohort_choice(aid(1),aid(740),aid(703),
   jsonb_build_object('lingua_estrangeira',aid(710)));
 IF r->>'ok'<>'true' OR (SELECT count(*) FROM public.turma_disciplinas WHERE turma_id=aid(740))<>2
 THEN RAISE EXCEPTION 'WRITER_NOT_IDEMPOTENT %',r; END IF;
 BEGIN
  PERFORM public.curriculo_set_turma_cohort_choice(aid(1),aid(740),aid(703),'{}'::jsonb);
  RAISE EXCEPTION 'WRITER_EMPTY_ACCEPTED';
 EXCEPTION WHEN check_violation THEN
  IF SQLERRM<>'CURRICULAR_COHORT_CHOICE_REQUIRED_OR_INVALID' THEN RAISE; END IF;
 END;
 BEGIN
  PERFORM public.curriculo_set_turma_cohort_choice(aid(1),aid(740),aid(703),
    jsonb_build_object('lingua_estrangeira',aid(712)));
  RAISE EXCEPTION 'WRITER_OUTSIDE_GROUP_ACCEPTED';
 EXCEPTION WHEN check_violation THEN
  IF SQLERRM<>'CURRICULAR_COHORT_CHOICE_REQUIRED_OR_INVALID' THEN RAISE; END IF;
 END;
 BEGIN
  PERFORM public.curriculo_set_turma_cohort_choice(aid(1),aid(740),aid(703),
    jsonb_build_object('grupo_inexistente',aid(710)));
  RAISE EXCEPTION 'WRITER_UNKNOWN_GROUP_ACCEPTED';
 EXCEPTION WHEN check_violation THEN
  IF SQLERRM<>'CURRICULAR_COHORT_CHOICE_REQUIRED_OR_INVALID' THEN RAISE; END IF;
 END;
 BEGIN
  PERFORM public.curriculo_set_turma_cohort_choice(aid(1),aid(740),aid(703),
    jsonb_build_object('lingua_estrangeira','not-a-uuid'));
  RAISE EXCEPTION 'WRITER_BAD_UUID_ACCEPTED';
 EXCEPTION WHEN check_violation THEN
  IF SQLERRM<>'CURRICULAR_COHORT_CHOICE_REQUIRED_OR_INVALID' THEN RAISE; END IF;
 END;
 BEGIN
  PERFORM public.curriculo_set_turma_cohort_choice(aid(2),aid(740),aid(703),
    jsonb_build_object('lingua_estrangeira',aid(710)));
  RAISE EXCEPTION 'WRITER_CROSS_TENANT_ACCEPTED';
 EXCEPTION WHEN insufficient_privilege THEN
  IF SQLERRM<>'CURRICULO_FORBIDDEN' THEN RAISE; END IF;
 END;
 BEGIN
  PERFORM public.curriculo_set_turma_cohort_choice(aid(1),aid(740),aid(700),
    jsonb_build_object('lingua_estrangeira',aid(710)));
  RAISE EXCEPTION 'WRITER_STALE_CURRICULUM_ACCEPTED';
 EXCEPTION WHEN serialization_failure THEN
  IF SQLERRM<>'CURRICULO_CHANGED' THEN RAISE; END IF;
 END;
 IF (SELECT opcoes_curriculares_turma->>'lingua_estrangeira' FROM public.turmas WHERE id=aid(740))<>aid(710)::text
   OR (SELECT count(*) FROM public.turma_disciplinas WHERE turma_id=aid(740))<>2
 THEN RAISE EXCEPTION 'WRITER_PARTIAL_WRITE'; END IF;
 -- Missing selection, unknown discipline or unknown group must not hydrate.
 BEGIN
  INSERT INTO public.turmas(id,escola_id,curso_id,classe_id,ano_letivo_id,session_id,ano_letivo)
  VALUES(aid(742),aid(1),aid(701),aid(702),aid(10),aid(10),2026);
  RAISE EXCEPTION 'MISSING_CHOICE_ACCEPTED';
 EXCEPTION WHEN check_violation THEN
  IF SQLERRM<>'CURRICULAR_COHORT_CHOICE_REQUIRED_OR_INVALID' THEN RAISE; END IF;
 END;
 BEGIN
  INSERT INTO public.turmas(id,escola_id,curso_id,classe_id,ano_letivo_id,session_id,ano_letivo,opcoes_curriculares_turma)
  VALUES(aid(743),aid(1),aid(701),aid(702),aid(10),aid(10),2026,jsonb_build_object('lingua_estrangeira',aid(999)));
  RAISE EXCEPTION 'INVALID_CHOICE_ACCEPTED';
 EXCEPTION WHEN check_violation THEN
  IF SQLERRM<>'CURRICULAR_COHORT_CHOICE_REQUIRED_OR_INVALID' THEN RAISE; END IF;
 END;
 -- Legacy ungrouped curriculum remains unchanged, no new requirement.
 IF internal.curricular_cohort_matrix_ids_v1(aid(1),aid(20),NULL) IS DISTINCT FROM ARRAY[aid(60)]
 THEN RAISE EXCEPTION 'LEGACY_RESOLUTION_WRONG'; END IF;
 BEGIN
  PERFORM internal.curricular_cohort_matrix_ids_v1(aid(2),aid(740),NULL);
  RAISE EXCEPTION 'CROSS_TENANT_ACCEPTED';
 EXCEPTION WHEN check_violation THEN
  IF SQLERRM<>'CURRICULAR_COHORT_CONTEXT_INVALID' THEN RAISE; END IF;
 END;
 -- A new published version that drops the group is rejected rather than
 -- reverting to the legacy behaviour and re-introducing both options.
 BEGIN
  INSERT INTO public.curso_curriculos(id,escola_id,curso_id,ano_letivo_id,classe_id,version,status)
  VALUES(aid(704),aid(1),aid(701),aid(10),aid(702),3,'draft');
  INSERT INTO public.curso_matriz(id,escola_id,curso_id,classe_id,disciplina_id,curso_curriculo_id)
  SELECT aid(760+i),aid(1),aid(701),aid(702),aid(710+i),aid(704) FROM generate_series(0,2) i;
  PERFORM public.curriculo_publish_atomic_v2(aid(1),aid(701),aid(10),3,false,aid(702));
  RAISE EXCEPTION 'GROUP_LOSS_ACCEPTED';
 EXCEPTION WHEN check_violation THEN
  IF SQLERRM<>'CURRICULAR_COHORT_CHOICE_REQUIRED_OR_INVALID' THEN RAISE; END IF;
 END;
END $$;
SET CONSTRAINTS ALL IMMEDIATE;
ROLLBACK;
SELECT 'CURRICULAR_COHORT_RESOLUTION_FIXTURE_PASSED' AS marker;
