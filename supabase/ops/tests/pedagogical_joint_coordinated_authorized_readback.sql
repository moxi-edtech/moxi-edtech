-- P0 #784 readback for a normal, authorized confirmation. Read-only.
-- See docs/qa/p0-zinga-784-authorized-readback.md for parameters and limits.
\set ON_ERROR_STOP on
\if :{?phase}
\else
 \echo 'phase is required (before|after)'
 \quit 1
\endif
\if :{?professor}
\else
 \set professor ''
\endif
\if :{?anchor_ef_turma}
\else
 \set anchor_ef_turma ''
\endif
\if :{?ef_subject}
\else
 \set ef_subject ''
\endif
\if :{?expected_draft_rest_md5}
\else
 \set expected_draft_rest_md5 ''
\endif
\if :{?expected_draft_rest_v2}
\else
 \set expected_draft_rest_v2 ''
\endif
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SELECT set_config('readback.phase', :'phase', true) AS readback_phase,
       set_config('readback.school', :'school', true) AS readback_school,
       set_config('readback.target', :'target_turma', true) AS readback_target,
       set_config('readback.peer', :'peer_turma', true) AS readback_peer,
       set_config('readback.subject', :'subject', true) AS readback_subject,
       set_config('readback.professor', :'professor', true) AS readback_professor,
       set_config('readback.anchor_ef', :'anchor_ef_turma', true) AS readback_anchor_ef,
       set_config('readback.ef_subject', :'ef_subject', true) AS readback_ef_subject,
       set_config('readback.legacy', :'expected_draft_rest_md5', true) AS readback_legacy,
       set_config('readback.expected', :'expected_draft_rest_v2', true) AS readback_expected
\gset
DO $readback$
DECLARE
 v_phase text := current_setting('readback.phase');
 v_school uuid := current_setting('readback.school')::uuid;
 v_target uuid := current_setting('readback.target')::uuid;
 v_peer uuid := current_setting('readback.peer')::uuid;
 v_subject uuid := current_setting('readback.subject')::uuid;
 v_professor uuid := nullif(current_setting('readback.professor'),'')::uuid;
 v_anchor_ef uuid := nullif(current_setting('readback.anchor_ef'),'')::uuid;
 v_ef_subject uuid := nullif(current_setting('readback.ef_subject'),'')::uuid;
 v_expected text := nullif(current_setting('readback.expected'),'');
 v_draft uuid; v_official uuid; v_rest text; v_baseline text;
 v_history_count int; v_peer_count int; v_history_bad int; v_peer_bad int; v_history_mismatch boolean;
 v_ef_anchor_count int; v_ef_member_count int; v_ef_anchor_bad int; v_ef_member_bad int; v_ef_mismatch boolean;
