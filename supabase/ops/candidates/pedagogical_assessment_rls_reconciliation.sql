-- Forward-only candidate. Preserve the legacy curriculum self-service gate,
-- the canonical assessment shape, the session/tenant policies and all triggers.
-- Extend only the restricted curriculum writer for exact DP classes.create.
-- No new grants and no change to the curricular publication/polo prohibition.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL search_path=pg_catalog,public;
DO $reconcile$
DECLARE
 p record;
 v_old text;
 v_scope constant text := $scope$(
   current_user = 'klasse_curriculum_writer'
   AND avaliacoes.escola_id = public.current_tenant_escola_id()
   AND public.klasse_auth_session_live()
   AND EXISTS (
     SELECT 1 FROM public.klasse_institutional_membership_authority(avaliacoes.escola_id) a
     WHERE a->>'membership_role'='diretor_pedagogico'
       AND a->>'user_id'=public.safe_auth_uid()::text
       AND a->>'school_id'=avaliacoes.escola_id::text
       AND (a->'capabilities' ? 'classes.create')
   )
   AND EXISTS (
     SELECT 1 FROM public.turma_disciplinas td
     JOIN public.turmas t ON t.id=td.turma_id AND t.escola_id=td.escola_id
     JOIN public.anos_letivos y ON y.id=t.ano_letivo_id AND y.id=t.session_id
       AND y.escola_id=t.escola_id AND y.ano=t.ano_letivo
     WHERE td.id=avaliacoes.turma_disciplina_id AND td.escola_id=avaliacoes.escola_id
       AND t.status_validacao='ativo' AND t.status_fecho='ABERTO'
       AND y.ativo AND y.arquivado_em IS NULL
       AND y.ano=avaliacoes.ano_letivo
       AND cc_security.allowed_turma(t.escola_id,t.id,t.ano_letivo)
   )
 )$scope$;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_class WHERE oid='public.avaliacoes'::regclass AND relrowsecurity)
 OR NOT EXISTS(SELECT 1 FROM pg_proc f JOIN pg_roles r ON r.oid=f.proowner
   WHERE f.oid=to_regprocedure('public.curriculo_create_avaliacoes_for_turmas(uuid,uuid,uuid,uuid)')
     AND md5(btrim(f.prosrc))='86d1dae5af018dcf837a2ae6026e143e'
     AND f.prosecdef AND f.proconfig=ARRAY['search_path=pg_catalog']
     AND r.rolname='klasse_curriculum_writer' AND NOT(r.rolcanlogin OR r.rolsuper OR r.rolbypassrls))
 OR pg_has_role('authenticated','klasse_curriculum_writer','MEMBER')
 OR pg_has_role('anon','klasse_curriculum_writer','MEMBER')
 OR pg_has_role('service_role','klasse_curriculum_writer','MEMBER')
 OR NOT has_function_privilege('klasse_curriculum_writer','public.klasse_institutional_membership_authority(uuid)','EXECUTE')
 OR NOT has_function_privilege('klasse_curriculum_writer','cc_security.allowed_turma(uuid,uuid,integer)','EXECUTE')
 OR NOT has_function_privilege('klasse_curriculum_writer','public.safe_auth_uid()','EXECUTE')
 OR NOT has_function_privilege('authenticated','public.safe_auth_uid()','EXECUTE')
 THEN RAISE EXCEPTION 'PEDAGOGICAL_ASSESSMENT_WRITER_BASELINE_CHANGED'; END IF;
 -- Check every relevant predecessor before changing either policy.
 FOR p IN SELECT * FROM (VALUES
 ('curriculum_director_assessment_insert','a',false,'e0cb79923be8909ea134bf262d866083',ARRAY['authenticated'::regrole::oid,'klasse_curriculum_writer'::regrole::oid]),
 ('curriculum_writer_assessment_insert','a',true,'3ea8db0c59cdaf648ec59726f8934ca6',ARRAY['klasse_curriculum_writer'::regrole::oid]),
 ('curriculum_writer_scope','*',false,'9e1dd733096772cf0dd758bd6743f017',ARRAY['klasse_curriculum_writer'::regrole::oid]),
 ('klasse_avaliacoes_insert_boundary','a',false,'062a6af54ec92555b9b30aecaafefa98',ARRAY['authenticated'::regrole::oid,'klasse_curriculum_writer'::regrole::oid]),
 ('klasse_live_session_guard','*',false,'44aa42d0c6a7e72b5b44967410657f73',ARRAY['authenticated'::regrole::oid,'klasse_curriculum_writer'::regrole::oid])
 ) x(name,cmd,permissive,hash,roles) LOOP
 IF NOT EXISTS(SELECT 1 FROM pg_policy q WHERE q.polrelid='public.avaliacoes'::regclass
   AND q.polname=p.name AND q.polcmd::text=p.cmd AND q.polpermissive=p.permissive
   AND q.polroles @> p.roles AND q.polroles <@ p.roles
   AND md5(coalesce(pg_get_expr(q.polqual,q.polrelid),'')||'|'||coalesce(pg_get_expr(q.polwithcheck,q.polrelid),''))=p.hash)
 THEN RAISE EXCEPTION 'PEDAGOGICAL_ASSESSMENT_POLICY_DRIFT: %',p.name; END IF;
 END LOOP;

 -- Keep the entire original restrictive expression (canonical shape, matrix,
 -- year, period and RAA) and change only its authority predicate. The new
 -- exception is false for authenticated and every role other than the writer.
 SELECT pg_get_expr(polwithcheck,polrelid) INTO STRICT v_old FROM pg_policy
 WHERE polrelid='public.avaliacoes'::regclass AND polname='curriculum_director_assessment_insert';
 IF strpos(v_old,'curriculo_self_service_allowed_v1(escola_id)')=0
 THEN RAISE EXCEPTION 'PEDAGOGICAL_ASSESSMENT_PREDICATE_MISSING'; END IF;
 EXECUTE format('ALTER POLICY curriculum_director_assessment_insert ON public.avaliacoes WITH CHECK (%s)',
   replace(v_old,'curriculo_self_service_allowed_v1(escola_id)',
      '(public.curriculo_self_service_allowed_v1(avaliacoes.escola_id) OR '||v_scope||')'));
 EXECUTE format('ALTER POLICY curriculum_writer_assessment_insert ON public.avaliacoes WITH CHECK (public.curriculo_self_service_allowed_v1(avaliacoes.escola_id) OR %s)',v_scope);
END $reconcile$;
COMMIT;
