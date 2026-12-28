-- Phase 2d: prospective status/curricular observations, no inferred backfill.
-- No writer, coverage, grade or legal decision guard is relaxed.
BEGIN;
SET LOCAL lock_timeout='3s';
DO $preflight$
DECLARE x record;
BEGIN
 IF to_regprocedure('internal.academic_temporal_regulatory_assert_ready_v1(uuid,uuid)') IS NULL
 OR EXISTS(SELECT 1 FROM klasse_presence_private.institutional_staff_rollout WHERE academic_temporal_membership_enabled)
 THEN RAISE EXCEPTION 'TEMPORAL_ELIGIBILITY_PHASE_REQUIRED_INACTIVE'; END IF;
 FOR x IN SELECT * FROM (VALUES
 ('internal.matricula_curricular_eligible_v1(uuid,uuid,uuid)','f1bd7b071d1f48f73505ade7b802e952','{postgres=X/postgres}'),
 ('internal.matricula_curricular_enabled_v1()','1b692b52ec756998a6af2d7e49d93229','{postgres=X/postgres}'),
 ('internal.matricula_curricular_offers_v1(uuid,uuid)','4344b68661dc397339a5902449c7bf23','{postgres=X/postgres}'),
 ('klasse_private.matricula_curricular_get_v1(uuid,uuid)','925d46701ef1dcbdc9f584b314c49e10','{postgres=X/postgres,authenticated=X/postgres}'),
 ('klasse_private.matricula_curricular_set_v1(uuid,uuid,uuid,uuid[])','4cfade21737207a70121ca90fff2fdcb','{postgres=X/postgres,authenticated=X/postgres}'),
 ('public.matricula_curricular_get_v1(uuid,uuid)','b78b84ad0b34054d6da94b318622ff27','{postgres=X/postgres,service_role=X/postgres,authenticated=X/postgres}'),
 ('public.matricula_curricular_set_v1(uuid,uuid,uuid,uuid[])','bdef722d098c80cc8c6b3adbb2b5aee9','{postgres=X/postgres,service_role=X/postgres,authenticated=X/postgres}'),
 ('klasse_private.school_attendance_coverage_v1(uuid,uuid,date,uuid,uuid)','2e64e458470df1b0dd28936272445d7f','{postgres=X/postgres,authenticated=X/postgres}'),
 ('internal.shared_attendance_member_v1(uuid,uuid,uuid,date,jsonb,uuid)','33b95a42d4177d7b801a11b84377e776','{postgres=X/postgres}')
 ) v(signature,fingerprint,acl) LOOP
 IF NOT EXISTS(SELECT 1 FROM pg_proc p WHERE p.oid=to_regprocedure(x.signature)
 AND p.proowner='postgres'::regrole AND md5(pg_get_functiondef(p.oid))=x.fingerprint AND p.proacl::text=x.acl)
 THEN RAISE EXCEPTION 'TEMPORAL_ELIGIBILITY_BASELINE_CHANGED: %',x.signature; END IF;
 END LOOP;
END $preflight$;

CREATE TABLE internal.academic_temporal_eligibility_events_v1(
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 school_id uuid NOT NULL, enrollment_id uuid, class_id uuid, year_id uuid,
 observed_at timestamptz NOT NULL DEFAULT clock_timestamp(), kind text NOT NULL,
 active_value boolean,status_value text,offers jsonb, unavailable_reason text,
 CHECK(kind IN ('observed','unavailable','invalidated')),
 CHECK((kind='observed' AND enrollment_id IS NOT NULL AND class_id IS NOT NULL AND year_id IS NOT NULL
 AND active_value IS NOT NULL AND status_value IS NOT NULL AND jsonb_typeof(offers)='object' AND unavailable_reason IS NULL)
 OR (kind='unavailable' AND enrollment_id IS NOT NULL AND unavailable_reason IS NOT NULL)
 OR (kind='invalidated' AND unavailable_reason IS NOT NULL AND offers IS NULL)));
ALTER TABLE internal.academic_temporal_eligibility_events_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON internal.academic_temporal_eligibility_events_v1 FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON SEQUENCE internal.academic_temporal_eligibility_events_v1_id_seq FROM PUBLIC,anon,authenticated,service_role;
CREATE INDEX academic_temporal_eligibility_enrollment_v1 ON internal.academic_temporal_eligibility_events_v1(school_id,enrollment_id,observed_at DESC,id DESC);
CREATE INDEX academic_temporal_eligibility_invalidation_v1 ON internal.academic_temporal_eligibility_events_v1(school_id,observed_at,id) WHERE kind='invalidated';
CREATE FUNCTION internal.academic_temporal_eligibility_immutable_v1()
RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $immutable$
BEGIN
 RAISE EXCEPTION 'TEMPORAL_ELIGIBILITY_APPEND_ONLY' USING ERRCODE='23514';
