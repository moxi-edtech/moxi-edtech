-- Candidate: promote only after incremental PG17 validation and coordinated API rollout.
BEGIN;
ALTER TABLE public.import_migrations ADD COLUMN staging_revision uuid;

CREATE FUNCTION klasse_private.replace_student_staging(
 p_import_id uuid,p_escola_id uuid,p_expected_revision uuid,p_ano_letivo integer,p_column_map jsonb,p_rows jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE m public.import_migrations%ROWTYPE; n integer; inserted integer; revision uuid;
BEGIN
 IF auth.uid() IS NULL OR p_escola_id IS NULL OR NOT coalesce(public.user_has_role_in_school(p_escola_id,ARRAY['secretaria','secretaria_financeiro','admin_financeiro','admin','admin_escola','staff_admin']::text[]),false)
 THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE='42501'; END IF;
 SELECT * INTO m FROM public.import_migrations WHERE id=p_import_id AND escola_id=p_escola_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE='42501'; END IF;
 IF m.crm_source_upload_id IS NOT NULL OR m.status NOT IN ('uploaded','validado') OR m.processed_at IS NOT NULL
 OR m.staging_revision IS DISTINCT FROM p_expected_revision
 OR EXISTS(SELECT 1 FROM public.alunos WHERE escola_id=p_escola_id AND import_id=p_import_id)
 OR EXISTS(SELECT 1 FROM public.matriculas WHERE escola_id=p_escola_id AND import_id=p_import_id)
 OR EXISTS(SELECT 1 FROM public.cursos WHERE escola_id=p_escola_id AND import_id=p_import_id)
 OR EXISTS(SELECT 1 FROM public.turmas WHERE escola_id=p_escola_id AND import_id=p_import_id)
 THEN RAISE EXCEPTION 'STAGING_CONFLICT' USING ERRCODE='40001'; END IF;
 IF EXISTS(SELECT 1 FROM public.staging_alunos WHERE import_id=p_import_id AND escola_id IS DISTINCT FROM p_escola_id)
 THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE='42501'; END IF;
 IF p_ano_letivo IS NULL OR p_ano_letivo NOT BETWEEN 2001 AND 2099
 OR NOT EXISTS(SELECT 1 FROM public.anos_letivos WHERE escola_id=p_escola_id AND ano=p_ano_letivo)
 OR jsonb_typeof(p_column_map) IS DISTINCT FROM 'object' OR jsonb_typeof(p_rows) IS DISTINCT FROM 'array'
 THEN RAISE EXCEPTION 'INVALID_STAGING' USING ERRCODE='22023'; END IF;
 n:=jsonb_array_length(p_rows);
 IF n NOT BETWEEN 1 AND 50000 OR pg_column_size(p_rows)>32*1024*1024 THEN RAISE EXCEPTION 'INVALID_STAGING_SIZE' USING ERRCODE='22023'; END IF;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(p_rows) e WHERE jsonb_typeof(e) IS DISTINCT FROM 'object' OR e ? 'profile_id' AND e->>'profile_id' IS NOT NULL
 OR (e ? 'escola_id' AND e->>'escola_id' IS DISTINCT FROM p_escola_id::text)
 OR (e ? 'import_id' AND e->>'import_id' IS DISTINCT FROM p_import_id::text))
 THEN RAISE EXCEPTION 'INVALID_STAGING_SCOPE' USING ERRCODE='22023'; END IF;
 IF EXISTS(SELECT 1 FROM jsonb_to_recordset(p_rows) AS x(row_number integer,ano_letivo integer,nome text,bi_numero text,encarregado_nome text,turma_codigo text,raw_data jsonb)
 WHERE x.row_number IS NULL OR x.row_number<2 OR x.ano_letivo IS DISTINCT FROM p_ano_letivo OR jsonb_typeof(x.raw_data) IS DISTINCT FROM 'object'
 OR coalesce(nullif(btrim(x.nome),''),nullif(btrim(x.bi_numero),''),nullif(btrim(x.encarregado_nome),''),nullif(btrim(x.turma_codigo),'')) IS NULL)
 OR EXISTS(SELECT 1 FROM jsonb_to_recordset(p_rows) AS x(row_number integer) GROUP BY row_number HAVING count(*)>1)
 THEN RAISE EXCEPTION 'INVALID_STAGING_ROWS' USING ERRCODE='22023'; END IF;
 DELETE FROM public.import_errors WHERE import_id=p_import_id;
 DELETE FROM public.staging_alunos WHERE import_id=p_import_id AND escola_id=p_escola_id;
 INSERT INTO public.staging_alunos(import_id,escola_id,row_number,nome,data_nascimento,telefone,bi,bi_numero,nif,email,encarregado_nome,encarregado_telefone,encarregado_email,sexo,numero_processo,curso_codigo,classe_numero,turno_codigo,turma_letra,turma_codigo,ano_letivo,numero_matricula,raw_data)
 SELECT p_import_id,p_escola_id,x.row_number,x.nome,x.data_nascimento,x.telefone,x.bi,x.bi_numero,x.nif,x.email,x.encarregado_nome,x.encarregado_telefone,x.encarregado_email,x.sexo,x.numero_processo,coalesce(x.curso_codigo,split_part(x.turma_codigo,'-',1)),coalesce(x.classe_numero,CASE WHEN x.turma_codigo ~ '^[A-Z0-9]{2,8}-(1[0-3]|[1-9])-(M|T|N)-[A-Z0-9]{1,3}$' THEN split_part(x.turma_codigo,'-',2)::int END),coalesce(x.turno_codigo,nullif(split_part(x.turma_codigo,'-',3),'')),coalesce(x.turma_letra,nullif(split_part(x.turma_codigo,'-',4),'')),x.turma_codigo,p_ano_letivo,x.numero_matricula,x.raw_data
 FROM jsonb_to_recordset(p_rows) AS x(row_number integer,nome text,data_nascimento date,telefone text,bi text,bi_numero text,nif text,email text,encarregado_nome text,encarregado_telefone text,encarregado_email text,sexo text,numero_processo text,curso_codigo text,classe_numero integer,turno_codigo text,turma_letra text,turma_codigo text,numero_matricula text,raw_data jsonb);
 GET DIAGNOSTICS inserted=ROW_COUNT;
 IF inserted<>n THEN RAISE EXCEPTION 'STAGING_COUNT_MISMATCH'; END IF;
 revision:=gen_random_uuid();
 UPDATE public.import_migrations SET staging_revision=revision,status='validado',total_rows=n,column_map=p_column_map,imported_rows=0,error_rows=0
 WHERE id=p_import_id AND escola_id=p_escola_id;
 RETURN jsonb_build_object('revision',revision,'total',n);