BEGIN
 IF v_phase NOT IN ('before','after') THEN RAISE EXCEPTION 'Invalid phase %',v_phase; END IF;
 IF current_setting('readback.legacy')<>'' OR
   (v_expected IS NOT NULL AND v_expected !~ '^(none|v2:[0-9a-f]{32})$') THEN
   RAISE EXCEPTION 'INVALID_DRAFT_BASELINE: only a fresh phase=before v2 baseline is comparable';
 END IF;
 SELECT id INTO STRICT v_official FROM public.horario_versoes
  WHERE escola_id=v_school AND turma_id=v_target AND status='publicada';
 BEGIN
   SELECT id INTO STRICT v_draft FROM public.horario_versoes
    WHERE escola_id=v_school AND turma_id=v_target AND status='draft';
 EXCEPTION WHEN no_data_found THEN v_draft:=NULL;
 END;
 IF v_draft IS NOT NULL THEN
   -- A typed array preserves NULL positions; deterministic row ordering also makes multiplicity visible.
   SELECT 'v2:'||md5(v_draft::text||':'||coalesce(jsonb_agg(jsonb_build_array(q.slot_id,q.disciplina_id,q.professor_id,q.sala_id,q.aula_conjunta_turma_id) ORDER BY q.id),'[]'::jsonb)::text)
     INTO v_rest FROM public.quadro_horarios q
    WHERE q.escola_id=v_school AND q.turma_id=v_target AND q.versao_id=v_draft
      AND q.disciplina_id IS DISTINCT FROM v_subject;
 END IF;
 IF v_phase='before' THEN
   RAISE NOTICE 'DRAFT_REST_BASELINE=%',coalesce(v_rest,'none');
   RAISE NOTICE 'TARGET_OFFICIAL_BEFORE=%',v_official;
   RETURN;
 END IF;
 IF v_professor IS NULL THEN RAISE EXCEPTION 'professor uuid is required'; END IF;
 IF (v_anchor_ef IS NULL)<>(v_ef_subject IS NULL) THEN
   RAISE EXCEPTION 'Both EF parameters are required together';
 END IF;
 -- Follow only the canonical predecessor chain within the school. A step may not
 -- change clock/shift or turn into an interval. Branches/cycles fail closed.
 WITH RECURSIVE official AS (
   SELECT q.id,q.turma_id,q.disciplina_id,q.professor_id,q.sala_id,q.aula_conjunta_turma_id,
          q.slot_id,CASE WHEN q.disciplina_id=v_subject THEN
            CASE WHEN q.turma_id=v_peer THEN 'history_anchor' ELSE 'history_member' END
          ELSE CASE WHEN q.turma_id=v_anchor_ef THEN 'ef_anchor' ELSE 'ef_member' END END AS role
     FROM public.quadro_horarios q
     JOIN public.horario_versoes hv ON hv.id=q.versao_id AND hv.escola_id=q.escola_id
         AND hv.turma_id=q.turma_id AND hv.status='publicada'
    WHERE q.escola_id=v_school
      AND ((q.disciplina_id=v_subject AND q.turma_id IN (v_target,v_peer))
        OR (q.disciplina_id=v_ef_subject AND q.turma_id IN (v_target,v_anchor_ef)))
 ), lineage AS (
   SELECT o.id AS row_id,s.id,s.turno_id,s.dia_semana,s.inicio,s.fim,s.retired_at,
          ARRAY[s.id] AS path,NOT coalesce(s.is_intervalo,false) AS valid
     FROM official o JOIN public.horario_slots s ON s.id=o.slot_id AND s.escola_id=v_school
    WHERE o.role IN ('history_anchor','ef_anchor')
   UNION ALL
   SELECT l.row_id,n.id,n.turno_id,n.dia_semana,n.inicio,n.fim,n.retired_at,l.path||n.id,
          l.valid AND l.retired_at IS NOT NULL AND NOT n.id=ANY(l.path)
          AND NOT coalesce(n.is_intervalo,false)
          AND coalesce((n.turno_id,n.dia_semana,n.inicio,n.fim)=(l.turno_id,l.dia_semana,l.inicio,l.fim),false)
     FROM lineage l JOIN public.horario_slots n ON n.predecessor_id=l.id AND n.escola_id=v_school
    WHERE l.valid
 ), anchor_slots AS (
   SELECT row_id,(array_agg(id) FILTER (WHERE retired_at IS NULL AND valid))[1] AS active_id
     FROM lineage GROUP BY row_id
   HAVING bool_and(valid) AND count(*) FILTER (WHERE retired_at IS NULL)=1
      AND count(*)=max(cardinality(path))
 ), measured AS (
   SELECT o.*,s.id AS active_id,s.turno_id,s.dia_semana,s.inicio,s.fim,
     (s.id IS NULL OR o.professor_id IS NULL OR CASE o.role
      WHEN 'history_anchor' THEN o.professor_id IS DISTINCT FROM v_professor OR o.aula_conjunta_turma_id IS NOT NULL
      WHEN 'history_member' THEN o.professor_id IS DISTINCT FROM v_professor OR o.aula_conjunta_turma_id IS DISTINCT FROM v_peer
      WHEN 'ef_anchor' THEN o.aula_conjunta_turma_id IS NOT NULL
      ELSE o.aula_conjunta_turma_id IS DISTINCT FROM v_anchor_ef END) AS bad
   FROM official o LEFT JOIN anchor_slots a ON a.row_id=o.id
   LEFT JOIN public.horario_slots s ON s.escola_id=v_school AND s.retired_at IS NULL AND NOT coalesce(s.is_intervalo,false)
     AND s.id=CASE WHEN o.role IN ('history_anchor','ef_anchor') THEN a.active_id ELSE o.slot_id END
 ), pairing AS (
   SELECT m.role, (SELECT count(*) FROM measured a
     WHERE a.role=replace(m.role,'member','anchor') AND NOT a.bad
       AND a.professor_id=m.professor_id AND a.sala_id IS NOT DISTINCT FROM m.sala_id
       AND (a.turno_id,a.dia_semana,a.inicio,a.fim)=(m.turno_id,m.dia_semana,m.inicio,m.fim)) AS pairs
   FROM measured m WHERE m.role IN ('history_member','ef_member')
 )
 SELECT count(*) FILTER(WHERE role='history_member'),count(*) FILTER(WHERE role='history_anchor'),
   count(*) FILTER(WHERE role='history_member' AND bad),count(*) FILTER(WHERE role='history_anchor' AND bad),
   EXISTS(SELECT 1 FROM pairing WHERE role='history_member' AND pairs<>1) OR
     EXISTS(SELECT 1 FROM measured WHERE role='history_member' GROUP BY turno_id,dia_semana,inicio,fim HAVING count(*)>1),
   count(*) FILTER(WHERE role='ef_anchor'),count(*) FILTER(WHERE role='ef_member'),
   count(*) FILTER(WHERE role='ef_anchor' AND bad),count(*) FILTER(WHERE role='ef_member' AND bad),
   EXISTS(SELECT 1 FROM pairing WHERE role='ef_member' AND pairs<>1) OR
     EXISTS(SELECT 1 FROM measured WHERE role='ef_member' GROUP BY turno_id,dia_semana,inicio,fim HAVING count(*)>1)
 INTO v_history_count,v_peer_count,v_history_bad,v_peer_bad,v_history_mismatch,
      v_ef_anchor_count,v_ef_member_count,v_ef_anchor_bad,v_ef_member_bad,v_ef_mismatch
 FROM measured;
 IF v_history_count<>3 OR v_history_bad<>0 THEN
   RAISE EXCEPTION 'TARGET_HISTORY_READBACK_FAILED count=% bad=%',v_history_count,v_history_bad;
 END IF;
 IF v_peer_count<>3 OR v_peer_bad<>0 THEN
   RAISE EXCEPTION 'PEER_ANCHOR_READBACK_FAILED count=% bad=%',v_peer_count,v_peer_bad;
 END IF;
 IF v_history_mismatch THEN RAISE EXCEPTION 'TARGET_HISTORY_NOT_CLOCK_ALIGNED_WITH_PEER'; END IF;
 IF v_anchor_ef IS NOT NULL THEN
   IF v_ef_anchor_count<1 OR v_ef_anchor_bad<>0 THEN
     RAISE EXCEPTION 'EF_ANCHOR_READBACK_FAILED count=% bad=%',v_ef_anchor_count,v_ef_anchor_bad;
   END IF;
   IF v_ef_member_count<>v_ef_anchor_count OR v_ef_member_bad<>0 THEN
     RAISE EXCEPTION 'EF_MEMBER_READBACK_FAILED count=% bad=%',v_ef_member_count,v_ef_member_bad;
   END IF;
   IF v_ef_mismatch THEN RAISE EXCEPTION 'EF_JOINT_NOT_ALIGNED'; END IF;
 END IF;
 IF v_expected IS NULL THEN
   v_baseline:='unverified';
 ELSIF v_expected='none' THEN
   IF v_draft IS NOT NULL THEN RAISE EXCEPTION 'UNEXPECTED_TARGET_DRAFT'; END IF;
   v_baseline:='confirmed_absent';
 ELSIF v_draft IS NULL THEN
   RAISE EXCEPTION 'BASELINE_TARGET_DRAFT_MISSING';
 ELSIF v_rest IS DISTINCT FROM v_expected THEN
   RAISE EXCEPTION 'DRAFT_REST_CHANGED expected=% actual=%',v_expected,v_rest;
 ELSE
   v_baseline:='preserved';
 END IF;
 IF v_baseline='unverified' OR v_anchor_ef IS NULL THEN
   RAISE NOTICE 'READBACK_PARTIAL target_history=% peer_history=% ef_checked=% draft=%',
      v_history_count,v_peer_count,v_anchor_ef IS NOT NULL,v_baseline;
 ELSE
   RAISE NOTICE 'READBACK_OK target_history=% peer_history=% ef_anchor=% ef_member=% draft=%',
      v_history_count,v_peer_count,v_ef_anchor_count,v_ef_member_count,v_baseline;
 END IF;
END $readback$;
ROLLBACK;
