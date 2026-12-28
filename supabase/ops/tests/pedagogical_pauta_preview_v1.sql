-- Execute in homologação only, inside the same transaction as candidate.
-- Synthetic QA #844 roster has one enrolled pupil and two written grades.
UPDATE klasse_presence_private.institutional_staff_rollout SET pedagogical_academic_documents_enabled=true
 WHERE school_id=(SELECT id FROM public.escolas WHERE slug='qa-estevao-aula-conjunta');
DO $setup$
DECLARE e uuid; u uuid; ses uuid; y uuid; t uuid; offer uuid; other_e uuid; other_y uuid; other_t uuid; prof uuid; prof_ses uuid;
BEGIN
 SELECT id INTO STRICT e FROM public.escolas WHERE slug='qa-estevao-aula-conjunta';
 SELECT id,session_id INTO STRICT t,y FROM public.turmas WHERE escola_id=e AND nome='[QA #844] CEJ';
 SELECT eu.user_id,s.id INTO u,ses FROM public.escola_users eu JOIN auth.users au ON au.id=eu.user_id
 JOIN auth.sessions s ON s.user_id=eu.user_id WHERE eu.escola_id=e AND eu.papel='diretor_pedagogico'
 AND au.banned_until IS NULL AND (s.not_after IS NULL OR s.not_after>now()) ORDER BY s.updated_at DESC LIMIT 1;
 IF u IS NULL OR ses IS NULL THEN RAISE EXCEPTION 'QA DP session missing'; END IF;
 SELECT a.turma_disciplina_id INTO STRICT offer FROM public.avaliacoes a JOIN public.notas n ON n.avaliacao_id=a.id AND n.escola_id=a.escola_id
 JOIN public.turma_disciplinas td ON td.id=a.turma_disciplina_id WHERE a.escola_id=e AND td.turma_id=t GROUP BY a.turma_disciplina_id;
 SELECT e1.id,t1.session_id,t1.id INTO other_e,other_y,other_t FROM public.escolas e1 JOIN public.turmas t1 ON t1.escola_id=e1.id
 WHERE e1.slug='klasse-homologacao-alfa' ORDER BY t1.id LIMIT 1;
 SELECT eu.user_id,s.id INTO prof,prof_ses FROM public.escola_users eu JOIN auth.sessions s ON s.user_id=eu.user_id
 WHERE eu.escola_id=other_e AND eu.papel='professor' ORDER BY s.updated_at DESC LIMIT 1;
 PERFORM set_config('qa.pauta.school',e::text,true);
 PERFORM set_config('qa.pauta.year',y::text,true);
 PERFORM set_config('qa.pauta.turma',t::text,true);
 PERFORM set_config('qa.pauta.offer',offer::text,true);
 PERFORM set_config('qa.pauta.other_school',other_e::text,true);
 PERFORM set_config('qa.pauta.other_year',other_y::text,true);
 PERFORM set_config('qa.pauta.other_turma',other_t::text,true);
 PERFORM set_config('qa.pauta.prof_claim',jsonb_build_object('sub',prof,'role','authenticated','session_id',prof_ses,'escola_id',other_e)::text,true);
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',u,'role','authenticated','session_id',ses,'escola_id',e)::text,true);
END $setup$;
SET LOCAL ROLE authenticated;
DO $test$
DECLARE e uuid:=current_setting('qa.pauta.school')::uuid;y uuid:=current_setting('qa.pauta.year')::uuid;t uuid:=current_setting('qa.pauta.turma')::uuid;
 offer uuid:=current_setting('qa.pauta.offer')::uuid;other_e uuid:=current_setting('qa.pauta.other_school')::uuid;other_y uuid:=current_setting('qa.pauta.other_year')::uuid;other_t uuid:=current_setting('qa.pauta.other_turma')::uuid;
 x jsonb; c text;
BEGIN
 IF NOT public.klasse_auth_session_live() THEN RAISE EXCEPTION 'QA session invalid'; END IF;
 IF (SELECT count(*) FROM public.matriculas WHERE turma_id=t AND escola_id=e)<>0 THEN RAISE EXCEPTION 'raw RLS fence failed'; END IF;
 x:=public.klasse_pedagogical_pauta_preview_v1(e,y,t,'scope',null,null);
 IF x?'roster' OR x->>'turma_id'<>t::text THEN RAISE EXCEPTION 'model scope exposes data'; END IF;
 x:=public.klasse_pedagogical_pauta_preview_v1(e,y,t,'trimestral',1,null);
 IF jsonb_array_length(x->'roster')<>1 OR jsonb_array_length(x->'notes')<>2
 OR x->'roster'->0->'alunos'?'data_nascimento' OR x->'roster'->0->'alunos'?'bi'
 THEN RAISE EXCEPTION 'quarterly roster/grades not exact/minimal'; END IF;
 x:=public.klasse_pedagogical_pauta_preview_v1(e,y,t,'mini',1,offer);
 IF jsonb_array_length(x->'roster')<>1 OR jsonb_array_length(x->'notes')<>2 OR jsonb_array_length(x->'offering_ids')<>1
 THEN RAISE EXCEPTION 'mini scoped roster/grades not exact'; END IF;
 x:=public.klasse_pedagogical_pauta_preview_v1(e,y,t,'anual',null,null);
 IF jsonb_array_length(x->'roster')<>1 THEN RAISE EXCEPTION 'annual roster not exact'; END IF;
 BEGIN PERFORM public.klasse_pedagogical_pauta_preview_v1(other_e,other_y,other_t,'scope',null,null);
  RAISE EXCEPTION 'cross tenant allowed'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM public.klasse_pedagogical_pauta_preview_v1(e,other_y,t,'scope',null,null);
  RAISE EXCEPTION 'cross year allowed'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM public.klasse_pedagogical_pauta_preview_v1(e,y,t,'trimestral',8,null);
  RAISE EXCEPTION 'invalid term accepted'; EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 PERFORM set_config('request.jwt.claims',(auth.jwt()||jsonb_build_object('session_id','00000000-0000-4000-8000-000000000001'))::text,true);
 IF public.klasse_auth_session_live() THEN RAISE EXCEPTION 'stale session unexpectedly live'; END IF;
 BEGIN PERFORM public.klasse_pedagogical_pauta_preview_v1(e,y,t,'scope',null,null);
   RAISE EXCEPTION 'stale session allowed'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 PERFORM set_config('request.jwt.claims',current_setting('qa.pauta.prof_claim'),true);
 IF NOT public.klasse_auth_session_live() THEN RAISE EXCEPTION 'QA professor session invalid'; END IF;
 BEGIN PERFORM public.klasse_pedagogical_pauta_preview_v1(other_e,other_y,other_t,'scope',null,null);
  RAISE EXCEPTION 'professor allowed to read full class document'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $test$;
RESET ROLE;
SELECT 'PAUTA_PREVIEW_QA_OK' as outcome,has_function_privilege('anon','public.klasse_pedagogical_pauta_preview_v1(uuid,uuid,uuid,text,integer,uuid)','EXECUTE') AS anon,has_function_privilege('service_role','public.klasse_pedagogical_pauta_preview_v1(uuid,uuid,uuid,text,integer,uuid)','EXECUTE') AS service_role;