END; $$;

-- Hold the same parent lock as importar_alunos_v4 through the final ledger write.
CREATE FUNCTION klasse_private.execute_student_staging(
 p_import_id uuid,p_escola_id uuid,p_expected_revision uuid,p_modo text,p_data_inicio_financeiro date
) RETURNS TABLE(ok boolean,imported integer,turmas_created integer,matriculas_pendentes integer,errors integer)
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE m public.import_migrations%ROWTYPE; r record; v_plan text; v_max integer;
BEGIN
 IF auth.uid() IS NULL OR NOT coalesce(public.user_has_role_in_school(p_escola_id,ARRAY['secretaria','secretaria_financeiro','admin_financeiro','admin','admin_escola','staff_admin']::text[]),false)
 THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE='42501'; END IF;
 SELECT * INTO m FROM public.import_migrations WHERE id=p_import_id AND escola_id=p_escola_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE='42501'; END IF;
 IF m.crm_source_upload_id IS NOT NULL OR m.status IS DISTINCT FROM 'validado' OR m.processed_at IS NOT NULL OR m.staging_revision IS NULL OR m.staging_revision IS DISTINCT FROM p_expected_revision
 OR p_modo IS NULL OR p_modo NOT IN ('migracao','onboarding')
 THEN RAISE EXCEPTION 'STAGING_CONFLICT' USING ERRCODE='40001'; END IF;
 IF m.total_rows IS NULL OR m.total_rows<1 OR m.total_rows<>(SELECT count(*) FROM public.staging_alunos WHERE import_id=p_import_id AND escola_id=p_escola_id)
 THEN RAISE EXCEPTION 'STAGING_CONFLICT' USING ERRCODE='40001'; END IF;
 -- The HTTP preflight is not a security boundary; serialize plan verification
 -- with the existing canonical identity writers (same lock order as v4).
 PERFORM internal.archived_identity_fence(p_escola_id);
 SELECT plano_atual::text INTO v_plan FROM public.escolas WHERE id=p_escola_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE='42501'; END IF;
 SELECT max_alunos INTO v_max FROM public.app_plan_limits WHERE plan::text=v_plan;
 IF NOT FOUND THEN RAISE EXCEPTION 'PLAN_NOT_CONFIRMED' USING ERRCODE='23514'; END IF;
 IF v_max IS NOT NULL AND (SELECT count(*) FROM public.alunos WHERE escola_id=p_escola_id AND deleted_at IS NULL)+m.total_rows>v_max
 THEN RAISE EXCEPTION 'PLAN_LIMIT' USING ERRCODE='23514'; END IF;
 IF p_modo='migracao' AND EXISTS(
 SELECT 1 FROM public.staging_alunos sa WHERE sa.import_id=p_import_id AND sa.escola_id=p_escola_id AND NOT EXISTS(
 SELECT 1 FROM public.turmas t JOIN public.cursos c ON c.id=t.curso_id AND c.escola_id=t.escola_id
 JOIN public.classes cl ON cl.id=t.classe_id AND cl.escola_id=t.escola_id AND cl.curso_id=c.id
 JOIN public.anos_letivos y ON y.id=t.session_id AND y.escola_id=t.escola_id AND y.ano=t.ano_letivo
 WHERE t.escola_id=p_escola_id AND t.ano_letivo=sa.ano_letivo AND t.turma_codigo=sa.turma_codigo AND t.ano_letivo_id=y.id
 AND t.status_validacao='ativo' AND t.status_fecho='ABERTO' AND y.ativo
 AND c.status_aprovacao='aprovado' AND c.course_code=sa.curso_codigo AND cl.numero=sa.classe_numero AND t.turno=sa.turno_codigo AND t.letra=sa.turma_letra
 AND EXISTS(SELECT 1 FROM public.curso_curriculos cc JOIN public.curso_matriz cm ON cm.curso_curriculo_id=cc.id AND cm.escola_id=cc.escola_id AND cm.classe_id=cl.id
 WHERE cc.escola_id=p_escola_id AND cc.curso_id=c.id AND cc.ano_letivo_id=y.id AND cc.status='published' AND (cc.classe_id IS NULL OR cc.classe_id=cl.id))
 )) THEN RAISE EXCEPTION 'ACADEMIC_STRUCTURE_REVIEW_REQUIRED' USING ERRCODE='23514'; END IF;
 SELECT * INTO STRICT r FROM public.importar_alunos_v4(p_import_id,p_escola_id,p_modo,p_data_inicio_financeiro);
 UPDATE public.import_migrations SET status=CASE WHEN r.ok AND r.errors=0 THEN 'imported' ELSE 'error' END,
 imported_rows=r.imported,error_rows=r.errors,processed_at=now() WHERE id=p_import_id AND escola_id=p_escola_id;
 RETURN QUERY SELECT r.ok,r.imported,r.turmas_created,r.matriculas_pendentes,r.errors;
