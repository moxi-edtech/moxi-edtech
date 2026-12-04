BEGIN;
UPDATE storage.buckets SET public=false, allowed_mime_types=ARRAY['application/pdf','image/jpeg','image/png','image/webp','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','application/vnd.ms-excel','text/csv','application/msword','application/vnd.openxmlformats-officedocument.wordprocessingml.document'] WHERE id='onboarding';
DROP POLICY IF EXISTS "Permitir upload publico de documentos de onboarding" ON storage.objects;
DROP POLICY IF EXISTS "Permitir leitura de documentos de onboarding para todos" ON storage.objects;
CREATE POLICY crm_onboarding_storage_anon_scope ON storage.objects AS RESTRICTIVE FOR ALL TO anon USING (bucket_id <> 'onboarding') WITH CHECK (bucket_id <> 'onboarding');
CREATE POLICY crm_onboarding_storage_user_scope ON storage.objects AS RESTRICTIVE FOR ALL TO authenticated USING (bucket_id <> 'onboarding' OR (SELECT klasse_private.crm_admin())) WITH CHECK (bucket_id <> 'onboarding' OR (SELECT klasse_private.crm_admin()));
CREATE POLICY crm_onboarding_storage_admin_read ON storage.objects FOR SELECT TO authenticated USING (bucket_id='onboarding' AND (SELECT klasse_private.crm_admin()));
DO $$ BEGIN
 IF to_regprocedure('public.create_onboarding_upload_by_token(text,text,text,text)') IS NOT NULL THEN
   REVOKE ALL ON FUNCTION public.create_onboarding_upload_by_token(text,text,text,text) FROM PUBLIC,anon,authenticated;
 END IF;
END $$;
REVOKE ALL ON FUNCTION public.create_onboarding_upload_by_token(text,text,text,text,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.create_onboarding_upload_by_token(text,text,text,text,uuid) TO service_role;
ALTER TABLE public.onboarding_uploads ADD COLUMN intake_category text CHECK (intake_category IN ('alunos','bolseiros','pagamentos','horarios','estrutura','outros')), ADD COLUMN original_name text CHECK (length(original_name) <= 240);
-- Recheck the capability and request status under lock when registering a stored object.
CREATE FUNCTION public.crm_register_school_upload(p_token text,p_step_code text,p_file_path text,p_category text,p_original_name text)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE v_request public.onboarding_requests%ROWTYPE; v_result jsonb; v_id uuid;
BEGIN
  IF p_category IS NULL OR p_category NOT IN ('alunos','bolseiros','pagamentos','horarios','estrutura','outros') OR p_original_name IS NULL OR length(p_original_name) NOT BETWEEN 1 AND 240 THEN
    RAISE EXCEPTION 'invalid document' USING ERRCODE='22023';
  END IF;
  SELECT * INTO v_request FROM public.onboarding_requests WHERE tracking_token=upper(btrim(p_token)) FOR UPDATE;
  IF v_request.id IS NULL OR v_request.status NOT IN ('pendente','em_configuracao') THEN RAISE EXCEPTION 'invalid request' USING ERRCODE='42501'; END IF;
  IF p_step_code NOT IN ('planilhas','docs_legais') OR p_file_path NOT LIKE v_request.id::text || '/' || p_step_code || '/%' THEN RAISE EXCEPTION 'invalid path' USING ERRCODE='42501'; END IF;
  PERFORM 1 FROM public.onboarding_steps WHERE onboarding_id=v_request.id AND step_code=p_step_code AND owner_type='escola' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'invalid step' USING ERRCODE='42501'; END IF;
  v_result := public.create_onboarding_upload_by_token(p_token,p_step_code,p_file_path,'escola',NULL);
  IF NOT coalesce((v_result->>'ok')::boolean,false) THEN RETURN v_result; END IF;
  v_id := (v_result->'upload'->>'id')::uuid;
  UPDATE public.onboarding_uploads SET intake_category=p_category,original_name=p_original_name WHERE id=v_id AND onboarding_id=v_request.id;
  IF NOT FOUND THEN RAISE EXCEPTION 'invalid upload'; END IF;
  RETURN jsonb_build_object('ok',true,'upload',jsonb_build_object('id',v_id));
END; $$;
REVOKE ALL ON FUNCTION public.crm_register_school_upload(text,text,text,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.crm_register_school_upload(text,text,text,text,text) TO service_role;
COMMIT;
