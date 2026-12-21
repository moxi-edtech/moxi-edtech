-- Incremental candidate for #829. Does not touch timetable data or grants.
BEGIN;
CREATE OR REPLACE FUNCTION internal.pedagogical_joint_repair_hydration_conflicts_v1(
 p_school uuid,p_year uuid,p_target uuid,p_peer uuid,p_subject uuid,p_professor uuid,p_moves jsonb
) RETURNS TABLE(turma_id uuid, other_turma_id uuid, disciplina_id uuid, other_disciplina_id uuid, dia integer, inicio time, fim time)
LANGUAGE sql STABLE SET search_path='' AS $f$
 WITH moved AS MATERIALIZED (
   SELECT * FROM jsonb_to_recordset(p_moves) AS m(item_id uuid,turma_id uuid,destination uuid)
 ), touched AS MATERIALIZED (
   SELECT p_target AS id UNION SELECT turma_id FROM moved
 ), live AS MATERIALIZED (
   SELECT q.*,t.id IN (SELECT id FROM touched) AS republishing,m.destination
   FROM public.quadro_horarios q
   JOIN public.horario_versoes v ON (v.id,v.escola_id,v.turma_id)=(q.versao_id,q.escola_id,q.turma_id) AND v.status='publicada'
   JOIN public.turmas t ON (t.escola_id,t.id)=(q.escola_id,q.turma_id) AND t.ano_letivo_id=p_year
   LEFT JOIN moved m ON (m.item_id,m.turma_id)=(q.id,q.turma_id)
   WHERE q.escola_id=p_school
 ), owners AS MATERIALIZED (
   SELECT d.turma_id,d.disciplina_id,o.canonical_owner
   FROM (SELECT DISTINCT turma_id,disciplina_id FROM live WHERE republishing AND professor_id IS NULL) d
   CROSS JOIN LATERAL internal.teacher_timetable_owners(p_school,d.turma_id,d.disciplina_id) o
   WHERE o.canonical_count=1 AND o.legacy_count<=1
     AND o.canonical_owner IS NOT NULL AND o.canonical_owner IS NOT DISTINCT FROM o.legacy_owner
 ), projection AS MATERIALIZED (
   SELECT l.turma_id,l.disciplina_id,l.aula_conjunta_turma_id,l.sala_id,s.id AS slot_id,
          coalesce(l.professor_id,o.canonical_owner) AS professor_id,
          l.professor_id IS NULL AND o.canonical_owner IS NOT NULL AS hydrated,
          s.dia_semana,s.inicio,s.fim
   FROM live l
   LEFT JOIN owners o USING(turma_id,disciplina_id)
   JOIN public.horario_slots s ON s.escola_id=p_school AND s.id=coalesce(l.destination,l.slot_id)
   WHERE NOT(l.turma_id=p_target AND l.disciplina_id=p_subject)
   UNION ALL
   SELECT p_target,l.disciplina_id,p_peer,l.sala_id,l.slot_id,p_professor,false,s.dia_semana,s.inicio,s.fim
   FROM live l JOIN public.horario_slots s ON s.escola_id=p_school AND s.id=l.slot_id
   WHERE l.turma_id=p_peer AND l.disciplina_id=p_subject AND l.professor_id=p_professor AND l.aula_conjunta_turma_id IS NULL
 )
 SELECT a.turma_id,b.turma_id,a.disciplina_id,b.disciplina_id,
   a.dia_semana::integer,greatest(a.inicio,b.inicio),least(a.fim,b.fim)
 FROM projection a JOIN projection b ON a.turma_id<>b.turma_id
   AND a.professor_id=b.professor_id AND a.dia_semana=b.dia_semana AND a.inicio<b.fim AND b.inicio<a.fim
 WHERE a.hydrated AND (NOT b.hydrated OR a.turma_id<b.turma_id)
 AND NOT coalesce((
   a.disciplina_id=b.disciplina_id AND a.sala_id IS NOT DISTINCT FROM b.sala_id
   AND (a.inicio,a.fim)=(b.inicio,b.fim)
   AND (a.aula_conjunta_turma_id=b.turma_id OR b.aula_conjunta_turma_id=a.turma_id
        OR (a.aula_conjunta_turma_id=b.aula_conjunta_turma_id
            AND a.aula_conjunta_turma_id NOT IN (a.turma_id,b.turma_id)
            AND internal.same_published_joint_anchor_v1(p_school,p_year,a.aula_conjunta_turma_id,
                  a.disciplina_id,a.professor_id,a.sala_id,a.slot_id)))
 ),false)
$f$;
REVOKE ALL ON FUNCTION internal.pedagogical_joint_repair_hydration_conflicts_v1(uuid,uuid,uuid,uuid,uuid,uuid,jsonb)
 FROM PUBLIC,anon,authenticated,service_role;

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
 IF EXISTS (SELECT 1 FROM internal.pedagogical_joint_repair_hydration_conflicts_v1(
   p_school,v_year,p_turma,v_peer,v_subject,p_professor,v_moves)) THEN
   RAISE EXCEPTION 'JOINT_REPAIR_PUBLISHED_TEACHER_CONFLICT' USING ERRCODE='PT409';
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
 RETURN jsonb_build_object('confirmation',v_digest,'aulas_conjuntas',v_joint,'alteracoes',v_reply);
END $function$

;
COMMIT;
