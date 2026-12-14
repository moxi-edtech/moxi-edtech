-- PROPOSED: do not apply (including disposable PG) before approval c667.
-- Existing restricted curriculum writer, no authenticated table grant or role alias.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $preflight$ BEGIN
 IF to_regprocedure('public.klasse_pedagogical_structure_page_v1(uuid,text,uuid,uuid,integer)') IS NULL
 OR to_regprocedure('klasse_private.pedagogical_class_plan_allowed(uuid,integer)') IS NULL
 OR to_regprocedure('klasse_private.pedagogical_class_definition_scope(uuid,uuid,uuid)') IS NOT NULL
 OR to_regprocedure('public.klasse_pedagogical_class_definitions_save_v1(uuid,uuid,jsonb)') IS NOT NULL
 OR (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid='public.klasse_guard_class_identity_v1()'::regprocedure) IS DISTINCT FROM 'f4c2dd375e9c8ee6597516beda0067fa'
 OR NOT EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid='public.classes'::regclass AND tgfoid='public.klasse_guard_class_identity_v1()'::regprocedure AND tgenabled IN ('O','A'))
 OR NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='klasse_curriculum_writer' AND NOT (rolcanlogin OR rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolreplication))
 OR NOT pg_has_role(current_user,'klasse_curriculum_writer','SET')
 OR pg_has_role('authenticated','klasse_curriculum_writer','MEMBER') OR pg_has_role('anon','klasse_curriculum_writer','MEMBER') OR pg_has_role('service_role','klasse_curriculum_writer','MEMBER')
 OR has_schema_privilege('klasse_curriculum_writer','public','CREATE')
 OR has_table_privilege('klasse_curriculum_writer','public.classes','INSERT,UPDATE,DELETE')
 OR NOT has_function_privilege('klasse_curriculum_writer','public.create_audit_event(uuid,text,text,text,jsonb,jsonb,text,jsonb)','EXECUTE')
 OR NOT has_function_privilege('klasse_curriculum_writer','public.klasse_class_number_from_name_v1(text)','EXECUTE')
 OR (SELECT count(*) FROM pg_policies WHERE schemaname='public' AND tablename='classes' AND permissive='RESTRICTIVE'
 AND roles @> ARRAY['authenticated','klasse_curriculum_writer']::name[] AND cardinality(roles)=2
 AND ((policyname='curriculum_director_no_structure_insert' AND cmd='INSERT')
 OR (policyname='curriculum_director_no_structure_update' AND cmd='UPDATE')
 OR (policyname='curriculum_director_no_structure_delete' AND cmd='DELETE')))<>3
 OR NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='classes' AND policyname='curriculum_writer_scope' AND permissive='RESTRICTIVE' AND cmd='ALL')
 THEN RAISE EXCEPTION 'PEDAGOGICAL_CLASS_DEFINITION_BASELINE_CHANGED'; END IF;
END $preflight$;

