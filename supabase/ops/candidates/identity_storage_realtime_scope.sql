-- Forward-only candidate. Existing permissive predicates are retained.
-- Nothing changes for a school until its teaching_access mode is enforced.
-- Do not activate before signed-JWT and Storage/Realtime transport tests.
BEGIN;
SET LOCAL lock_timeout='5s';
CREATE FUNCTION public.klasse_identity_shared_scope(p_school uuid,p_scope text)
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $body$
BEGIN
 IF p_school IS NULL OR p_scope IS NULL OR p_scope NOT IN ('admissions','operations','lessons','teaching') OR auth.uid() IS NULL
 THEN RETURN false; END IF;
 IF NOT klasse_identity.legacy_allowed(p_school) THEN RETURN false; END IF;
 IF NOT EXISTS(SELECT 1 FROM klasse_identity.domain_transition d WHERE d.school_id=p_school AND d.domain='teaching_access' AND d.mode='enforced')
 THEN RETURN true; END IF;
 -- This is a restrictive boundary, not a new grant. Existing object/tenant
 -- predicates, academic restrictions and storage immutability still apply.
 IF public.user_has_role_in_school(p_school,ARRAY['admin','admin_escola','staff_admin','admin_financeiro','admin_secretaria','admin_secretario','secretaria','secretaria_financeiro','financeiro','diretor'])
 THEN RETURN true; END IF;
 IF p_scope IN ('lessons','teaching') AND public.klasse_identity_teacher_role_granted(p_school) THEN RETURN true; END IF;
 IF p_scope='lessons' AND (public.user_has_role_in_school(p_school,ARRAY['diretor_pedagogico']) OR klasse_identity.teaching_role_decision(p_school,'class_director') IS TRUE
  OR public.user_has_role_in_school(p_school,ARRAY['aluno','encarregado'])) THEN RETURN true; END IF;
 RETURN false;
