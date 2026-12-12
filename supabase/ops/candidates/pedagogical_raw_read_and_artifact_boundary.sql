-- Proposed forward-only boundary. Do not install before consumer and HTTP validation.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';
DO $preflight$
DECLARE rel text;
BEGIN
 IF to_regprocedure('klasse_private.pedagogical_academic_job_read(uuid,uuid)') IS NULL
 OR to_regprocedure('public.klasse_pedagogical_grade_read_v1(uuid,text,jsonb)') IS NULL
 OR to_regprocedure('public.klasse_pedagogical_teacher_turns_v1(uuid,uuid,uuid[])') IS NULL
 OR to_regprocedure('public.klasse_pedagogical_job_metadata_v1(uuid,uuid,integer)') IS NOT NULL
 OR EXISTS(SELECT 1 FROM storage.buckets WHERE id IN ('pautas_zip','pautas_oficiais_fechadas') AND public)
 THEN RAISE EXCEPTION 'PEDAGOGICAL_RAW_READ_BASELINE_CHANGED'; END IF;
 FOREACH rel IN ARRAY ARRAY['public.alunos','public.matriculas','public.teachers','public.profiles','public.pautas_lote_jobs','public.pautas_lote_itens','storage.objects'] LOOP
  IF NOT EXISTS(SELECT 1 FROM pg_class WHERE oid=to_regclass(rel) AND relrowsecurity)
  THEN RAISE EXCEPTION 'PEDAGOGICAL_RAW_READ_REQUIRES_RLS: %',rel; END IF;
 END LOOP;
END $preflight$;

-- Metadata only. Reuse the installed school/year/all-items scope predicate.
CREATE FUNCTION public.klasse_pedagogical_job_metadata_v1(p_school uuid,p_job uuid DEFAULT NULL,p_offset integer DEFAULT 0)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $reader$
DECLARE a jsonb; result jsonb; job jsonb; items jsonb; more boolean;
BEGIN
 a:=klasse_private.institutional_membership_authority(p_school);
 IF auth.uid() IS NULL OR p_school IS NULL OR p_school IS DISTINCT FROM public.current_tenant_escola_id()
 OR a->>'user_id' IS DISTINCT FROM auth.uid()::text OR a->>'school_id' IS DISTINCT FROM p_school::text
 OR a->>'membership_role' IS DISTINCT FROM 'diretor_pedagogico'
 OR NOT coalesce(a->'capabilities' ? 'documents.academic.read',false)
 THEN RAISE EXCEPTION 'PEDAGOGICAL_JOB_FORBIDDEN' USING ERRCODE='42501'; END IF;
 IF p_offset IS NULL OR p_offset NOT BETWEEN 0 AND 499950 OR (p_job IS NULL AND p_offset<>0)
 THEN RAISE EXCEPTION 'PEDAGOGICAL_JOB_FILTER_INVALID' USING ERRCODE='22023'; END IF;
 IF p_job IS NULL THEN
  SELECT coalesce(jsonb_agg(jsonb_build_object('id',j.id,'tipo',j.tipo,'documento_tipo',j.documento_tipo,
   'ano_letivo_id',j.ano_letivo_id,'periodo_letivo_id',j.periodo_letivo_id,'status',j.status,
   'total_turmas',j.total_turmas,'processed',j.processed,'success_count',j.success_count,
   'failed_count',j.failed_count,'created_at',j.created_at,'download_url',NULL,'itens',coalesce((
    SELECT jsonb_agg(jsonb_build_object('turma_id',i.turma_id,'status',i.status) ORDER BY i.id)
    FROM (SELECT id,turma_id,status FROM public.pautas_lote_itens WHERE job_id=j.id ORDER BY id LIMIT 50) i
   ),'[]'::jsonb)) ORDER BY j.created_at DESC,j.id),'[]'::jsonb) INTO result
   FROM (SELECT * FROM public.pautas_lote_jobs q WHERE q.escola_id=p_school
    AND klasse_private.pedagogical_academic_job_read(p_school,q.id) ORDER BY q.created_at DESC,q.id LIMIT 20) j;
  RETURN jsonb_build_object('items',result);
 END IF;
 SELECT jsonb_build_object('id',j.id,'tipo',j.tipo,'documento_tipo',j.documento_tipo,'ano_letivo_id',j.ano_letivo_id,
 'periodo_letivo_id',j.periodo_letivo_id,'status',j.status,'total_turmas',j.total_turmas,'processed',j.processed,
 'success_count',j.success_count,'failed_count',j.failed_count,'created_at',j.created_at,'updated_at',j.updated_at)
 INTO job FROM public.pautas_lote_jobs j WHERE j.id=p_job AND j.escola_id=p_school
 AND klasse_private.pedagogical_academic_job_read(p_school,j.id);
 IF job IS NULL THEN RETURN NULL; END IF;
 WITH rows AS (SELECT i.id,i.turma_id,i.status,i.retry_count,i.updated_at FROM public.pautas_lote_itens i
 WHERE i.job_id=p_job ORDER BY i.updated_at DESC,i.id LIMIT 51 OFFSET p_offset),
 numbered AS (SELECT *,row_number() OVER(ORDER BY updated_at DESC,id) rn FROM rows)
 SELECT coalesce(jsonb_agg(to_jsonb(n)-'rn' ORDER BY rn) FILTER(WHERE rn<=50),'[]'::jsonb),count(*)>50 INTO items,more FROM numbered n;
 RETURN jsonb_build_object('job',job||jsonb_build_object('itens',items),'page',jsonb_build_object('offset',p_offset,'limit',50,'nextOffset',CASE WHEN more THEN p_offset+50 END));
