-- Incremental: bounded self-service repair planning, no production data or ACL changes.
-- Runs after the director authority and active-slot increments.
-- Accepts both that predecessor and its later zero-move extension.
BEGIN;
SET LOCAL lock_timeout='4s';
DO $pre$
DECLARE target constant regprocedure := 'internal.pedagogical_joint_coordinated_moves_v1(uuid,uuid,uuid,uuid,uuid,uuid)'::regprocedure;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_proc p JOIN pg_roles r ON r.oid=p.proowner
   WHERE p.oid=target AND md5(p.prosrc) IN ('d7774857268e415136e0b2df1c85f79c','9db6c13627fc477fa8aeff8e7fde335e')
    AND r.rolname='postgres' AND p.proacl::text='{postgres=X/postgres}' AND NOT p.prosecdef)
 THEN RAISE EXCEPTION 'Joint planner predecessor changed; reconcile before installing.'; END IF;
END
$pre$;

-- Rank at most 24 options per root. Preserve the old exhaustive search up
-- to three roots; cap each frontier at 64 when the plan is larger.
CREATE FUNCTION internal.pick_joint_repair_moves_v1(p_roots integer,p_options jsonb)
RETURNS jsonb LANGUAGE plpgsql IMMUTABLE SECURITY INVOKER SET search_path='' AS $select_plan$
DECLARE frontier jsonb:='[{"times":[],"moves":[],"cost":0}]';
 step integer; width integer; answer jsonb;
BEGIN
 IF p_roots IS NULL OR p_roots NOT BETWEEN 0 AND 8
    OR jsonb_typeof(p_options) IS DISTINCT FROM 'array' OR jsonb_array_length(p_options)>192
 THEN RETURN NULL; END IF;
 IF p_roots=0 THEN RETURN '[]'::jsonb; END IF;
 FOR step IN 1..p_roots LOOP
   width:=CASE WHEN step=p_roots THEN 1 WHEN p_roots<=3 THEN 576 ELSE 64 END;
   SELECT jsonb_agg(jsonb_build_object('times',x.times,'moves',x.moves,'cost',x.cost)
     ORDER BY x.cost,x.times,x.moves) INTO frontier
   FROM (
     SELECT f.times||jsonb_build_array(jsonb_build_object('day',o.day,'starts',o.starts,'ends',o.ends)) AS times,
       f.moves||o.moves AS moves,f.cost+o.cost AS cost
     FROM jsonb_to_recordset(frontier) f(times jsonb,moves jsonb,cost bigint)
     JOIN jsonb_to_recordset(p_options) o(idx int,day int,starts time,ends time,cost int,moves jsonb)
       ON o.idx=step
     WHERE o.day BETWEEN 1 AND 7 AND o.starts<o.ends AND o.cost>=0
       AND jsonb_typeof(o.moves)='array'
       AND NOT EXISTS(SELECT 1 FROM jsonb_to_recordset(f.times) x(day int,starts time,ends time)
         WHERE x.day=o.day AND x.starts<o.ends AND o.starts<x.ends)
     ORDER BY cost,times,moves
     LIMIT width
   ) x;
   IF frontier IS NULL THEN RETURN NULL; END IF;
 END LOOP;
 SELECT frontier->0->'moves' INTO answer;
 RETURN answer;
