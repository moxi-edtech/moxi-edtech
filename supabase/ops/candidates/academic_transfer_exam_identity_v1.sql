-- Phase 3a: capture exact exam identity after existing authoritative result
-- mutation. A sitting date is never invented from session range or launch.
BEGIN;
SET LOCAL lock_timeout='3s';
DO $pre$
DECLARE x record;
BEGIN
 IF to_regprocedure('internal.academic_temporal_attendance_eligibility_at_v1(uuid,uuid,uuid,date,uuid)') IS NULL
 OR EXISTS(SELECT 1 FROM klasse_presence_private.institutional_staff_rollout WHERE academic_temporal_membership_enabled)
 THEN RAISE EXCEPTION 'TEMPORAL_EXAM_PHASE_REQUIRED_INACTIVE'; END IF;
 FOR x IN SELECT * FROM (VALUES
 ('internal.raa_pap_result_delete_guard_v1()','96d87caa2f82c4d776d2b618a87ccfe9','{postgres=X/postgres}'),
 ('public.raa_assert_exam_result_context_v2()','d7836551d4f7bd4fbfd3c5b8b39869fc','{postgres=X/postgres,service_role=X/postgres}'),
 ('public.raa_guard_published_exam_components()','7b33e395de35db5f06bbf9c71929d38f','{postgres=X/postgres,service_role=X/postgres}'),
 ('public.trigger_sync_dependencias_exame_resultado()','b1016d4feb2ea5f4200ee18a88636e58','{postgres=X/postgres,service_role=X/postgres}'),
 ('klasse_private.pedagogical_grade_view_allowed(uuid,uuid,uuid,uuid,integer)','fa4826ce4b8d7f853a86977f421d284a','{postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}'),
 ('public.raa_lock_exam_session(uuid,uuid)','dd0b16ec2f62d069c2cf60141eae8c30','{postgres=X/postgres,service_role=X/postgres,authenticated=X/postgres}'),
 ('public.balcao_exam_progress(uuid,uuid)','81e49976930b117991814808919b3db2','{postgres=X/postgres,service_role=X/postgres,authenticated=X/postgres}'),
 ('internal.class_organization_non_document_evidence_v1(uuid,uuid,uuid,uuid,integer)','2e198a26d26175e3f2c886484e830887','{postgres=X/postgres}'),
 ('internal.raa_exam_component_summary_v1(uuid,uuid,uuid,uuid,uuid)','b323ca6edfcfb8d392ad2319a37a57b3','{postgres=X/postgres}')
 ) v(signature,fingerprint,acl) LOOP
 IF NOT EXISTS(SELECT 1 FROM pg_proc p WHERE p.oid=to_regprocedure(x.signature)
 AND p.proowner='postgres'::regrole AND md5(pg_get_functiondef(p.oid))=x.fingerprint AND p.proacl::text=x.acl)
 THEN RAISE EXCEPTION 'TEMPORAL_EXAM_BASELINE_CHANGED: %',x.signature; END IF;
 END LOOP;
 FOR x IN SELECT * FROM (VALUES
 ('a_00_lock_matricula_academic_evidence','b382685309743e969250fd4c37fc85c8'),
 ('trg_raa_assert_exam_result_context_v2','b5e0464a62ac2002686ad4517c12a377')
 ) v(name,fingerprint) LOOP
 IF NOT EXISTS(SELECT 1 FROM pg_trigger t WHERE t.tgrelid='public.exame_resultados'::regclass AND t.tgname=x.name
 AND t.tgenabled='O' AND NOT t.tgisinternal AND md5(pg_get_triggerdef(t.oid))=x.fingerprint)
 THEN RAISE EXCEPTION 'TEMPORAL_EXAM_TRIGGER_CHANGED: %',x.name; END IF;
 END LOOP;
END $pre$;

CREATE TABLE internal.academic_exam_identity_events_v1(
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 school_id uuid NOT NULL,enrollment_id uuid NOT NULL,result_id uuid NOT NULL,
 observed_at timestamptz NOT NULL DEFAULT clock_timestamp(), actor_id uuid, tx bigint NOT NULL DEFAULT txid_current(),
 mutation text NOT NULL CHECK(mutation IN ('INSERT','UPDATE','DELETE')),
 evidence_quality text NOT NULL CHECK(evidence_quality IN ('observed_submission','recorded_only','unavailable')),
 membership_seq bigint, identity jsonb NOT NULL, result_row jsonb NOT NULL,
 CHECK(jsonb_typeof(identity)='object' AND jsonb_typeof(result_row)='object'));