END $reader$;
REVOKE ALL ON FUNCTION public.klasse_pedagogical_job_metadata_v1(uuid,uuid,integer) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.klasse_pedagogical_job_metadata_v1(uuid,uuid,integer) TO authenticated;

-- RLS is row-level: a projection at the HTTP layer cannot hide columns
-- from the same authenticated principal. Deny direct reads for DP in scope.
DO $fences$
DECLARE rel text;
BEGIN
 FOREACH rel IN ARRAY ARRAY['alunos','matriculas','teachers','pautas_lote_jobs'] LOOP
  EXECUTE format('CREATE POLICY pedagogical_private_raw_read_fence ON public.%I AS RESTRICTIVE FOR SELECT TO authenticated USING (CASE WHEN (SELECT klasse_private.is_pedagogical_principal()) THEN NOT klasse_private.pedagogical_domain_restricted(escola_id) ELSE true END)',rel);
 END LOOP;
END $fences$;
CREATE POLICY pedagogical_private_raw_read_fence ON public.profiles AS RESTRICTIVE FOR SELECT TO authenticated
 USING (user_id=auth.uid() OR CASE WHEN (SELECT klasse_private.is_pedagogical_principal())
 THEN NOT klasse_private.pedagogical_domain_restricted(public.current_tenant_escola_id())
 AND NOT klasse_private.pedagogical_domain_restricted(escola_id) ELSE true END);
CREATE POLICY pedagogical_private_raw_read_fence ON public.pautas_lote_itens AS RESTRICTIVE FOR SELECT TO authenticated
 USING (CASE WHEN (SELECT klasse_private.is_pedagogical_principal()) THEN EXISTS(
 SELECT 1 FROM public.pautas_lote_jobs j WHERE j.id=job_id
 AND NOT klasse_private.pedagogical_domain_restricted(j.escola_id)) ELSE true END);

-- Keep existing storage permissions, immutability, and worker bypass.
-- Deny DP all direct object operations including minting new signed URLs.
CREATE POLICY pedagogical_official_artifact_fence ON storage.objects AS RESTRICTIVE FOR ALL TO authenticated
 USING (CASE WHEN bucket_id IN ('pautas_zip','pautas_oficiais_fechadas') AND (SELECT klasse_private.is_pedagogical_principal())
 THEN CASE WHEN split_part(name,'/',1) ~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
 THEN NOT klasse_private.pedagogical_domain_restricted(split_part(name,'/',1)::uuid) ELSE false END ELSE true END)
 WITH CHECK (CASE WHEN bucket_id IN ('pautas_zip','pautas_oficiais_fechadas') AND (SELECT klasse_private.is_pedagogical_principal())
 THEN CASE WHEN split_part(name,'/',1) ~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
 THEN NOT klasse_private.pedagogical_domain_restricted(split_part(name,'/',1)::uuid) ELSE false END ELSE true END);
NOTIFY pgrst,'reload schema';
COMMIT;