END
$select_plan$;
REVOKE ALL ON FUNCTION internal.pick_joint_repair_moves_v1(integer,jsonb) FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION internal.pedagogical_joint_coordinated_moves_v1(p_school uuid, p_year uuid, p_target uuid, p_peer uuid, p_subject uuid, p_professor uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
 WITH RECURSIVE live_raw AS MATERIALIZED (
  SELECT q.id,q.turma_id,q.slot_id,q.disciplina_id,q.professor_id,q.sala_id,q.aula_conjunta_turma_id,
      t.turno,t.ano_letivo,t.status_fecho,sl.turno_id,sl.dia_semana,sl.inicio,sl.fim
  FROM public.quadro_horarios q
  JOIN public.horario_versoes v ON (v.id,v.escola_id,v.turma_id)=(q.versao_id,q.escola_id,q.turma_id) AND v.status='publicada'
  JOIN public.turmas t ON t.id=q.turma_id AND t.escola_id=q.escola_id AND t.ano_letivo_id=p_year
    AND t.session_id=p_year AND t.status_validacao='ativo'
  JOIN public.horario_slots sl ON sl.id=q.slot_id AND sl.escola_id=q.escola_id
  WHERE q.escola_id=p_school
 ), missing_owners AS MATERIALIZED (
  -- Match the publisher: only a coherent canonical/legacy pair may fill a
  -- blank teacher. Resolve once per offering rather than once per slot.
  SELECT x.turma_id,x.disciplina_id,o.canonical_owner AS professor_id
  FROM (SELECT DISTINCT turma_id,disciplina_id FROM live_raw WHERE professor_id IS NULL) x
  CROSS JOIN LATERAL internal.teacher_timetable_owners(p_school,x.turma_id,x.disciplina_id) o
  WHERE o.canonical_count=1 AND o.legacy_count=1 AND o.canonical_owner IS NOT NULL
    AND o.canonical_owner IS NOT DISTINCT FROM o.legacy_owner
 ), live AS MATERIALIZED (
  SELECT l.id,l.turma_id,l.slot_id,l.disciplina_id,coalesce(l.professor_id,o.professor_id) AS professor_id,
   l.sala_id,l.aula_conjunta_turma_id,l.turno,l.ano_letivo,l.status_fecho,l.turno_id,l.dia_semana,l.inicio,l.fim
  FROM live_raw l LEFT JOIN missing_owners o USING(turma_id,disciplina_id)
 ), joint AS MATERIALIZED (
  SELECT l.* FROM live_raw l JOIN public.horario_slots s ON s.id=internal.joint_same_clock_active_slot_v1(p_school,l.slot_id) AND s.escola_id=p_school
  WHERE l.turma_id=p_peer AND l.disciplina_id=p_subject AND l.professor_id=p_professor
   AND l.aula_conjunta_turma_id IS NULL AND s.retired_at IS NULL AND NOT coalesce(s.is_intervalo,false)
 ), displaced AS (
  SELECT l.* FROM live l WHERE l.turma_id=p_target AND l.disciplina_id<>p_subject
    AND (
      EXISTS(SELECT 1 FROM joint j WHERE j.dia_semana=l.dia_semana AND j.inicio<l.fim AND l.inicio<j.fim)
      OR EXISTS(
        SELECT 1 FROM live other WHERE other.turma_id<>l.turma_id AND other.dia_semana=l.dia_semana
          AND other.inicio<l.fim AND l.inicio<other.fim
          AND (other.professor_id=l.professor_id OR other.sala_id=l.sala_id)
          AND NOT coalesce((
            l.disciplina_id=other.disciplina_id AND l.professor_id IS NOT NULL AND l.professor_id=other.professor_id
            AND l.sala_id IS NOT DISTINCT FROM other.sala_id AND (l.inicio,l.fim)=(other.inicio,other.fim)
            AND (l.aula_conjunta_turma_id=other.turma_id OR other.aula_conjunta_turma_id=l.turma_id OR (
              l.aula_conjunta_turma_id=other.aula_conjunta_turma_id
              AND l.aula_conjunta_turma_id NOT IN (l.turma_id,other.turma_id)
              AND EXISTS(SELECT 1 FROM live_raw anchor WHERE anchor.turma_id=l.aula_conjunta_turma_id
                AND (anchor.disciplina_id,anchor.professor_id,anchor.dia_semana,anchor.inicio,anchor.fim)
                  =(l.disciplina_id,l.professor_id,l.dia_semana,l.inicio,l.fim)
                AND anchor.sala_id IS NOT DISTINCT FROM l.sala_id AND anchor.aula_conjunta_turma_id IS NULL)
            ))),false)
      ))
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
  SELECT (SELECT count(*) FROM joint) BETWEEN 1 AND 10 AND (SELECT root_count FROM decision) BETWEEN 0 AND 8
   -- Reject collisions with the new joint class even when another room or
   -- teacher cannot be moved safely by this target's plan.
   AND NOT EXISTS (
     SELECT 1 FROM joint j JOIN live other ON other.dia_semana=j.dia_semana
       AND j.inicio<other.fim AND other.inicio<j.fim
       AND (other.turma_id=p_target OR other.professor_id=j.professor_id OR other.sala_id=j.sala_id)
     WHERE other.id<>j.id AND NOT(other.turma_id=p_target AND other.disciplina_id=p_subject)
       AND NOT EXISTS(SELECT 1 FROM dependencies d WHERE d.item_id=other.id)
       AND NOT coalesce((other.aula_conjunta_turma_id=p_peer AND other.disciplina_id=j.disciplina_id
         AND other.professor_id=j.professor_id AND other.sala_id IS NOT DISTINCT FROM j.sala_id
         AND (other.inicio,other.fim)=(j.inicio,j.fim)),false)
   )
   AND NOT EXISTS(SELECT 1 FROM joint j JOIN public.professor_disponibilidade av
     ON av.escola_id=p_school AND av.professor_id=j.professor_id AND av.dia_semana=j.dia_semana
      AND av.tipo='indisponivel' AND av.periodo_inicio<j.fim AND av.periodo_fim>j.inicio)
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
      -- Mirror the persisted teacher restriction checked by the canonical publisher.
      AND NOT EXISTS(SELECT 1 FROM public.professor_disponibilidade av
        WHERE av.escola_id=p_school AND av.professor_id=l.professor_id AND av.dia_semana=c.dia_semana
          AND av.tipo='indisponivel' AND av.periodo_inicio<c.fim AND av.periodo_fim>c.inicio)
      AND NOT EXISTS(SELECT 1 FROM live other WHERE other.dia_semana=c.dia_semana AND other.inicio<c.fim AND c.inicio<other.fim
         AND (other.turma_id=l.turma_id OR other.professor_id=l.professor_id OR other.sala_id=l.sala_id)
         AND NOT (other.turma_id=p_target AND other.disciplina_id=p_subject)
         AND NOT EXISTS(SELECT 1 FROM dependencies d WHERE d.item_id=other.id))
      AND NOT EXISTS(SELECT 1 FROM joint j WHERE j.dia_semana=c.dia_semana AND j.inicio<c.fim AND c.inicio<j.fim
         AND (l.turma_id=p_target OR l.professor_id=j.professor_id OR l.sala_id=j.sala_id))
  ) picked ON picked.matched=(SELECT count(*) FROM group_rows g WHERE g.root_id=c.root_id)
 ), ordered AS (
  -- Try the most constrained roots first. A bounded search may refuse rather
  -- than guess when a valid plan is outside its search budget.
  SELECT d.id,row_number() OVER(ORDER BY count(f.root_id),d.dia_semana,d.inicio,d.id)::int AS group_index
  FROM displaced d LEFT JOIN feasible f ON f.root_id=d.id GROUP BY d.id,d.dia_semana,d.inicio
 ), bounded AS (
  SELECT f.*,o.group_index,row_number() OVER(PARTITION BY f.root_id ORDER BY f.cost,f.dia_semana,f.inicio,f.fim) AS option_index
  FROM feasible f JOIN ordered o ON o.id=f.root_id
 )
 SELECT CASE WHEN (SELECT ok FROM valid) THEN internal.pick_joint_repair_moves_v1(
    (SELECT root_count FROM decision),
    (SELECT coalesce(jsonb_agg(jsonb_build_object('idx',group_index,'day',dia_semana,
      'starts',inicio,'ends',fim,'cost',cost,'moves',moves) ORDER BY group_index,option_index),'[]')
      FROM bounded WHERE option_index<=24)) END
$function$;
DO $post$ BEGIN
 IF EXISTS(
   SELECT 1 FROM pg_proc p JOIN pg_roles r ON r.oid=p.proowner
   WHERE p.oid IN ('internal.pick_joint_repair_moves_v1(integer,jsonb)'::regprocedure,
                   'internal.pedagogical_joint_coordinated_moves_v1(uuid,uuid,uuid,uuid,uuid,uuid)'::regprocedure)
     AND (r.rolname<>'postgres' OR p.proacl::text IS DISTINCT FROM '{postgres=X/postgres}' OR p.prosecdef))
 THEN RAISE EXCEPTION 'Unexpected joint repair planner authority.'; END IF;
END $post$;
COMMIT;
