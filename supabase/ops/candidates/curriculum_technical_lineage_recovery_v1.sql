-- Preserve technical provenance when a published curriculum is cloned.
-- Repair is versioned: no updates to published/archived matrices, existing grades or frozen model snapshots.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $guard$
BEGIN
 IF (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=to_regprocedure('public.curriculo_ensure_editable_class(uuid,uuid,uuid,uuid,text)')) IS DISTINCT FROM '27e878a9dd635e21948652122c06d328'
 OR (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=to_regprocedure('internal.curriculum_load_rebind_allowed_v1(uuid,uuid,uuid)')) IS DISTINCT FROM 'ac2a16e6ee3b2f13a700a8273ddc61a9'
 OR (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=to_regprocedure('internal.curriculo_publish_single(uuid,uuid,uuid,integer,boolean,uuid)')) IS DISTINCT FROM 'eb2af1f0f897e3b9f68f43dc54db6474'
 OR has_schema_privilege('klasse_curriculum_writer','public','CREATE')
 THEN RAISE EXCEPTION 'TECHNICAL_LINEAGE_BASELINE_DRIFT'; END IF;
END
$guard$;

-- Historical IDs are evidence; spelling and abbreviations are not.
-- Unconfirmed or inactive historical identities are never revived by publication.
CREATE FUNCTION internal.curriculum_verified_technical_preset_v1(p_school uuid,p_matrix uuid)
RETURNS uuid LANGUAGE sql STABLE SECURITY INVOKER SET search_path TO ''
AS $lineage$
 SELECT min(ps.id::text)::uuid
 FROM public.curso_matriz current_m
 JOIN public.curso_curriculos cv ON cv.id=current_m.curso_curriculo_id AND cv.escola_id=current_m.escola_id
 AND cv.curso_id=current_m.curso_id AND cv.classe_id=current_m.classe_id
 JOIN public.classes cl ON cl.id=current_m.classe_id AND cl.escola_id=current_m.escola_id AND cl.curso_id=current_m.curso_id
 JOIN public.cursos c ON c.id=current_m.curso_id AND c.escola_id=current_m.escola_id
 JOIN public.curso_curriculos hv ON hv.escola_id=cv.escola_id AND hv.curso_id=cv.curso_id AND hv.classe_id=cv.classe_id
 AND hv.ano_letivo_id=cv.ano_letivo_id AND hv.version<cv.version AND hv.status='archived'
 JOIN public.curso_matriz hm ON hm.curso_curriculo_id=hv.id AND hm.escola_id=hv.escola_id AND hm.curso_id=hv.curso_id
 AND hm.classe_id=hv.classe_id AND hm.disciplina_id=current_m.disciplina_id
 JOIN public.curriculum_preset_subjects ps ON ps.id=hm.preset_subject_id AND ps.preset_id=c.curriculum_key
 AND substring(btrim(ps.grade_level) FROM '^([0-9]{1,2})([^0-9]|$)')::integer=cl.numero
 WHERE current_m.escola_id=p_school AND current_m.id=p_matrix AND current_m.ativo IS TRUE
 AND current_m.preset_subject_id IS NULL AND cv.status IN ('published','archived')
 AND (
   internal.raa_technical_preset_descriptor_v1(c.curriculum_key,coalesce(nullif(lower(btrim(coalesce(cl.nivel,c.nivel,''))),''),'secundario'),cl.numero)
     ->>'modalidade_tecnica'
 ) = 'formacao_media_tecnica_regular'
 HAVING count(DISTINCT ps.id)=1 AND bool_and(ps.is_active);
