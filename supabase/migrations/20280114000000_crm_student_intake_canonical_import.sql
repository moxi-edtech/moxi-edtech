BEGIN;
-- Link the received file to the existing import ledger. No parallel student registry.
ALTER TABLE public.import_migrations ADD COLUMN crm_source_upload_id uuid REFERENCES public.onboarding_uploads(id) ON DELETE RESTRICT;
CREATE UNIQUE INDEX import_migrations_crm_source_upload_uidx ON public.import_migrations(crm_source_upload_id) WHERE crm_source_upload_id IS NOT NULL;
CREATE FUNCTION klasse_private.crm_import_student_registrations(p_upload_id uuid,p_hash text,p_mapping jsonb,p_rows jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_source public.onboarding_uploads%ROWTYPE; v_request public.onboarding_requests%ROWTYPE; v_id uuid; v_existing public.import_migrations%ROWTYPE; v_count int; v_year int; v_max int; v_plan text; v_result record;
BEGIN
 IF auth.uid() IS NULL OR NOT klasse_private.crm_admin() THEN RAISE EXCEPTION 'forbidden' USING ERRCODE='42501'; END IF;
 SELECT * INTO v_source FROM public.onboarding_uploads WHERE id=p_upload_id FOR UPDATE;
 IF NOT FOUND OR v_source.intake_category IS DISTINCT FROM 'alunos' OR v_source.status IS DISTINCT FROM 'aprovado' THEN RAISE EXCEPTION 'approve source first' USING ERRCODE='23514'; END IF;
 SELECT * INTO v_request FROM public.onboarding_requests WHERE id=v_source.onboarding_id FOR UPDATE;
 IF NOT FOUND OR v_request.escola_id IS NULL OR v_request.status='cancelado' OR coalesce(v_request.ano_letivo,'') !~ '^20[0-9]{2}$' THEN RAISE EXCEPTION 'invalid school/year' USING ERRCODE='23514'; END IF;
 v_year:=v_request.ano_letivo::int;
 IF p_hash IS NULL OR p_hash !~ '^[a-f0-9]{64}$' OR jsonb_typeof(p_mapping) IS DISTINCT FROM 'object' OR p_mapping->>'ano_letivo' IS DISTINCT FROM v_year::text OR jsonb_typeof(p_rows) IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'invalid input' USING ERRCODE='22023'; END IF;
 v_count:=jsonb_array_length(p_rows);
 IF v_count NOT BETWEEN 1 AND 1000 THEN RAISE EXCEPTION 'invalid batch size' USING ERRCODE='22023'; END IF;
 SELECT * INTO v_existing FROM public.import_migrations WHERE crm_source_upload_id=p_upload_id;
 IF FOUND THEN
   IF v_existing.escola_id IS DISTINCT FROM v_request.escola_id OR v_existing.file_hash IS DISTINCT FROM p_hash OR v_existing.column_map IS DISTINCT FROM p_mapping OR v_existing.status IS DISTINCT FROM 'imported' THEN RAISE EXCEPTION 'source already processed differently' USING ERRCODE='40001'; END IF;
   RETURN jsonb_build_object('ok',true,'importId',v_existing.id,'imported',v_existing.imported_rows,'alreadyImported',true);
 END IF;
 IF NOT EXISTS(SELECT 1 FROM public.anos_letivos WHERE escola_id=v_request.escola_id AND ano=v_year) THEN RAISE EXCEPTION 'academic year missing' USING ERRCODE='23514'; END IF;
 -- Serialize with canonical identity writers; never bypass the school's plan limit.
 PERFORM internal.archived_identity_fence(v_request.escola_id);
 SELECT plano_atual::text INTO v_plan FROM public.escolas WHERE id=v_request.escola_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'school missing' USING ERRCODE='23514'; END IF;
 SELECT max_alunos INTO v_max FROM public.app_plan_limits WHERE plan::text=v_plan;
 IF NOT FOUND THEN RAISE EXCEPTION 'school plan not confirmed' USING ERRCODE='23514'; END IF;
 IF v_max IS NOT NULL AND (SELECT count(*) FROM public.alunos WHERE escola_id=v_request.escola_id AND deleted_at IS NULL)+v_count>v_max THEN RAISE EXCEPTION 'plan limit; review existing students first' USING ERRCODE='23514'; END IF;
 IF EXISTS(SELECT 1 FROM jsonb_to_recordset(p_rows) AS x(nome text,data_nascimento date,sexo text,numero_processo text,bi_numero text,turma_codigo text,row_number int)
 WHERE length(btrim(coalesce(x.nome,''))) NOT BETWEEN 1 AND 255 OR x.data_nascimento IS NULL OR x.data_nascimento>=CURRENT_DATE OR x.sexo IS NULL OR x.sexo NOT IN ('M','F') OR (nullif(btrim(x.numero_processo),'') IS NULL AND nullif(btrim(x.bi_numero),'') IS NULL) OR x.row_number IS NULL OR x.row_number<2 OR nullif(btrim(x.turma_codigo),'') IS NULL) THEN RAISE EXCEPTION 'incomplete registration' USING ERRCODE='23514'; END IF;
 IF EXISTS(SELECT 1 FROM jsonb_to_recordset(p_rows) AS x(numero_processo text,bi_numero text) WHERE nullif(btrim(x.numero_processo),'') IS NOT NULL GROUP BY btrim(x.numero_processo) HAVING count(*)>1) OR EXISTS(SELECT 1 FROM jsonb_to_recordset(p_rows) AS x(bi_numero text) WHERE nullif(btrim(x.bi_numero),'') IS NOT NULL GROUP BY upper(regexp_replace(x.bi_numero,'\s','','g')) HAVING count(*)>1) THEN RAISE EXCEPTION 'duplicate source identifier' USING ERRCODE='23514'; END IF;
 INSERT INTO public.import_migrations(escola_id,created_by,file_name,file_hash,status,total_rows,column_map,crm_source_upload_id)
 VALUES(v_request.escola_id,auth.uid(),coalesce(v_source.original_name,'Lista de alunos'),p_hash,'validado',v_count,p_mapping,p_upload_id) RETURNING id INTO v_id;
 INSERT INTO public.staging_alunos(import_id,escola_id,nome,data_nascimento,sexo,numero_processo,bi_numero,nif,telefone,email,encarregado_nome,encarregado_telefone,encarregado_email,turma_codigo,curso_codigo,classe_numero,turno_codigo,turma_letra,ano_letivo,row_number,raw_data)
 SELECT v_id,v_request.escola_id,btrim(x.nome),x.data_nascimento,x.sexo,nullif(btrim(x.numero_processo),''),nullif(btrim(x.bi_numero),''),x.nif,x.telefone,x.email,x.encarregado_nome,x.encarregado_telefone,x.encarregado_email,x.turma_codigo,x.curso_codigo,x.classe_numero,x.turno_codigo,x.turma_letra,v_year,x.row_number,x.raw_data
 FROM jsonb_to_recordset(p_rows) AS x(nome text,data_nascimento date,sexo text,numero_processo text,bi_numero text,nif text,telefone text,email text,encarregado_nome text,encarregado_telefone text,encarregado_email text,turma_codigo text,curso_codigo text,classe_numero int,turno_codigo text,turma_letra text,row_number int,raw_data jsonb);
 -- Cadastro only: never generate enrolments or billing before scholarships are reconciled.
 SELECT * INTO STRICT v_result FROM public.importar_alunos_v4(v_id,v_request.escola_id,'onboarding',NULL::date);
 IF v_result.ok IS DISTINCT FROM true OR v_result.errors IS DISTINCT FROM 0 OR v_result.imported IS DISTINCT FROM v_count OR v_result.turmas_created IS DISTINCT FROM 0 OR v_result.matriculas_pendentes IS DISTINCT FROM 0 THEN RAISE EXCEPTION 'canonical import rejected batch' USING ERRCODE='23514'; END IF;
 UPDATE public.import_migrations SET status='imported',imported_rows=v_result.imported,error_rows=0,processed_at=now() WHERE id=v_id;
 RETURN jsonb_build_object('ok',true,'importId',v_id,'imported',v_result.imported,'alreadyImported',false);
END; $$;
REVOKE ALL ON FUNCTION klasse_private.crm_import_student_registrations(uuid,text,jsonb,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION klasse_private.crm_import_student_registrations(uuid,text,jsonb,jsonb) TO authenticated;
CREATE FUNCTION public.crm_import_student_registrations(p_upload_id uuid,p_hash text,p_mapping jsonb,p_rows jsonb) RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$ SELECT klasse_private.crm_import_student_registrations(p_upload_id,p_hash,p_mapping,p_rows) $$;
REVOKE ALL ON FUNCTION public.crm_import_student_registrations(uuid,text,jsonb,jsonb) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.crm_import_student_registrations(uuid,text,jsonb,jsonb) TO authenticated;
COMMIT;
