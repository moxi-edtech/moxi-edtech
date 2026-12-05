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
 SELECT p_import_id,p_escola_id,x.row_number,x.nome,x.data_nascimento,x.telefone,x.bi,x.bi_numero,x.nif,x.email,x.encarregado_nome,x.encarregado_telefone,x.encarregado_email,x.sexo,x.numero_processo,x.curso_codigo,x.classe_numero,x.turno_codigo,x.turma_letra,x.turma_codigo,p_ano_letivo,x.numero_matricula,x.raw_data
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
COMMIT;
