BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='30s';
-- Hosted synthetic test. Install the final candidate in the same rollback transaction.
-- Optional transaction-local settings: klasse.profile_size=1|5|25;
-- klasse.profile_preview_only=on; track_functions=pl|none.
DO $f$ DECLARE s uuid:='4089c237-b2f8-4317-b2d5-8a9db07284af'; a uuid:='9de986e9-b0e1-4ac6-b9f0-a10d84086dfc'; j uuid:=gen_random_uuid(); BEGIN
IF EXISTS(SELECT 1 FROM auth.users WHERE email IS NULL OR email NOT LIKE '%.invalid') OR EXISTS(SELECT 1 FROM public.turmas) OR EXISTS(SELECT 1 FROM public.alunos) OR EXISTS(SELECT 1 FROM public.cursos) THEN RAISE EXCEPTION 'NOT_SYNTHETIC'; END IF;
INSERT INTO auth.sessions(id,user_id,created_at,updated_at) VALUES(j,a,now(),now());
PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',a,'role','authenticated','session_id',j,'app_metadata',jsonb_build_object('escola_id',s))::text,true);
PERFORM set_config('request.jwt.claim.sub',a::text,true);
END $f$;
SET LOCAL ROLE authenticated;
DO $t$ DECLARE s uuid:='4089c237-b2f8-4317-b2d5-8a9db07284af'; y uuid:='610d003e-3a7e-444e-a7b5-245fc8a8edad'; c uuid; cl uuid; r jsonb; t uuid; o uuid; v integer; p jsonb; n integer:=coalesce(nullif(current_setting('klasse.profile_size',true),''),'1')::integer; plan jsonb; started timestamptz; generation_ms numeric; BEGIN
r:=public.curriculo_install_orchestrated(s,'esg_ciclo1',y,true,false,NULL,'{}'::jsonb,'academic-domino-fixture');
IF r->>'ok'<>'true' THEN RAISE EXCEPTION 'INSTALL_FAILED %',r; END IF;
c:=(r->'applied'->>'curso_id')::uuid;
o:=public.ensure_k12_course_offering(s,c,'esg_ciclo1'); IF o IS NULL THEN RAISE EXCEPTION 'OFFERING_NOT_CONFIGURED'; END IF;
SELECT id INTO cl FROM public.classes WHERE escola_id=s AND curso_id=c ORDER BY numero LIMIT 1;
SELECT version INTO STRICT v FROM public.curso_curriculos WHERE escola_id=s AND curso_id=c AND classe_id=cl AND ano_letivo_id=y AND status='published';
IF n NOT IN (1,5,25) THEN RAISE EXCEPTION 'INVALID_PROFILE_SIZE'; END IF;
plan:=CASE WHEN n=25 THEN jsonb_build_array(jsonb_build_object('classeId',cl,'turno','M','quantidade',10),jsonb_build_object('classeId',cl,'turno','T','quantidade',10),jsonb_build_object('classeId',cl,'turno','N','quantidade',5)) ELSE jsonb_build_array(jsonb_build_object('classeId',cl,'turno','M','quantidade',n)) END;
PERFORM set_config('klasse.profile_setup',jsonb_build_object('c',c,'cl',cl,'v',v,'plan',plan)::text,true);
END $t$;
DO $generate$ DECLARE s uuid:='4089c237-b2f8-4317-b2d5-8a9db07284af'; y uuid:='610d003e-3a7e-444e-a7b5-245fc8a8edad'; f jsonb:=current_setting('klasse.profile_setup')::jsonb; c uuid:=(f->>'c')::uuid; cl uuid:=(f->>'cl')::uuid; v int:=(f->>'v')::int; plan jsonb:=f->'plan'; n int:=coalesce(nullif(current_setting('klasse.profile_size',true),''),'1')::int; r jsonb;p jsonb;t uuid;started timestamptz;generation_ms numeric; BEGIN
started:=clock_timestamp();
r:=public.gerar_turmas_from_curriculo(s,c,2026,jsonb_build_object('capacidadeMaxima',43,'turmas',plan),'curriculum-profile-generate');
generation_ms:=round(extract(epoch FROM clock_timestamp()-started)*1000,3);
IF jsonb_array_length(r->'turmas') IS DISTINCT FROM n THEN RAISE EXCEPTION 'PROFILE_GENERATION_COUNT %',r; END IF;
PERFORM set_config('klasse.profile_generation_ms',generation_ms::text,true);
IF r->>'ok'<>'true' THEN RAISE EXCEPTION 'GENERATION_FAILED %',r; END IF;
t:=(r->'turmas'->0->>'id')::uuid;
IF NOT EXISTS(SELECT 1 FROM public.turmas WHERE id=t AND curso_id=c AND classe_id=cl AND escola_id=s AND ano_letivo_id=y AND capacidade_maxima=43) THEN RAISE EXCEPTION 'COURSE_IDENTITY_OR_CAPACITY_LOST'; END IF;
p:=public.curriculo_publication_impact_v1(s,c,y,v,cl);
IF (p->>'assessments_created')::int<>0 THEN RAISE EXCEPTION 'DUPLICATE_IMPACT %',p; END IF;
BEGIN PERFORM public.curriculo_publication_impact_v1('bc4c3a28-d60d-43e7-b8f7-24604fe3dfce',c,y,v,cl); RAISE EXCEPTION 'CROSS_TENANT_PREVIEW'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
PERFORM set_config('domino.fixture',jsonb_build_object('s',s,'y',y,'c',c,'cl',cl,'v',v,'t',t,'n',n)::text,true);
END $generate$;
RESET ROLE;

