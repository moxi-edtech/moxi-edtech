-- Incremental candidate; requires the temporal revision contracts from #778.
-- Validate in a disposable PG17 instance before any hosted installation.
BEGIN;
CREATE OR REPLACE FUNCTION internal.horario_slot_revision_plan_v1(
 p_school uuid,p_turno text,p_day integer,p_previous jsonb,p_next jsonb
) RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path='' AS $f$
DECLARE plan jsonb; active_count integer;
BEGIN
 IF p_school IS NULL OR p_turno IS NULL OR p_turno NOT IN ('matinal','tarde','noite')
    OR p_day IS NULL OR p_day NOT BETWEEN 1 AND 7
    OR jsonb_typeof(p_previous) IS DISTINCT FROM 'array'
    OR jsonb_typeof(p_next) IS DISTINCT FROM 'array'
    OR jsonb_array_length(p_previous)>224 OR jsonb_array_length(p_next)>224
 THEN RAISE EXCEPTION 'HORARIO_REVISION_INVALID' USING ERRCODE='22023'; END IF;

 -- Previous must contain the entire current day, not just a subset. Compare
 -- typed values (rather than text timestamps or nullable interval flags).
 SELECT count(*) INTO active_count FROM public.horario_slots
 WHERE escola_id=p_school AND turno_id=p_turno AND dia_semana=p_day AND retired_at IS NULL;
 IF active_count<>jsonb_array_length(p_previous)
 OR (SELECT count(DISTINCT id) FROM jsonb_to_recordset(p_previous) p(id uuid))<>active_count
 OR EXISTS (
   SELECT 1 FROM jsonb_to_recordset(p_previous) p(id uuid,ordem integer,inicio time,fim time,is_intervalo boolean)
   LEFT JOIN public.horario_slots s ON s.id=p.id AND s.escola_id=p_school
      AND s.turno_id=p_turno AND s.dia_semana=p_day AND s.retired_at IS NULL
   WHERE s.id IS NULL OR (s.ordem,s.inicio,s.fim,coalesce(s.is_intervalo,false))
        IS DISTINCT FROM (p.ordem,p.inicio,p.fim,coalesce(p.is_intervalo,false))
 ) THEN RAISE EXCEPTION 'HORARIO_REVISION_STALE' USING ERRCODE='40001'; END IF;

 -- Existing UUID means retain the logical slot; absence means a new slot.
 -- Never accept a client-supplied ID from another day, tenant or revision.
 IF EXISTS (
   SELECT 1 FROM jsonb_to_recordset(p_next) n(id uuid,ordem integer,inicio time,fim time,is_intervalo boolean)
   WHERE n.ordem IS NULL OR n.ordem NOT BETWEEN 1 AND 10000 OR n.inicio IS NULL OR n.fim IS NULL
      OR n.inicio>=n.fim OR (n.id IS NOT NULL AND NOT EXISTS(
       SELECT 1 FROM jsonb_to_recordset(p_previous) p(id uuid) WHERE p.id=n.id))
 ) OR EXISTS (
   SELECT 1 FROM jsonb_to_recordset(p_next) n(id uuid) WHERE n.id IS NOT NULL GROUP BY n.id HAVING count(*)>1
 ) OR (SELECT count(DISTINCT ordem) FROM jsonb_to_recordset(p_next) n(ordem integer))<>jsonb_array_length(p_next)
 OR EXISTS (
   SELECT 1 FROM jsonb_to_recordset(p_next) n(ordem integer,inicio time,fim time)
   JOIN jsonb_to_recordset(p_next) m(ordem integer,inicio time,fim time)
     ON n.ordem<m.ordem AND n.fim>m.inicio
 ) THEN RAISE EXCEPTION 'HORARIO_REVISION_INVALID' USING ERRCODE='22023'; END IF;

 WITH previous AS (
   SELECT * FROM jsonb_to_recordset(p_previous) p(id uuid,ordem integer,inicio time,fim time,is_intervalo boolean)
 ), next AS (
   SELECT * FROM jsonb_to_recordset(p_next) n(id uuid,ordem integer,inicio time,fim time,is_intervalo boolean)
 ), changes AS (
   SELECT p.id AS old_id,coalesce(p.is_intervalo,false) AS old_interval,n.ordem,n.inicio,n.fim,coalesce(n.is_intervalo,false) AS is_intervalo,
   CASE WHEN p.id IS NULL THEN 'insert' WHEN n.id IS NULL THEN 'remove'
     WHEN (p.ordem,p.inicio,p.fim,coalesce(p.is_intervalo,false)) IS DISTINCT FROM
          (n.ordem,n.inicio,n.fim,coalesce(n.is_intervalo,false)) THEN 'replace' ELSE 'keep' END AS action
   FROM previous p FULL JOIN next n ON p.id=n.id
 ), impact AS (
   SELECT c.*,
    (SELECT count(*) FROM public.quadro_horarios q JOIN public.horario_versoes v
     ON (v.id,v.escola_id,v.turma_id)=(q.versao_id,q.escola_id,q.turma_id)
     WHERE q.escola_id=p_school AND q.slot_id=c.old_id AND v.status='draft') AS draft_lessons,
    (SELECT count(*) FROM public.quadro_horarios q JOIN public.horario_versoes v
     ON (v.id,v.escola_id,v.turma_id)=(q.versao_id,q.escola_id,q.turma_id)
     WHERE q.escola_id=p_school AND q.slot_id=c.old_id AND v.status='publicada') AS published_lessons,
    (SELECT count(*) FROM public.quadro_horarios q JOIN public.horario_versoes v
     ON (v.id,v.escola_id,v.turma_id)=(q.versao_id,q.escola_id,q.turma_id)
     WHERE q.escola_id=p_school AND q.slot_id=c.old_id AND v.status='arquivada') AS archived_lessons,
    (SELECT count(*) FROM public.substituicoes_professores sub WHERE sub.slot_id=c.old_id) AS substitution_refs
   FROM changes c
 )
 SELECT coalesce(jsonb_agg(to_jsonb(i) ORDER BY i.ordem NULLS LAST,i.old_id),'[]'::jsonb) INTO plan FROM impact i;
 -- No silent loss of live lessons, and substitution semantics need explicit
 -- reconciliation. Archived references remain valid on the retired old UUID.
 IF EXISTS(SELECT 1 FROM jsonb_to_recordset(plan) i(action text,old_interval boolean,is_intervalo boolean,draft_lessons bigint,published_lessons bigint,substitution_refs bigint)
   WHERE (i.action IN ('remove','replace') AND i.substitution_refs>0)
   OR ((i.action='remove' OR (i.action='replace' AND i.is_intervalo AND NOT i.old_interval)) AND i.draft_lessons+i.published_lessons>0))
 THEN RAISE EXCEPTION 'HORARIO_REVISION_REMAP_REQUIRED' USING ERRCODE='23514'; END IF;
 RETURN plan;
