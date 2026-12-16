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
DO $install$ DECLARE s uuid:='4089c237-b2f8-4317-b2d5-8a9db07284af'; y uuid:='610d003e-3a7e-444e-a7b5-245fc8a8edad'; r jsonb;c uuid; BEGIN
r:=public.curriculo_install_orchestrated(s,'primario_generico',y,true,false,NULL,'{}'::jsonb,'primary-scale-fixture');
IF r->>'ok'<>'true' THEN RAISE EXCEPTION 'INSTALL_FAILED %',r; END IF;
c:=(r->'applied'->>'curso_id')::uuid;
IF public.ensure_k12_course_offering(s,c,'primario_generico') IS NULL THEN RAISE EXCEPTION 'OFFERING_NOT_CONFIGURED'; END IF;
PERFORM set_config('primary.course',c::text,true);
END $install$;
RESET ROLE;
-- Use real frozen model resolution; no disabled triggers or edits to published matrices.
DO $models$ DECLARE s uuid:='4089c237-b2f8-4317-b2d5-8a9db07284af'; c uuid:=current_setting('primary.course')::uuid; two jsonb:='[{"code":"MAC","peso":50,"ativo":true},{"code":"NPT","peso":50,"ativo":true}]'; one jsonb:='[{"code":"MAC","peso":100,"ativo":true}]'; n integer; BEGIN
FOR n IN 5..6 LOOP
INSERT INTO public.modelos_avaliacao(escola_id,curso_id,nome,tipo,componentes,regras,formula,is_default) VALUES(s,c,'Synthetic RAA '||n,'trimestral',two,jsonb_build_object('raa_profile',CASE WHEN n=5 THEN 'transition' ELSE 'exam_class' END),jsonb_build_object('raa_106_26_periods',jsonb_build_object('1',two,'2',two,'3',CASE WHEN n=5 THEN two ELSE one END)),false);
END LOOP;
END $models$;
UPDATE public.modelos_avaliacao SET is_default=false WHERE curso_id=current_setting('primary.course')::uuid AND tipo='trimestral';
UPDATE public.modelos_avaliacao SET is_default=true WHERE curso_id=current_setting('primary.course')::uuid AND nome='Synthetic RAA 5';
SET LOCAL ROLE authenticated;
DO $generate$ DECLARE s uuid:='4089c237-b2f8-4317-b2d5-8a9db07284af'; c uuid:=current_setting('primary.course')::uuid; cl uuid; r jsonb; t uuid; BEGIN
SELECT id INTO STRICT cl FROM public.classes WHERE escola_id=s AND curso_id=c AND numero=5;
r:=public.gerar_turmas_from_curriculo(s,c,2026,jsonb_build_object('capacidadeMaxima',43,'turmas',jsonb_build_array(jsonb_build_object('classeId',cl,'turno','M','quantidade',1))),'primary-scale-generate-5');
IF r->>'ok'<>'true' THEN RAISE EXCEPTION 'GENERATE_FAILED %',r; END IF;
t:=(r->'turmas'->0->>'id')::uuid;
IF NOT EXISTS(SELECT 1 FROM public.turma_disciplinas td WHERE td.turma_id=t AND td.avaliacao_modelo_snapshot->'formula' ? 'raa_106_26_periods' AND td.avaliacao_modelo_snapshot->'regras'->>'raa_profile'='transition') THEN RAISE EXCEPTION 'MARKER_NOT_INSTALLED 5'; END IF;
END $generate$;
RESET ROLE;
UPDATE public.modelos_avaliacao SET is_default=false WHERE curso_id=current_setting('primary.course')::uuid AND tipo='trimestral';
UPDATE public.modelos_avaliacao SET is_default=true WHERE curso_id=current_setting('primary.course')::uuid AND nome='Synthetic RAA 6';
SET LOCAL ROLE authenticated;
DO $generate$ DECLARE s uuid:='4089c237-b2f8-4317-b2d5-8a9db07284af'; c uuid:=current_setting('primary.course')::uuid; cl uuid; r jsonb; t uuid; BEGIN
SELECT id INTO STRICT cl FROM public.classes WHERE escola_id=s AND curso_id=c AND numero=6;
r:=public.gerar_turmas_from_curriculo(s,c,2026,jsonb_build_object('capacidadeMaxima',43,'turmas',jsonb_build_array(jsonb_build_object('classeId',cl,'turno','M','quantidade',1))),'primary-scale-generate-6');
IF r->>'ok'<>'true' THEN RAISE EXCEPTION 'GENERATE_FAILED %',r; END IF;
t:=(r->'turmas'->0->>'id')::uuid;
IF NOT EXISTS(SELECT 1 FROM public.turma_disciplinas td WHERE td.turma_id=t AND td.avaliacao_modelo_snapshot->'formula' ? 'raa_106_26_periods' AND td.avaliacao_modelo_snapshot->'regras'->>'raa_profile'='exam_class') THEN RAISE EXCEPTION 'MARKER_NOT_INSTALLED 6'; END IF;
END $generate$;
RESET ROLE;
-- Delete exactly one synthetic MAC per class so reviewed publication must recreate it.
DO $remove$ DECLARE c uuid:=current_setting('primary.course')::uuid; n integer; a_id uuid; BEGIN
FOR n IN 5..6 LOOP
 SELECT a.id INTO STRICT a_id FROM public.avaliacoes a JOIN public.turma_disciplinas td ON td.id=a.turma_disciplina_id AND td.escola_id=a.escola_id
 JOIN public.turmas t ON t.id=td.turma_id AND t.escola_id=td.escola_id JOIN public.classes cl ON cl.id=t.classe_id AND cl.escola_id=t.escola_id
 WHERE t.curso_id=c AND cl.numero=n AND td.avaliacao_modelo_snapshot->'formula' ? 'raa_106_26_periods' AND a.trimestre=3 AND a.tipo='MAC' AND a.nota_max=10 ORDER BY a.id LIMIT 1;
 DELETE FROM public.avaliacoes WHERE id=a_id;
