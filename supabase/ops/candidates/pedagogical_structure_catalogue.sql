-- Institutional catalogue definitions only. Reuses the restricted curriculum reader identity and existing RLS.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $preflight$ BEGIN
 IF to_regprocedure('public.klasse_pedagogical_structure_page_v1(uuid,text,uuid,uuid,integer)') IS NOT NULL
 OR to_regprocedure('public.klasse_institutional_membership_authority(uuid)') IS NULL
 OR NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='klasse_curriculum_writer'
 AND NOT (rolcanlogin OR rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolreplication))
 OR NOT pg_has_role(current_user,'klasse_curriculum_writer','SET')
 OR pg_has_role('authenticated','klasse_curriculum_writer','MEMBER')
 OR pg_has_role('anon','klasse_curriculum_writer','MEMBER')
 OR pg_has_role('service_role','klasse_curriculum_writer','MEMBER')
 OR has_schema_privilege('klasse_curriculum_writer','public','CREATE')
 OR (SELECT count(*) FROM pg_class WHERE oid IN ('public.classes'::regclass,'public.cursos'::regclass,'public.anos_letivos'::regclass) AND relrowsecurity AND relowner<>(SELECT oid FROM pg_roles WHERE rolname='klasse_curriculum_writer'))<>3
 OR (SELECT count(*) FROM pg_policies WHERE schemaname='public' AND tablename IN ('classes','cursos','anos_letivos')
  AND policyname='curriculum_writer_scope' AND permissive='RESTRICTIVE' AND cmd='ALL' AND roles=ARRAY['klasse_curriculum_writer']::name[])<>3
 OR NOT has_function_privilege('klasse_curriculum_writer','public.klasse_institutional_membership_authority(uuid)','EXECUTE')
 THEN RAISE EXCEPTION 'PEDAGOGICAL_STRUCTURE_CATALOGUE_BASELINE_CHANGED'; END IF;
END $preflight$;
CREATE FUNCTION public.klasse_pedagogical_structure_page_v1(p_school uuid,p_kind text,p_course uuid,p_cursor uuid,p_limit integer)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $reader$
DECLARE a jsonb; y uuid; result jsonb;
BEGIN
 a:=public.klasse_institutional_membership_authority(p_school);
 IF auth.uid() IS NULL OR p_school IS NULL OR p_school IS DISTINCT FROM public.current_tenant_escola_id()
 OR a->>'user_id' IS DISTINCT FROM auth.uid()::text OR a->>'school_id' IS DISTINCT FROM p_school::text
 OR a->>'membership_role' IS DISTINCT FROM 'diretor_pedagogico'
 OR NOT coalesce(a->'capabilities' ?& ARRAY['classes.read','curriculum.read'],false)
 THEN RAISE EXCEPTION 'PEDAGOGICAL_STRUCTURE_FORBIDDEN' USING ERRCODE='42501'; END IF;
 IF p_kind IS NULL OR p_kind NOT IN ('classes','courses') OR p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 50
 OR (p_kind='courses' AND p_course IS NOT NULL)
 THEN RAISE EXCEPTION 'PEDAGOGICAL_STRUCTURE_FILTER_INVALID' USING ERRCODE='22023'; END IF;
 SELECT id INTO STRICT y FROM public.anos_letivos WHERE escola_id=p_school AND ativo AND arquivado_em IS NULL;
 IF p_course IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.cursos WHERE escola_id=p_school AND id=p_course)
 THEN RAISE EXCEPTION 'PEDAGOGICAL_STRUCTURE_COURSE_FORBIDDEN' USING ERRCODE='42501'; END IF;
 IF p_kind='courses' THEN
  WITH page AS (SELECT id,nome,descricao,nivel,coalesce(course_code,codigo) codigo,curriculum_key,tipo
   FROM public.cursos WHERE escola_id=p_school AND (p_cursor IS NULL OR id>p_cursor) ORDER BY id LIMIT p_limit+1),
  numbered AS (SELECT *,row_number() OVER(ORDER BY id) rn FROM page)
  SELECT jsonb_build_object('data',coalesce(jsonb_agg(to_jsonb(n)-'rn' ORDER BY id) FILTER(WHERE rn<=p_limit),'[]'::jsonb),
   'next_cursor',CASE WHEN count(*)>p_limit THEN (array_agg(id ORDER BY id))[p_limit] END) INTO result FROM numbered n;
 ELSE
  WITH page AS (SELECT c.id,c.nome,c.numero,c.descricao,c.ordem,c.nivel,c.curso_id,c.ano_letivo_id,c.turno,c.carga_horaria_semanal,c.min_disciplinas_core
   FROM public.classes c WHERE c.escola_id=p_school AND (c.ano_letivo_id IS NULL OR c.ano_letivo_id=y)
   AND (p_course IS NULL OR c.curso_id=p_course) AND (p_cursor IS NULL OR c.id>p_cursor)
   AND EXISTS(SELECT 1 FROM public.cursos co WHERE co.id=c.curso_id AND co.escola_id=p_school)
   ORDER BY c.id LIMIT p_limit+1),
  numbered AS (SELECT *,row_number() OVER(ORDER BY id) rn FROM page)
  SELECT jsonb_build_object('data',coalesce(jsonb_agg(to_jsonb(n)-'rn' ORDER BY id) FILTER(WHERE rn<=p_limit),'[]'::jsonb),
   'next_cursor',CASE WHEN count(*)>p_limit THEN (array_agg(id ORDER BY id))[p_limit] END) INTO result FROM numbered n;
 END IF;
 RETURN result;
EXCEPTION WHEN no_data_found OR too_many_rows THEN
 RAISE EXCEPTION 'PEDAGOGICAL_STRUCTURE_ACTIVE_YEAR_REQUIRED' USING ERRCODE='PT503';
END $reader$;
REVOKE ALL ON FUNCTION public.klasse_pedagogical_structure_page_v1(uuid,text,uuid,uuid,integer) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.klasse_pedagogical_structure_page_v1(uuid,text,uuid,uuid,integer) TO authenticated;
GRANT CREATE ON SCHEMA public TO klasse_curriculum_writer;
ALTER FUNCTION public.klasse_pedagogical_structure_page_v1(uuid,text,uuid,uuid,integer) OWNER TO klasse_curriculum_writer;
REVOKE CREATE ON SCHEMA public FROM klasse_curriculum_writer;
NOTIFY pgrst,'reload schema';
COMMIT;
