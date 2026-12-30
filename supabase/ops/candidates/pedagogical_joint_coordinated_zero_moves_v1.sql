-- Narrow increment: preserve the existing coordinated writer, CAS and publication guard.
-- A working History switch can require no moves to other official lessons.
BEGIN;
SET LOCAL lock_timeout='4s';
SET LOCAL statement_timeout='25s';
DO $guard$ BEGIN
 IF (SELECT md5(prosrc) FROM pg_proc WHERE oid=to_regprocedure('internal.pedagogical_joint_coordinated_moves_v1(uuid,uuid,uuid,uuid,uuid,uuid)')) IS DISTINCT FROM 'd7774857268e415136e0b2df1c85f79c'
 OR (SELECT md5(prosrc) FROM pg_proc WHERE oid=to_regprocedure('public.pedagogical_joint_coordinated_v1(uuid,uuid,uuid,uuid,text)')) IS DISTINCT FROM '5c9fc81778c63f9beefaf371ce729f9c'
 OR (SELECT md5(prosrc) FROM pg_proc WHERE oid=to_regprocedure('internal.pedagogical_joint_coordinated_apply_v1(uuid,uuid,uuid,uuid,uuid,uuid,jsonb,jsonb)')) IS DISTINCT FROM 'fd619e29d0914c06ccf59215bdb9603d'
 THEN RAISE EXCEPTION 'JOINT_ZERO_MOVES_PREDECESSOR_CHANGED'; END IF;
END $guard$;
CREATE OR REPLACE FUNCTION internal.pedagogical_joint_coordinated_moves_v1(p_school uuid, p_year uuid, p_target uuid, p_peer uuid, p_subject uuid, p_professor uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
 WITH RECURSIVE live AS MATERIALIZED (
  SELECT q.id,q.turma_id,q.slot_id,q.disciplina_id,q.professor_id,q.sala_id,q.aula_conjunta_turma_id,
      t.turno,t.ano_letivo,t.status_fecho,sl.turno_id,sl.dia_semana,sl.inicio,sl.fim
  FROM public.quadro_horarios q
  JOIN public.horario_versoes v ON (v.id,v.escola_id,v.turma_id)=(q.versao_id,q.escola_id,q.turma_id) AND v.status='publicada'
  JOIN public.turmas t ON t.id=q.turma_id AND t.escola_id=q.escola_id AND t.ano_letivo_id=p_year
    AND t.session_id=p_year AND t.status_validacao='ativo'
  JOIN public.horario_slots sl ON sl.id=q.slot_id AND sl.escola_id=q.escola_id
  WHERE q.escola_id=p_school
 ), joint AS MATERIALIZED (
  SELECT l.* FROM live l JOIN public.horario_slots s ON s.id=internal.joint_same_clock_active_slot_v1(p_school,l.slot_id) AND s.escola_id=p_school
  WHERE l.turma_id=p_peer AND l.disciplina_id=p_subject AND l.professor_id=p_professor
   AND l.aula_conjunta_turma_id IS NULL AND s.retired_at IS NULL AND NOT coalesce(s.is_intervalo,false)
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
  SELECT (SELECT count(*) FROM joint) BETWEEN 1 AND 10 AND (SELECT root_count FROM decision) BETWEEN 0 AND 3
   -- No moves is valid only when the official target can accept History
   -- without displacing another class, room or teacher.
   AND ((SELECT root_count FROM decision)>0 OR NOT EXISTS (
     SELECT 1 FROM joint j JOIN live other ON other.dia_semana=j.dia_semana
       AND j.inicio<other.fim AND other.inicio<j.fim
       AND (other.turma_id=p_target OR other.professor_id=j.professor_id OR other.sala_id=j.sala_id)
     WHERE other.id<>j.id AND NOT(other.turma_id=p_target AND other.disciplina_id=p_subject)
   ))
   AND (SELECT count(*) FROM group_rows)<=12
   AND NOT EXISTS(SELECT 1 FROM group_rows g WHERE g.turma_id=p_peer OR g.status_fecho IS DISTINCT FROM 'ABERTO'
     OR NOT coalesce(internal.joint_assignment_class_allowed_v1(p_school,g.turma_id,p_year),false)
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
$function$;

CREATE OR REPLACE FUNCTION public.pedagogical_joint_coordinated_v1(p_school uuid, p_turma uuid, p_matrix uuid, p_professor uuid, p_confirmation text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE v_year uuid; v_subject uuid; v_peer uuid; v_candidate jsonb; v_moves jsonb;
 v_revisions jsonb; v_payload jsonb; v_digest text; v_joint jsonb; v_reply jsonb; v_t uuid;
BEGIN
 IF current_setting('role',true) IS DISTINCT FROM 'authenticated' OR auth.uid() IS NULL
  OR NOT coalesce(public.klasse_auth_session_live(),false) OR p_school IS DISTINCT FROM public.current_tenant_escola_id()
  OR NOT coalesce(internal.joint_assignment_capabilities_v1(p_school)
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
   IF NOT coalesce(internal.joint_assignment_class_allowed_v1(p_school,v_t,v_year),false)
   THEN RAISE EXCEPTION 'JOINT_REPAIR_FORBIDDEN' USING ERRCODE='42501'; END IF;
   v_revisions:=coalesce(v_revisions,'{}')||jsonb_build_object(v_t::text,
        public.pedagogical_timetable_editor_v1(p_school,v_t,v_year)->>'revision');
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
 RETURN jsonb_build_object('confirmation',v_digest,'aulas_conjuntas',v_joint,'alteracoes',coalesce(v_reply,'[]'::jsonb));
END $function$;

DO $guard$ BEGIN
 IF (SELECT proacl::text FROM pg_proc WHERE oid=to_regprocedure('internal.pedagogical_joint_coordinated_moves_v1(uuid,uuid,uuid,uuid,uuid,uuid)')) IS DISTINCT FROM '{postgres=X/postgres}'
 OR (SELECT proacl::text FROM pg_proc WHERE oid=to_regprocedure('public.pedagogical_joint_coordinated_v1(uuid,uuid,uuid,uuid,text)')) IS DISTINCT FROM '{postgres=X/postgres,authenticated=X/postgres}'
 THEN RAISE EXCEPTION 'JOINT_ZERO_MOVES_GRANTS_CHANGED'; END IF;
END $guard$;
COMMIT;