ALTER TABLE internal.academic_exam_identity_events_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON internal.academic_exam_identity_events_v1 FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON SEQUENCE internal.academic_exam_identity_events_v1_id_seq FROM PUBLIC,anon,authenticated,service_role;
CREATE INDEX academic_exam_identity_result_v1 ON internal.academic_exam_identity_events_v1(school_id,enrollment_id,result_id,id);
CREATE FUNCTION internal.academic_exam_identity_immutable_v1()
RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $immutable$
BEGIN RAISE EXCEPTION 'TEMPORAL_EXAM_IDENTITY_APPEND_ONLY' USING ERRCODE='23514'; END $immutable$;
REVOKE ALL ON FUNCTION internal.academic_exam_identity_immutable_v1() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER temporal_exam_identity_immutable_rows BEFORE UPDATE OR DELETE ON internal.academic_exam_identity_events_v1
 FOR EACH ROW EXECUTE FUNCTION internal.academic_exam_identity_immutable_v1();
CREATE TRIGGER temporal_exam_identity_immutable_truncate BEFORE TRUNCATE ON internal.academic_exam_identity_events_v1
 FOR EACH STATEMENT EXECUTE FUNCTION internal.academic_exam_identity_immutable_v1();

-- Physical target identity is independent of current class. Regular,
-- documentary dependency and PAP stay separate; session date range is
-- documentary context, NOT the time at which a learner sat the exam.
CREATE FUNCTION internal.academic_exam_physical_identity_v1(r public.exame_resultados)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $identity$
DECLARE m public.matriculas%ROWTYPE; s public.exame_sessoes%ROWTYPE; ec public.exame_componentes%ROWTYPE;
 td public.turma_disciplinas%ROWTYPE; class_year uuid; kind text;
BEGIN
 SELECT * INTO m FROM public.matriculas WHERE id=r.matricula_id AND escola_id=r.escola_id AND aluno_id=r.aluno_id;
 SELECT * INTO s FROM public.exame_sessoes WHERE id=r.exame_sessao_id AND escola_id=r.escola_id;
 SELECT * INTO ec FROM public.exame_componentes WHERE id=r.exame_componente_id AND escola_id=r.escola_id AND exame_sessao_id=r.exame_sessao_id;
 IF m.id IS NULL OR s.id IS NULL OR ec.id IS NULL OR s.ano_letivo_id IS DISTINCT FROM m.session_id
 OR r.nota IS NOT NULL AND (r.nota<0 OR r.nota>ec.nota_max)
 THEN RETURN jsonb_build_object('state','unavailable','reason','exam_scope_or_scale'); END IF;
 IF r.alvo_pap THEN
 IF s.tipo<>'pap' OR s.pap_matricula_id IS DISTINCT FROM m.id OR r.dependencia_id IS NOT NULL OR r.turma_disciplina_id IS NOT NULL
 OR ec.codigo<>'classificacao_juri' THEN RETURN jsonb_build_object('state','unavailable','reason','pap_target'); END IF;
 kind:='pap';
 ELSIF r.dependencia_id IS NOT NULL THEN
 IF s.tipo<>'extraordinario' OR s.dependencia_id IS DISTINCT FROM r.dependencia_id OR s.turma_id IS NOT NULL
 OR r.turma_disciplina_id IS NOT NULL OR NOT EXISTS(SELECT 1 FROM public.dependencias_academicas_transicao d
 WHERE d.id=r.dependencia_id AND d.escola_id=r.escola_id AND d.aluno_id=r.aluno_id
 AND d.matricula_destino_id=r.matricula_id AND d.historico_transitado_origem_id IS NOT NULL AND d.exame_sessao_id=s.id)
 THEN RETURN jsonb_build_object('state','unavailable','reason','documentary_target'); END IF;
 kind:='documentary_dependency';
 ELSE
 IF s.tipo='pap' OR s.dependencia_id IS NOT NULL OR r.turma_disciplina_id IS NULL
 THEN RETURN jsonb_build_object('state','unavailable','reason','regular_target'); END IF;
 SELECT * INTO td FROM public.turma_disciplinas WHERE id=r.turma_disciplina_id AND escola_id=r.escola_id;
 SELECT t.session_id INTO class_year FROM public.turmas t JOIN public.anos_letivos y
 ON y.id=t.session_id AND y.escola_id=t.escola_id AND y.id=t.ano_letivo_id AND y.ano=t.ano_letivo
 WHERE t.id=td.turma_id AND t.escola_id=r.escola_id;
 IF td.id IS NULL OR class_year IS DISTINCT FROM s.ano_letivo_id OR (s.turma_id IS NOT NULL AND s.turma_id IS DISTINCT FROM td.turma_id)
 THEN RETURN jsonb_build_object('state','unavailable','reason','offering_original_scope'); END IF;
 kind:='regular';
 END IF;
 RETURN jsonb_build_object('state','recorded_identity','target_kind',kind,'school_id',r.escola_id,'enrollment_id',r.matricula_id,'student_id',r.aluno_id,
 'result_id',r.id,'session_id',s.id,'year_id',s.ano_letivo_id,'component_id',ec.id,'component_code',ec.codigo,
 'component_weight',ec.peso,'component_maximum',ec.nota_max,'offering_id',r.turma_disciplina_id,
 'class_id',td.turma_id,'matrix_id',td.curso_matriz_id,'dependency_id',r.dependencia_id,
 'session_type',s.tipo,'session_start_date',s.data_inicio,'session_end_date',s.data_fim,
 'sitting_at',NULL::timestamptz);