END $immutable$;
REVOKE ALL ON FUNCTION internal.academic_temporal_eligibility_immutable_v1() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER academic_temporal_eligibility_immutable_rows BEFORE UPDATE OR DELETE ON internal.academic_temporal_eligibility_events_v1
 FOR EACH ROW EXECUTE FUNCTION internal.academic_temporal_eligibility_immutable_v1();
CREATE TRIGGER academic_temporal_eligibility_immutable_truncate BEFORE TRUNCATE ON internal.academic_temporal_eligibility_events_v1
 FOR EACH STATEMENT EXECUTE FUNCTION internal.academic_temporal_eligibility_immutable_v1();

CREATE FUNCTION internal.academic_temporal_eligibility_school_lock_v1(p_school uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $lock$
BEGIN
 IF p_school IS NULL OR NOT (EXISTS(SELECT 1 FROM internal.academic_class_membership_events_v1 e WHERE e.school_id=p_school)
 OR EXISTS(SELECT 1 FROM klasse_presence_private.institutional_staff_rollout r WHERE r.school_id=p_school AND r.academic_temporal_membership_enabled))
 THEN RETURN false; END IF;
 -- These triggers run after ordinary row locks have been acquired. Never
 -- wait on an inverted order: a competing academic mutation must retry.
 IF NOT pg_try_advisory_xact_lock(hashtextextended('temporal-eligibility:'||p_school::text,0))
 THEN RAISE EXCEPTION 'TEMPORAL_ELIGIBILITY_CONCURRENT_REVIEW' USING ERRCODE='PT409'; END IF;
 RETURN true;
END $lock$;
REVOKE ALL ON FUNCTION internal.academic_temporal_eligibility_school_lock_v1(uuid) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION internal.academic_temporal_eligibility_observe_v1(p_school uuid,p_enrollment uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $observe$
DECLARE m public.matriculas%ROWTYPE; latest internal.academic_class_membership_events_v1%ROWTYPE; result jsonb;
 reason text;
BEGIN
 -- A real canonical mutation already holds the enrollment row; an
 -- observation is never callable from a public reader.
 SELECT * INTO m FROM public.matriculas WHERE escola_id=p_school AND id=p_enrollment;
 IF NOT FOUND THEN RETURN; END IF;
 SELECT * INTO latest FROM internal.academic_class_membership_events_v1 WHERE enrollment_id=m.id ORDER BY seq DESC LIMIT 1;
 IF NOT FOUND THEN RETURN; END IF;
 IF NOT internal.academic_temporal_eligibility_school_lock_v1(p_school) THEN RETURN; END IF;
 IF (latest.school_id,latest.academic_year_id,latest.student_id,latest.target_class_id)
 IS DISTINCT FROM (m.escola_id,m.session_id,m.aluno_id,m.turma_id)
 THEN reason:='membership_not_reconciled';
 ELSE
  BEGIN
   SELECT jsonb_object_agg(f.offering_id::text,jsonb_build_object('matrix_id',f.matrix_id,'discipline_id',f.disciplina_id,
    'required',f.obrigatoria,'selected',f.selected,'eligible',internal.matricula_curricular_eligible_v1(p_school,m.id,f.offering_id)))
   INTO result FROM internal.matricula_curricular_offers_v1(p_school,m.id) f;
   IF result IS NULL OR result='{}'::jsonb THEN reason:='no_current_offers'; END IF;
  EXCEPTION WHEN serialization_failure THEN
   IF SQLERRM<>'CURRICULAR_SELECTION_CONTEXT_CHANGED' THEN RAISE; END IF;
   reason:='curricular_context_changed'; result:=NULL;
  END;
 END IF;
 INSERT INTO internal.academic_temporal_eligibility_events_v1(school_id,enrollment_id,class_id,year_id,kind,active_value,status_value,offers,unavailable_reason)
 VALUES(p_school,m.id,m.turma_id,m.session_id,CASE WHEN reason IS NULL THEN 'observed' ELSE 'unavailable' END,m.ativo,m.status,result,reason);
END $observe$;
REVOKE ALL ON FUNCTION internal.academic_temporal_eligibility_observe_v1(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION internal.academic_temporal_eligibility_enrollment_event_v1()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $event$
BEGIN
 IF TG_OP='UPDATE' AND (NEW.escola_id,NEW.turma_id,NEW.session_id,NEW.aluno_id,NEW.ativo,NEW.status)
 IS NOT DISTINCT FROM (OLD.escola_id,OLD.turma_id,OLD.session_id,OLD.aluno_id,OLD.ativo,OLD.status) THEN RETURN NEW; END IF;
 PERFORM internal.academic_temporal_eligibility_observe_v1(NEW.escola_id,NEW.id);
 RETURN NEW;
END $event$;
REVOKE ALL ON FUNCTION internal.academic_temporal_eligibility_enrollment_event_v1() FROM PUBLIC,anon,authenticated,service_role;
-- Sorts after phase1's membership append; the destination snapshot cannot
-- be mistaken for the source, and there is no retroactive timestamp.
CREATE TRIGGER zz_academic_temporal_eligibility_enrollment AFTER INSERT OR UPDATE OF escola_id,turma_id,session_id,aluno_id,ativo,status ON public.matriculas
 FOR EACH ROW EXECUTE FUNCTION internal.academic_temporal_eligibility_enrollment_event_v1();

CREATE FUNCTION internal.academic_temporal_eligibility_invalidate_v1()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $invalidate$
DECLARE entity jsonb; scope_school uuid; scope_class uuid; scope_enrollment uuid;
BEGIN
 IF TG_OP='TRUNCATE' THEN
  IF EXISTS(SELECT 1 FROM internal.academic_class_membership_events_v1)
  OR EXISTS(SELECT 1 FROM klasse_presence_private.institutional_staff_rollout WHERE academic_temporal_membership_enabled)
  THEN RAISE EXCEPTION 'TEMPORAL_ELIGIBILITY_TRUNCATE_FORBIDDEN' USING ERRCODE='PT409'; END IF;
  RETURN NULL;
 END IF;
 -- Both old and new scope on move; the canonical option setter takes a new
 -- observation only once the complete replacement set is written.
 FOR entity IN SELECT v FROM (VALUES (CASE WHEN TG_OP<>'INSERT' THEN to_jsonb(OLD) END),
 (CASE WHEN TG_OP<>'DELETE' THEN to_jsonb(NEW) END)) z(v) WHERE v IS NOT NULL LOOP
 scope_school:=(entity->>'escola_id')::uuid;
 scope_class:=CASE WHEN TG_TABLE_NAME IN ('turma_disciplinas','matricula_curricular_opcoes') THEN (entity->>'turma_id')::uuid END;
 scope_enrollment:=CASE WHEN TG_TABLE_NAME='matricula_curricular_opcoes' THEN (entity->>'matricula_id')::uuid END;
 IF internal.academic_temporal_eligibility_school_lock_v1(scope_school) THEN
 INSERT INTO internal.academic_temporal_eligibility_events_v1(school_id,enrollment_id,class_id,kind,unavailable_reason)
 VALUES(scope_school,scope_enrollment,scope_class,'invalidated',TG_TABLE_NAME||':'||TG_OP);
 END IF;
 END LOOP;
 RETURN NULL;
END $invalidate$;
REVOKE ALL ON FUNCTION internal.academic_temporal_eligibility_invalidate_v1() FROM PUBLIC,anon,authenticated,service_role;

CREATE TRIGGER temporal_eligibility_options_invalidate AFTER INSERT OR UPDATE OR DELETE ON internal.matricula_curricular_opcoes
 FOR EACH ROW EXECUTE FUNCTION internal.academic_temporal_eligibility_invalidate_v1();
CREATE TRIGGER temporal_eligibility_offerings_invalidate AFTER INSERT OR UPDATE OF escola_id,turma_id,curso_matriz_id OR DELETE ON public.turma_disciplinas
 FOR EACH ROW EXECUTE FUNCTION internal.academic_temporal_eligibility_invalidate_v1();
CREATE TRIGGER temporal_eligibility_matrix_invalidate AFTER INSERT OR UPDATE OF escola_id,disciplina_id,obrigatoria,grupo_opcao_turma,ativo,curso_curriculo_id OR DELETE ON public.curso_matriz
 FOR EACH ROW EXECUTE FUNCTION internal.academic_temporal_eligibility_invalidate_v1();
CREATE TRIGGER temporal_eligibility_curriculum_invalidate AFTER INSERT OR UPDATE OF escola_id,ano_letivo_id,status OR DELETE ON public.curso_curriculos
 FOR EACH ROW EXECUTE FUNCTION internal.academic_temporal_eligibility_invalidate_v1();
CREATE TRIGGER temporal_eligibility_options_truncate BEFORE TRUNCATE ON internal.matricula_curricular_opcoes FOR EACH STATEMENT EXECUTE FUNCTION internal.academic_temporal_eligibility_invalidate_v1();
CREATE TRIGGER temporal_eligibility_offering_truncate BEFORE TRUNCATE ON public.turma_disciplinas FOR EACH STATEMENT EXECUTE FUNCTION internal.academic_temporal_eligibility_invalidate_v1();
CREATE TRIGGER temporal_eligibility_matrix_truncate BEFORE TRUNCATE ON public.curso_matriz FOR EACH STATEMENT EXECUTE FUNCTION internal.academic_temporal_eligibility_invalidate_v1();
CREATE TRIGGER temporal_eligibility_curriculum_truncate BEFORE TRUNCATE ON public.curso_curriculos FOR EACH STATEMENT EXECUTE FUNCTION internal.academic_temporal_eligibility_invalidate_v1();

-- Real occurrence only: no planned time, current status inference, backfill
-- or extrapolation into the future. A later class/curriculum mutation
-- invalidates forward evidence without erasing prior confirmed observations.
CREATE FUNCTION internal.academic_temporal_attendance_eligibility_at_v1(p_school uuid,p_enrollment uuid,p_aula uuid,p_day date,p_period uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $at$
DECLARE ctx jsonb; occ_at timestamptz; v_class uuid; v_year uuid; v_offering uuid; e internal.academic_temporal_eligibility_events_v1%ROWTYPE; offer jsonb;
BEGIN
 ctx:=internal.academic_attendance_occurrence_v1(p_school,p_enrollment,p_aula,p_day,p_period,NULL);
 SELECT a.inicio_real INTO occ_at FROM public.aulas a WHERE a.id=p_aula AND a.escola_id=p_school AND a.data=p_day;
 IF ctx->>'state' IS DISTINCT FROM 'known_class' OR occ_at IS NULL OR occ_at>statement_timestamp() THEN
 RETURN jsonb_build_object('state','unavailable','reason','occurrence_or_membership_unproved'); END IF;
 v_class:=(ctx->>'class_id')::uuid; v_year:=(ctx->>'year_id')::uuid; v_offering:=(ctx->>'offering_id')::uuid;
 SELECT x.* INTO e FROM internal.academic_temporal_eligibility_events_v1 x
 WHERE x.school_id=p_school AND x.enrollment_id=p_enrollment AND x.kind IN ('observed','unavailable') AND x.observed_at<=occ_at
 ORDER BY x.observed_at DESC,x.id DESC LIMIT 1;
 IF NOT FOUND OR e.kind<>'observed' OR (e.class_id,e.year_id) IS DISTINCT FROM (v_class,v_year)
 THEN RETURN jsonb_build_object('state','unavailable','reason','eligibility_not_observed'); END IF;
 IF EXISTS(SELECT 1 FROM internal.academic_temporal_eligibility_events_v1 x WHERE x.school_id=p_school AND x.kind='invalidated'
 AND (x.enrollment_id IS NULL OR x.enrollment_id=p_enrollment) AND (x.class_id IS NULL OR x.class_id=v_class)
 AND (x.observed_at,x.id)>(e.observed_at,e.id) AND x.observed_at<=occ_at)
 THEN RETURN jsonb_build_object('state','unavailable','reason','eligibility_context_changed'); END IF;
 offer:=e.offers->v_offering::text;
 IF offer IS NULL THEN RETURN jsonb_build_object('state','unavailable','reason','offering_not_observed'); END IF;
 RETURN jsonb_build_object('state','known','active',e.active_value AND e.status_value IN ('ativo','ativa','active'),
 'eligible',(offer->>'eligible')::boolean,'offering_id',v_offering,'matrix_id',offer->'matrix_id','discipline_id',offer->'discipline_id','observed_at',e.observed_at);
END $at$;
REVOKE ALL ON FUNCTION internal.academic_temporal_attendance_eligibility_at_v1(uuid,uuid,uuid,date,uuid) FROM PUBLIC,anon,authenticated,service_role;

-- Canonical setter writes all choices, then takes one complete observation;
-- the authorized idempotent review can also re-observe current evidence.
DO $patch$
DECLARE d text; k text:=' RETURN klasse_private.matricula_curricular_get_v1(p_escola_id,p_matricula_id);'; v text;
BEGIN
 d:=pg_get_functiondef('klasse_private.matricula_curricular_set_v1(uuid,uuid,uuid,uuid[])'::regprocedure);
 IF (length(d)-length(replace(d,k,'')))<>2*length(k) THEN RAISE EXCEPTION 'TEMPORAL_ELIGIBILITY_SETTER_PATCH_CHANGED'; END IF;
 -- Inline THEN return and final RETURN use the same needle with leading space.
 v:=replace(d,k,' PERFORM internal.academic_temporal_eligibility_observe_v1(p_escola_id,p_matricula_id);'||chr(10)||k);
 EXECUTE v;
 IF replace(pg_get_functiondef('klasse_private.matricula_curricular_set_v1(uuid,uuid,uuid,uuid[])'::regprocedure),
 ' PERFORM internal.academic_temporal_eligibility_observe_v1(p_escola_id,p_matricula_id);'||chr(10)||k,k) IS DISTINCT FROM d
 THEN RAISE EXCEPTION 'TEMPORAL_ELIGIBILITY_SETTER_PARITY'; END IF;
END $patch$;
COMMIT;
