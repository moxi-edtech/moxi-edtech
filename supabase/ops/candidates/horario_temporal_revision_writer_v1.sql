-- Candidate: requires foundation, planner, and active-reader cutover in the SAME deployment.
BEGIN;
ALTER TABLE public.horario_slots ADD COLUMN predecessor_id uuid;
ALTER TABLE public.horario_slots ADD CONSTRAINT horario_slot_predecessor_tenant_fk
 FOREIGN KEY(predecessor_id,escola_id) REFERENCES public.horario_slots(id,escola_id);
CREATE UNIQUE INDEX ux_horario_slot_predecessor ON public.horario_slots(predecessor_id) WHERE predecessor_id IS NOT NULL;
CREATE FUNCTION internal.horario_current_slot_id(p_school uuid,p_id uuid)
RETURNS uuid LANGUAGE sql STABLE SET search_path='' AS $f$
 WITH RECURSIVE lineage AS (
  SELECT id,retired_at FROM public.horario_slots WHERE escola_id=p_school AND id=p_id
  UNION ALL SELECT h.id,h.retired_at FROM public.horario_slots h JOIN lineage l ON h.predecessor_id=l.id WHERE h.escola_id=p_school
 ) SELECT id FROM lineage WHERE retired_at IS NULL
$f$;
REVOKE ALL ON FUNCTION internal.horario_current_slot_id(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
-- No client DML may mark a slot retired, or change a retired snapshot.
CREATE OR REPLACE FUNCTION internal.horario_slot_retirement_not_activated()
RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $f$
BEGIN
 IF TG_OP='INSERT' THEN
  IF NEW.retired_at IS NOT NULL OR (NEW.predecessor_id IS NOT NULL AND
   (current_user IN ('authenticated','anon','service_role','authenticator') OR NOT EXISTS(
    SELECT 1 FROM public.horario_slots h WHERE h.id=NEW.predecessor_id AND h.escola_id=NEW.escola_id
      AND h.turno_id=NEW.turno_id AND h.dia_semana=NEW.dia_semana AND h.retired_at IS NOT NULL)))
  THEN RAISE EXCEPTION 'HORARIO_SLOT_HISTORY_IMMUTABLE' USING ERRCODE='23514'; END IF;
  RETURN NEW;
 ELSIF TG_OP='DELETE' THEN
  IF OLD.retired_at IS NOT NULL THEN RAISE EXCEPTION 'HORARIO_SLOT_HISTORY_IMMUTABLE' USING ERRCODE='23514'; END IF;
  RETURN OLD;
 END IF;
 IF OLD.retired_at IS NOT NULL OR NEW.predecessor_id IS DISTINCT FROM OLD.predecessor_id THEN RAISE EXCEPTION 'HORARIO_SLOT_HISTORY_IMMUTABLE' USING ERRCODE='23514'; END IF;
 IF NEW.retired_at IS NOT NULL AND (
   current_user IN ('authenticated','anon','service_role','authenticator') OR
   (NEW.id,NEW.escola_id,NEW.turno_id,NEW.dia_semana,NEW.ordem,NEW.inicio,NEW.fim,NEW.is_intervalo)
   IS DISTINCT FROM (OLD.id,OLD.escola_id,OLD.turno_id,OLD.dia_semana,OLD.ordem,OLD.inicio,OLD.fim,OLD.is_intervalo)
 ) THEN RAISE EXCEPTION 'HORARIO_SLOT_HISTORY_IMMUTABLE' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $f$;

-- Reject new/retargeted references to retired slots. Do not rewrite official/history.
CREATE FUNCTION internal.horario_active_slot_reference_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
BEGIN
 IF TG_OP='UPDATE' AND (NEW.slot_id,NEW.escola_id,NEW.versao_id) IS NOT DISTINCT FROM
   (OLD.slot_id,OLD.escola_id,OLD.versao_id) THEN RETURN NEW; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.horario_slots s WHERE s.escola_id=NEW.escola_id AND s.id=NEW.slot_id AND s.retired_at IS NULL)
 THEN RAISE EXCEPTION 'HORARIO_REVISION_STALE' USING ERRCODE='40001'; END IF;
 RETURN NEW;
END $f$;
REVOKE ALL ON FUNCTION internal.horario_active_slot_reference_guard() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER trg_horario_active_slot_reference_guard BEFORE INSERT OR UPDATE ON public.quadro_horarios
 FOR EACH ROW EXECUTE FUNCTION internal.horario_active_slot_reference_guard();