$lineage$;
REVOKE ALL ON FUNCTION internal.curriculum_verified_technical_preset_v1(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION internal.curriculum_verified_technical_preset_v1(uuid,uuid) TO klasse_curriculum_writer;

-- Existing owner performs its DDL, scoped to this transaction only.
GRANT CREATE ON SCHEMA public TO klasse_curriculum_writer;
SET LOCAL ROLE klasse_curriculum_writer;
DO $patch$
DECLARE v_definition text; v_before text; v_after text; v_sql text;
BEGIN
 v_definition:=pg_get_functiondef('public.curriculo_ensure_editable_class(uuid,uuid,uuid,uuid,text)'::regprocedure);
 v_before:=$old$cm.status_horario,cm.status_avaliacao,cm.conta_para_media_med,cm.preset_subject_id,cm.modelo_excecao_id,cm.grupo_opcao_turma$old$;
 v_after:=$new$cm.status_horario,cm.status_avaliacao,cm.conta_para_media_med,
    coalesce(cm.preset_subject_id,internal.curriculum_verified_technical_preset_v1(p_escola_id,cm.id)),
    cm.modelo_excecao_id,cm.grupo_opcao_turma$new$;
 IF length(v_definition)-length(replace(v_definition,v_before,''))<>length(v_before) THEN
   RAISE EXCEPTION 'TECHNICAL_LINEAGE_CLONE_ANCHOR_CHANGED';
 END IF;
 v_sql:=replace(v_definition,v_before,v_after);
 EXECUTE v_sql;
END
$patch$;
RESET ROLE;
REVOKE CREATE ON SCHEMA public FROM klasse_curriculum_writer;

DO $rebind$
DECLARE v_definition text; v_before text; v_after text; v_sql text;
BEGIN
 v_definition:=pg_get_functiondef('internal.curriculum_load_rebind_allowed_v1(uuid,uuid,uuid)'::regprocedure);
 v_before:=$old$ IF EXISTS(
  SELECT 1 FROM public.curso_matriz a LEFT JOIN public.curso_matriz b ON b.escola_id=a.escola_id$old$;
 v_after:=$new$ -- Narrow second case: a version fixes only a missing, independently
 -- verified technical reference. All offers, weights and loads stay equal.
 IF om.preset_subject_id IS NULL AND nm.preset_subject_id IS NOT NULL
 AND NOT EXISTS(
  SELECT 1 FROM public.curso_matriz a LEFT JOIN public.curso_matriz m ON m.escola_id=a.escola_id
   AND m.curso_curriculo_id=nc.id AND m.disciplina_id=a.disciplina_id
  WHERE a.escola_id=p_school AND a.curso_curriculo_id=oc.id
  AND (m.id IS NULL
   OR (to_jsonb(a)-ARRAY['id','curso_curriculo_id','created_at','ordem','preset_subject_id'])
      IS DISTINCT FROM (to_jsonb(m)-ARRAY['id','curso_curriculo_id','created_at','ordem','preset_subject_id'])
   OR (a.preset_subject_id IS DISTINCT FROM m.preset_subject_id AND NOT (
        a.preset_subject_id IS NULL AND m.preset_subject_id IS NOT NULL
        AND m.preset_subject_id IS NOT DISTINCT FROM internal.curriculum_verified_technical_preset_v1(p_school,a.id)
       )))
 ) THEN RETURN true; END IF;
 IF EXISTS(
  SELECT 1 FROM public.curso_matriz a LEFT JOIN public.curso_matriz b ON b.escola_id=a.escola_id$new$;
 IF length(v_definition)-length(replace(v_definition,v_before,''))<>length(v_before) THEN
   RAISE EXCEPTION 'TECHNICAL_LINEAGE_REBIND_ANCHOR_CHANGED';
 END IF;
 v_sql:=replace(v_definition,v_before,v_after);
 EXECUTE v_sql;
END
$rebind$;
-- The publisher's own empty-version copy must preserve lineage too.
-- No new rejection; exact matches are carried forward, all other rows are unchanged.
DO $publish_copy$
DECLARE v_definition text; v_before text; v_after text;
BEGIN
 v_definition:=pg_get_functiondef('internal.curriculo_publish_single(uuid,uuid,uuid,integer,boolean,uuid)'::regprocedure);
 v_before:=$old$      cm.disciplina_id,
      cm.preset_subject_id,
      cm.carga_horaria,$old$;
 v_after:=$new$      cm.disciplina_id,
      coalesce(cm.preset_subject_id,internal.curriculum_verified_technical_preset_v1(v_escola_id,cm.id)),
      cm.carga_horaria,$new$;
 IF length(v_definition)-length(replace(v_definition,v_before,''))<>length(v_before) THEN
   RAISE EXCEPTION 'TECHNICAL_LINEAGE_PUBLISH_COPY_ANCHOR_CHANGED';
 END IF;
 EXECUTE replace(v_definition,v_before,v_after);
END
$publish_copy$;
COMMIT;
