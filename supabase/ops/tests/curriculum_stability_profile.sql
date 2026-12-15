\set ON_ERROR_STOP on
-- ONLY for the disposable PG17 director-authority fixture (batch_id is synthetic).
-- No production data; rollback all writes; track_functions is transaction-local.
-- Inclusive total_time is not additive across nested functions.
BEGIN;
SET LOCAL track_functions='pl';
DO $$ BEGIN
 IF to_regprocedure('public.batch_id(integer)') IS NULL
 OR NOT EXISTS (SELECT 1 FROM public.curso_curriculos WHERE id=public.batch_id(341)
   AND escola_id=public.batch_id(1) AND status='published')
 THEN RAISE EXCEPTION 'CURRICULUM_PROFILE_REQUIRES_DISPOSABLE_FIXTURE'; END IF;
END $$;
SELECT set_config('request.jwt.claims',jsonb_build_object('sub',batch_id(54),'escola_id',batch_id(1))::text,true);
SET LOCAL ROLE authenticated;
SELECT public.curriculo_ensure_editable_class(batch_id(1),batch_id(301),batch_id(311),batch_id(31))->>'draftCurriculoId' AS draft_id \gset
SELECT version FROM public.curso_curriculos WHERE id=:'draft_id'::uuid \gset
SELECT public.curriculo_self_service_batch_v1(batch_id(1),batch_id(31),
 jsonb_build_array(jsonb_build_object('cursoId',batch_id(301),'classeId',batch_id(311),'draftOnly',true)),
 NULL,'[{"nome":"Disciplina Perfil Sintetico","carga":3,"classificacao":"core"}]'::jsonb,NULL)->>'revision' AS revision \gset
SELECT (public.curriculo_self_service_batch_v1(batch_id(1),batch_id(31),
 jsonb_build_array(jsonb_build_object('cursoId',batch_id(301),'classeId',batch_id(311),'draftOnly',true)),
 NULL,'[{"nome":"Disciplina Perfil Sintetico","carga":3,"classificacao":"core"}]'::jsonb,:'revision')->>'ok')::boolean AS applied \gset
\if :applied
\else
 DO $$ BEGIN RAISE EXCEPTION 'PROFILE_DRAFT_EDIT_FAILED'; END $$;
\endif
RESET ROLE;
CREATE TEMP TABLE curriculum_profile_before ON COMMIT DROP AS
 SELECT funcid,calls,total_time,self_time FROM pg_stat_xact_user_functions;
SET LOCAL ROLE authenticated;
\timing on
SELECT ok,message FROM public.curriculo_publish_atomic_v2(batch_id(1),batch_id(301),batch_id(31),:version,false,batch_id(311)) \gset
\timing off
\if :ok
\else
 DO $$ BEGIN RAISE EXCEPTION 'PROFILE_PUBLICATION_REJECTED'; END $$;
\endif
RESET ROLE;
SELECT s.schemaname,s.funcname,s.calls-coalesce(b.calls,0) AS calls,
 round((s.total_time-coalesce(b.total_time,0))::numeric,3) AS inclusive_ms,
 round((s.self_time-coalesce(b.self_time,0))::numeric,3) AS exclusive_ms
FROM pg_stat_xact_user_functions s LEFT JOIN curriculum_profile_before b USING(funcid)
WHERE s.calls>coalesce(b.calls,0)
ORDER BY exclusive_ms DESC, s.funcname;
ROLLBACK;
SELECT 'PASS: synthetic publication profiling with transaction rollback; not a hosted latency SLA' AS result;
