-- P0 #784 authorized-path readback (read-only; run only with explicit production approval).
-- Usage (psql variables):
--   Before the authorized confirmation in the real UI/API, capture the draft baseline:
--     psql ... -v phase=before -v school=<uuid> -v target_turma=<uuid> -v peer_turma=<uuid> -v subject=<uuid> -f this_file
--   After the authorized actor confirms, verify the official result:
--     psql ... -v phase=after -v school=<uuid> -v target_turma=<uuid> -v peer_turma=<uuid>
--       -v professor=<uuid> -v anchor_ef_turma=<uuid> -v ef_subject=<uuid>
--       -v expected_draft_rest_md5=<hash printed by phase=before> -f this_file
-- This file never writes; it asserts the closing conditions from the handoff.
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
SELECT set_config('readback.phase', :'phase', false),
       set_config('readback.school', :'school', false),
       set_config('readback.target', :'target_turma', false),
       set_config('readback.peer', :'peer_turma', false),
       set_config('readback.subject', :'subject', false),
       set_config('readback.professor', :'professor', false),
       set_config('readback.anchor_ef', :'anchor_ef_turma', false),
       set_config('readback.ef_subject', :'ef_subject', false),
       set_config('readback.expected', :'expected_draft_rest_md5', false);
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
 v_draft uuid; v_official uuid; v_rest text;
 v_history_count int; v_peer_count int; v_bad int;
 v_ef_anchor_count int; v_ef_member_count int; v_ef_bad int;