-- Remove one synthetic assessment per turma to exercise the real write path.
DELETE FROM public.avaliacoes WHERE id IN (
 SELECT DISTINCT ON (td.turma_id) a.id FROM public.avaliacoes a
 JOIN public.turma_disciplinas td ON td.id=a.turma_disciplina_id AND td.escola_id=a.escola_id
 JOIN public.turmas t ON t.id=td.turma_id AND t.escola_id=td.escola_id
 WHERE t.curso_id=(current_setting('domino.fixture')::jsonb->>'c')::uuid
 ORDER BY td.turma_id,a.id);
CREATE TEMP TABLE profile_stats_before ON COMMIT DROP AS SELECT * FROM pg_stat_xact_user_functions;
SET LOCAL ROLE authenticated;
DO $profile$
DECLARE f jsonb:=current_setting('domino.fixture')::jsonb; s uuid:=(f->>'s')::uuid;c uuid:=(f->>'c')::uuid;y uuid:=(f->>'y')::uuid;cl uuid:=(f->>'cl')::uuid;v integer:=(f->>'v')::int;n integer:=(f->>'n')::int; p jsonb; r record; started timestamptz; previews numeric[]:='{}'; publish_ms numeric; noop_ms numeric; i integer; before_count bigint; after_count bigint; links bigint;
BEGIN
 SELECT count(*) INTO before_count FROM public.avaliacoes WHERE escola_id=s;
 SELECT count(*) INTO links FROM public.turma_disciplinas td JOIN public.turmas t ON t.id=td.turma_id AND t.escola_id=td.escola_id WHERE t.curso_id=c AND t.escola_id=s;
 FOR i IN 1..3 LOOP
  started:=clock_timestamp();
  p:=public.curriculo_publication_impact_v1(s,c,y,v,cl);
  previews:=array_append(previews,round(extract(epoch FROM clock_timestamp()-started)*1000,3));
  IF (p->>'assessments_created')::integer IS DISTINCT FROM n OR (p->>'turmas')::integer IS DISTINCT FROM n THEN RAISE EXCEPTION 'PROFILE_DIFF_MISMATCH %',p; END IF;
 END LOOP;
 IF current_setting('klasse.profile_preview_only',true)='on' THEN
  PERFORM set_config('klasse.profile_result',jsonb_build_object('turmas',n,'offers',links,'assessments_missing',n,'preview_ms',previews,'generation_ms',current_setting('klasse.profile_generation_ms')::numeric,'publication','not_measured')::text,true);
  RETURN;
 END IF;
 started:=clock_timestamp();
 SELECT * INTO STRICT r FROM public.curriculo_publish_reviewed_v1(s,c,y,v,cl,p->>'digest');
 publish_ms:=round(extract(epoch FROM clock_timestamp()-started)*1000,3);
 IF r.ok IS DISTINCT FROM true OR (r.sync_summary->>'assessments_created')::integer IS DISTINCT FROM n THEN RAISE EXCEPTION 'PROFILE_PUBLICATION_FAILED %',r; END IF;
 SELECT count(*) INTO after_count FROM public.avaliacoes WHERE escola_id=s;
 IF after_count-before_count<>n THEN RAISE EXCEPTION 'PROFILE_COUNT_MISMATCH'; END IF;
 p:=public.curriculo_publication_impact_v1(s,c,y,v,cl);
 IF (p->>'assessments_created')::integer<>0 THEN RAISE EXCEPTION 'PROFILE_DUPLICATE_IMPACT'; END IF;
 started:=clock_timestamp();
 SELECT * INTO STRICT r FROM public.curriculo_publish_reviewed_v1(s,c,y,v,cl,p->>'digest');
 noop_ms:=round(extract(epoch FROM clock_timestamp()-started)*1000,3);
 IF r.ok IS DISTINCT FROM true OR (r.sync_summary->>'assessments_created')::integer IS DISTINCT FROM 0 THEN RAISE EXCEPTION 'PROFILE_NOOP_FAILED %',r; END IF;
 PERFORM set_config('klasse.profile_result',jsonb_build_object('turmas',n,'offers',links,'assessments',after_count,'created',n,'preview_ms',previews,'publish_ms',publish_ms,'noop_publish_ms',noop_ms,'generation_ms',current_setting('klasse.profile_generation_ms')::numeric)::text,true);
END $profile$;
RESET ROLE;
SELECT current_setting('klasse.profile_result')::jsonb AS result,
 (SELECT coalesce(jsonb_agg(to_jsonb(q)),'[]'::jsonb) FROM (
 SELECT s.schemaname,s.funcname,s.calls-coalesce(b.calls,0) AS calls,
 round((s.total_time-coalesce(b.total_time,0))::numeric,3) AS inclusive_ms,
 round((s.self_time-coalesce(b.self_time,0))::numeric,3) AS exclusive_ms
 FROM pg_stat_xact_user_functions s LEFT JOIN profile_stats_before b USING(funcid)
 WHERE s.calls>coalesce(b.calls,0) ORDER BY exclusive_ms DESC LIMIT 12) q) AS function_profile;
ROLLBACK;