END LOOP;
END $remove$;
SET LOCAL ROLE authenticated;
DO $verify$ DECLARE s uuid:='4089c237-b2f8-4317-b2d5-8a9db07284af'; y uuid:='610d003e-3a7e-444e-a7b5-245fc8a8edad'; c uuid:=current_setting('primary.course')::uuid; cl uuid; v integer;n integer;p jsonb;r record;results jsonb:='[]'; BEGIN
FOR n IN 5..6 LOOP
 SELECT id INTO STRICT cl FROM public.classes WHERE escola_id=s AND curso_id=c AND numero=n;
 SELECT version INTO STRICT v FROM public.curso_curriculos WHERE escola_id=s AND curso_id=c AND ano_letivo_id=y AND classe_id=cl AND status='published';
 p:=public.curriculum_assessment_preview_v1(s,c,y,v,cl);
 IF (p->>'assessments_created')::int<>1 OR p#>>'{items,0,nota_max}'<>'10' OR p#>>'{items,0,tipo}'<>'MAC' OR p#>>'{items,0,trimestre}'<>'3' THEN RAISE EXCEPTION 'PRIMARY_PREVIEW_MISMATCH % %',n,p; END IF;
 SELECT * INTO STRICT r FROM public.curriculo_publish_reviewed_v1(s,c,y,v,cl,p->>'digest');
 IF r.ok IS DISTINCT FROM true OR (r.sync_summary->>'assessments_created')::int<>1 THEN RAISE EXCEPTION 'PRIMARY_WRITER_MISMATCH % %',n,r; END IF;
 IF (public.curriculum_assessment_preview_v1(s,c,y,v,cl)->>'assessments_created')::int<>0 THEN RAISE EXCEPTION 'PRIMARY_DUPLICATE_IMPACT %',n; END IF;
 IF EXISTS(SELECT 1 FROM public.avaliacoes a JOIN public.turma_disciplinas td ON td.id=a.turma_disciplina_id AND td.escola_id=a.escola_id JOIN public.turmas t ON t.id=td.turma_id AND t.escola_id=td.escola_id WHERE t.curso_id=c AND t.classe_id=cl AND td.avaliacao_modelo_snapshot->'formula' ? 'raa_106_26_periods' AND (a.nota_max<>10 OR (n=6 AND a.trimestre=3 AND a.tipo='NPT'))) THEN RAISE EXCEPTION 'PRIMARY_SCALE_OR_EXAM_PROFILE_CHANGED %',n; END IF;
 results:=results||jsonb_build_array(jsonb_build_object('classe',n,'preview',1,'writer',1,'nota_max',10,'profile',CASE WHEN n=5 THEN 'transition' ELSE 'exam_class' END));
END LOOP;
PERFORM set_config('primary.result',results::text,true);
END $verify$;
RESET ROLE;
SELECT current_setting('primary.result')::jsonb AS result;
ROLLBACK;