END $body$;
CREATE FUNCTION public.klasse_identity_school_context_allowed(p_school uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $body$
 SELECT auth.uid() IS NOT NULL AND p_school IS NOT NULL AND klasse_identity.legacy_allowed(p_school)
$body$;
CREATE FUNCTION public.klasse_identity_admissions_path_allowed(p_name text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $body$
 SELECT CASE WHEN split_part(p_name,'/',1) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
 THEN public.klasse_identity_shared_scope(split_part(p_name,'/',1)::uuid,'admissions') ELSE false END
$body$;
REVOKE ALL ON FUNCTION public.klasse_identity_shared_scope(uuid,text),public.klasse_identity_admissions_path_allowed(text),public.klasse_identity_school_context_allowed(uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.klasse_identity_shared_scope(uuid,text),public.klasse_identity_admissions_path_allowed(text),public.klasse_identity_school_context_allowed(uuid) TO authenticated;

-- Admissions documents: folder membership alone is not sufficient when the
-- school has switched to function-level authority. Public applicant uploads
-- to candidaturas are deliberately unaffected, as are non-K12 buckets.
CREATE POLICY identity_admissions_read ON storage.objects AS RESTRICTIVE FOR SELECT TO authenticated
 USING(bucket_id NOT IN ('candidaturas','fichas-inscricao') OR public.klasse_identity_admissions_path_allowed(name));
CREATE POLICY identity_admissions_delete ON storage.objects AS RESTRICTIVE FOR DELETE TO authenticated
 USING(bucket_id NOT IN ('candidaturas','fichas-inscricao') OR public.klasse_identity_admissions_path_allowed(name));
CREATE POLICY identity_enrollment_sheet_insert ON storage.objects AS RESTRICTIVE FOR INSERT TO authenticated
 WITH CHECK(bucket_id<>'fichas-inscricao' OR public.klasse_identity_admissions_path_allowed(name));
CREATE POLICY identity_enrollment_sheet_update ON storage.objects AS RESTRICTIVE FOR UPDATE TO authenticated
 USING(bucket_id<>'fichas-inscricao' OR public.klasse_identity_admissions_path_allowed(name))
 WITH CHECK(bucket_id<>'fichas-inscricao' OR public.klasse_identity_admissions_path_allowed(name));

-- A signed URL is a bearer token. Never allow user JWTs to mint one for
-- revocable school documents (including bulk signatures). Do not grant new
-- permissions or interfere with existing authenticated GET/upload/update.
-- Trusted service credentials bypass RLS; all application signing paths for
-- these buckets must also be removed and guarded by tests.
CREATE POLICY identity_school_documents_no_bearer ON storage.objects AS RESTRICTIVE FOR SELECT TO authenticated
 USING(bucket_id NOT IN ('pautas_oficiais_fechadas','pautas_zip','fichas-inscricao','candidaturas')
 OR NOT storage.allow_any_operation(ARRAY['object.sign','object.sign_many']));
CREATE POLICY identity_school_documents_anon_read ON storage.objects AS RESTRICTIVE FOR SELECT TO anon
 USING(bucket_id NOT IN ('pautas_oficiais_fechadas','pautas_zip','fichas-inscricao','candidaturas'));

-- These tables are currently in supabase_realtime; the data-plane RLS applies
-- to normal SELECTs and eligible INSERT/UPDATE Postgres Changes. DELETE
-- publication and already-authorized channels must be tested separately.
CREATE POLICY identity_operational_event_read ON public.admin_activity_events AS RESTRICTIVE FOR SELECT TO authenticated
 USING(public.klasse_identity_shared_scope(escola_id,'operations'));
CREATE POLICY identity_outbox_read ON public.outbox_notificacoes AS RESTRICTIVE FOR SELECT TO authenticated
 USING(public.klasse_identity_shared_scope(escola_id,'operations'));
CREATE POLICY identity_lesson_read ON public.aulas AS RESTRICTIVE FOR SELECT TO authenticated
 USING(public.klasse_identity_shared_scope(escola_id,'lessons'));
CREATE POLICY identity_lesson_event_read ON public.aula_eventos AS RESTRICTIVE FOR SELECT TO authenticated
 USING(public.klasse_identity_shared_scope(escola_id,'lessons'));

-- Existing author and staff paths stay subject to their original restrictions.
-- Preserve independent student read/submit rights for published activities.
CREATE POLICY identity_activity_read ON public.atividades_pedagogicas AS RESTRICTIVE FOR SELECT TO authenticated
 USING(public.klasse_identity_school_context_allowed(escola_id) AND (public.klasse_identity_shared_scope(escola_id,'teaching') OR EXISTS(
 SELECT 1 FROM public.alunos a JOIN public.matriculas m ON m.aluno_id=a.id AND m.escola_id=atividades_pedagogicas.escola_id
 WHERE a.profile_id=auth.uid() AND m.turma_id=atividades_pedagogicas.turma_id AND atividades_pedagogicas.status='publicada')));
CREATE POLICY identity_submission_read ON public.atividade_entregas AS RESTRICTIVE FOR SELECT TO authenticated
 USING(public.klasse_identity_school_context_allowed(escola_id) AND (public.klasse_identity_shared_scope(escola_id,'teaching') OR EXISTS(
 SELECT 1 FROM public.alunos a WHERE a.id=atividade_entregas.aluno_id AND a.profile_id=auth.uid() AND a.escola_id=atividade_entregas.escola_id)));
CREATE POLICY identity_submission_update ON public.atividade_entregas AS RESTRICTIVE FOR UPDATE TO authenticated
 USING(public.klasse_identity_school_context_allowed(escola_id) AND (public.klasse_identity_shared_scope(escola_id,'teaching') OR EXISTS(
 SELECT 1 FROM public.alunos a WHERE a.id=atividade_entregas.aluno_id AND a.profile_id=auth.uid() AND a.escola_id=atividade_entregas.escola_id)))
 WITH CHECK(public.klasse_identity_school_context_allowed(escola_id) AND (public.klasse_identity_shared_scope(escola_id,'teaching') OR EXISTS(
 SELECT 1 FROM public.alunos a WHERE a.id=atividade_entregas.aluno_id AND a.profile_id=auth.uid() AND a.escola_id=atividade_entregas.escola_id)));
-- Do not change personal notifications or publish/remove tables here:
-- notifications lack a trusted function field and need a separate contract.
NOTIFY pgrst,'reload schema';
COMMIT;