BEGIN
 IF v_phase='before' THEN
   SELECT id INTO v_draft FROM public.horario_versoes
    WHERE escola_id=v_school AND turma_id=v_target AND status='draft';
   IF v_draft IS NULL THEN
     RAISE NOTICE 'NO_DRAFT_FOR_TARGET turma=%',v_target;
   ELSE
     SELECT md5(coalesce(string_agg(concat_ws('|',q.slot_id,q.disciplina_id,q.professor_id,q.sala_id,q.aula_conjunta_turma_id),',' ORDER BY q.id),''))
       INTO v_rest FROM public.quadro_horarios q
      WHERE q.escola_id=v_school AND q.turma_id=v_target AND q.versao_id=v_draft
        AND q.disciplina_id<>v_subject;
     RAISE NOTICE 'DRAFT_REST_MD5=% draft_id=%',v_rest,v_draft;
   END IF;
   SELECT id INTO v_official FROM public.horario_versoes
    WHERE escola_id=v_school AND turma_id=v_target AND status='publicada';
   RAISE NOTICE 'TARGET_OFFICIAL_BEFORE=%',v_official;
   RETURN;
 END IF;
 IF v_phase<>'after' THEN RAISE EXCEPTION 'Invalid phase %',v_phase; END IF;
 IF v_professor IS NULL THEN RAISE EXCEPTION 'professor uuid is required'; END IF;
 SELECT id INTO v_official FROM public.horario_versoes
  WHERE escola_id=v_school AND turma_id=v_target AND status='publicada';
 IF v_official IS NULL THEN RAISE EXCEPTION 'Target has no published official version'; END IF;
 -- Three História lessons on target official: Edite owns all, all point to the peer anchor and use active slots.
 SELECT count(*), count(*) FILTER (WHERE q.professor_id IS DISTINCT FROM v_professor OR q.aula_conjunta_turma_id IS DISTINCT FROM v_peer OR hs.retired_at IS NOT NULL)
   INTO v_history_count,v_bad
   FROM public.quadro_horarios q
   JOIN public.horario_slots hs ON hs.id=q.slot_id AND hs.escola_id=q.escola_id
  WHERE q.escola_id=v_school AND q.turma_id=v_target AND q.versao_id=v_official AND q.disciplina_id=v_subject;
 IF v_history_count<>3 OR v_bad<>0 THEN
   RAISE EXCEPTION 'TARGET_HISTORY_READBACK_FAILED count=% bad=%',v_history_count,v_bad; END IF;
 -- Peer anchor keeps its three Edite lessons, unlinked (anchor).
 SELECT count(*), count(*) FILTER (WHERE q.professor_id IS DISTINCT FROM v_professor OR q.aula_conjunta_turma_id IS NOT NULL OR hs.retired_at IS NOT NULL)
   INTO v_peer_count,v_bad
   FROM public.quadro_horarios q
   JOIN public.horario_versoes hv ON hv.id=q.versao_id AND hv.escola_id=q.escola_id AND hv.turma_id=q.turma_id AND hv.status='publicada'
   JOIN public.horario_slots hs ON hs.id=q.slot_id AND hs.escola_id=q.escola_id
  WHERE q.escola_id=v_school AND q.turma_id=v_peer AND q.disciplina_id=v_subject;
 IF v_peer_count<>3 OR v_bad<>0 THEN
   RAISE EXCEPTION 'PEER_ANCHOR_READBACK_FAILED count=% bad=%',v_peer_count,v_bad; END IF;
 -- Every target História lesson matches a peer História lesson at the exact same clock.
 IF EXISTS (
   SELECT 1 FROM public.quadro_horarios q
   JOIN public.horario_slots hs ON hs.id=q.slot_id AND hs.escola_id=q.escola_id
   WHERE q.escola_id=v_school AND q.turma_id=v_target AND q.versao_id=v_official AND q.disciplina_id=v_subject
     AND NOT EXISTS (
       SELECT 1 FROM public.quadro_horarios o
       JOIN public.horario_versoes ov ON ov.id=o.versao_id AND ov.escola_id=o.escola_id AND ov.turma_id=o.turma_id AND ov.status='publicada'
       JOIN public.horario_slots os ON os.id=o.slot_id AND os.escola_id=o.escola_id
       WHERE o.escola_id=v_school AND o.turma_id=v_peer AND o.disciplina_id=v_subject
         AND o.professor_id=v_professor AND o.sala_id IS NOT DISTINCT FROM q.sala_id
         AND os.dia_semana=hs.dia_semana AND os.inicio=hs.inicio AND os.fim=hs.fim)
 ) THEN RAISE EXCEPTION 'TARGET_HISTORY_NOT_CLOCK_ALIGNED_WITH_PEER'; END IF;
 -- EF remains jointly published between the anchor and the member class.
 IF v_anchor_ef IS NOT NULL AND v_ef_subject IS NOT NULL THEN
   SELECT count(*), count(*) FILTER (WHERE q.aula_conjunta_turma_id IS NOT NULL OR hs.retired_at IS NOT NULL)
     INTO v_ef_anchor_count,v_ef_bad
     FROM public.quadro_horarios q
     JOIN public.horario_versoes hv ON hv.id=q.versao_id AND hv.escola_id=q.escola_id AND hv.turma_id=q.turma_id AND hv.status='publicada'
     JOIN public.horario_slots hs ON hs.id=q.slot_id AND hs.escola_id=q.escola_id
    WHERE q.escola_id=v_school AND q.turma_id=v_anchor_ef AND q.disciplina_id=v_ef_subject;
   SELECT count(*), count(*) FILTER (WHERE q.aula_conjunta_turma_id IS DISTINCT FROM v_anchor_ef OR hs.retired_at IS NOT NULL)
     INTO v_ef_member_count,v_ef_bad
     FROM public.quadro_horarios q
     JOIN public.horario_slots hs ON hs.id=q.slot_id AND hs.escola_id=q.escola_id
    WHERE q.escola_id=v_school AND q.turma_id=v_target AND q.versao_id=v_official AND q.disciplina_id=v_ef_subject;
   IF v_ef_anchor_count<1 OR v_ef_member_count<>v_ef_anchor_count OR v_ef_bad<>0 THEN
     RAISE EXCEPTION 'EF_JOINT_READBACK_FAILED anchor=% member=% bad=%',v_ef_anchor_count,v_ef_member_count,v_ef_bad; END IF;
 END IF;
 -- The rest of the target draft is unchanged from the pre-confirmation baseline.
 IF v_expected IS NOT NULL THEN
   SELECT id INTO v_draft FROM public.horario_versoes
    WHERE escola_id=v_school AND turma_id=v_target AND status='draft';
   IF v_draft IS NOT NULL THEN
     SELECT md5(coalesce(string_agg(concat_ws('|',q.slot_id,q.disciplina_id,q.professor_id,q.sala_id,q.aula_conjunta_turma_id),',' ORDER BY q.id),''))
       INTO v_rest FROM public.quadro_horarios q
      WHERE q.escola_id=v_school AND q.turma_id=v_target AND q.versao_id=v_draft
        AND q.disciplina_id<>v_subject;
     IF v_rest IS DISTINCT FROM v_expected THEN
       RAISE EXCEPTION 'DRAFT_REST_CHANGED expected=% actual=%',v_expected,v_rest; END IF;
   END IF;
 END IF;
 RAISE NOTICE 'READBACK_OK target_history=% peer_history=% ef_anchor=% ef_member=%',v_history_count,v_peer_count,v_anchor_ef_count,v_ef_member_count;
END $readback$;