END; $$;

REVOKE ALL ON FUNCTION klasse_private.replace_student_staging(uuid,uuid,uuid,integer,jsonb,jsonb),klasse_private.execute_student_staging(uuid,uuid,uuid,text,date) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION klasse_private.replace_student_staging(uuid,uuid,uuid,integer,jsonb,jsonb),klasse_private.execute_student_staging(uuid,uuid,uuid,text,date) TO authenticated;
CREATE FUNCTION public.replace_student_staging(p_import_id uuid,p_escola_id uuid,p_expected_revision uuid,p_ano_letivo integer,p_column_map jsonb,p_rows jsonb)
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$ SELECT klasse_private.replace_student_staging(p_import_id,p_escola_id,p_expected_revision,p_ano_letivo,p_column_map,p_rows) $$;
CREATE FUNCTION public.execute_student_staging(p_import_id uuid,p_escola_id uuid,p_expected_revision uuid,p_modo text,p_data_inicio_financeiro date)
RETURNS TABLE(ok boolean,imported integer,turmas_created integer,matriculas_pendentes integer,errors integer)
LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$ SELECT * FROM klasse_private.execute_student_staging(p_import_id,p_escola_id,p_expected_revision,p_modo,p_data_inicio_financeiro) $$;
REVOKE ALL ON FUNCTION public.replace_student_staging(uuid,uuid,uuid,integer,jsonb,jsonb),public.execute_student_staging(uuid,uuid,uuid,text,date) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.replace_student_staging(uuid,uuid,uuid,integer,jsonb,jsonb),public.execute_student_staging(uuid,uuid,uuid,text,date) TO authenticated;

