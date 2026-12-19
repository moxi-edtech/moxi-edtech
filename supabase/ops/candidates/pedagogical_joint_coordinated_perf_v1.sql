-- Forward-only performance candidate for joint lesson planning and apply.
-- Preserves exact public RPC signature, authorization, RLS/tenant checks,
-- advisory locks, revision md5 contract, and result ordering.
--
-- Changes (all guarded by exact predecessor md5(prosrc)):
-- 1) internal.pedagogical_joint_coordinated_moves_v1:
--    - Inline `live` (NOT MATERIALIZED) so predicates push to indexed tables.
--    - Filter peer/subject/professor rows BEFORE calling the non-inlinable
--      internal.joint_same_clock_active_slot_v1(p_school, slot_id) resolver.
-- 2) public.pedagogical_joint_coordinated_v1 &
--    internal.pedagogical_joint_coordinated_apply_v1:
--    - Replace full public.pedagogical_timetable_editor_v1(...) calls (which
--      rebuild subjects, slots, rooms, cross-board joint_candidates and 101
--      versions solely to extract revision/official_id/draft_id) with the
--      existing canonical klasse_private.pedagogical_timetable_snapshot(...),
--      while preserving every turma/year/shift/ACL/capability guard explicitly.
--
-- Requires: active_slots_v1 predecessor hashes. Recommended alongside
-- supabase/migrations/20280325000003_quadro_horarios_perf_indexes.sql.
BEGIN;
SET LOCAL lock_timeout='4s';
DO $guard$ BEGIN
 IF (SELECT md5(prosrc) FROM pg_proc WHERE oid='internal.pedagogical_joint_coordinated_moves_v1(uuid,uuid,uuid,uuid,uuid,uuid)'::regprocedure)
       IS DISTINCT FROM 'e96f1c42de78475814bcca7e3788f139'
 OR (SELECT md5(prosrc) FROM pg_proc WHERE oid='internal.pedagogical_joint_coordinated_apply_v1(uuid,uuid,uuid,uuid,uuid,uuid,jsonb,jsonb)'::regprocedure)
       IS DISTINCT FROM '8d5fa1e9c1e2098b8baf0e56c050f79f'
 OR (SELECT md5(prosrc) FROM pg_proc WHERE oid='public.pedagogical_joint_coordinated_v1(uuid,uuid,uuid,uuid,text)'::regprocedure)
       IS DISTINCT FROM 'c0f9a1d54ea1a8353139661f13a3f3a9'
 THEN RAISE EXCEPTION 'Joint coordinated predecessor changed; reconcile before installing perf increment.'; END IF;
END $guard$;

-- Preserve editor integrity checks without serializing the full board.
CREATE OR REPLACE FUNCTION internal.joint_editor_integrity_v1(p_school uuid,p_turma uuid,p_year uuid)
RETURNS void LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path='' AS $integrity$
DECLARE v_count bigint; v_distinct bigint; v_opposite boolean; v_turn text;
BEGIN
 SELECT CASE upper(t.turno) WHEN 'M' THEN 'matinal' WHEN 'T' THEN 'tarde' WHEN 'N' THEN 'noite' END
 INTO v_turn FROM public.turmas t WHERE t.escola_id=p_school AND t.id=p_turma;
 IF v_turn IS NULL THEN RAISE EXCEPTION 'HORARIO_INVALID_YEAR_OR_SHIFT' USING ERRCODE='23514'; END IF;
 SELECT count(*),count(DISTINCT d.id),coalesce(bool_or(d.janela='turno_oposto'),false)
 INTO v_count,v_distinct,v_opposite FROM (
 SELECT cm.disciplina_id id,coalesce(w.janela_horario,'turno_da_turma') janela
 FROM public.turma_disciplinas td LEFT JOIN public.turma_disciplina_janelas w ON w.turma_disciplina_id=td.id
 JOIN public.turmas t ON t.id=td.turma_id AND t.escola_id=td.escola_id
 JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=td.escola_id AND cm.ativo AND cm.curso_id=t.curso_id AND cm.classe_id=t.classe_id
 JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=td.escola_id AND cc.ano_letivo_id=p_year AND cc.status='published'
 JOIN public.disciplinas_catalogo dc ON dc.id=cm.disciplina_id AND dc.escola_id=td.escola_id
 LEFT JOIN public.professores pr ON pr.id=td.professor_id AND pr.escola_id=td.escola_id
 LEFT JOIN public.teachers te ON te.profile_id=pr.profile_id AND te.escola_id=pr.escola_id
 WHERE td.escola_id=p_school AND td.turma_id=p_turma AND coalesce(td.entra_no_horario,cm.entra_no_horario,true)
 LIMIT 501) d;
 IF v_count>500 OR v_count<>v_distinct
 OR (SELECT count(*) FROM (SELECT 1 FROM public.salas WHERE escola_id=p_school LIMIT 501) r)>500
 OR (SELECT count(*) FROM (SELECT 1 FROM public.horario_slots hs
 WHERE hs.escola_id=p_school AND hs.retired_at IS NULL AND NOT coalesce(hs.is_intervalo,false)
 AND (hs.turno_id=v_turn OR (v_opposite AND klasse_private.timetable_slot_matches_window(v_turn,'turno_oposto',hs.turno_id,hs.dia_semana)))
 LIMIT 501) sl)>500
 THEN RAISE EXCEPTION 'HORARIO_EDITOR_INCOMPLETE' USING ERRCODE='PT409'; END IF;