CREATE FUNCTION public.horario_slots_save_revision_v1(
 p_school uuid,p_slots jsonb,p_previous jsonb DEFAULT NULL,p_append boolean DEFAULT false,p_replace_days boolean DEFAULT false
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
DECLARE d record; c record; v record; v_id uuid; v_draft uuid;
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

 -- Only currently open, active-year classes are editable. Inactive-year
 -- drafts retain historical UUIDs; they are not silently reopened.
 FOR v IN SELECT DISTINCT t.id AS turma_id FROM public.quadro_horarios q
   JOIN public.horario_versoes hv ON (hv.id,hv.escola_id,hv.turma_id)=(q.versao_id,q.escola_id,q.turma_id)
   JOIN public.turmas t ON (t.id,t.escola_id)=(q.turma_id,q.escola_id)
   JOIN public.anos_letivos y ON y.id=t.ano_letivo_id AND y.escola_id=t.escola_id AND y.ativo AND y.arquivado_em IS NULL
   WHERE q.escola_id=p_school AND q.slot_id=ANY(v_changed) AND hv.status IN ('draft','publicada')
    AND t.session_id=y.id AND t.ano_letivo=y.ano AND t.status_validacao='ativo' AND t.status_fecho='ABERTO'
 LOOP
  v_affected:=array_append(v_affected,v.turma_id);
  IF NOT EXISTS(SELECT 1 FROM public.horario_versoes hv WHERE hv.escola_id=p_school AND hv.turma_id=v.turma_id AND hv.status='draft') THEN
   INSERT INTO public.horario_versoes(escola_id,turma_id,status) VALUES(p_school,v.turma_id,'draft') RETURNING id INTO v_draft;
   INSERT INTO public.quadro_horarios(escola_id,turma_id,disciplina_id,professor_id,sala_id,slot_id,versao_id,aula_conjunta_turma_id)
   SELECT q.escola_id,q.turma_id,q.disciplina_id,q.professor_id,q.sala_id,
    internal.horario_current_slot_id(p_school,q.slot_id),v_draft,q.aula_conjunta_turma_id
   FROM public.quadro_horarios q JOIN public.horario_versoes hv ON (hv.id,hv.escola_id,hv.turma_id)=(q.versao_id,q.escola_id,q.turma_id)
   WHERE q.escola_id=p_school AND q.turma_id=v.turma_id AND hv.status='publicada';
  END IF;
  UPDATE public.quadro_horarios q SET slot_id=(v_map->>q.slot_id::text)::uuid
   FROM public.horario_versoes hv
   WHERE (hv.id,hv.escola_id,hv.turma_id)=(q.versao_id,q.escola_id,q.turma_id)
    AND q.escola_id=p_school AND q.turma_id=v.turma_id AND hv.status='draft' AND q.slot_id=ANY(v_changed);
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
REVOKE ALL ON FUNCTION public.horario_slots_save_revision_v1(uuid,jsonb,jsonb,boolean,boolean) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.horario_slots_save_revision_v1(uuid,jsonb,jsonb,boolean,boolean) TO authenticated;

-- Legacy contracts are retained as wrappers, not independent writers.
CREATE OR REPLACE FUNCTION public.horario_slots_save_reorder_v1(p_school uuid,p_slots jsonb,p_previous jsonb)
RETURNS SETOF public.horario_slots LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $f$
BEGIN
 RETURN QUERY SELECT * FROM jsonb_populate_recordset(NULL::public.horario_slots,
   public.horario_slots_save_revision_v1(p_school,p_slots,p_previous,false,false)->'items');
END $f$;
CREATE OR REPLACE FUNCTION public.pedagogical_timetable_slots_save_v1(p_school uuid,p_slots jsonb,p_append boolean DEFAULT false,p_previous jsonb DEFAULT NULL)
RETURNS SETOF public.horario_slots LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
BEGIN
 IF NOT coalesce(public.pedagogical_timetable_slots_can_manage_v1(p_school),false) THEN
  RAISE EXCEPTION 'PEDAGOGICAL_SLOT_SCOPE' USING ERRCODE='42501'; END IF;
 RETURN QUERY SELECT * FROM jsonb_populate_recordset(NULL::public.horario_slots,
   public.horario_slots_save_revision_v1(p_school,p_slots,p_previous,p_append,false)->'items');
END $f$;
REVOKE ALL ON FUNCTION public.horario_slots_save_reorder_v1(uuid,jsonb,jsonb) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.horario_slots_save_reorder_v1(uuid,jsonb,jsonb) TO authenticated;
REVOKE ALL ON FUNCTION public.pedagogical_timetable_slots_save_v1(uuid,jsonb,boolean,jsonb) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.pedagogical_timetable_slots_save_v1(uuid,jsonb,boolean,jsonb) TO authenticated;
-- The coordinated cutover must remove obsolete direct user writes; trusted existing system writers remain explicit.
REVOKE INSERT,UPDATE,DELETE,TRUNCATE ON public.horario_slots FROM PUBLIC,anon,authenticated;
COMMIT;