-- Remove authenticated direct writers; CRM's existing definer creates and executes its own fresh ledger atomically.
-- Must validate all deployed consumers before promotion.
DROP POLICY IF EXISTS staging_alunos_staff_write ON public.staging_alunos;
REVOKE INSERT,UPDATE,DELETE ON public.staging_alunos FROM authenticated,anon,PUBLIC;
REVOKE UPDATE ON public.import_migrations FROM authenticated,anon,PUBLIC;
GRANT UPDATE(file_name) ON public.import_migrations TO authenticated;
REVOKE EXECUTE ON FUNCTION public.importar_alunos_v4(uuid,uuid,text,date),public.importar_alunos(uuid,uuid,integer),public.importar_alunos_v2(uuid,integer,uuid,jsonb) FROM authenticated,anon,PUBLIC;

-- Every staging consumer uses this parent-row fence. Only the private
-- implementation runs with elevated privileges; the public API is invoker.
CREATE FUNCTION klasse_private.lock_student_import(p_import_id uuid,p_escola_id uuid,p_revision uuid,p_for_backfill boolean)
RETURNS public.import_migrations LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE m public.import_migrations%ROWTYPE;
BEGIN
 IF auth.uid() IS NULL OR NOT coalesce(public.user_has_role_in_school(p_escola_id,ARRAY['secretaria','secretaria_financeiro','admin_financeiro','admin','admin_escola','staff_admin']::text[]),false)
 THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE='42501'; END IF;
 SELECT * INTO m FROM public.import_migrations WHERE id=p_import_id AND escola_id=p_escola_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE='42501'; END IF;
 IF m.crm_source_upload_id IS NOT NULL OR
 (p_for_backfill AND (m.status IS DISTINCT FROM 'validado' OR m.staging_revision IS NULL OR m.staging_revision IS DISTINCT FROM p_revision OR m.processed_at IS NOT NULL))
 OR (NOT p_for_backfill AND m.status IS DISTINCT FROM 'imported')
 OR EXISTS(SELECT 1 FROM public.staging_alunos WHERE import_id=p_import_id AND escola_id IS DISTINCT FROM p_escola_id)
 THEN RAISE EXCEPTION 'STAGING_CONFLICT' USING ERRCODE='40001'; END IF;
 RETURN m;
END; $$;
REVOKE ALL ON FUNCTION klasse_private.lock_student_import(uuid,uuid,uuid,boolean) FROM PUBLIC,anon,authenticated;