END $integrity$;
REVOKE ALL ON FUNCTION internal.joint_editor_integrity_v1(uuid,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION internal.pedagogical_joint_coordinated_moves_v1(
 p_school uuid,p_year uuid,p_target uuid,p_peer uuid,p_subject uuid,p_professor uuid
) RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $f$
 WITH RECURSIVE live AS NOT MATERIALIZED (
  SELECT q.id,q.turma_id,q.slot_id,q.disciplina_id,q.professor_id,q.sala_id,q.aula_conjunta_turma_id,
      t.turno,t.ano_letivo,t.status_fecho,sl.turno_id,sl.dia_semana,sl.inicio,sl.fim
  FROM public.quadro_horarios q
  JOIN public.horario_versoes v ON (v.id,v.escola_id,v.turma_id)=(q.versao_id,q.escola_id,q.turma_id) AND v.status='publicada'
  JOIN public.turmas t ON t.id=q.turma_id AND t.escola_id=q.escola_id AND t.ano_letivo_id=p_year
    AND t.session_id=p_year AND t.status_validacao='ativo'
  JOIN public.horario_slots sl ON sl.id=q.slot_id AND sl.escola_id=q.escola_id
  WHERE q.escola_id=p_school
 ), peer_joint AS MATERIALIZED (
  SELECT l.* FROM live l
  WHERE l.turma_id=p_peer AND l.disciplina_id=p_subject AND l.professor_id=p_professor
   AND l.aula_conjunta_turma_id IS NULL
 ), joint AS MATERIALIZED (
  SELECT pj.* FROM peer_joint pj
  JOIN public.horario_slots s ON s.id=internal.joint_same_clock_active_slot_v1(p_school,pj.slot_id) AND s.escola_id=p_school
  WHERE s.retired_at IS NULL AND NOT coalesce(s.is_intervalo,false)
 ), displaced AS (
  SELECT l.* FROM live l WHERE l.turma_id=p_target AND l.disciplina_id<>p_subject
    AND EXISTS(SELECT 1 FROM joint j WHERE j.dia_semana=l.dia_semana AND j.inicio<l.fim AND l.inicio<j.fim)
 ), dependencies(root_id,item_id) AS (
  SELECT d.id,d.id FROM displaced d
  UNION
  SELECT tree.root_id,o.id FROM dependencies tree
  JOIN live l ON l.id=tree.item_id
  JOIN live o ON o.turma_id<>l.turma_id AND (o.aula_conjunta_turma_id=l.turma_id OR l.aula_conjunta_turma_id=o.turma_id)
   AND o.professor_id=l.professor_id AND o.disciplina_id=l.disciplina_id AND o.sala_id IS NOT DISTINCT FROM l.sala_id
   AND (o.dia_semana,o.inicio,o.fim)=(l.dia_semana,l.inicio,l.fim)
 ), group_rows AS MATERIALIZED (
  SELECT tree.root_id,l.* FROM dependencies tree JOIN live l ON l.id=tree.item_id
 ), decision AS (
  SELECT count(*)::int AS root_count FROM displaced
 ), valid AS (
  SELECT (SELECT count(*) FROM joint) BETWEEN 1 AND 10 AND (SELECT root_count FROM decision) BETWEEN 1 AND 3
   AND (SELECT count(*) FROM group_rows)<=12
   AND NOT EXISTS(SELECT 1 FROM group_rows g WHERE g.turma_id=p_peer OR g.status_fecho IS DISTINCT FROM 'ABERTO'
     OR NOT coalesce(klasse_private.pedagogical_assignment_allowed(p_school,g.turma_id,p_year),false)
     OR NOT coalesce(cc_security.allowed_turma(p_school,g.turma_id,g.ano_letivo),false))
   AND NOT EXISTS(SELECT 1 FROM dependencies GROUP BY item_id HAVING count(*)>1) AS ok
 ), candidates AS (
  SELECT DISTINCT d.id AS root_id,slot.dia_semana,slot.inicio,slot.fim,
   abs(slot.dia_semana-d.dia_semana)*1440+abs(extract(epoch FROM (slot.inicio-d.inicio)))::integer/60 AS cost
  FROM displaced d JOIN public.horario_slots slot ON slot.escola_id=p_school AND slot.turno_id=d.turno_id
   AND slot.retired_at IS NULL AND NOT coalesce(slot.is_intervalo,false) AND slot.fim-slot.inicio=d.fim-d.inicio
  WHERE (SELECT ok FROM valid)
 ), feasible AS (
  SELECT c.*,picked.moves
  FROM candidates c JOIN LATERAL (
    SELECT jsonb_agg(jsonb_build_object('item_id',l.id,'destination',new_slot.id,'turma_id',l.turma_id,
         'disciplina_id',l.disciplina_id,'dia_antes',l.dia_semana,'inicio_antes',l.inicio,
         'dia_depois',new_slot.dia_semana,'inicio_depois',new_slot.inicio,'fim_depois',new_slot.fim) ORDER BY l.id) AS moves,
      count(*) AS matched
    FROM group_rows l JOIN public.horario_slots new_slot ON new_slot.escola_id=p_school AND new_slot.turno_id=l.turno_id
      AND (new_slot.dia_semana,new_slot.inicio,new_slot.fim)=(c.dia_semana,c.inicio,c.fim)
      AND new_slot.retired_at IS NULL AND NOT coalesce(new_slot.is_intervalo,false)
    WHERE l.root_id=c.root_id
      AND EXISTS(SELECT 1 FROM public.turma_disciplinas td
        JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=td.escola_id AND cm.ativo AND cm.disciplina_id=l.disciplina_id
        JOIN public.curso_curriculos cur ON cur.id=cm.curso_curriculo_id AND cur.escola_id=cm.escola_id AND cur.status='published' AND cur.ano_letivo_id=p_year
        LEFT JOIN public.turma_disciplina_janelas w ON w.turma_disciplina_id=td.id
        WHERE td.escola_id=p_school AND td.turma_id=l.turma_id AND coalesce(td.entra_no_horario,cm.entra_no_horario,true)
         AND klasse_private.timetable_slot_matches_window(CASE upper(l.turno) WHEN 'M' THEN 'matinal' WHEN 'T' THEN 'tarde' WHEN 'N' THEN 'noite' END,
             coalesce(w.janela_horario,'turno_da_turma'),new_slot.turno_id,new_slot.dia_semana))
      AND NOT EXISTS(SELECT 1 FROM live other WHERE other.dia_semana=c.dia_semana AND other.inicio<c.fim AND c.inicio<other.fim
         AND (other.turma_id=l.turma_id OR other.professor_id=l.professor_id OR other.sala_id=l.sala_id)
         AND NOT (other.turma_id=p_target AND other.disciplina_id=p_subject)
         AND NOT EXISTS(SELECT 1 FROM dependencies d WHERE d.item_id=other.id))
      AND NOT EXISTS(SELECT 1 FROM joint j WHERE j.dia_semana=c.dia_semana AND j.inicio<c.fim AND c.inicio<j.fim
         AND (l.turma_id=p_target OR l.professor_id=j.professor_id OR l.sala_id=j.sala_id))
  ) picked ON picked.matched=(SELECT count(*) FROM group_rows g WHERE g.root_id=c.root_id)
 ), ordered AS (
  SELECT d.id,dense_rank() OVER(ORDER BY d.id)::int AS group_index FROM displaced d
 ), bounded AS (
  SELECT f.*,o.group_index,row_number() OVER(PARTITION BY f.root_id ORDER BY f.cost,f.dia_semana,f.inicio,f.fim) AS option_index
  FROM feasible f JOIN ordered o ON o.id=f.root_id
 ), search(group_index,times,moves,cost) AS (
  SELECT 0,'[]'::jsonb,'[]'::jsonb,0::bigint
  UNION ALL
  SELECT b.group_index,s.times||jsonb_build_array(jsonb_build_object('day',b.dia_semana,'starts',b.inicio,'ends',b.fim)),
    s.moves||b.moves,s.cost+b.cost
  FROM search s JOIN bounded b ON b.group_index=s.group_index+1 AND b.option_index<=24
  WHERE NOT EXISTS(SELECT 1 FROM jsonb_to_recordset(s.times) old(day int,starts time,ends time)
      WHERE old.day=b.dia_semana AND old.starts<b.fim AND b.inicio<old.ends)
 )
 SELECT moves FROM search WHERE group_index=(SELECT root_count FROM decision) AND (SELECT ok FROM valid)
 ORDER BY cost,times,moves LIMIT 1
$f$;
REVOKE ALL ON FUNCTION internal.pedagogical_joint_coordinated_moves_v1(uuid,uuid,uuid,uuid,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION internal.pedagogical_joint_coordinated_apply_v1(
 p_school uuid,p_year uuid,p_turma uuid,p_matrix uuid,p_professor uuid,p_peer uuid,
 p_expected jsonb,p_moves jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $f$
DECLARE
 v_subject uuid; v_turmas uuid[]; v_t uuid; v_original uuid; v_target uuid; v_draft uuid;
 v_map jsonb:='{}'; v_official jsonb:='{}'; v_revs jsonb:='{}'; v_snapshot jsonb;
 v_history jsonb; v_item record; v_expected_count int; v_mapped int;
 v_assignment jsonb; v_progress boolean; v_published jsonb:='{}';
BEGIN
 IF current_setting('role',true) IS DISTINCT FROM 'authenticated'
 OR auth.uid() IS NULL OR NOT coalesce(public.klasse_auth_session_live(),false)
 OR p_school IS DISTINCT FROM public.current_tenant_escola_id()
 OR NOT coalesce(klasse_private.pedagogical_domain_restricted(p_school),false)
 OR NOT coalesce((public.klasse_institutional_membership_authority(p_school)->'capabilities')
     ?& ARRAY['teachers.assign','schedules.manage','schedules.sync_assignments'],false)
 THEN RAISE EXCEPTION 'JOINT_REPAIR_FORBIDDEN' USING ERRCODE='42501'; END IF;
 IF p_turma IS NULL OR p_peer IS NULL OR p_peer=p_turma OR p_year IS NULL OR p_professor IS NULL
 OR jsonb_typeof(p_expected) IS DISTINCT FROM 'object' OR jsonb_typeof(p_moves) IS DISTINCT FROM 'array'
 OR jsonb_array_length(p_moves)>12
 OR EXISTS(SELECT 1 FROM jsonb_to_recordset(p_moves) AS m(item_id uuid,destination uuid,turma_id uuid)
    WHERE m.item_id IS NULL OR m.destination IS NULL OR m.turma_id IS NULL OR m.turma_id=p_peer)
 OR EXISTS(SELECT 1 FROM jsonb_to_recordset(p_moves) AS m(item_id uuid) GROUP BY m.item_id HAVING count(*)>1)
 THEN RAISE EXCEPTION 'JOINT_REPAIR_INVALID' USING ERRCODE='22023'; END IF;
 IF current_setting('transaction_isolation') <> 'read committed'
 OR NOT pg_try_advisory_xact_lock(hashtextextended('klasse:teacher-assign:'||p_school::text,0))
 OR NOT pg_try_advisory_xact_lock(hashtextextended('horarios:'||p_school::text,0))
 THEN RAISE EXCEPTION 'JOINT_REPAIR_STALE' USING ERRCODE='PT409'; END IF;
 PERFORM public.horario_guard_row_lock(p_school);
 PERFORM 1 FROM public.anos_letivos WHERE escola_id=p_school AND id=p_year AND ativo AND arquivado_em IS NULL FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'JOINT_REPAIR_STALE' USING ERRCODE='PT409'; END IF;
 SELECT array_agg(DISTINCT c ORDER BY c) INTO v_turmas FROM (
   SELECT p_turma c UNION SELECT p_peer UNION SELECT m.turma_id FROM jsonb_to_recordset(p_moves) m(turma_id uuid)
 ) s;
 FOREACH v_t IN ARRAY v_turmas LOOP
  PERFORM 1 FROM public.turmas t JOIN public.anos_letivos y
   ON y.id=t.ano_letivo_id AND y.id=t.session_id AND y.escola_id=t.escola_id AND y.ano=t.ano_letivo
   WHERE y.ativo AND y.arquivado_em IS NULL AND t.escola_id=p_school AND t.id=v_t AND t.ano_letivo_id=p_year
   AND t.session_id=p_year AND t.status_validacao='ativo' AND t.status_fecho='ABERTO'
   AND upper(t.turno) IN ('M','T','N')
   AND cc_security.allowed_turma(p_school,t.id,t.ano_letivo)
   AND coalesce(klasse_private.pedagogical_assignment_allowed(p_school,t.id,p_year),false) FOR UPDATE OF t;
  IF NOT FOUND THEN RAISE EXCEPTION 'JOINT_REPAIR_FORBIDDEN' USING ERRCODE='42501'; END IF;
  PERFORM internal.joint_editor_integrity_v1(p_school,v_t,p_year);
  v_snapshot:=klasse_private.pedagogical_timetable_snapshot(p_school,v_t);
  IF v_snapshot->>'official_id' IS NULL OR v_snapshot->>'revision' IS NULL
  THEN RAISE EXCEPTION 'JOINT_REPAIR_STALE' USING ERRCODE='PT409'; END IF;
  v_official:=v_official||jsonb_build_object(v_t::text,v_snapshot->>'official_id');
  v_revs:=v_revs||jsonb_build_object(v_t::text,v_snapshot->>'revision');
  IF v_t=p_turma THEN v_draft:=(v_snapshot->>'draft_id')::uuid; END IF;
 END LOOP;
 IF p_expected IS DISTINCT FROM v_revs THEN RAISE EXCEPTION 'JOINT_REPAIR_STALE' USING ERRCODE='PT409'; END IF;
 SELECT cm.disciplina_id INTO STRICT v_subject FROM public.turma_disciplinas td
 JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=td.escola_id
 WHERE td.escola_id=p_school AND td.turma_id=p_turma AND td.curso_matriz_id=p_matrix AND td.professor_id IS NULL AND cm.ativo;
 SELECT coalesce(jsonb_agg(to_jsonb(q)||jsonb_build_object('slot_id',internal.joint_same_clock_active_slot_v1(p_school,q.slot_id)) ORDER BY q.slot_id),'[]') INTO v_history FROM public.quadro_horarios q
 WHERE q.escola_id=p_school AND q.turma_id=p_peer AND q.versao_id=(v_official->>p_peer::text)::uuid
  AND q.disciplina_id=v_subject AND q.professor_id=p_professor AND q.aula_conjunta_turma_id IS NULL;
 v_expected_count:=jsonb_array_length(v_history);
 IF v_expected_count NOT BETWEEN 1 AND 10 OR
    (SELECT count(*) FROM public.quadro_horarios q WHERE q.escola_id=p_school AND q.turma_id=p_peer
     AND q.versao_id=(v_official->>p_peer::text)::uuid AND q.disciplina_id=v_subject) <> v_expected_count
 OR EXISTS(SELECT 1 FROM public.quadro_horarios q JOIN public.horario_versoes v ON v.id=q.versao_id AND v.escola_id=q.escola_id AND v.turma_id=q.turma_id
   WHERE q.escola_id=p_school AND q.turma_id=p_turma AND q.disciplina_id=v_subject AND v.status IN ('draft','publicada')
    AND (q.professor_id IS NOT NULL OR q.aula_conjunta_turma_id IS NOT NULL))
 OR EXISTS(SELECT 1 FROM public.quadro_horarios q JOIN public.horario_versoes v ON v.id=q.versao_id AND v.escola_id=q.escola_id AND v.turma_id=q.turma_id
   WHERE q.escola_id=p_school AND q.aula_conjunta_turma_id=p_turma AND q.disciplina_id=v_subject AND v.status IN ('draft','publicada'))
 THEN RAISE EXCEPTION 'JOINT_REPAIR_PLAN_INVALID' USING ERRCODE='PT409'; END IF;
 -- This P0 repairs the confirmed case where the working History slots already
 -- match the peer, without publishing unrelated rows from that version.
 IF v_draft IS NOT NULL AND (
  (SELECT count(*) FROM public.quadro_horarios q WHERE q.escola_id=p_school AND q.turma_id=p_turma AND q.versao_id=v_draft AND q.disciplina_id=v_subject)<>v_expected_count
  OR EXISTS(SELECT 1 FROM jsonb_populate_recordset(NULL::public.quadro_horarios,v_history) h
    WHERE NOT EXISTS(SELECT 1 FROM public.quadro_horarios q WHERE q.escola_id=p_school AND q.turma_id=p_turma
     AND q.versao_id=v_draft AND q.disciplina_id=v_subject AND internal.joint_same_clock_active_slot_v1(p_school,q.slot_id)=h.slot_id AND q.sala_id IS NOT DISTINCT FROM h.sala_id))
 ) THEN RAISE EXCEPTION 'JOINT_REPAIR_DRAFT_CHANGED' USING ERRCODE='PT409'; END IF;
 SELECT count(*) INTO v_mapped FROM jsonb_to_recordset(p_moves) m(item_id uuid,destination uuid,turma_id uuid)
 JOIN public.quadro_horarios q ON q.id=m.item_id AND q.escola_id=p_school AND q.turma_id=m.turma_id
  AND q.versao_id=(v_official->>m.turma_id::text)::uuid
 JOIN public.horario_slots curr ON curr.id=q.slot_id AND curr.escola_id=q.escola_id
 JOIN public.horario_slots dest ON dest.id=m.destination AND dest.escola_id=q.escola_id AND dest.retired_at IS NULL
   AND NOT coalesce(dest.is_intervalo,false) AND dest.turno_id=curr.turno_id AND dest.fim-dest.inicio=curr.fim-curr.inicio
 WHERE NOT(q.turma_id=p_turma AND q.disciplina_id=v_subject);
 IF v_mapped<>jsonb_array_length(p_moves) THEN RAISE EXCEPTION 'JOINT_REPAIR_PLAN_INVALID' USING ERRCODE='PT409'; END IF;
 -- For a shared lesson being moved, all published participants must move to
 -- the same time. Catch the inbound edge even when the old overlap vanishes.
 IF EXISTS(
  WITH moves AS (SELECT * FROM jsonb_to_recordset(p_moves) m(item_id uuid,destination uuid,turma_id uuid))
  SELECT 1 FROM moves m JOIN public.quadro_horarios q ON q.id=m.item_id AND q.escola_id=p_school
  JOIN public.horario_slots src ON src.id=q.slot_id AND src.escola_id=p_school
  JOIN public.quadro_horarios peer ON peer.escola_id=p_school AND peer.turma_id<>q.turma_id
    AND (peer.aula_conjunta_turma_id=q.turma_id OR q.aula_conjunta_turma_id=peer.turma_id)
    AND peer.professor_id=q.professor_id AND peer.disciplina_id=q.disciplina_id AND peer.sala_id IS NOT DISTINCT FROM q.sala_id
  JOIN public.horario_versoes pv ON (pv.id,pv.escola_id,pv.turma_id)=(peer.versao_id,peer.escola_id,peer.turma_id) AND pv.status='publicada'
  JOIN public.horario_slots ps ON ps.id=peer.slot_id AND ps.escola_id=p_school AND (ps.dia_semana,ps.inicio,ps.fim)=(src.dia_semana,src.inicio,src.fim)
  JOIN public.horario_slots dst ON dst.id=m.destination AND dst.escola_id=p_school
  LEFT JOIN moves pm ON pm.item_id=peer.id
  LEFT JOIN public.horario_slots pds ON pds.id=pm.destination AND pds.escola_id=p_school
  WHERE (dst.dia_semana,dst.inicio,dst.fim) IS DISTINCT FROM (pds.dia_semana,pds.inicio,pds.fim)
 ) THEN RAISE EXCEPTION 'JOINT_REPAIR_SHARED_PEER_CHANGED' USING ERRCODE='PT409'; END IF;
 FOREACH v_t IN ARRAY v_turmas LOOP
  CONTINUE WHEN v_t=p_peer;
  v_original:=(v_official->>v_t::text)::uuid;
  INSERT INTO public.horario_versoes(escola_id,turma_id,status) VALUES(p_school,v_t,'draft') RETURNING id INTO v_target;
  INSERT INTO public.quadro_horarios(escola_id,turma_id,versao_id,slot_id,disciplina_id,professor_id,sala_id,aula_conjunta_turma_id)
   SELECT p_school,v_t,v_target,coalesce(m.destination,internal.joint_same_clock_active_slot_v1(p_school,q.slot_id)),q.disciplina_id,q.professor_id,q.sala_id,q.aula_conjunta_turma_id
   FROM public.quadro_horarios q LEFT JOIN jsonb_to_recordset(p_moves) m(item_id uuid,destination uuid,turma_id uuid)
    ON m.item_id=q.id AND m.turma_id=q.turma_id
   WHERE q.escola_id=p_school AND q.turma_id=v_t AND q.versao_id=v_original
    AND NOT(v_t=p_turma AND q.disciplina_id=v_subject);
  IF v_t=p_turma THEN
    INSERT INTO public.quadro_horarios(escola_id,turma_id,versao_id,slot_id,disciplina_id,professor_id,sala_id,aula_conjunta_turma_id)
    SELECT p_school,p_turma,v_target,q.slot_id,v_subject,p_professor,q.sala_id,p_peer
    FROM jsonb_populate_recordset(NULL::public.quadro_horarios,v_history) q;
  END IF;
  v_map:=v_map||jsonb_build_object(v_t::text,v_target);
 END LOOP;
 -- Change only the matching draft subject. All unrelated edits remain drafts.
 IF v_draft IS NOT NULL THEN
  UPDATE public.quadro_horarios q SET aula_conjunta_turma_id=p_peer, slot_id=internal.joint_same_clock_active_slot_v1(p_school,q.slot_id)
  WHERE q.escola_id=p_school AND q.turma_id=p_turma AND q.versao_id=v_draft AND q.disciplina_id=v_subject;
 END IF;
 SET CONSTRAINTS internal.trg_teacher_timetable_sync_flush DEFERRED;
 SELECT to_jsonb(r) INTO STRICT v_assignment FROM public.assign_professor_turma_disciplina_atomic(p_school,p_turma,p_matrix,p_professor) r;
 -- Keep original rows exactly where they are; replace only official pointers.
 UPDATE public.horario_versoes v SET status='arquivada',updated_at=now()
 WHERE v.escola_id=p_school AND v.status='publicada' AND v_map ? v.turma_id::text AND v.id=(v_official->>v.turma_id::text)::uuid;
 WHILE v_map<>'{}'::jsonb LOOP
   v_progress:=false;
   FOR v_item IN SELECT key::uuid AS turma_id,value::uuid AS versao_id FROM jsonb_each_text(v_map) ORDER BY key LOOP
    CONTINUE WHEN EXISTS(SELECT 1 FROM public.quadro_horarios q WHERE q.escola_id=p_school AND q.versao_id=v_item.versao_id
      AND v_map ? q.aula_conjunta_turma_id::text);
    PERFORM public.publish_horario_versao(p_school,v_item.turma_id,v_item.versao_id);
    v_published:=v_published||jsonb_build_object(v_item.turma_id::text,v_item.versao_id);
    v_map:=v_map-v_item.turma_id::text;
    v_progress:=true;
   END LOOP;
   IF NOT v_progress THEN RAISE EXCEPTION 'JOINT_REPAIR_SHARED_PEER_CHANGED' USING ERRCODE='PT409'; END IF;
 END LOOP;
 -- The canonical queue still runs and checks the resulting official/draft;
 -- do not delete, suppress or bypass it.
 SET CONSTRAINTS internal.trg_teacher_timetable_sync_flush IMMEDIATE;
 SET CONSTRAINTS internal.trg_teacher_timetable_sync_flush DEFERRED;
 RETURN jsonb_build_object('assignment',v_assignment,'published',v_published,'joint_slots',v_expected_count);
END $f$;
REVOKE ALL ON FUNCTION internal.pedagogical_joint_coordinated_apply_v1(uuid,uuid,uuid,uuid,uuid,uuid,jsonb,jsonb) FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION public.pedagogical_joint_coordinated_v1(
 p_school uuid,p_turma uuid,p_matrix uuid,p_professor uuid,p_confirmation text DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
DECLARE v_year uuid; v_subject uuid; v_peer uuid; v_candidate jsonb; v_moves jsonb;
 v_revisions jsonb; v_payload jsonb; v_digest text; v_joint jsonb; v_reply jsonb; v_t uuid;
BEGIN
 IF current_setting('role',true) IS DISTINCT FROM 'authenticated' OR auth.uid() IS NULL
  OR NOT coalesce(public.klasse_auth_session_live(),false) OR p_school IS DISTINCT FROM public.current_tenant_escola_id()
  OR NOT coalesce(klasse_private.pedagogical_domain_restricted(p_school),false)
  OR NOT coalesce((public.klasse_institutional_membership_authority(p_school)->'capabilities')
    ?& ARRAY['teachers.assign','schedules.manage','schedules.sync_assignments'],false)
 THEN RAISE EXCEPTION 'JOINT_REPAIR_FORBIDDEN' USING ERRCODE='42501'; END IF;
 IF p_confirmation IS NOT NULL THEN
  IF p_confirmation !~ '^[a-f0-9]{32}$' THEN RAISE EXCEPTION 'JOINT_REPAIR_INVALID' USING ERRCODE='22023'; END IF;
  IF current_setting('transaction_isolation') <> 'read committed'
   OR NOT pg_try_advisory_xact_lock(hashtextextended('klasse:teacher-assign:'||p_school::text,0))
   OR NOT pg_try_advisory_xact_lock(hashtextextended('horarios:'||p_school::text,0))
  THEN RAISE EXCEPTION 'JOINT_REPAIR_STALE' USING ERRCODE='PT409'; END IF;
  PERFORM public.horario_guard_row_lock(p_school);
 END IF;
 v_candidate:=public.pedagogical_joint_first_assignment_v1(p_school,p_turma,p_matrix,p_professor);
 IF jsonb_array_length(v_candidate) BETWEEN 1 AND 10 AND v_candidate->0->>'publish_revision' IS NOT NULL THEN
  v_peer:=(v_candidate->0->>'peer_turma_id')::uuid;
  SELECT t.ano_letivo_id,cm.disciplina_id INTO v_year,v_subject FROM public.turmas t
   JOIN public.turma_disciplinas td ON td.turma_id=t.id AND td.escola_id=t.escola_id AND td.curso_matriz_id=p_matrix
   JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=td.escola_id
   WHERE t.escola_id=p_school AND t.id=p_turma;
  IF v_peer IS NOT NULL AND v_subject IS NOT NULL THEN
   v_moves:=internal.pedagogical_joint_coordinated_moves_v1(p_school,v_year,p_turma,v_peer,v_subject,p_professor);
  END IF;
 END IF;
 IF v_moves IS NULL THEN
   IF p_confirmation IS NOT NULL THEN RAISE EXCEPTION 'JOINT_REPAIR_STALE' USING ERRCODE='PT409'; END IF;
   RETURN NULL;
 END IF;
 FOR v_t IN SELECT p_turma UNION SELECT v_peer UNION SELECT turma_id FROM jsonb_to_recordset(v_moves) m(turma_id uuid) LOOP
   IF NOT coalesce(klasse_private.pedagogical_assignment_allowed(p_school,v_t,v_year),false)
    OR NOT EXISTS(SELECT 1 FROM public.turmas t JOIN public.anos_letivos y ON y.id=t.ano_letivo_id AND y.id=t.session_id
      AND y.escola_id=t.escola_id AND y.ano=t.ano_letivo
      WHERE t.id=v_t AND t.escola_id=p_school AND y.id=v_year AND y.ativo AND y.arquivado_em IS NULL
        AND t.status_validacao='ativo' AND t.status_fecho='ABERTO' AND upper(t.turno) IN ('M','T','N')
        AND cc_security.allowed_turma(p_school,v_t,t.ano_letivo))
   THEN RAISE EXCEPTION 'JOINT_REPAIR_FORBIDDEN' USING ERRCODE='42501'; END IF;
   PERFORM internal.joint_editor_integrity_v1(p_school,v_t,v_year);
   v_revisions:=coalesce(v_revisions,'{}')||jsonb_build_object(v_t::text,
        klasse_private.pedagogical_timetable_snapshot(p_school,v_t)->>'revision');
 END LOOP;
 SELECT jsonb_agg(j ORDER BY j->>'dia',j->>'inicio',j->>'slot_id') INTO v_joint FROM jsonb_array_elements(v_candidate) j;
 v_payload:=jsonb_build_object('actor',auth.uid(),'school',p_school,'target',p_turma,'professor',p_professor,'offer',p_matrix,
   'year',v_year,'peer',v_peer,'revisions',v_revisions,'moves',v_moves,'joint',v_joint);
 v_digest:=md5(v_payload::text);
 IF p_confirmation IS NOT NULL THEN
   IF p_confirmation IS DISTINCT FROM v_digest THEN RAISE EXCEPTION 'JOINT_REPAIR_STALE' USING ERRCODE='PT409'; END IF;
   RETURN internal.pedagogical_joint_coordinated_apply_v1(p_school,v_year,p_turma,p_matrix,p_professor,v_peer,v_revisions,v_moves);
 END IF;
 SELECT jsonb_agg((m.doc-'item_id'-'destination'-'disciplina_id'-'turma_id')||
    jsonb_build_object('turma',t.nome,'disciplina',d.nome)
    ORDER BY m.doc->>'dia_antes',m.doc->>'inicio_antes',t.nome,d.nome,m.doc->>'item_id')
 INTO v_reply FROM jsonb_array_elements(v_moves) m(doc)
 JOIN public.turmas t ON t.id=(m.doc->>'turma_id')::uuid AND t.escola_id=p_school
 JOIN public.disciplinas_catalogo d ON d.id=(m.doc->>'disciplina_id')::uuid;
 RETURN jsonb_build_object('confirmation',v_digest,'aulas_conjuntas',v_joint,'alteracoes',v_reply);
END $f$;
REVOKE ALL ON FUNCTION public.pedagogical_joint_coordinated_v1(uuid,uuid,uuid,uuid,text) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.pedagogical_joint_coordinated_v1(uuid,uuid,uuid,uuid,text) TO authenticated;
COMMIT;
