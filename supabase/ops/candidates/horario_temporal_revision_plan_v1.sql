-- CANDIDATE ONLY. Requires horario_temporal_revision_foundation_v1.sql.
-- Internal planner for a complete shift/day revision. The eventual writer
-- must call this again AFTER obtaining the existing school-level lock.
-- No mutation and no public execution grants.
BEGIN;
CREATE FUNCTION internal.horario_slot_revision_plan_v1(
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
   SELECT p.id AS old_id,n.ordem,n.inicio,n.fim,coalesce(n.is_intervalo,false) AS is_intervalo,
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
 IF EXISTS(SELECT 1 FROM jsonb_to_recordset(plan) i(action text,is_intervalo boolean,draft_lessons bigint,published_lessons bigint,substitution_refs bigint)
   WHERE (i.action IN ('remove','replace') AND i.substitution_refs>0)
   OR ((i.action='remove' OR (i.action='replace' AND i.is_intervalo)) AND i.draft_lessons+i.published_lessons>0))
 THEN RAISE EXCEPTION 'HORARIO_REVISION_REMAP_REQUIRED' USING ERRCODE='23514'; END IF;
 RETURN plan;
END $f$;
REVOKE ALL ON FUNCTION internal.horario_slot_revision_plan_v1(uuid,text,integer,jsonb,jsonb) FROM PUBLIC,anon,authenticated,service_role;
COMMIT;