CREATE FUNCTION klasse_private.backfill_student_structure(p_import_id uuid,p_escola_id uuid,p_revision uuid,p_apply boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE m public.import_migrations%ROWTYPE; r record; c_id uuid; y_id uuid; cl_id uuid; curriculum_id uuid;
 n int; t_count int; created_turmas int:=0; invalid_count int; courses jsonb:='[]'; turmas jsonb:='[]'; blocked jsonb:='[]'; missing_courses text[]:='{}'; reason text;
BEGIN
 m:=klasse_private.lock_student_import(p_import_id,p_escola_id,p_revision,true);
 IF p_apply IS NULL THEN RAISE EXCEPTION 'INVALID_INPUT' USING ERRCODE='22023'; END IF;
 -- Only structural identifiers are returned; no student PII or 1000-row cap.
 SELECT count(*) INTO invalid_count FROM public.staging_alunos s
 WHERE s.import_id=p_import_id AND s.escola_id=p_escola_id AND
 (s.turma_codigo IS NULL OR s.turma_codigo !~ '^[A-Z0-9]{2,8}-(1[0-3]|[1-9])-(M|T|N)-[A-Z0-9]{1,3}$' OR s.ano_letivo IS NULL);
 FOR r IN SELECT DISTINCT s.ano_letivo AS ano,s.turma_codigo AS code,split_part(s.turma_codigo,'-',1) AS course
 FROM public.staging_alunos s WHERE s.import_id=p_import_id AND s.escola_id=p_escola_id
 AND s.turma_codigo ~ '^[A-Z0-9]{2,8}-(1[0-3]|[1-9])-(M|T|N)-[A-Z0-9]{1,3}$' AND s.ano_letivo IS NOT NULL ORDER BY 1,2
 LOOP
  reason:=NULL; c_id:=NULL; cl_id:=NULL; curriculum_id:=NULL;
  SELECT count(*),(array_agg(a.id))[1] INTO n,y_id FROM public.anos_letivos a WHERE a.escola_id=p_escola_id AND a.ano=r.ano AND a.ativo;
  IF n<>1 THEN RAISE EXCEPTION 'ACADEMIC_YEAR_AMBIGUOUS' USING ERRCODE='23514'; END IF;
  SELECT count(*),(array_agg(c.id))[1] INTO n,c_id FROM public.cursos c WHERE c.escola_id=p_escola_id AND (c.course_code=r.course OR c.codigo=r.course);
  IF n>1 THEN RAISE EXCEPTION 'COURSE_AMBIGUOUS' USING ERRCODE='23514'; END IF;
  IF n=0 THEN
   IF NOT r.course=ANY(missing_courses) THEN
    courses:=courses||jsonb_build_array(jsonb_build_object('codigo',r.course,'nome','Curso por configurar: '||r.course));
    missing_courses:=array_append(missing_courses,r.course);
   END IF;
   reason:='COURSE_NOT_CONFIGURED';
  ELSIF NOT EXISTS(SELECT 1 FROM public.cursos c WHERE c.id=c_id AND c.status_aprovacao='aprovado') THEN
   reason:='COURSE_NOT_APPROVED';
  ELSE
   SELECT count(*),(array_agg(c.id))[1] INTO n,cl_id FROM public.classes c WHERE c.escola_id=p_escola_id AND c.curso_id=c_id AND c.numero=split_part(r.code,'-',2)::int;
   IF n<>1 THEN reason:='CLASS_NOT_CONFIGURED';
   ELSE
    SELECT cc.id INTO curriculum_id FROM public.curso_curriculos cc WHERE cc.escola_id=p_escola_id AND cc.curso_id=c_id AND cc.ano_letivo_id=y_id AND cc.status='published'
    AND cc.classe_id=cl_id ORDER BY cc.created_at DESC LIMIT 1;
    IF curriculum_id IS NULL OR NOT EXISTS(SELECT 1 FROM public.curso_matriz cm WHERE cm.escola_id=p_escola_id AND cm.curso_curriculo_id=curriculum_id AND cm.classe_id=cl_id AND cm.ativo IS TRUE)
    THEN reason:='CURRICULUM_NOT_PUBLISHED'; END IF;
   END IF;
  END IF;
  SELECT count(*) INTO t_count FROM public.turmas t WHERE t.escola_id=p_escola_id AND t.ano_letivo=r.ano AND (t.turma_codigo=r.code OR t.turma_code=r.code);
  IF t_count>1 THEN RAISE EXCEPTION 'TURMA_CONFLICT' USING ERRCODE='23514'; END IF;
  IF t_count=1 AND NOT EXISTS(SELECT 1 FROM public.turmas t WHERE t.escola_id=p_escola_id AND t.ano_letivo=r.ano AND t.turma_codigo=r.code
   AND t.curso_id=c_id AND t.classe_id=cl_id AND t.ano_letivo_id=y_id AND t.session_id=y_id AND t.classe_num=split_part(r.code,'-',2)::int AND t.turno=split_part(r.code,'-',3) AND t.letra=split_part(r.code,'-',4))
  THEN reason:='TURMA_CONTEXT_REVIEW_REQUIRED'; END IF;
  IF t_count=0 AND reason IS NULL AND EXISTS(SELECT 1 FROM public.curso_matriz cm
    WHERE cm.escola_id=p_escola_id AND cm.curso_curriculo_id=curriculum_id
      AND cm.classe_id=cl_id AND cm.ativo IS TRUE AND cm.grupo_opcao_turma IS NOT NULL)
  THEN reason:='CURRICULAR_COHORT_CHOICE_REQUIRED'; END IF;
  IF t_count=1 AND NOT EXISTS(SELECT 1 FROM public.turmas t WHERE t.escola_id=p_escola_id AND t.ano_letivo=r.ano
    AND t.turma_codigo=r.code AND t.status_validacao='ativo' AND t.status_fecho='ABERTO')
  THEN reason:='TURMA_CONTEXT_REVIEW_REQUIRED'; END IF;
  IF reason IS NOT NULL THEN
   blocked:=blocked||jsonb_build_array(jsonb_build_object('turma_codigo',r.code,'ano_letivo',r.ano,'reason',reason));
   CONTINUE;
  END IF;
  IF t_count=0 THEN
   turmas:=turmas||jsonb_build_array(jsonb_build_object('nome',r.code,'turma_codigo',r.code,'ano_letivo',r.ano));
   IF p_apply THEN
    INSERT INTO public.turmas(escola_id,nome,ano_letivo,ano_letivo_id,session_id,turno,curso_id,classe_id,turma_codigo,turma_code,classe_num,letra,status_validacao,import_id,capacidade_maxima)
    VALUES(p_escola_id,r.code,r.ano,y_id,y_id,split_part(r.code,'-',3),c_id,cl_id,r.code,r.code,split_part(r.code,'-',2)::int,split_part(r.code,'-',4),'ativo',p_import_id,70)
    ON CONFLICT DO NOTHING;
    IF FOUND THEN created_turmas:=created_turmas+1;
    ELSE
     IF NOT EXISTS(SELECT 1 FROM public.turmas t WHERE t.escola_id=p_escola_id AND t.ano_letivo=r.ano AND t.turma_codigo=r.code AND t.curso_id=c_id AND t.classe_id=cl_id AND t.ano_letivo_id=y_id AND t.session_id=y_id AND t.status_validacao='ativo' AND t.status_fecho='ABERTO')
     THEN RAISE EXCEPTION 'TURMA_CONFLICT' USING ERRCODE='40001'; END IF;
    END IF;
   END IF;
  END IF;
 END LOOP;
 RETURN jsonb_build_object('ok',true,'preview',jsonb_build_object('cursos',courses,'turmas',turmas,'blocked',blocked,'ignored_count',invalid_count),
 'created',jsonb_build_object('cursos',0,'turmas',created_turmas,'ignored_rows',invalid_count));
END; $$;
REVOKE ALL ON FUNCTION klasse_private.backfill_student_structure(uuid,uuid,uuid,boolean) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION klasse_private.backfill_student_structure(uuid,uuid,uuid,boolean) TO authenticated;
CREATE FUNCTION public.backfill_student_structure(p_import_id uuid,p_escola_id uuid,p_revision uuid,p_apply boolean)
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$ SELECT klasse_private.backfill_student_structure(p_import_id,p_escola_id,p_revision,p_apply) $$;
REVOKE ALL ON FUNCTION public.backfill_student_structure(uuid,uuid,uuid,boolean) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.backfill_student_structure(uuid,uuid,uuid,boolean) TO authenticated;

-- Exact turma code and year; never infer section from the display name, or
-- identify a student via a shared phone/email. Use canonical enrollment RPC.
CREATE FUNCTION klasse_private.enroll_student_staging(p_import_id uuid,p_escola_id uuid,p_turma_id uuid,p_expected_code text,p_expected_year integer)
RETURNS TABLE(success_count integer,error_count integer,errors jsonb) LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE m public.import_migrations%ROWTYPE; t public.turmas%ROWTYPE; r record; a_id uuid; existing_id uuid; existing_status text; existing_turma uuid; existing_active boolean; n int; successes int:=0; failures int:=0; issues jsonb:='[]'; resolved uuid[]:='{}'; enrolled jsonb;
BEGIN
 m:=klasse_private.lock_student_import(p_import_id,p_escola_id,NULL,false);
 PERFORM internal.archived_identity_fence(p_escola_id);
 SELECT * INTO t FROM public.turmas WHERE id=p_turma_id AND escola_id=p_escola_id FOR UPDATE;
 IF NOT FOUND OR t.turma_codigo IS NULL OR t.turma_codigo !~ '^[A-Z0-9]{2,8}-(1[0-3]|[1-9])-(M|T|N)-[A-Z0-9]{1,3}$' OR t.ano_letivo IS NULL OR t.session_id IS NULL
 OR (p_expected_code IS NOT NULL AND t.turma_codigo IS DISTINCT FROM p_expected_code)
 OR (p_expected_year IS NOT NULL AND t.ano_letivo IS DISTINCT FROM p_expected_year)
 OR t.status_validacao IS DISTINCT FROM 'ativo' OR lower(t.status_fecho) NOT IN ('aberto','open')
 THEN RAISE EXCEPTION 'TURMA_CONTEXT_MISMATCH' USING ERRCODE='23514'; END IF;
 FOR r IN SELECT * FROM public.staging_alunos s WHERE s.import_id=p_import_id AND s.escola_id=p_escola_id AND s.ano_letivo=t.ano_letivo AND s.turma_codigo=t.turma_codigo ORDER BY s.id
 LOOP
  BEGIN
   a_id:=NULL;
   -- Legacy student number can identify a unique same-tenant student from
   -- the import, but the canonical resolver must still verify name/DOB/BI.
   IF nullif(btrim(r.numero_processo),'') IS NOT NULL THEN
    SELECT count(*),(array_agg(a.id))[1] INTO n,a_id FROM public.alunos a WHERE a.escola_id=p_escola_id AND a.deleted_at IS NULL
    AND a.numero_processo_legado=btrim(r.numero_processo);
    IF n>1 THEN RAISE EXCEPTION 'STUDENT_IDENTITY_CONFLICT' USING ERRCODE='P0001'; END IF;
    IF a_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.alunos a WHERE a.id=a_id AND a.data_nascimento=r.data_nascimento) THEN RAISE EXCEPTION 'STUDENT_IDENTITY_CONFLICT' USING ERRCODE='P0001'; END IF;
   END IF;
   a_id:=internal.resolve_student_identity(p_escola_id,r.nome,r.data_nascimento,coalesce(nullif(btrim(r.bi_numero),''),nullif(btrim(r.bi),'')),NULL,a_id);
   IF a_id IS NULL OR a_id=ANY(resolved) THEN RAISE EXCEPTION 'STUDENT_IDENTITY_CONFLICT' USING ERRCODE='P0001'; END IF;
   resolved:=array_append(resolved,a_id);
   SELECT mm.id,mm.status,mm.turma_id,mm.ativo INTO existing_id,existing_status,existing_turma,existing_active FROM public.matriculas mm WHERE mm.escola_id=p_escola_id AND mm.aluno_id=a_id AND mm.ano_letivo=t.ano_letivo FOR UPDATE;
   IF FOUND THEN
    IF existing_turma IS DISTINCT FROM t.id OR existing_status IS DISTINCT FROM 'ativo' OR NOT existing_active
    THEN RAISE EXCEPTION 'ENROLLMENT_EXISTING_REVIEW_REQUIRED' USING ERRCODE='23514'; END IF;
   END IF;
   enrolled:=public.matricula_criar_confirmar_por_turma_v1(p_escola_id,a_id,t.id,t.session_id,t.classe_id,t.curso_id);
   IF enrolled->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'ENROLLMENT_FAILED' USING ERRCODE='23514'; END IF;
   IF enrolled->>'idempotent'='false' THEN
    UPDATE public.matriculas SET import_id=p_import_id WHERE id=(enrolled->'matricula'->>'id')::uuid AND escola_id=p_escola_id AND import_id IS NULL;
   END IF;
   successes:=successes+1;
  EXCEPTION WHEN OTHERS THEN
   IF SQLSTATE IN ('40001','40P01','42501') THEN RAISE; END IF;
   failures:=failures+1;
   issues:=issues||jsonb_build_array(jsonb_build_object('staging_id',r.id,'row_number',r.row_number,'erro',CASE WHEN SQLERRM='STUDENT_IDENTITY_CONFLICT' THEN 'STUDENT_IDENTITY_CONFLICT' WHEN SQLERRM='ENROLLMENT_EXISTING_REVIEW_REQUIRED' THEN 'ENROLLMENT_EXISTING_REVIEW_REQUIRED' ELSE 'ENROLLMENT_REVIEW_REQUIRED' END));
  END;
 END LOOP;
 IF successes+failures=0 THEN RAISE EXCEPTION 'NO_MATCHING_STAGING_ROWS' USING ERRCODE='23514'; END IF;
 RETURN QUERY SELECT successes,failures,issues;
