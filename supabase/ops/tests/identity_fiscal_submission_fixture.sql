CREATE TABLE public.fiscal_documentos(id uuid PRIMARY KEY,empresa_id uuid NOT NULL,status text NOT NULL,created_by uuid);
CREATE TABLE public.fiscal_documentos_eventos(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),empresa_id uuid NOT NULL,documento_id uuid NOT NULL REFERENCES public.fiscal_documentos(id),tipo_evento text NOT NULL,payload jsonb,created_by uuid,
 CONSTRAINT fiscal_documentos_eventos_tipo_evento_check CHECK(tipo_evento IN ('EMITIDO','RECTIFICADO','ANULADO','PDF_GERADO','REIMPRESSO','SAFT_EXPORTADO','SUBMETIDO','CHAVE_ACTIVADA','AGT_VALIDADO','AGT_REJEITADO')));
CREATE FUNCTION public.user_has_role_in_empresa(uuid,text[]) RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT $1=nullif(current_setting('fixture.company',true),'')::uuid AND auth.uid() IS NOT NULL AND current_setting('fixture.operator',true)='yes'
$$;
ALTER TABLE public.fiscal_documentos ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fiscal_documentos_eventos ENABLE ROW LEVEL SECURITY;
CREATE POLICY fiscal_fixture_docs ON public.fiscal_documentos TO authenticated USING(empresa_id=nullif(current_setting('fixture.company',true),'')::uuid) WITH CHECK(empresa_id=nullif(current_setting('fixture.company',true),'')::uuid);
CREATE POLICY fiscal_fixture_events ON public.fiscal_documentos_eventos TO authenticated USING(empresa_id=nullif(current_setting('fixture.company',true),'')::uuid) WITH CHECK(empresa_id=nullif(current_setting('fixture.company',true),'')::uuid);
GRANT SELECT,INSERT,UPDATE,DELETE ON public.fiscal_documentos,public.fiscal_documentos_eventos TO authenticated;
-- Synthetic emission owner seam only; no claim of signing/numbering coverage.
CREATE FUNCTION public.test_fiscal_issue(uuid,uuid,uuid) RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
 INSERT INTO public.fiscal_documentos(id,empresa_id,status,created_by) VALUES($1,$2,'emitido',$3)
$$;
REVOKE ALL ON FUNCTION public.test_fiscal_issue(uuid,uuid,uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.test_fiscal_issue(uuid,uuid,uuid) TO authenticated;

-- Actual installed queue columns used by the guarded decisions.
CREATE TABLE public.fiscal_empresa_users(empresa_id uuid,user_id uuid,role text);
CREATE TABLE public.fiscal_escola_bindings(escola_id uuid,empresa_id uuid,effective_from date,effective_to date,fiscal_enabled boolean);
CREATE TABLE public.fiscal_agt_submissions(id uuid PRIMARY KEY,empresa_id uuid,status text,request_id text,submitted_at timestamptz,attempt_count integer);
CREATE TABLE public.fiscal_agt_submission_documentos(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),empresa_id uuid,submission_id uuid,documento_id uuid,document_no text,validation_status text,error_list jsonb,validated_at timestamptz);
CREATE OR REPLACE FUNCTION public.fiscal_agt_record_document_result(p_submission_id uuid, p_document_no text, p_validation_status text, p_error_list jsonb DEFAULT '[]'::jsonb, p_source text DEFAULT 'obterEstado'::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_claim_role text := coalesce(current_setting('request.jwt.claim.role',true),'');
  v_status text := lower(btrim(coalesce(p_validation_status,'')));
  v_link public.fiscal_agt_submission_documentos%ROWTYPE;
  v_event_type text;
  v_idempotent boolean := false;
BEGIN
  IF v_claim_role <> 'service_role' AND session_user <> 'postgres' THEN
    RAISE EXCEPTION 'AUTH: resultado AGT é exclusivo do backend fiscal';
  END IF;

  IF v_status NOT IN ('valid','invalid') THEN
    RAISE EXCEPTION 'DATA: validation_status deve ser valid ou invalid';
  END IF;

  SELECT *
  INTO v_link
  FROM public.fiscal_agt_submission_documentos sd
  WHERE sd.submission_id=p_submission_id
    AND sd.document_no=p_document_no
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'DATA: documento da submissão AGT não encontrado';
  END IF;

  IF v_link.validation_status = v_status AND v_link.validated_at IS NOT NULL THEN
    v_idempotent := true;
  ELSIF v_link.validation_status <> 'pending' THEN
    RAISE EXCEPTION
      'STATE: resultado AGT já fechado como %, não pode transitar para %',
      v_link.validation_status,v_status;
  ELSE
    UPDATE public.fiscal_agt_submission_documentos
    SET validation_status=v_status,
        error_list=coalesce(p_error_list,'[]'::jsonb),
        validated_at=now()
    WHERE id=v_link.id;
  END IF;

  v_event_type := CASE WHEN v_status='valid' THEN 'AGT_VALIDADO' ELSE 'AGT_REJEITADO' END;

  IF NOT EXISTS (
    SELECT 1
    FROM public.fiscal_documentos_eventos e
    WHERE e.documento_id=v_link.documento_id
      AND e.tipo_evento=v_event_type
      AND e.payload->>'submission_id'=p_submission_id::text
  ) THEN
    INSERT INTO public.fiscal_documentos_eventos(
      empresa_id,documento_id,tipo_evento,payload,created_by
    )
    VALUES (
      v_link.empresa_id,
      v_link.documento_id,
      v_event_type,
      jsonb_build_object(
        'submission_id',p_submission_id,
        'document_no',p_document_no,
        'validation_status',v_status,
        'source',coalesce(nullif(btrim(p_source),''),'unknown'),
        'error_list',coalesce(p_error_list,'[]'::jsonb)
      ),
      NULL
    );
  END IF;

  RETURN jsonb_build_object(
    'ok',true,
    'idempotent',v_idempotent,
    'documento_id',v_link.documento_id,
    'validation_status',v_status
  );
END;
$function$
;

REVOKE ALL ON FUNCTION public.fiscal_agt_record_document_result(uuid,text,text,jsonb,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.fiscal_agt_record_document_result(uuid,text,text,jsonb,text) TO service_role;
