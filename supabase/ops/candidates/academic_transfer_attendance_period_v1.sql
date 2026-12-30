-- Phase 2b: recorded attendance aggregation for temporal enrollments only.
-- No consumer is promoted yet: status and curricular history, roster/coverage,
-- and closure authority remain open gates. No production data change.
BEGIN;
SET LOCAL lock_timeout='3s';
DO $preflight$
DECLARE x record;
BEGIN
 IF to_regclass('internal.academic_class_membership_events_v1') IS NULL
 OR EXISTS(SELECT 1 FROM klasse_presence_private.institutional_staff_rollout WHERE academic_temporal_membership_enabled)
 THEN RAISE EXCEPTION 'TEMPORAL_PERIOD_PHASE1_REQUIRED_INACTIVE'; END IF;
 FOR x IN SELECT * FROM (VALUES
 ('internal.academic_class_membership_at_v1(uuid,uuid,uuid,date,timestamptz)','bc70e893361b3ae8a92f48bb50eb196c','{postgres=X/postgres}'),
 ('internal.academic_attendance_occurrence_v1(uuid,uuid,uuid,date,uuid,uuid)','3757e83ce5f7347e112afffcbfa16967','{postgres=X/postgres}'),
 ('public.frequencia_resumo_periodo(uuid,uuid)','718a2f3434db66b87b8cc5a393cb180a','{=X/postgres,postgres=X/postgres,anon=X/postgres,authenticated=X/postgres,service_role=X/postgres}'),
 ('public.klasse_class_attendance(uuid,date,date)','92ddb1e0bda3b281c7d875941f05ded1','{postgres=X/postgres,service_role=X/postgres,authenticated=X/postgres}'),
 ('public.raa_faltas_atuais(uuid,uuid)','b26ec11b9e6d5596e3e5a2c07c7f6222','{postgres=X/postgres,service_role=X/postgres,authenticated=X/postgres}'),
 ('klasse_private.fechar_periodo_academico_core(uuid,uuid,uuid)','b88e8874cdf458a135bc5eabbb1bd647','{postgres=X/postgres,authenticated=X/postgres}'),
 ('public.refresh_frequencia_status_periodo_deprecated(uuid,uuid)','e59e8f86f5ad7faf374e57627ef2c5f5','{=X/postgres,postgres=X/postgres,anon=X/postgres,authenticated=X/postgres,service_role=X/postgres}'),
 ('public.fechar_periodo_academico(uuid,uuid,uuid)','cc0ff1ba95e19f3023f8793d1c5d33f8','{=X/postgres,postgres=X/postgres,anon=X/postgres,authenticated=X/postgres,service_role=X/postgres}'),
 ('klasse_private.pedagogical_close_period(uuid,uuid,uuid)','76c12387f1ddf560b5df6c9483fe3dce','{postgres=X/postgres,authenticated=X/postgres}')
 ) v(signature,fingerprint,acl) LOOP
 IF NOT EXISTS(SELECT 1 FROM pg_proc p WHERE p.oid=to_regprocedure(x.signature)
   AND md5(pg_get_functiondef(p.oid))=x.fingerprint AND p.proacl::text=x.acl AND p.proowner='postgres'::regrole)
 THEN RAISE EXCEPTION 'TEMPORAL_PERIOD_BASELINE_CHANGED: %',x.signature; END IF;
 END LOOP;
 IF NOT EXISTS(SELECT 1 FROM pg_constraint c WHERE c.conrelid='public.frequencias'::regclass
   AND c.conname='uq_frequencias_ssot_por_aula' AND c.contype='u'
   AND pg_get_constraintdef(c.oid)='UNIQUE (escola_id, matricula_id, data, aula_id)')
 THEN RAISE EXCEPTION 'TEMPORAL_PERIOD_RECORD_IDENTITY_CHANGED'; END IF;
END $preflight$;