END; $$;
REVOKE ALL ON FUNCTION klasse_private.enroll_student_staging(uuid,uuid,uuid,text,integer) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION klasse_private.enroll_student_staging(uuid,uuid,uuid,text,integer) TO authenticated;
-- Maintain HTTP/RPC contracts while replacing unsafe legacy implementation.
CREATE OR REPLACE FUNCTION public.matricular_em_massa(p_import_id uuid,p_escola_id uuid,p_curso_codigo text,p_classe_numero integer,p_turno_codigo text,p_turma_letra text,p_ano_letivo integer,p_turma_id uuid)
RETURNS TABLE(success_count integer,error_count integer,errors jsonb) LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$
 SELECT * FROM klasse_private.enroll_student_staging(p_import_id,p_escola_id,p_turma_id,
 upper(p_curso_codigo)||'-'||p_classe_numero::text||'-'||upper(p_turno_codigo)||'-'||upper(p_turma_letra),p_ano_letivo)
$$;
CREATE OR REPLACE FUNCTION public.matricular_em_massa_por_turma(p_import_id uuid,p_escola_id uuid,p_turma_id uuid)
RETURNS TABLE(success_count integer,error_count integer,errors jsonb) LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$
 SELECT * FROM klasse_private.enroll_student_staging(p_import_id,p_escola_id,p_turma_id,NULL,NULL)