END $f$;
CREATE OR REPLACE FUNCTION public.horario_slots_save_revision_v1(
 p_school uuid,p_slots jsonb,p_previous jsonb DEFAULT NULL,p_append boolean DEFAULT false,p_replace_days boolean DEFAULT false
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
DECLARE d record; c record; v record; v_id uuid; v_target uuid; v_dest uuid;
 v_rep record; v_lesson record; v_pending jsonb:='{}'; v_official uuid[]:='{}';
 v_remap jsonb:='{}'; v_progress boolean;
 v_before jsonb; v_next jsonb; v_patch jsonb; v_plan jsonb;
 v_map jsonb:='{}'; v_items jsonb:='[]'; v_affected uuid[]:='{}'; v_changed uuid[]:='{}';
BEGIN
 IF current_setting('role',true) IS DISTINCT FROM 'authenticated' OR auth.uid() IS NULL OR p_school IS NULL OR NOT coalesce(public.klasse_auth_session_live(),false)
  OR p_school IS DISTINCT FROM public.current_tenant_escola_id() THEN
  RAISE EXCEPTION 'HORARIO_REVISION_FORBIDDEN' USING ERRCODE='42501';
 END IF;
 IF NOT coalesce(public.pedagogical_timetable_slots_can_manage_v1(p_school),false) THEN
  -- Reuse existing school roles, identity gate and pedagogical fence.
  PERFORM public.horario_assert_writer(p_school);
  IF NOT coalesce(public.user_has_role_in_school(p_school,ARRAY['admin','admin_escola','secretaria','diretor']),false)
    OR (klasse_private.is_pedagogical_principal() AND klasse_private.pedagogical_domain_restricted(p_school))
    OR cc_security.is_enforced(p_school)
  THEN RAISE EXCEPTION 'HORARIO_REVISION_FORBIDDEN' USING ERRCODE='42501'; END IF;
 END IF;
 IF current_setting('transaction_isolation')<>'read committed' OR NOT pg_try_advisory_xact_lock(hashtextextended('klasse:teacher-assign:'||p_school::text,0))
 THEN RAISE EXCEPTION 'TEACHER_DURATION_RETRY' USING ERRCODE='40001'; END IF;
 -- Never wait for a concurrent publisher while holding the assignment lock.
 IF NOT pg_try_advisory_xact_lock(hashtextextended('horarios:'||p_school::text,0))
 THEN RAISE EXCEPTION 'HORARIO_RETRY' USING ERRCODE='40001'; END IF;
 PERFORM public.horario_guard_row_lock(p_school);
 IF jsonb_typeof(p_slots) IS DISTINCT FROM 'array' OR jsonb_array_length(p_slots)>500
   OR (p_previous IS NOT NULL AND (jsonb_typeof(p_previous) IS DISTINCT FROM 'array' OR jsonb_array_length(p_previous)>500))
   OR p_append IS NULL OR p_replace_days IS NULL OR (p_append AND (p_previous IS NOT NULL OR p_replace_days))
   OR (p_replace_days AND p_previous IS NULL) OR (jsonb_array_length(p_slots)=0 AND NOT p_replace_days)
 THEN RAISE EXCEPTION 'HORARIO_REVISION_INVALID' USING ERRCODE='22023'; END IF;
 IF EXISTS(SELECT 1 FROM jsonb_to_recordset(p_slots) x(id uuid,escola_id uuid,turno_id text,dia_semana integer,ordem integer,inicio time,fim time)
    WHERE (x.escola_id IS NOT NULL AND x.escola_id<>p_school) OR x.turno_id IS NULL OR x.turno_id NOT IN ('matinal','tarde','noite')
    OR x.dia_semana IS NULL OR x.dia_semana NOT BETWEEN 1 AND 7 OR x.ordem IS NULL OR x.ordem NOT BETWEEN 1 AND 10000
    OR x.inicio IS NULL OR x.fim IS NULL OR x.inicio>=x.fim OR (p_append AND x.id IS NOT NULL))
 OR EXISTS(SELECT 1 FROM jsonb_to_recordset(p_slots) x(id uuid) WHERE id IS NOT NULL GROUP BY id HAVING count(*)>1)
 OR EXISTS(SELECT 1 FROM jsonb_to_recordset(coalesce(p_previous,'[]')) x(id uuid,turno_id text,dia_semana integer)
    WHERE id IS NULL OR turno_id IS NULL OR turno_id NOT IN ('matinal','tarde','noite') OR dia_semana IS NULL OR dia_semana NOT BETWEEN 1 AND 7)
 OR EXISTS(SELECT 1 FROM jsonb_to_recordset(coalesce(p_previous,'[]')) x(id uuid) GROUP BY id HAVING count(*)>1)
 THEN RAISE EXCEPTION 'HORARIO_REVISION_INVALID' USING ERRCODE='22023'; END IF;
 -- Edits to existing IDs require the exact previous values, including for legacy partial payloads.
 IF EXISTS(SELECT 1 FROM jsonb_to_recordset(p_slots) x(id uuid,turno_id text,dia_semana integer)
   WHERE x.id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM jsonb_to_recordset(coalesce(p_previous,'[]')) p(id uuid,turno_id text,dia_semana integer)
     WHERE p.id=x.id AND p.turno_id=x.turno_id AND p.dia_semana=x.dia_semana))
 THEN RAISE EXCEPTION 'HORARIO_REVISION_STALE' USING ERRCODE='40001'; END IF;
 IF EXISTS(SELECT 1 FROM jsonb_to_recordset(coalesce(p_previous,'[]')) p(id uuid,turno_id text,dia_semana int,ordem int,inicio time,fim time,is_intervalo boolean)
   LEFT JOIN public.horario_slots h ON h.id=p.id AND h.escola_id=p_school AND h.retired_at IS NULL
   WHERE h.id IS NULL OR (h.turno_id,h.dia_semana,h.ordem,h.inicio,h.fim,coalesce(h.is_intervalo,false))
     IS DISTINCT FROM (p.turno_id,p.dia_semana,p.ordem,p.inicio,p.fim,coalesce(p.is_intervalo,false)))
 THEN RAISE EXCEPTION 'HORARIO_REVISION_STALE' USING ERRCODE='40001'; END IF;

 FOR d IN SELECT DISTINCT x.turno_id,x.dia_semana FROM jsonb_to_recordset(p_slots||coalesce(p_previous,'[]')) x(turno_id text,dia_semana integer) ORDER BY 1,2 LOOP
  SELECT coalesce(jsonb_agg(to_jsonb(h) ORDER BY h.ordem),'[]') INTO v_before FROM public.horario_slots h
   WHERE h.escola_id=p_school AND h.turno_id=d.turno_id AND h.dia_semana=d.dia_semana AND h.retired_at IS NULL;
  SELECT coalesce(jsonb_agg(e),'[]') INTO v_patch FROM jsonb_array_elements(p_slots) e
   WHERE e->>'turno_id'=d.turno_id AND (e->>'dia_semana')::integer=d.dia_semana;
  IF p_append AND jsonb_array_length(v_before)>0 THEN RAISE EXCEPTION 'HORARIO_REVISION_STALE' USING ERRCODE='40001'; END IF;
  IF p_replace_days THEN
   IF (SELECT count(*) FROM jsonb_to_recordset(coalesce(p_previous,'[]')) p(id uuid,turno_id text,dia_semana integer)
      WHERE p.turno_id=d.turno_id AND p.dia_semana=d.dia_semana)<>jsonb_array_length(v_before)
   THEN RAISE EXCEPTION 'HORARIO_REVISION_STALE' USING ERRCODE='40001'; END IF;
   v_next:=v_patch;
  ELSE
   SELECT coalesce(jsonb_agg(e),'[]')||v_patch INTO v_next FROM jsonb_array_elements(v_before) e
    WHERE NOT EXISTS(SELECT 1 FROM jsonb_array_elements(v_patch) n WHERE n->>'id'=e->>'id');
  END IF;
  v_plan:=internal.horario_slot_revision_plan_v1(p_school,d.turno_id,d.dia_semana,v_before,v_next);
  -- Retire the full set of changing records before inserting any replacement.
  UPDATE public.horario_slots h SET retired_at=clock_timestamp()
   WHERE h.escola_id=p_school AND h.retired_at IS NULL AND h.id IN
    (SELECT x.old_id FROM jsonb_to_recordset(v_plan) x(old_id uuid,action text) WHERE x.action IN ('replace','remove'));
  FOR c IN SELECT * FROM jsonb_to_recordset(v_plan) x(old_id uuid,action text,ordem integer,inicio time,fim time,is_intervalo boolean) LOOP
   v_id:=c.old_id;
   IF c.action IN ('replace','insert') THEN
    INSERT INTO public.horario_slots(escola_id,turno_id,dia_semana,ordem,inicio,fim,is_intervalo,predecessor_id)
     VALUES(p_school,d.turno_id,d.dia_semana,c.ordem,c.inicio,c.fim,c.is_intervalo,c.old_id) RETURNING id INTO v_id;
   ELSIF c.action='remove' THEN v_id:=NULL; END IF;
   IF c.old_id IS NOT NULL THEN v_map:=v_map||jsonb_build_object(c.old_id::text,v_id); END IF;
   IF c.action IN ('replace','remove') THEN v_changed:=array_append(v_changed,c.old_id); END IF;
   IF v_id IS NOT NULL AND EXISTS (SELECT 1 FROM jsonb_to_recordset(v_patch) x(ordem int) WHERE x.ordem=c.ordem) THEN
    v_items:=v_items||(SELECT jsonb_build_array(to_jsonb(h)) FROM public.horario_slots h WHERE h.id=v_id);
   END IF;
  END LOOP;
 END LOOP;

 -- Plan per version. A legacy reservation of a break is a bad lesson
 -- pointer, not an identity shared by every class in that time slot.
 FOR v IN SELECT DISTINCT t.id AS turma_id,t.ano_letivo_id,t.ano_letivo,
     hv.id AS version_id,hv.status,hv.created_at
   FROM public.quadro_horarios q
   JOIN public.horario_versoes hv ON (hv.id,hv.escola_id,hv.turma_id)=(q.versao_id,q.escola_id,q.turma_id)
   JOIN public.turmas t ON (t.id,t.escola_id)=(q.turma_id,q.escola_id)
   JOIN public.anos_letivos y ON y.id=t.ano_letivo_id AND y.escola_id=t.escola_id AND y.ativo AND y.arquivado_em IS NULL
   WHERE q.escola_id=p_school AND q.slot_id=ANY(v_changed) AND hv.status IN ('draft','publicada')
    AND t.session_id=y.id AND t.ano_letivo=y.ano AND t.status_validacao='ativo' AND t.status_fecho='ABERTO'
   ORDER BY t.id,hv.status,hv.created_at,hv.id
 LOOP
   PERFORM 1 FROM public.anos_letivos WHERE id=v.ano_letivo_id AND escola_id=p_school AND ativo AND arquivado_em IS NULL FOR SHARE;
   IF NOT FOUND THEN RAISE EXCEPTION 'HORARIO_REVISION_STALE' USING ERRCODE='40001'; END IF;
   PERFORM 1 FROM public.turmas WHERE id=v.turma_id AND escola_id=p_school AND ano_letivo_id=v.ano_letivo_id
     AND session_id=v.ano_letivo_id AND status_validacao='ativo' AND status_fecho='ABERTO' FOR UPDATE;
   IF NOT FOUND THEN RAISE EXCEPTION 'HORARIO_REVISION_STALE' USING ERRCODE='40001'; END IF;
   IF NOT coalesce(cc_security.allowed_turma(p_school,v.turma_id,v.ano_letivo),false)
     OR (klasse_private.pedagogical_domain_restricted(p_school) AND NOT coalesce(klasse_private.pedagogical_assignment_allowed(p_school,v.turma_id,v.ano_letivo_id),false))
   THEN RAISE EXCEPTION 'HORARIO_REVISION_FORBIDDEN' USING ERRCODE='42501'; END IF;
   IF NOT v.turma_id=ANY(v_affected) THEN v_affected:=array_append(v_affected,v.turma_id); END IF;
   v_remap:='{}';
   FOR v_lesson IN SELECT q.*, old_slot.turno_id,old_slot.dia_semana,old_slot.inicio
    FROM public.quadro_horarios q
    JOIN public.horario_slots old_slot ON old_slot.id=q.slot_id AND old_slot.escola_id=q.escola_id
    JOIN public.horario_slots new_slot ON new_slot.id=(v_map->>q.slot_id::text)::uuid AND new_slot.escola_id=q.escola_id
    WHERE q.escola_id=p_school AND q.turma_id=v.turma_id AND q.versao_id=v.version_id
      AND q.slot_id=ANY(v_changed) AND old_slot.is_intervalo AND new_slot.is_intervalo
    ORDER BY old_slot.dia_semana,old_slot.inicio,q.id
   LOOP
     -- Never silently reschedule a named resource or a shared lesson.
     IF v_lesson.professor_id IS NOT NULL OR v_lesson.sala_id IS NOT NULL OR v_lesson.aula_conjunta_turma_id IS NOT NULL
        OR EXISTS(SELECT 1 FROM public.quadro_horarios peer JOIN public.horario_versoes pv
          ON pv.id=peer.versao_id AND pv.escola_id=peer.escola_id AND pv.turma_id=peer.turma_id
          WHERE peer.escola_id=p_school AND pv.status IN ('draft','publicada') AND peer.aula_conjunta_turma_id=v.turma_id
            AND peer.disciplina_id=v_lesson.disciplina_id)
        OR EXISTS(SELECT 1 FROM internal.teacher_timetable_owners(p_school,v.turma_id,v_lesson.disciplina_id) x
          WHERE x.canonical_owner IS NOT NULL OR x.legacy_owner IS NOT NULL)
     THEN RAISE EXCEPTION 'HORARIO_REVISION_REMAP_REQUIRED' USING ERRCODE='23514',
      DETAIL=jsonb_build_object('turma_id',v.turma_id,'disciplina_id',v_lesson.disciplina_id,'reason','resource_assigned')::text; END IF;
     SELECT slot.id INTO v_dest FROM public.horario_slots slot
      WHERE slot.escola_id=p_school AND slot.turno_id=v_lesson.turno_id AND slot.dia_semana=v_lesson.dia_semana
       AND slot.retired_at IS NULL AND NOT coalesce(slot.is_intervalo,false)
       AND NOT EXISTS(SELECT 1 FROM jsonb_each_text(v_remap) mapped WHERE mapped.value=slot.id::text)
       AND NOT EXISTS(SELECT 1 FROM public.quadro_horarios q
         JOIN public.horario_slots used ON used.escola_id=q.escola_id AND used.id=internal.horario_current_slot_id(p_school,q.slot_id)
         WHERE q.escola_id=p_school AND q.turma_id=v.turma_id AND q.versao_id=v.version_id
          AND used.dia_semana=slot.dia_semana AND used.inicio<slot.fim AND slot.inicio<used.fim)
      ORDER BY abs(extract(epoch FROM (slot.inicio-v_lesson.inicio))),slot.inicio,slot.id LIMIT 1;
     IF v_dest IS NULL THEN RAISE EXCEPTION 'HORARIO_REVISION_REMAP_REQUIRED' USING ERRCODE='23514',
      DETAIL=jsonb_build_object('turma_id',v.turma_id,'disciplina_id',v_lesson.disciplina_id,'reason','no_free_teaching_slot')::text; END IF;
     v_remap:=v_remap||jsonb_build_object(v_lesson.id::text,v_dest);
   END LOOP;
   IF v.status='draft' THEN
     UPDATE public.quadro_horarios q SET slot_id=coalesce((v_remap->>q.id::text)::uuid,(v_map->>q.slot_id::text)::uuid)
       WHERE q.escola_id=p_school AND q.turma_id=v.turma_id AND q.versao_id=v.version_id AND q.slot_id=ANY(v_changed);
   ELSE
     -- Do not publish or replace someone else's draft. Stage a private
     -- successor of the official under the same school lock.
     INSERT INTO public.horario_versoes(escola_id,turma_id,status) VALUES(p_school,v.turma_id,'draft') RETURNING id INTO v_target;
     INSERT INTO public.quadro_horarios(escola_id,turma_id,disciplina_id,professor_id,sala_id,slot_id,versao_id,aula_conjunta_turma_id)
     SELECT q.escola_id,q.turma_id,q.disciplina_id,q.professor_id,q.sala_id,
       coalesce((v_remap->>q.id::text)::uuid,internal.horario_current_slot_id(p_school,q.slot_id)),v_target,q.aula_conjunta_turma_id
     FROM public.quadro_horarios q WHERE q.escola_id=p_school AND q.turma_id=v.turma_id AND q.versao_id=v.version_id;
     v_official:=array_append(v_official,v.version_id);
     v_pending:=v_pending||jsonb_build_object(v.turma_id::text,v_target);
   END IF;
 END LOOP;
 -- The canonical publisher validates outgoing links on each new version.
 -- Also fence valid incoming links from an unchanged peer. If this class
 -- moves out from under that peer, an overlap check alone cannot detect it.
 IF EXISTS(
  WITH old_links AS (
   SELECT src.id AS src_id,src.turma_id AS src_turma,peer.turma_id AS peer_turma,src.disciplina_id,
     src.professor_id,src.sala_id,ss.dia_semana
   FROM public.quadro_horarios src
   JOIN public.horario_versoes sv ON (sv.id,sv.escola_id,sv.turma_id)=(src.versao_id,src.escola_id,src.turma_id) AND sv.status='publicada'
   JOIN public.horario_slots ss ON ss.id=src.slot_id AND ss.escola_id=src.escola_id
   JOIN public.quadro_horarios peer ON peer.escola_id=src.escola_id AND peer.turma_id=src.aula_conjunta_turma_id
    AND peer.disciplina_id=src.disciplina_id AND peer.professor_id=src.professor_id AND peer.sala_id IS NOT DISTINCT FROM src.sala_id
   JOIN public.horario_versoes pv ON (pv.id,pv.escola_id,pv.turma_id)=(peer.versao_id,peer.escola_id,peer.turma_id) AND pv.status='publicada'
   JOIN public.horario_slots ps ON ps.id=peer.slot_id AND ps.escola_id=peer.escola_id AND (ps.dia_semana,ps.inicio,ps.fim)=(ss.dia_semana,ss.inicio,ss.fim)
   WHERE src.escola_id=p_school AND NOT (v_pending ? src.turma_id::text) AND v_pending ? peer.turma_id::text
     AND peer.slot_id=ANY(v_changed)
  )
  SELECT 1 FROM old_links link
  WHERE EXISTS(SELECT 1 FROM public.quadro_horarios a
   JOIN public.horario_versoes av ON (av.id,av.escola_id,av.turma_id)=(a.versao_id,a.escola_id,a.turma_id) AND av.status='publicada'
   JOIN public.horario_slots sa ON sa.id=a.slot_id AND sa.escola_id=a.escola_id
   WHERE a.id=link.src_id AND a.escola_id=p_school AND a.turma_id=link.src_turma AND a.aula_conjunta_turma_id=link.peer_turma
     AND a.disciplina_id=link.disciplina_id AND a.professor_id=link.professor_id AND a.sala_id IS NOT DISTINCT FROM link.sala_id
     AND sa.dia_semana=link.dia_semana
     AND NOT EXISTS(SELECT 1 FROM public.quadro_horarios b
       JOIN public.horario_slots sb ON sb.id=b.slot_id AND sb.escola_id=b.escola_id
       WHERE b.escola_id=p_school AND b.turma_id=link.peer_turma AND b.versao_id=(v_pending->>link.peer_turma::text)::uuid
         AND b.disciplina_id=a.disciplina_id AND b.professor_id=a.professor_id AND b.sala_id IS NOT DISTINCT FROM a.sala_id
         AND (sb.dia_semana,sb.inicio,sb.fim)=(sa.dia_semana,sa.inicio,sa.fim)))
 ) THEN RAISE EXCEPTION 'HORARIO_REVISION_CONFLICT' USING ERRCODE='23514'; END IF;
 -- A prospective cohort must be checked against itself, not against old
 -- times from another class in the same transaction. All changes roll back
 -- if any canonical publication rejects the proposed result.
 UPDATE public.horario_versoes SET status='arquivada',updated_at=now()
   WHERE escola_id=p_school AND id=ANY(v_official) AND status='publicada';
 WHILE v_pending<>'{}'::jsonb LOOP
   v_progress:=false;
   FOR v_rep IN SELECT key::uuid AS turma_id,value::uuid AS versao_id FROM jsonb_each_text(v_pending) ORDER BY key LOOP
     CONTINUE WHEN EXISTS(SELECT 1 FROM public.quadro_horarios q
       WHERE q.escola_id=p_school AND q.turma_id=v_rep.turma_id AND q.versao_id=v_rep.versao_id
         AND v_pending ? q.aula_conjunta_turma_id::text);
     PERFORM public.publish_horario_versao(p_school,v_rep.turma_id,v_rep.versao_id);
     v_pending:=v_pending-v_rep.turma_id::text;
     v_progress:=true;
   END LOOP;
   IF NOT v_progress THEN RAISE EXCEPTION 'HORARIO_REVISION_CONFLICT' USING ERRCODE='23514'; END IF;
 END LOOP;
 -- Validate the proposed effective timetable, not a mixture of previous official
 -- UUIDs and newly generated IDs. The existing publication guard still applies.
 IF EXISTS(
 WITH versions AS (
  SELECT DISTINCT ON (hv.turma_id) hv.id,hv.turma_id
  FROM public.horario_versoes hv JOIN public.turmas t ON t.id=hv.turma_id AND t.escola_id=hv.escola_id
  JOIN public.anos_letivos y ON y.id=t.ano_letivo_id AND y.escola_id=t.escola_id AND y.ativo AND y.arquivado_em IS NULL
  WHERE hv.escola_id=p_school AND hv.status IN ('draft','publicada') AND t.session_id=y.id AND t.status_validacao='ativo'
  ORDER BY hv.turma_id,(hv.status='draft') DESC,hv.created_at DESC,hv.id
 ), lessons AS (
 SELECT q.*,s.dia_semana,s.inicio,s.fim FROM versions effective_version JOIN public.quadro_horarios q ON q.versao_id=effective_version.id AND q.turma_id=effective_version.turma_id
 JOIN public.horario_slots s ON s.id=q.slot_id AND s.escola_id=q.escola_id WHERE q.escola_id=p_school
 )
 SELECT 1 FROM lessons a JOIN lessons b ON b.id<>a.id AND a.dia_semana=b.dia_semana AND a.inicio<b.fim AND b.inicio<a.fim
 WHERE a.turma_id=ANY(v_affected) AND a.slot_id IN
   (SELECT (v_map->>x::text)::uuid FROM unnest(v_changed) x)
 AND (a.turma_id=b.turma_id OR (a.professor_id IS NOT NULL AND a.professor_id=b.professor_id) OR (a.sala_id IS NOT NULL AND a.sala_id=b.sala_id))
 AND NOT coalesce((a.turma_id<>b.turma_id AND (a.aula_conjunta_turma_id=b.turma_id OR b.aula_conjunta_turma_id=a.turma_id)
   AND a.disciplina_id=b.disciplina_id AND a.professor_id IS NOT NULL AND a.professor_id=b.professor_id
   AND a.sala_id IS NOT DISTINCT FROM b.sala_id AND a.inicio=b.inicio AND a.fim=b.fim),false)
 ) THEN RAISE EXCEPTION 'HORARIO_REVISION_CONFLICT' USING ERRCODE='23514'; END IF;
 -- Retirement alone changes the duration input even if no replacement was inserted.
 FOR d IN SELECT DISTINCT turno_id FROM public.horario_slots WHERE escola_id=p_school AND id=ANY(v_changed) LOOP
   PERFORM internal.assert_teacher_duration_load(p_school,NULL,d.turno_id);
 END LOOP;
 RETURN jsonb_build_object('items',v_items,'slot_id_map',v_map,'affected_turmas',to_jsonb(v_affected));
END $f$;
COMMIT;