-- Exact recorded-row reconciliation: a non-public diagnostic, not a roster
-- or a replacement for the legacy summary or official closure. The raw
-- denominator matches the old COUNT(f.data) over the requested date range.
-- Every row is either resolved in the original offering or retained explicitly
-- for review. A null aula, mismatched period, class, day or duplicated shared
-- occurrence never disappears into a smaller percentage.
CREATE FUNCTION internal.academic_attendance_period_recorded_v1(
 p_school uuid,p_enrollment uuid,p_period uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $period$
DECLARE m public.matriculas%ROWTYPE; p public.periodos_letivos%ROWTYPE;
 membership jsonb; result jsonb; minimum integer; calendar_conflict boolean;
BEGIN
 SELECT * INTO m FROM public.matriculas WHERE id=p_enrollment AND escola_id=p_school;
 IF NOT FOUND THEN RETURN jsonb_build_object('state','invalid_scope','closure_ready',false); END IF;
 SELECT * INTO p FROM public.periodos_letivos WHERE id=p_period AND escola_id=p_school
 AND ano_letivo_id=m.session_id AND tipo::text='TRIMESTRE' AND offering_id IS NULL;
 IF NOT FOUND OR p.data_inicio IS NULL OR p.data_fim IS NULL OR NOT isfinite(p.data_inicio)
 OR NOT isfinite(p.data_fim) OR p.data_inicio>p.data_fim
 THEN RETURN jsonb_build_object('state','invalid_scope','closure_ready',false); END IF;
 IF NOT EXISTS(SELECT 1 FROM internal.academic_class_membership_events_v1 e WHERE e.enrollment_id=m.id)
 THEN RETURN jsonb_build_object('state','legacy_untracked','closure_ready',false); END IF;
 membership:=internal.academic_class_membership_at_v1(p_school,m.id,m.session_id,
 (statement_timestamp() AT TIME ZONE 'Africa/Luanda')::date,statement_timestamp());
 calendar_conflict:=EXISTS(SELECT 1 FROM public.periodos_letivos q
 WHERE q.escola_id=p_school AND q.ano_letivo_id=m.session_id AND q.tipo::text='TRIMESTRE'
 AND q.offering_id IS NULL AND q.id<>p.id AND q.data_inicio<=p.data_fim AND q.data_fim>=p.data_inicio);
 SELECT coalesce(frequencia_min_percent,75) INTO minimum FROM public.configuracoes_escola WHERE escola_id=p_school;
 minimum:=coalesce(minimum,75);

 WITH physical AS MATERIALIZED (
   SELECT f.id,f.aula_id,f.data,f.status,f.periodo_letivo_id,
       f.data BETWEEN p.data_inicio AND p.data_fim AS in_date_range
   FROM public.frequencias f
   WHERE f.escola_id=p_school AND f.matricula_id=m.id
     AND (f.data BETWEEN p.data_inicio AND p.data_fim OR f.periodo_letivo_id=p.id)
 ), checked AS MATERIALIZED (
   SELECT f.*,CASE WHEN NOT f.in_date_range THEN jsonb_build_object('state','invalid','reason','claimed_period_outside_dates')
      WHEN f.aula_id IS NULL THEN jsonb_build_object('state','invalid','reason','missing_aula')
      ELSE internal.academic_attendance_occurrence_v1(p_school,m.id,f.aula_id,f.data,f.periodo_letivo_id,f.id) END AS ctx
   FROM physical f
 ), classified AS MATERIALIZED (
   SELECT f.*,coalesce(f.in_date_range AND f.ctx->>'state' IN ('known_class','recorded_only')
     AND f.ctx->>'period_id'=p.id::text AND NOT calendar_conflict,false) AS resolved
   FROM checked f
 ), totals AS (
   SELECT count(*) FILTER(WHERE in_date_range) AS recorded_count,
     count(*) FILTER(WHERE resolved) AS resolved_count,
     count(*) FILTER(WHERE in_date_range AND NOT resolved) AS unresolved_count,
     count(*) FILTER(WHERE NOT in_date_range) AS outside_claim_count,
     count(*) FILTER(WHERE resolved AND ctx->>'state'='recorded_only') AS recorded_only_count,
     count(*) FILTER(WHERE in_date_range AND status='presente') AS raw_presencas,
     count(*) FILTER(WHERE in_date_range AND status='falta') AS raw_faltas,
     count(*) FILTER(WHERE in_date_range AND status='atraso') AS raw_atrasos,
     count(*) FILTER(WHERE in_date_range AND status NOT IN ('presente','falta','atraso')) AS raw_other,
     count(*) FILTER(WHERE resolved AND status='presente') AS resolved_presencas
   FROM classified
 ), by_offering AS (
   SELECT (ctx->>'class_id')::uuid AS class_id,(ctx->>'offering_id')::uuid AS offering_id,
     count(*) AS recorded_count,count(*) FILTER(WHERE ctx->>'state'='recorded_only') AS recorded_only_count,
     count(*) FILTER(WHERE status='presente') AS presencas,
     count(*) FILTER(WHERE status='falta') AS faltas,
     count(*) FILTER(WHERE status='atraso') AS atrasos,
     count(*) FILTER(WHERE status NOT IN ('presente','falta','atraso')) AS other_status
   FROM classified WHERE resolved GROUP BY 1,2
 ), by_class AS (
   SELECT class_id,sum(recorded_count) AS recorded_count,sum(recorded_only_count) AS recorded_only_count,
     sum(presencas) AS presencas,sum(faltas) AS faltas,sum(atrasos) AS atrasos,sum(other_status) AS other_status,
     jsonb_agg(jsonb_build_object('offering_id',offering_id,'recorded_count',recorded_count,
       'recorded_only_count',recorded_only_count,'presencas',presencas,'faltas',faltas,'atrasos',atrasos,
       'other_status',other_status) ORDER BY offering_id) AS offerings
   FROM by_offering GROUP BY class_id
 )
 SELECT jsonb_build_object(
   'state',CASE WHEN totals.unresolved_count>0 OR totals.outside_claim_count>0 OR calendar_conflict
      OR membership->>'state' IS DISTINCT FROM 'known_class' THEN 'requires_review' ELSE 'recorded_evidence_only' END,
   'closure_ready',false,
   'denominator_kind','recorded_rows_in_date_range','period_id',p.id,
   'recorded_count',totals.recorded_count,'resolved_count',totals.resolved_count,
   'unresolved_count',totals.unresolved_count,'outside_claim_count',totals.outside_claim_count,
   'recorded_only_count',totals.recorded_only_count,
   'raw_counts',jsonb_build_object('presencas',totals.raw_presencas,'faltas',totals.raw_faltas,
      'atrasos',totals.raw_atrasos,'other_status',totals.raw_other),
   -- Exact legacy recorded-mark arithmetic, only when ALL date-range marks
   -- are assigned and there are no conflicting claims. Never treat it as
   -- actual planned-class coverage or an official closure/RAA decision.
   'recorded_presence_percent',CASE WHEN totals.unresolved_count=0 AND totals.outside_claim_count=0 AND NOT calendar_conflict
       AND membership->>'state'='known_class' THEN
       CASE WHEN totals.recorded_count=0 THEN 0::numeric
       ELSE round(100*totals.resolved_presencas::numeric/totals.recorded_count,2) END ELSE NULL END,
   'frequencia_min_percent',minimum,
   'calendar_conflict',calendar_conflict,'membership_chain_known',membership->>'state'='known_class',
   'classes',coalesce((SELECT jsonb_agg(jsonb_build_object('class_id',c.class_id,'recorded_count',c.recorded_count,
      'recorded_only_count',c.recorded_only_count,'presencas',c.presencas,'faltas',c.faltas,'atrasos',c.atrasos,
      'other_status',c.other_status,'offerings',c.offerings) ORDER BY c.class_id) FROM by_class c),'[]'::jsonb),
   'unresolved_evidence',coalesce((SELECT jsonb_agg(jsonb_build_object('frequency_id',f.id,
      'aula_id',f.aula_id,'day',f.data,'status',f.status,'declared_period_id',f.periodo_letivo_id,
      'in_date_range',f.in_date_range,'reason',CASE WHEN NOT f.in_date_range THEN 'claimed_period_outside_dates'
        WHEN calendar_conflict THEN 'overlapping_periods'
        ELSE coalesce(f.ctx->>'reason','period_or_identity_mismatch') END)
      ORDER BY f.data,f.id) FROM classified f WHERE NOT f.resolved),'[]'::jsonb))
 INTO result FROM totals;
 RETURN result;
END $period$;
REVOKE ALL ON FUNCTION internal.academic_attendance_period_recorded_v1(uuid,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;

-- Conservative gate for a future audited class closure/reader. It is
-- private and not wired yet. It rejects an unknown scope, current tracked
-- enrollment (the old reader includes it even before its affiliation), any
-- observed overlapping interval, or a previous first source with unknown
-- beginning. A closure may need roster/status/curricular reconciliation
-- even when there are no marks to aggregate.
CREATE FUNCTION internal.academic_attendance_class_period_requires_reconciliation_v1(
 p_school uuid,p_class uuid,p_period uuid)
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $closure$
DECLARE p public.periodos_letivos%ROWTYPE; year_id uuid;
BEGIN
 SELECT t.session_id INTO year_id FROM public.turmas t WHERE t.id=p_class AND t.escola_id=p_school AND t.ano_letivo_id=t.session_id;
 IF NOT FOUND OR year_id IS NULL THEN RETURN true; END IF;
 SELECT * INTO p FROM public.periodos_letivos WHERE id=p_period AND escola_id=p_school AND ano_letivo_id=year_id
 AND tipo::text='TRIMESTRE' AND offering_id IS NULL;
 IF NOT FOUND OR p.data_inicio IS NULL OR p.data_fim IS NULL OR NOT isfinite(p.data_inicio)
 OR NOT isfinite(p.data_fim) OR p.data_inicio>p.data_fim THEN RETURN true; END IF;
 IF EXISTS(SELECT 1 FROM public.matriculas m WHERE m.escola_id=p_school AND m.session_id=year_id AND m.turma_id=p_class
 AND EXISTS(SELECT 1 FROM internal.academic_class_membership_events_v1 e WHERE e.enrollment_id=m.id))
 THEN RETURN true; END IF;
 -- A conflicting physical mark naming the class must also be reviewed;
 -- inability to resolve the enrollment does not make that evidence vanish.
 IF EXISTS(SELECT 1 FROM public.frequencias f
 JOIN public.aulas a ON a.id=f.aula_id AND a.escola_id=f.escola_id
 JOIN public.turma_disciplinas td ON td.id=a.turma_disciplina_id AND td.escola_id=a.escola_id
 JOIN public.matriculas m ON m.id=f.matricula_id AND m.escola_id=f.escola_id AND m.session_id=year_id
 WHERE f.escola_id=p_school AND td.turma_id=p_class
 AND (f.data BETWEEN p.data_inicio AND p.data_fim OR f.periodo_letivo_id=p.id)
 AND EXISTS(SELECT 1 FROM internal.academic_class_membership_events_v1 e WHERE e.enrollment_id=m.id))
 THEN RETURN true; END IF;
 RETURN EXISTS(SELECT 1 FROM (
   SELECT e.*,lead(e.effective_local_date) OVER(PARTITION BY e.enrollment_id ORDER BY e.seq) AS next_day
   FROM internal.academic_class_membership_events_v1 e WHERE e.school_id=p_school AND e.academic_year_id=year_id
 ) h WHERE
 (h.target_class_id=p_class AND h.effective_local_date<=p.data_fim AND (h.next_day IS NULL OR h.next_day>=p.data_inicio))
 OR (h.seq=1 AND h.source_class_id=p_class AND p.data_inicio<=h.effective_local_date));
END $closure$;
REVOKE ALL ON FUNCTION internal.academic_attendance_class_period_requires_reconciliation_v1(uuid,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;

DO $post$
BEGIN
 IF EXISTS(SELECT 1 FROM klasse_presence_private.institutional_staff_rollout WHERE academic_temporal_membership_enabled)
 OR EXISTS(SELECT 1 FROM unnest(ARRAY['anon','authenticated','service_role']) r(role_name)
   WHERE has_function_privilege(r.role_name,'internal.academic_attendance_period_recorded_v1(uuid,uuid,uuid)','EXECUTE')
   OR has_function_privilege(r.role_name,'internal.academic_attendance_class_period_requires_reconciliation_v1(uuid,uuid,uuid)','EXECUTE'))
 OR md5(pg_get_functiondef('public.frequencia_resumo_periodo(uuid,uuid)'::regprocedure)) IS DISTINCT FROM '718a2f3434db66b87b8cc5a393cb180a'
 OR md5(pg_get_functiondef('klasse_private.fechar_periodo_academico_core(uuid,uuid,uuid)'::regprocedure)) IS DISTINCT FROM 'b88e8874cdf458a135bc5eabbb1bd647'
 THEN RAISE EXCEPTION 'TEMPORAL_PERIOD_POSTCONDITION'; END IF;
END $post$;
COMMIT;
