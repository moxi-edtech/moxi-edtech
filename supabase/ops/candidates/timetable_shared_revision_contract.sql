-- Incremental candidate only. Do not replay historical migrations.
-- Captured from production PostgreSQL 17; do not apply if the installed definitions differ.
-- Same RPC signatures, owners, ACLs, locks and writer. No grants or RLS changes.
BEGIN;
DO $preflight$
BEGIN
 IF md5(pg_get_functiondef('public.pedagogical_timetable_editor_v1(uuid,uuid,uuid)'::regprocedure)) IS DISTINCT FROM '9e4101e1bde834498bdd6586fa16c5da'
 OR md5(pg_get_functiondef('public.upsert_quadro_horarios_versao_atomic(uuid,uuid,uuid,text,jsonb,boolean)'::regprocedure)) IS DISTINCT FROM '58d40e267435acd435b96bb5ace4612c'
 OR md5(pg_get_functiondef('klasse_private.pedagogical_timetable_snapshot(uuid,uuid)'::regprocedure)) IS DISTINCT FROM '323b93933a2154ae6fec357dc6ee410a'
 THEN RAISE EXCEPTION 'TIMETABLE_CAS_BASELINE_MISMATCH'; END IF;
END $preflight$;
CREATE OR REPLACE FUNCTION klasse_private.pedagogical_timetable_snapshot(p_school uuid, p_turma uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
DECLARE v_official uuid; v_draft uuid; v_source uuid; v_items jsonb; v_count integer;
BEGIN
 IF (SELECT count(*) FROM public.horario_versoes WHERE escola_id=p_school AND turma_id=p_turma AND status='draft')>1
 OR (SELECT count(*) FROM public.horario_versoes WHERE escola_id=p_school AND turma_id=p_turma AND status='publicada')>1
 THEN RAISE EXCEPTION 'HORARIO_STALE: rascunhos ambíguos' USING ERRCODE='PT409'; END IF;
 SELECT id INTO v_official FROM public.horario_versoes WHERE escola_id=p_school AND turma_id=p_turma AND status='publicada';
 SELECT id INTO v_draft FROM public.horario_versoes WHERE escola_id=p_school AND turma_id=p_turma AND status='draft';
 v_source:=coalesce(v_draft,v_official);
 -- An empty placeholder from the legacy version GET is not a saved edit.
 -- Retain its identity in the revision so a concurrent write is still detected.
 IF v_draft IS NOT NULL AND v_official IS NOT NULL
 AND NOT EXISTS(SELECT 1 FROM public.quadro_horarios q WHERE q.escola_id=p_school AND q.turma_id=p_turma AND q.versao_id=v_draft)
 AND NOT EXISTS(SELECT 1 FROM public.horario_eventos e WHERE e.escola_id=p_school AND e.turma_id=p_turma AND e.versao_id=v_draft AND e.tipo='DRAFT_SAVE')
 THEN v_source:=v_official; END IF;
 SELECT count(*),coalesce(jsonb_agg(jsonb_build_object('slot_id',q.slot_id,'disciplina_id',q.disciplina_id,'professor_id',q.professor_id,'sala_id',q.sala_id) ORDER BY q.slot_id),'[]'::jsonb)
 INTO v_count,v_items FROM public.quadro_horarios q WHERE q.escola_id=p_school AND q.turma_id=p_turma AND q.versao_id=v_source;
 IF v_count>500 THEN RAISE EXCEPTION 'HORARIO_INVALID_ITEMS' USING ERRCODE='23514'; END IF;
 RETURN jsonb_build_object('official_id',v_official,'draft_id',v_draft,'source_id',v_source,'items',v_items,
   'revision',md5(jsonb_build_array(v_official,v_draft,v_source,v_items)::text));
END $function$;
CREATE OR REPLACE FUNCTION public.pedagogical_timetable_editor_v1(p_escola_id uuid, p_turma_id uuid, p_ano_letivo_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE v_authority jsonb; v_snapshot jsonb; v_turn text; v_slots jsonb; v_subjects jsonb; v_rooms jsonb;
BEGIN
 IF current_setting('role',true) IS DISTINCT FROM 'authenticated' OR auth.uid() IS NULL
 OR NOT coalesce(public.klasse_auth_session_live(),false)
 OR public.current_tenant_escola_id() IS DISTINCT FROM p_escola_id
 THEN RAISE EXCEPTION 'HORARIO_UPSERT_FORBIDDEN' USING ERRCODE='42501'; END IF;
 IF klasse_private.pedagogical_domain_restricted(p_escola_id) THEN
 IF NOT coalesce(klasse_private.pedagogical_assignment_allowed(p_escola_id,p_turma_id,p_ano_letivo_id),false)
 OR NOT coalesce((public.klasse_institutional_membership_authority(p_escola_id)->'capabilities') ? 'schedules.manage',false)
 THEN RAISE EXCEPTION 'HORARIO_UPSERT_FORBIDDEN' USING ERRCODE='42501'; END IF;
 ELSE
   v_authority:=public.klasse_institutional_membership_authority(p_escola_id);
   IF v_authority->>'user_id' IS DISTINCT FROM auth.uid()::text OR v_authority->>'school_id' IS DISTINCT FROM p_escola_id::text
   OR NOT coalesce(v_authority->>'membership_role' IN ('admin','admin_escola','staff_admin','admin_financeiro','admin_secretaria','diretor'),false)
   THEN RAISE EXCEPTION 'HORARIO_UPSERT_FORBIDDEN' USING ERRCODE='42501'; END IF;
   PERFORM public.horario_assert_writer(p_escola_id);
 END IF;
 IF NOT EXISTS(SELECT 1 FROM public.turmas t JOIN public.anos_letivos y ON y.id=t.ano_letivo_id AND y.id=t.session_id
    AND y.escola_id=t.escola_id AND y.ano=t.ano_letivo
    WHERE t.id=p_turma_id AND t.escola_id=p_escola_id AND y.id=p_ano_letivo_id
    AND y.ativo AND y.arquivado_em IS NULL AND t.status_validacao='ativo' AND t.status_fecho='ABERTO'
    AND cc_security.allowed_turma(p_escola_id,p_turma_id,t.ano_letivo))
 THEN RAISE EXCEPTION 'HORARIO_UPSERT_FORBIDDEN' USING ERRCODE='42501'; END IF;
 SELECT CASE upper(turno) WHEN 'M' THEN 'matinal' WHEN 'T' THEN 'tarde' WHEN 'N' THEN 'noite' END INTO v_turn FROM public.turmas WHERE escola_id=p_escola_id AND id=p_turma_id;
 IF v_turn IS NULL THEN RAISE EXCEPTION 'HORARIO_INVALID_YEAR_OR_SHIFT' USING ERRCODE='23514'; END IF;
 v_snapshot:=klasse_private.pedagogical_timetable_snapshot(p_escola_id,p_turma_id);
 SELECT coalesce(jsonb_agg(to_jsonb(s) ORDER BY s.dia_semana,s.inicio,s.id),'[]'::jsonb) INTO v_slots FROM
 (SELECT id,dia_semana,inicio,fim,ordem,turno_id FROM public.horario_slots WHERE escola_id=p_escola_id AND turno_id=v_turn AND NOT coalesce(is_intervalo,false) ORDER BY dia_semana,inicio,id LIMIT 501) s;
 SELECT coalesce(jsonb_agg(to_jsonb(d) ORDER BY d.nome,d.id),'[]'::jsonb) INTO v_subjects FROM (
 SELECT cm.disciplina_id id,dc.nome,td.curso_matriz_id,td.professor_id,te.nome_completo professor,
 coalesce(td.carga_horaria_semanal,cm.carga_horaria_semanal) carga
 FROM public.turma_disciplinas td JOIN public.turmas t ON t.id=td.turma_id AND t.escola_id=td.escola_id
 JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=td.escola_id AND cm.ativo AND cm.curso_id=t.curso_id AND cm.classe_id=t.classe_id
 JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=td.escola_id AND cc.ano_letivo_id=p_ano_letivo_id AND cc.status='published'
 JOIN public.disciplinas_catalogo dc ON dc.id=cm.disciplina_id AND dc.escola_id=td.escola_id
 LEFT JOIN public.professores pr ON pr.id=td.professor_id AND pr.escola_id=td.escola_id
 LEFT JOIN public.teachers te ON te.profile_id=pr.profile_id AND te.escola_id=pr.escola_id
 WHERE td.escola_id=p_escola_id AND td.turma_id=p_turma_id AND coalesce(td.entra_no_horario,cm.entra_no_horario,true)
 ORDER BY dc.nome,cm.disciplina_id LIMIT 501) d;
 SELECT coalesce(jsonb_agg(to_jsonb(r) ORDER BY r.nome,r.id),'[]'::jsonb) INTO v_rooms FROM
 (SELECT id,nome FROM public.salas WHERE escola_id=p_escola_id ORDER BY nome,id LIMIT 501) r;
 IF greatest(jsonb_array_length(v_slots),jsonb_array_length(v_subjects),jsonb_array_length(v_rooms))>500
 OR (SELECT count(DISTINCT x->>'id') FROM jsonb_array_elements(v_subjects) x)<>jsonb_array_length(v_subjects)
 THEN RAISE EXCEPTION 'HORARIO_EDITOR_INCOMPLETE' USING ERRCODE='PT409'; END IF;
 RETURN v_snapshot||jsonb_build_object('slots',v_slots,'subjects',v_subjects,'rooms',v_rooms,'versions',
   (SELECT coalesce(jsonb_agg(to_jsonb(v) ORDER BY v.created_at DESC,v.id),'[]'::jsonb) FROM
    (SELECT id,status,created_at,publicado_em FROM public.horario_versoes WHERE escola_id=p_escola_id AND turma_id=p_turma_id ORDER BY created_at DESC,id LIMIT 101) v));
END $function$;
CREATE OR REPLACE FUNCTION public.upsert_quadro_horarios_versao_atomic(p_escola_id uuid, p_turma_id uuid, p_ano_letivo_id uuid, p_expected_revision text, p_items jsonb, p_publish boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE v_authority jsonb; v_snapshot jsonb; v_draft uuid; v_target uuid; v_result jsonb;
BEGIN
 IF current_setting('role',true) IS DISTINCT FROM 'authenticated' OR auth.uid() IS NULL
 OR NOT coalesce(public.klasse_auth_session_live(),false)
 OR public.current_tenant_escola_id() IS DISTINCT FROM p_escola_id
 THEN RAISE EXCEPTION 'HORARIO_UPSERT_FORBIDDEN' USING ERRCODE='42501'; END IF;
 IF klasse_private.pedagogical_domain_restricted(p_escola_id) THEN
 IF NOT coalesce(klasse_private.pedagogical_assignment_allowed(p_escola_id,p_turma_id,p_ano_letivo_id),false)
 OR NOT coalesce((public.klasse_institutional_membership_authority(p_escola_id)->'capabilities') ? 'schedules.manage',false)
 THEN RAISE EXCEPTION 'HORARIO_UPSERT_FORBIDDEN' USING ERRCODE='42501'; END IF;
 ELSE
   v_authority:=public.klasse_institutional_membership_authority(p_escola_id);
   IF v_authority->>'user_id' IS DISTINCT FROM auth.uid()::text OR v_authority->>'school_id' IS DISTINCT FROM p_escola_id::text
   OR NOT coalesce(v_authority->>'membership_role' IN ('admin','admin_escola','staff_admin','admin_financeiro','admin_secretaria','diretor'),false)
   THEN RAISE EXCEPTION 'HORARIO_UPSERT_FORBIDDEN' USING ERRCODE='42501'; END IF;
   PERFORM public.horario_assert_writer(p_escola_id);
 END IF;
 IF NOT EXISTS(SELECT 1 FROM public.turmas t JOIN public.anos_letivos y ON y.id=t.ano_letivo_id AND y.id=t.session_id
    AND y.escola_id=t.escola_id AND y.ano=t.ano_letivo
    WHERE t.id=p_turma_id AND t.escola_id=p_escola_id AND y.id=p_ano_letivo_id
    AND y.ativo AND y.arquivado_em IS NULL AND t.status_validacao='ativo' AND t.status_fecho='ABERTO'
    AND cc_security.allowed_turma(p_escola_id,p_turma_id,t.ano_letivo))
 THEN RAISE EXCEPTION 'HORARIO_UPSERT_FORBIDDEN' USING ERRCODE='42501'; END IF;
 IF p_expected_revision IS NULL OR p_expected_revision !~ '^[a-f0-9]{32}$' OR p_publish IS NULL
 OR jsonb_typeof(p_items) IS DISTINCT FROM 'array' OR jsonb_array_length(p_items)>500 OR (p_publish AND jsonb_array_length(p_items)=0)
 THEN RAISE EXCEPTION 'HORARIO_INVALID_ITEMS' USING ERRCODE='23514'; END IF;
 IF NOT pg_try_advisory_xact_lock(hashtextextended('klasse:teacher-assign:'||p_escola_id::text,0))
 THEN RAISE EXCEPTION 'HORARIO_RETRY' USING ERRCODE='PT409'; END IF;
 BEGIN PERFORM public.horario_guard_row_lock(p_escola_id); EXCEPTION WHEN serialization_failure THEN RAISE EXCEPTION 'HORARIO_RETRY' USING ERRCODE='PT409'; END;
 PERFORM 1 FROM public.anos_letivos WHERE escola_id=p_escola_id AND id=p_ano_letivo_id AND ativo AND arquivado_em IS NULL FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'HORARIO_STALE' USING ERRCODE='PT409'; END IF;
 PERFORM 1 FROM public.turmas WHERE escola_id=p_escola_id AND id=p_turma_id AND ano_letivo_id=p_ano_letivo_id AND session_id=p_ano_letivo_id AND status_validacao='ativo' AND status_fecho='ABERTO' FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'HORARIO_STALE' USING ERRCODE='PT409'; END IF;
 IF current_setting('role',true) IS DISTINCT FROM 'authenticated' OR auth.uid() IS NULL
 OR NOT coalesce(public.klasse_auth_session_live(),false)
 OR public.current_tenant_escola_id() IS DISTINCT FROM p_escola_id
 THEN RAISE EXCEPTION 'HORARIO_UPSERT_FORBIDDEN' USING ERRCODE='42501'; END IF;
 IF klasse_private.pedagogical_domain_restricted(p_escola_id) THEN
 IF NOT coalesce(klasse_private.pedagogical_assignment_allowed(p_escola_id,p_turma_id,p_ano_letivo_id),false)
 OR NOT coalesce((public.klasse_institutional_membership_authority(p_escola_id)->'capabilities') ? 'schedules.manage',false)
 THEN RAISE EXCEPTION 'HORARIO_UPSERT_FORBIDDEN' USING ERRCODE='42501'; END IF;
 ELSE
   v_authority:=public.klasse_institutional_membership_authority(p_escola_id);
   IF v_authority->>'user_id' IS DISTINCT FROM auth.uid()::text OR v_authority->>'school_id' IS DISTINCT FROM p_escola_id::text
   OR NOT coalesce(v_authority->>'membership_role' IN ('admin','admin_escola','staff_admin','admin_financeiro','admin_secretaria','diretor'),false)
   THEN RAISE EXCEPTION 'HORARIO_UPSERT_FORBIDDEN' USING ERRCODE='42501'; END IF;
   PERFORM public.horario_assert_writer(p_escola_id);
 END IF;
 IF NOT EXISTS(SELECT 1 FROM public.turmas t JOIN public.anos_letivos y ON y.id=t.ano_letivo_id AND y.id=t.session_id
    AND y.escola_id=t.escola_id AND y.ano=t.ano_letivo
    WHERE t.id=p_turma_id AND t.escola_id=p_escola_id AND y.id=p_ano_letivo_id
    AND y.ativo AND y.arquivado_em IS NULL AND t.status_validacao='ativo' AND t.status_fecho='ABERTO'
    AND cc_security.allowed_turma(p_escola_id,p_turma_id,t.ano_letivo))
 THEN RAISE EXCEPTION 'HORARIO_UPSERT_FORBIDDEN' USING ERRCODE='42501'; END IF;
 v_snapshot:=klasse_private.pedagogical_timetable_snapshot(p_escola_id,p_turma_id);
 IF v_snapshot->>'revision' IS DISTINCT FROM p_expected_revision THEN RAISE EXCEPTION 'HORARIO_STALE: recarregue o quadro' USING ERRCODE='PT409'; END IF;
 v_draft:=(v_snapshot->>'draft_id')::uuid;
 IF jsonb_array_length(p_items)>0 THEN
   PERFORM klasse_private.assert_pedagogical_timetable_items(p_escola_id,p_turma_id,p_items);
 END IF;
 IF klasse_private.pedagogical_domain_restricted(p_escola_id) THEN
 INSERT INTO internal.pedagogical_manual_timetable_context(transaction_id,actor_id,escola_id,turma_id,expected_draft,publish)
 VALUES(txid_current(),auth.uid(),p_escola_id,p_turma_id,v_draft,p_publish);
 v_target:=public.ensure_horario_versao(p_escola_id,p_turma_id,v_draft,'draft');
 UPDATE internal.pedagogical_manual_timetable_context SET target_id=v_target WHERE transaction_id=txid_current();
 v_result:=public.upsert_quadro_horarios_versao_atomic(p_escola_id,p_turma_id,v_target,p_items,p_publish);
 DELETE FROM internal.pedagogical_manual_timetable_context WHERE transaction_id=txid_current();
 ELSE
   v_target:=public.ensure_horario_versao(p_escola_id,p_turma_id,v_draft,'draft');
   v_result:=public.upsert_quadro_horarios_versao_atomic(p_escola_id,p_turma_id,v_target,p_items,p_publish);
 END IF;
 RETURN v_result||klasse_private.pedagogical_timetable_snapshot(p_escola_id,p_turma_id);
END $function$;
NOTIFY pgrst,'reload schema';
COMMIT;
