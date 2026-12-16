-- Synthetic complete finalizer: canonical preset, offerings and classes then begin/commit/retry.
BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='30s';
-- Hosted synthetic test. Install candidate inside the same rollback transaction.
DO $f$ DECLARE s uuid:='4089c237-b2f8-4317-b2d5-8a9db07284af'; a uuid:='9de986e9-b0e1-4ac6-b9f0-a10d84086dfc'; j uuid:=gen_random_uuid(); BEGIN
IF EXISTS(SELECT 1 FROM auth.users WHERE email IS NULL OR email NOT LIKE '%.invalid') OR EXISTS(SELECT 1 FROM public.turmas) OR EXISTS(SELECT 1 FROM public.alunos) OR EXISTS(SELECT 1 FROM public.cursos) THEN RAISE EXCEPTION 'NOT_SYNTHETIC'; END IF;
INSERT INTO auth.sessions(id,user_id,created_at,updated_at) VALUES(j,a,now(),now());
PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',a,'role','authenticated','session_id',j,'app_metadata',jsonb_build_object('escola_id',s))::text,true);
PERFORM set_config('request.jwt.claim.sub',a::text,true);
END $f$;
SET LOCAL ROLE authenticated;
DO $t$ DECLARE s uuid:='4089c237-b2f8-4317-b2d5-8a9db07284af'; y uuid:='610d003e-3a7e-444e-a7b5-245fc8a8edad'; c uuid; cl uuid; r jsonb; t uuid; o uuid; v integer; p jsonb; BEGIN
r:=public.curriculo_install_orchestrated(s,'esg_ciclo1',y,true,false,NULL,'{}'::jsonb,'academic-domino-fixture');
IF r->>'ok'<>'true' THEN RAISE EXCEPTION 'INSTALL_FAILED %',r; END IF;
c:=(r->'applied'->>'curso_id')::uuid;
o:=public.ensure_k12_course_offering(s,c,'esg_ciclo1'); IF o IS NULL THEN RAISE EXCEPTION 'OFFERING_NOT_CONFIGURED'; END IF;
SELECT id INTO cl FROM public.classes WHERE escola_id=s AND curso_id=c ORDER BY numero LIMIT 1;
SELECT version INTO STRICT v FROM public.curso_curriculos WHERE escola_id=s AND curso_id=c AND classe_id=cl AND ano_letivo_id=y AND status='published';
r:=public.gerar_turmas_from_curriculo(s,c,2026,jsonb_build_object('capacidadeMaxima',43,'turmas',jsonb_build_array(jsonb_build_object('classeId',cl,'turno','M','quantidade',1))),'academic-domino-generate');
IF r->>'ok'<>'true' THEN RAISE EXCEPTION 'GENERATION_FAILED %',r; END IF;
t:=(r->'turmas'->0->>'id')::uuid;
IF NOT EXISTS(SELECT 1 FROM public.turmas WHERE id=t AND curso_id=c AND classe_id=cl AND escola_id=s AND ano_letivo_id=y AND capacidade_maxima=43) THEN RAISE EXCEPTION 'COURSE_IDENTITY_OR_CAPACITY_LOST'; END IF;
PERFORM set_config('domino.fixture',jsonb_build_object('s',s,'y',y,'c',c,'cl',cl,'v',v,'t',t)::text,true);
END $t$;
RESET ROLE;

INSERT INTO public.configuracoes_escola(escola_id,estrutura,tipo_presenca,periodo_tipo)
VALUES('4089c237-b2f8-4317-b2d5-8a9db07284af','classes','secao','trimestre') ON CONFLICT(escola_id) DO NOTHING;
SET LOCAL ROLE service_role;
SELECT set_config('request.jwt.claims','{"role":"service_role"}',true);
DO $test$
DECLARE f jsonb:=current_setting('domino.fixture')::jsonb; s uuid:=(f->>'s')::uuid; y uuid:=(f->>'y')::uuid; c uuid:=(f->>'c')::uuid; cl uuid:=(f->>'cl')::uuid;
 a uuid:='9de986e9-b0e1-4ac6-b9f0-a10d84086dfc'; attempt uuid:=gen_random_uuid(); h text:=repeat('a',64); p jsonb; fin jsonb; r jsonb; retry jsonb; snapshots jsonb;