$$;
REVOKE ALL ON FUNCTION public.matricular_em_massa(uuid,uuid,text,integer,text,text,integer,uuid),public.matricular_em_massa_por_turma(uuid,uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.matricular_em_massa(uuid,uuid,text,integer,text,text,integer,uuid),public.matricular_em_massa_por_turma(uuid,uuid,uuid) TO authenticated;


-- Deleting a source must be atomic and must never remove a processed source.
CREATE FUNCTION klasse_private.discard_student_import(p_import_id uuid,p_escola_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE m public.import_migrations%ROWTYPE;
BEGIN
 IF auth.uid() IS NULL OR NOT coalesce(public.user_has_role_in_school(p_escola_id,ARRAY['secretaria','secretaria_financeiro','admin_financeiro','admin','admin_escola','staff_admin']::text[]),false)
 THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE='42501'; END IF;
 SELECT * INTO m FROM public.import_migrations WHERE id=p_import_id AND escola_id=p_escola_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE='42501'; END IF;
 IF m.crm_source_upload_id IS NOT NULL OR m.status NOT IN ('uploaded','validado') OR m.processed_at IS NOT NULL
 OR EXISTS(SELECT 1 FROM public.alunos WHERE escola_id=p_escola_id AND import_id=p_import_id)
 OR EXISTS(SELECT 1 FROM public.matriculas WHERE escola_id=p_escola_id AND import_id=p_import_id)
 OR EXISTS(SELECT 1 FROM public.cursos WHERE escola_id=p_escola_id AND import_id=p_import_id)
 OR EXISTS(SELECT 1 FROM public.turmas WHERE escola_id=p_escola_id AND import_id=p_import_id)
 THEN RAISE EXCEPTION 'STAGING_CONFLICT' USING ERRCODE='40001'; END IF;
 DELETE FROM public.import_errors WHERE import_id=p_import_id;
 DELETE FROM public.staging_alunos WHERE import_id=p_import_id AND escola_id=p_escola_id;
 DELETE FROM public.import_migrations WHERE id=p_import_id AND escola_id=p_escola_id;
 RETURN jsonb_build_object('ok',true);
END; $$;
REVOKE ALL ON FUNCTION klasse_private.discard_student_import(uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION klasse_private.discard_student_import(uuid,uuid) TO authenticated;
CREATE FUNCTION public.discard_student_import(p_import_id uuid,p_escola_id uuid)
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$ SELECT klasse_private.discard_student_import(p_import_id,p_escola_id) $$;
REVOKE ALL ON FUNCTION public.discard_student_import(uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.discard_student_import(uuid,uuid) TO authenticated;
-- Table grants and RLS: clients cannot change state or fabricate error rows.
REVOKE INSERT,UPDATE,DELETE,TRUNCATE ON public.import_errors FROM PUBLIC,anon,authenticated;
REVOKE DELETE,TRUNCATE ON public.import_migrations FROM PUBLIC,anon,authenticated;
REVOKE TRUNCATE ON public.staging_alunos FROM PUBLIC,anon,authenticated;
DROP POLICY IF EXISTS import_migrations_staff_write ON public.import_migrations;
CREATE POLICY import_migrations_staff_write ON public.import_migrations FOR INSERT TO authenticated WITH CHECK (
 auth.uid() IS NOT NULL AND created_by=auth.uid() AND status='uploaded' AND crm_source_upload_id IS NULL
 AND staging_revision IS NULL AND processed_at IS NULL AND coalesce(total_rows,0)=0 AND coalesce(imported_rows,0)=0 AND coalesce(error_rows,0)=0
 AND coalesce(public.user_has_role_in_school(escola_id,ARRAY['secretaria','secretaria_financeiro','admin_financeiro','admin','admin_escola','staff_admin']::text[]),false)
);

COMMIT;