-- Boolean institutional scope only: reuse the existing whole-school planning
-- authority. No data projection and no privileged DML. Historical and referenced
-- definitions are deliberately excluded from the initial edit contract.
CREATE FUNCTION klasse_private.pedagogical_class_definition_scope(p_school uuid,p_year uuid,p_class uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $scope$
 SELECT coalesce(count(*)=1 AND bool_and((p_year IS NULL OR p_year=y.id)
  AND klasse_private.pedagogical_class_plan_allowed(p_school,y.ano+1)),false)
 AND (p_class IS NULL OR (
  NOT EXISTS(SELECT 1 FROM public.turmas t WHERE t.classe_id=p_class)
  AND NOT EXISTS(SELECT 1 FROM public.curso_curriculos c WHERE c.classe_id=p_class)
  AND NOT EXISTS(SELECT 1 FROM public.curso_matriz m WHERE m.classe_id=p_class)
  AND NOT EXISTS(SELECT 1 FROM public.candidaturas c WHERE c.classe_id=p_class)
  AND NOT EXISTS(SELECT 1 FROM public.disciplina_equivalencia_decisoes d WHERE d.classe_id=p_class)
  AND NOT EXISTS(SELECT 1 FROM public.financeiro_tabelas f WHERE f.classe_id=p_class)
  AND NOT EXISTS(SELECT 1 FROM public.historico_transitado_anos h WHERE h.classe_id=p_class)
  AND NOT EXISTS(SELECT 1 FROM public.tabelas_mensalidade t WHERE t.classe_id=p_class)))
 FROM public.anos_letivos y WHERE y.escola_id=p_school AND y.ativo AND y.arquivado_em IS NULL
$scope$;
REVOKE ALL ON FUNCTION klasse_private.pedagogical_class_definition_scope(uuid,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION klasse_private.pedagogical_class_definition_scope(uuid,uuid,uuid) TO klasse_curriculum_writer;

-- Approval boundary: keep the original direct authenticated denial unchanged.
-- The existing curriculum_writer_scope and live-session fence remain restrictive.
ALTER POLICY curriculum_director_no_structure_insert ON public.classes TO authenticated;
ALTER POLICY curriculum_director_no_structure_update ON public.classes TO authenticated;
CREATE POLICY curriculum_writer_class_definition_insert ON public.classes FOR INSERT TO klasse_curriculum_writer
 WITH CHECK(ano_letivo_id IS NULL AND klasse_private.pedagogical_class_definition_scope(escola_id,ano_letivo_id,NULL));
CREATE POLICY curriculum_writer_class_definition_update ON public.classes FOR UPDATE TO klasse_curriculum_writer
 USING(klasse_private.pedagogical_class_definition_scope(escola_id,ano_letivo_id,id))
 WITH CHECK(klasse_private.pedagogical_class_definition_scope(escola_id,ano_letivo_id,id));
GRANT INSERT(escola_id,curso_id,nome,numero,ordem,turno) ON public.classes TO klasse_curriculum_writer;
GRANT UPDATE(nome,turno) ON public.classes TO klasse_curriculum_writer;

-- Atomic batch of class definitions, not the generation of turma sections.
-- New grades use the installed parser and preset ranges. Existing grades keep
-- their numeric identity, course and year; only unused canonical labels/turno
-- can be corrected with compare-and-swap. No delete, price or enrolment mutation.
CREATE FUNCTION public.klasse_pedagogical_class_definitions_save_v1(p_school uuid,p_course uuid,p_rows jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $write$
DECLARE row_data jsonb; before_row public.classes%ROWTYPE; saved public.classes%ROWTYPE;
 preset text; grade integer; grade_value integer; min_grade integer; max_grade integer;
 class_id uuid; class_name text; shift text; result jsonb:='[]'::jsonb; seen uuid[]:=ARRAY[]::uuid[];
BEGIN
 IF auth.uid() IS NULL OR p_school IS NULL OR p_course IS NULL OR p_school IS DISTINCT FROM public.current_tenant_escola_id()
 OR NOT klasse_private.pedagogical_class_definition_scope(p_school,NULL,NULL)
 THEN RAISE EXCEPTION 'PEDAGOGICAL_CLASS_DEFINITION_FORBIDDEN' USING ERRCODE='42501'; END IF;
 IF jsonb_typeof(p_rows) IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'CLASS_DEFINITION_INVALID' USING ERRCODE='22023'; END IF;
 IF jsonb_array_length(p_rows) NOT BETWEEN 1 AND 50 THEN RAISE EXCEPTION 'CLASS_DEFINITION_INVALID' USING ERRCODE='22023'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('class_definition:'||p_school::text||':'||p_course::text,0));
 IF NOT klasse_private.pedagogical_class_definition_scope(p_school,NULL,NULL)
 THEN RAISE EXCEPTION 'PEDAGOGICAL_CLASS_DEFINITION_FORBIDDEN' USING ERRCODE='42501'; END IF;
 SELECT curriculum_key INTO preset FROM public.cursos WHERE escola_id=p_school AND id=p_course;
 IF NOT FOUND THEN RAISE EXCEPTION 'CLASS_DEFINITION_COURSE_FORBIDDEN' USING ERRCODE='42501'; END IF;
 IF preset IS NOT NULL THEN
  SELECT class_min,class_max INTO min_grade,max_grade FROM public.curriculum_presets WHERE id=preset;
  IF NOT FOUND OR min_grade IS NULL OR max_grade IS NULL THEN RAISE EXCEPTION 'CLASS_DEFINITION_PRESET_REVIEW_REQUIRED' USING ERRCODE='PT409'; END IF;
 END IF;
 FOR row_data IN SELECT value FROM jsonb_array_elements(p_rows) LOOP
  IF jsonb_typeof(row_data) IS DISTINCT FROM 'object' OR (row_data-ARRAY['id','nome','turno','expected_nome','expected_turno'])<>'{}'::jsonb
  OR NOT row_data ?& ARRAY['id','nome','turno','expected_nome','expected_turno']
  OR jsonb_typeof(row_data->'nome') IS DISTINCT FROM 'string' OR jsonb_typeof(row_data->'turno') IS DISTINCT FROM 'string'
  OR jsonb_typeof(row_data->'id') NOT IN ('string','null')
  THEN RAISE EXCEPTION 'CLASS_DEFINITION_INVALID' USING ERRCODE='22023'; END IF;
  class_id:=(row_data->>'id')::uuid; class_name:=btrim(row_data->>'nome'); shift:=row_data->>'turno';
  grade:=public.klasse_class_number_from_name_v1(class_name);
  IF class_name~*'^pré[-[:space:]]*escolar$' THEN grade_value:=0; class_name:='Pré-Escolar';
  ELSIF grade BETWEEN 1 AND 13 THEN grade_value:=grade; class_name:=grade::text||'ª Classe';
  ELSE RAISE EXCEPTION 'CLASS_DEFINITION_CANONICAL_GRADE_REQUIRED' USING ERRCODE='22023'; END IF;
  IF shift NOT IN ('M','T','N') OR (preset IS NOT NULL AND grade_value NOT BETWEEN min_grade AND max_grade)
  THEN RAISE EXCEPTION 'CLASS_DEFINITION_INVALID_GRADE_OR_SHIFT' USING ERRCODE='22023'; END IF;
  IF class_id IS NULL THEN
   IF row_data->'expected_nome'<>'null'::jsonb OR row_data->'expected_turno'<>'null'::jsonb
   THEN RAISE EXCEPTION 'CLASS_DEFINITION_INVALID' USING ERRCODE='22023'; END IF;
   IF EXISTS(SELECT 1 FROM public.classes c WHERE c.escola_id=p_school AND c.curso_id=p_course AND
    ((grade IS NOT NULL AND (c.numero=grade OR public.klasse_class_number_from_name_v1(c.nome)=grade))
      OR lower(btrim(c.nome))=lower(class_name)))
   THEN RAISE EXCEPTION 'CLASS_DEFINITION_ALREADY_EXISTS' USING ERRCODE='23505'; END IF;
   INSERT INTO public.classes(escola_id,curso_id,nome,numero,ordem,turno)
   VALUES(p_school,p_course,class_name,grade,grade_value,shift) RETURNING * INTO saved;
   PERFORM public.create_audit_event(p_school,'CLASS_DEFINITION_CREATED','classes',saved.id::text,NULL,
    jsonb_build_object('nome',saved.nome,'numero',saved.numero,'turno',saved.turno),'direccao',jsonb_build_object('curso_id',p_course));
  ELSE
   IF class_id=ANY(seen) OR jsonb_typeof(row_data->'expected_nome') IS DISTINCT FROM 'string'
   OR jsonb_typeof(row_data->'expected_turno') NOT IN ('string','null')
   THEN RAISE EXCEPTION 'CLASS_DEFINITION_INVALID' USING ERRCODE='22023'; END IF;
   SELECT * INTO before_row FROM public.classes c WHERE c.id=class_id AND c.escola_id=p_school AND c.curso_id=p_course FOR UPDATE;
   IF NOT FOUND OR NOT klasse_private.pedagogical_class_definition_scope(p_school,before_row.ano_letivo_id,class_id)
   OR before_row.nome IS DISTINCT FROM row_data->>'expected_nome' OR before_row.turno IS DISTINCT FROM row_data->>'expected_turno'
   OR before_row.numero IS DISTINCT FROM grade OR (grade IS NULL AND before_row.nome!~*'^pré[-[:space:]]*escolar$')
   THEN RAISE EXCEPTION 'CLASS_DEFINITION_CHANGED_OR_REFERENCED' USING ERRCODE='PT409'; END IF;
   UPDATE public.classes SET nome=class_name,turno=shift WHERE id=class_id AND escola_id=p_school AND curso_id=p_course RETURNING * INTO saved;
   IF NOT FOUND THEN RAISE EXCEPTION 'CLASS_DEFINITION_CHANGED_OR_REFERENCED' USING ERRCODE='PT409'; END IF;
   seen:=array_append(seen,class_id);
   PERFORM public.create_audit_event(p_school,'CLASS_DEFINITION_UPDATED','classes',saved.id::text,
    jsonb_build_object('nome',before_row.nome,'turno',before_row.turno),jsonb_build_object('nome',saved.nome,'turno',saved.turno),
    'direccao',jsonb_build_object('curso_id',p_course));
  END IF;
  result:=result||jsonb_build_array(jsonb_build_object('id',saved.id,'nome',saved.nome,'numero',saved.numero,'turno',saved.turno,'curso_id',saved.curso_id));
 END LOOP;
 RETURN jsonb_build_object('ok',true,'data',result);
END $write$;
REVOKE ALL ON FUNCTION public.klasse_pedagogical_class_definitions_save_v1(uuid,uuid,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.klasse_pedagogical_class_definitions_save_v1(uuid,uuid,jsonb) TO authenticated;
GRANT CREATE ON SCHEMA public TO klasse_curriculum_writer;
ALTER FUNCTION public.klasse_pedagogical_class_definitions_save_v1(uuid,uuid,jsonb) OWNER TO klasse_curriculum_writer;
REVOKE CREATE ON SCHEMA public FROM klasse_curriculum_writer;
NOTIFY pgrst,'reload schema';
COMMIT;