BEGIN
 p:=jsonb_build_array(jsonb_build_object('curso_id',c,'classe_id',cl,'turno','M','quantidade',1,'choices','{}'::jsonb));
 fin:=jsonb_build_object('matricula',2000,'mensalidade',15000,'dia',5,'due',jsonb_build_object('mode','specific'),'expected',jsonb_build_object('common_day',NULL,'rules','[]'::jsonb),'prices',jsonb_build_array(jsonb_build_object('curso_id',c,'classe_id',cl,'valor_matricula',3000,'valor_mensalidade',22000,'dia_vencimento',20)));
 r:=public.klasse_onboarding_finalize_v1(s,2026,y,a,attempt,h,'begin');
 IF r->>'finance_contract'<>'2' OR r->>'completed'<>'false' THEN RAISE EXCEPTION 'BEGIN_INVALID %',r; END IF;
 BEGIN PERFORM public.klasse_onboarding_finalize_v1(s,2026,y,a,gen_random_uuid(),h,'begin'); RAISE EXCEPTION 'SECOND_LEASE_ACCEPTED'; EXCEPTION WHEN lock_not_available THEN NULL; END;
 BEGIN
  PERFORM public.klasse_onboarding_finalize_v1(s,2026,y,a,attempt,h,'commit',p,jsonb_set(fin,'{expected,common_day}','7'::jsonb),'{}');
  RAISE EXCEPTION 'STALE_COMMIT_ACCEPTED';
 EXCEPTION WHEN serialization_failure THEN NULL; END;
 IF EXISTS(SELECT 1 FROM public.financeiro_tabelas WHERE escola_id=s) OR EXISTS(SELECT 1 FROM public.audit_logs WHERE escola_id=s AND action='ONBOARDING_FINALIZADO') THEN RAISE EXCEPTION 'STALE_COMMIT_PARTIAL_WRITE'; END IF;
 r:=public.klasse_onboarding_finalize_v1(s,2026,y,a,attempt,h,'commit',p,fin,'{"fixture":true}');
 IF r->>'completed'<>'true' OR r->'summary'->'finance'->>'ok'<>'true' THEN RAISE EXCEPTION 'COMMIT_INVALID %',r; END IF;
 SELECT jsonb_agg(to_jsonb(ft) ORDER BY id) INTO snapshots FROM public.financeiro_tabelas ft WHERE escola_id=s;
 retry:=public.klasse_onboarding_finalize_v1(s,2026,y,a,gen_random_uuid(),h,'begin');
 IF retry->'summary' IS DISTINCT FROM r->'summary' OR retry->>'completed'<>'true' THEN RAISE EXCEPTION 'RETRY_MISMATCH'; END IF;
 BEGIN PERFORM public.klasse_onboarding_finalize_v1(s,2026,y,a,gen_random_uuid(),repeat('b',64),'begin'); RAISE EXCEPTION 'CHANGED_RETRY_ACCEPTED'; EXCEPTION WHEN check_violation THEN NULL; END;
 IF snapshots IS DISTINCT FROM (SELECT jsonb_agg(to_jsonb(ft) ORDER BY id) FROM public.financeiro_tabelas ft WHERE escola_id=s)
 OR (SELECT count(*) FROM public.financeiro_tabelas WHERE escola_id=s)<>2
 OR NOT EXISTS(SELECT 1 FROM public.financeiro_tabelas WHERE escola_id=s AND classe_id=cl AND dia_vencimento=20 AND valor_mensalidade=22000)
 OR NOT EXISTS(SELECT 1 FROM public.financeiro_tabelas WHERE escola_id=s AND classe_id IS NULL AND curso_id IS NULL AND dia_vencimento=5 AND valor_mensalidade=15000)
 OR (SELECT count(*) FROM public.audit_logs WHERE escola_id=s AND action='ONBOARDING_FINALIZADO')<>1
 OR NOT EXISTS(SELECT 1 FROM public.escolas WHERE id=s AND onboarding_finalizado AND NOT needs_academic_setup)
 THEN RAISE EXCEPTION 'COMPLETION_NOT_ATOMIC'; END IF;
END $test$;
RESET ROLE;
SELECT 'onboarding_finalizer_atomic_replay_stale_pass' result;
ROLLBACK;