END $identity$;
REVOKE ALL ON FUNCTION internal.academic_exam_physical_identity_v1(public.exame_resultados) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION internal.academic_exam_identity_capture_v1()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $capture$
DECLARE r public.exame_resultados%ROWTYPE; m public.matriculas%ROWTYPE; e internal.academic_class_membership_events_v1%ROWTYPE;
 ctx jsonb; quality text;
BEGIN
 IF TG_OP='DELETE' THEN r:=OLD; ELSE r:=NEW; END IF;
 IF NOT EXISTS(SELECT 1 FROM internal.academic_class_membership_events_v1 x WHERE x.enrollment_id=r.matricula_id) THEN RETURN NULL; END IF;
 -- Existing BEFORE INSERT/UPDATE already locks the enrollment SHARE.
 -- A direct DELETE must not acquire a waiting reverse lock.
 BEGIN
 SELECT * INTO m FROM public.matriculas WHERE id=r.matricula_id AND escola_id=r.escola_id FOR SHARE NOWAIT;
 EXCEPTION WHEN lock_not_available THEN RAISE EXCEPTION 'TEMPORAL_EXAM_CONCURRENT_REVIEW' USING ERRCODE='PT409'; END;
 ctx:=internal.academic_exam_physical_identity_v1(r);
 SELECT * INTO e FROM internal.academic_class_membership_events_v1 WHERE enrollment_id=r.matricula_id ORDER BY seq DESC LIMIT 1;
 quality:=CASE WHEN ctx->>'state'<>'recorded_identity' THEN 'unavailable' ELSE 'recorded_only' END;
 -- Only actual insertion past the authoritative guard proves submission
 -- identity at observation time. Later validation is not a new sitting or
 -- re-assignment; old result IDs keep their first observed target.
 IF TG_OP='INSERT' AND quality='recorded_only' AND e.school_id=r.escola_id AND e.academic_year_id=m.session_id
 AND e.student_id=r.aluno_id AND e.target_class_id IS NOT DISTINCT FROM m.turma_id
 AND (ctx->>'target_kind'<>'regular' OR ctx->>'class_id'=m.turma_id::text)
 THEN quality:='observed_submission'; END IF;
 INSERT INTO internal.academic_exam_identity_events_v1(school_id,enrollment_id,result_id,actor_id,mutation,evidence_quality,membership_seq,identity,result_row)
 VALUES(r.escola_id,r.matricula_id,r.id,auth.uid(),TG_OP,quality,CASE WHEN quality='observed_submission' THEN e.seq END,ctx,to_jsonb(r));
 RETURN NULL;
END $capture$;
REVOKE ALL ON FUNCTION internal.academic_exam_identity_capture_v1() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER zz_temporal_exam_identity_capture AFTER INSERT OR UPDATE OR DELETE ON public.exame_resultados
 FOR EACH ROW EXECUTE FUNCTION internal.academic_exam_identity_capture_v1();

-- Query a current exact result without converting an old filing time into
-- an examination date. A later authorized score-state transition retains
-- the original insertion identity if it still agrees with physical target.
CREATE FUNCTION internal.academic_exam_historical_identity_v1(p_school uuid,p_enrollment uuid,p_result uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $lookup$
DECLARE r public.exame_resultados%ROWTYPE; ctx jsonb; original internal.academic_exam_identity_events_v1%ROWTYPE;
BEGIN
 SELECT * INTO r FROM public.exame_resultados WHERE escola_id=p_school AND matricula_id=p_enrollment AND id=p_result;
 IF NOT FOUND THEN RETURN jsonb_build_object('state','unavailable','reason','exam_result_not_found'); END IF;
 ctx:=internal.academic_exam_physical_identity_v1(r);
 IF ctx->>'state'<>'recorded_identity' THEN RETURN ctx; END IF;
 SELECT * INTO original FROM internal.academic_exam_identity_events_v1 x
 WHERE x.school_id=p_school AND x.enrollment_id=p_enrollment AND x.result_id=p_result ORDER BY x.id LIMIT 1;
 IF NOT FOUND THEN RETURN ctx||jsonb_build_object('state','recorded_only'); END IF;
 IF original.identity IS DISTINCT FROM ctx
 THEN RETURN jsonb_build_object('state','unavailable','reason','exam_identity_context_changed'); END IF;
 IF original.evidence_quality='observed_submission' THEN
 RETURN ctx||jsonb_build_object('state','observed_submission','observed_at',original.observed_at,'membership_seq',original.membership_seq);
 END IF;
 RETURN ctx||jsonb_build_object('state','recorded_only');
END $lookup$;
REVOKE ALL ON FUNCTION internal.academic_exam_historical_identity_v1(uuid,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
COMMIT;
