-- Disposable PG17; real entry/writer bodies with reduced PDF/curriculum dependencies.
CREATE OR REPLACE FUNCTION auth.role() RETURNS text LANGUAGE sql STABLE AS $$ SELECT current_setting('role',true) $$;
CREATE TABLE public.pautas_lote_jobs(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),escola_id uuid NOT NULL REFERENCES public.escolas(id),created_by uuid,
 tipo text NOT NULL,periodo_letivo_id uuid,status text NOT NULL DEFAULT 'PROCESSING',
 total_turmas integer NOT NULL DEFAULT 0,processed integer NOT NULL DEFAULT 0,success_count integer NOT NULL DEFAULT 0,failed_count integer NOT NULL DEFAULT 0,
 zip_path text,error_message text,created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now(),
 documento_tipo text NOT NULL DEFAULT 'pauta_trimestral',idempotency_key text,manifest_path text,zip_checksum_sha256 text,signed_url_expires_at timestamptz,cancel_requested_at timestamptz,updated_by uuid,ano_letivo_id uuid,
 UNIQUE(escola_id,documento_tipo,idempotency_key));
CREATE TABLE public.pautas_lote_itens(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),job_id uuid NOT NULL REFERENCES public.pautas_lote_jobs(id),turma_id uuid NOT NULL REFERENCES public.turmas(id),status text NOT NULL DEFAULT 'QUEUED',
 pdf_path text,error_message text,created_at timestamptz DEFAULT now(),updated_at timestamptz DEFAULT now(),checksum_sha256 text,artifact_expires_at timestamptz,retry_count integer DEFAULT 0,
 UNIQUE(job_id,turma_id));
CREATE TABLE public.pautas_oficiais(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),escola_id uuid,turma_id uuid,periodo_letivo_id uuid,tipo text,status text,pdf_path text,hash text,updated_at timestamptz DEFAULT now(),error_message text,generated_at timestamptz,
 UNIQUE(escola_id,turma_id,periodo_letivo_id,tipo));
CREATE TABLE public.balcao_academic_operacoes(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),escola_id uuid,matricula_id uuid,actor_id uuid,chave uuid,acao text,payload jsonb,resultado jsonb);
CREATE SCHEMA storage;
CREATE TABLE storage.objects(id uuid DEFAULT gen_random_uuid(),bucket_id text,name text,metadata jsonb,UNIQUE(bucket_id,name));
CREATE TABLE storage.buckets(id text PRIMARY KEY,public boolean DEFAULT false);
INSERT INTO storage.buckets(id) VALUES('pautas_zip'),('pautas_oficiais_fechadas');
-- Mirrors the existing raw privacy boundary. The proposed SELECT cutover is not installed here.
ALTER TABLE public.pautas_lote_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pautas_lote_itens ENABLE ROW LEVEL SECURITY;
CREATE POLICY fixture_job_legacy ON public.pautas_lote_jobs TO authenticated USING(NOT klasse_private.is_pedagogical_principal()) WITH CHECK(NOT klasse_private.is_pedagogical_principal());
CREATE POLICY fixture_item_legacy ON public.pautas_lote_itens TO authenticated USING(NOT klasse_private.is_pedagogical_principal()) WITH CHECK(NOT klasse_private.is_pedagogical_principal());
GRANT SELECT,INSERT,UPDATE,DELETE ON public.pautas_lote_jobs,public.pautas_lote_itens TO authenticated;
CREATE FUNCTION internal.matricula_curricular_enabled_v1() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT true $$;
CREATE FUNCTION internal.pauta_publication_source_v1(text) RETURNS text LANGUAGE sql STABLE AS $$ SELECT coalesce(current_setting('test.doc_source',true),'source-v1') $$;
CREATE FUNCTION internal.med_year_readiness(uuid,uuid) RETURNS jsonb LANGUAGE sql STABLE AS $$ SELECT '{"ok":true}'::jsonb $$;
CREATE TABLE public.fixture_document_emissions(id uuid DEFAULT gen_random_uuid(),escola_id uuid,aluno_id uuid,year_id uuid,matricula_id uuid,tipo text,actor_id uuid);
CREATE FUNCTION public._documento_final_persistir(uuid,uuid,uuid,uuid,text,uuid,boolean) RETURNS jsonb LANGUAGE plpgsql AS $emit$
DECLARE v_id uuid:=gen_random_uuid();
BEGIN
 INSERT INTO public.fixture_document_emissions(id,escola_id,aluno_id,year_id,matricula_id,tipo,actor_id) VALUES(v_id,$1,$2,$3,$4,$5,$6);
 RETURN jsonb_build_object('docId',v_id);
END $emit$;
REVOKE ALL ON FUNCTION public._documento_final_persistir(uuid,uuid,uuid,uuid,text,uuid,boolean) FROM PUBLIC,anon,authenticated,service_role;
CREATE OR REPLACE FUNCTION internal.pauta_lote_scope_v1(p_job uuid, p_school uuid, p_turma uuid, p_period uuid, p_tipo text, p_actor uuid, p_cleanup boolean DEFAULT false)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE j public.pautas_lote_jobs%ROWTYPE; i public.pautas_lote_itens%ROWTYPE;
BEGIN
 -- Installation is inert until the coordinated cutover. Never use job authority with legacy direct writers enabled.
 IF NOT internal.matricula_curricular_enabled_v1() OR EXISTS (
  SELECT 1 FROM unnest(ARRAY['anon','authenticated','service_role']) AS r(role_name)
  WHERE has_table_privilege(r.role_name,'public.pautas_oficiais','INSERT,UPDATE,DELETE,TRUNCATE')
 ) THEN RAISE EXCEPTION 'DOCUMENT_BATCH_CUTOVER_REQUIRED' USING ERRCODE='55000'; END IF;
 IF p_actor IS NULL OR p_tipo IS NULL OR p_tipo NOT IN('anual','trimestral') THEN RAISE EXCEPTION 'DOCUMENT_BATCH_SCOPE' USING ERRCODE='42501'; END IF;
 SELECT * INTO j FROM public.pautas_lote_jobs WHERE id=p_job AND escola_id=p_school AND tipo=p_tipo AND periodo_letivo_id=p_period FOR UPDATE;
 IF NOT FOUND OR (NOT p_cleanup AND (j.status<>'PROCESSING' OR j.cancel_requested_at IS NOT NULL)) THEN RAISE EXCEPTION 'DOCUMENT_BATCH_SCOPE' USING ERRCODE='42501'; END IF;
 SELECT * INTO i FROM public.pautas_lote_itens WHERE job_id=j.id AND turma_id=p_turma FOR UPDATE;
 IF NOT FOUND OR (NOT p_cleanup AND i.status<>'PROCESSING') THEN RAISE EXCEPTION 'DOCUMENT_BATCH_SCOPE' USING ERRCODE='42501'; END IF;
 -- Actor comes from the signed server event, never job.created_by or client JSON.
 -- Revalidate authorization at every successful operation, not a cached role.
 IF NOT p_cleanup AND NOT EXISTS(SELECT 1 FROM public.escola_users eu
 JOIN auth.users u ON u.id=eu.user_id
 JOIN public.profiles pr ON pr.user_id=u.id AND pr.deleted_at IS NULL
 WHERE eu.escola_id=p_school AND eu.user_id=p_actor AND (u.banned_until IS NULL OR u.banned_until<=now())
 AND eu.papel::text IN('admin','admin_escola','diretor','secretaria','admin_secretaria','secretaria_financeiro'))
 THEN RAISE EXCEPTION 'DOCUMENT_BATCH_ACTOR_REVOKED' USING ERRCODE='42501'; END IF;
 -- Exact year and canonical trimester, including annual closing period.
 PERFORM 1 FROM public.turmas t JOIN public.periodos_letivos p ON p.id=p_period AND p.escola_id=t.escola_id AND p.ano_letivo_id=t.session_id
 JOIN public.anos_letivos y ON y.id=t.session_id AND y.escola_id=t.escola_id
 WHERE t.id=p_turma AND t.escola_id=p_school AND (p_cleanup OR y.ativo)
 AND p.tipo::text='TRIMESTRE' AND p.numero BETWEEN 1 AND 3 AND (p_tipo<>'anual' OR p.numero=3)
 FOR UPDATE OF t NOWAIT FOR SHARE OF p,y NOWAIT;
 IF NOT FOUND THEN RAISE EXCEPTION 'DOCUMENT_BATCH_PERIOD_SCOPE' USING ERRCODE='23514'; END IF;
 RETURN i.id;
END $function$
;
CREATE OR REPLACE FUNCTION public.pauta_lote_curricular_v1(p_job uuid, p_school uuid, p_turma uuid, p_period uuid, p_tipo text, p_actor uuid, p_matriculas uuid[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE item_id uuid; result jsonb; n integer; enabled boolean;
BEGIN
 item_id:=internal.pauta_lote_scope_v1(p_job,p_school,p_turma,p_period,p_tipo,p_actor,false);
 IF p_matriculas IS NULL OR cardinality(p_matriculas)>200 OR array_position(p_matriculas,NULL) IS NOT NULL OR cardinality(p_matriculas)<>(SELECT count(DISTINCT x) FROM unnest(p_matriculas) x)
 THEN RAISE EXCEPTION 'DOCUMENT_BATCH_ROSTER_INVALID' USING ERRCODE='22023'; END IF;
 SELECT count(*) INTO n FROM public.matriculas m JOIN public.turmas t ON t.id=m.turma_id AND t.escola_id=m.escola_id AND t.session_id=m.session_id
 WHERE m.id=ANY(p_matriculas) AND m.escola_id=p_school AND t.id=p_turma AND m.status IN('ativo','ativa','active');
 IF n<>cardinality(p_matriculas) THEN RAISE EXCEPTION 'DOCUMENT_BATCH_ROSTER_SCOPE' USING ERRCODE='42501'; END IF;
 enabled:=internal.matricula_curricular_enabled_v1();
 -- Shared canonical predicate also checks frozen offer identity drift.
 SELECT coalesce(jsonb_object_agg(m.id::text,jsonb_build_object(
 'enabled',enabled,'revision',r.revision,'boletim_ready',r.revision IS NULL OR coalesce((SELECT refreshed_version=dirty_version FROM internal.boletim_refresh_state WHERE singleton),false),
 'items',coalesce((SELECT jsonb_agg(jsonb_build_object('offering_id',f.offering_id,'disciplina_id',f.disciplina_id,'nome',d.nome,'obrigatoria',f.obrigatoria,
 'selected',internal.matricula_curricular_eligible_v1(m.escola_id,m.id,f.offering_id)) ORDER BY d.nome,f.offering_id)
 FROM internal.matricula_curricular_offers_v1(m.escola_id,m.id) f JOIN public.disciplinas_catalogo d ON d.id=f.disciplina_id AND d.escola_id=m.escola_id),'[]'::jsonb)
 )), '{}'::jsonb) INTO result
 FROM public.matriculas m
 CROSS JOIN LATERAL (SELECT (array_agg(DISTINCT o.revision))[1] revision,count(DISTINCT o.revision) versions FROM internal.matricula_curricular_opcoes o WHERE o.matricula_id=m.id) r
 WHERE m.id=ANY(p_matriculas) AND m.escola_id=p_school AND m.turma_id=p_turma AND r.versions<=1;
 IF (SELECT count(*) FROM jsonb_object_keys(result))<>cardinality(p_matriculas) THEN RAISE EXCEPTION 'CURRICULAR_SELECTION_CONFLICT' USING ERRCODE='40001'; END IF;
 RETURN result;
END $function$
;
CREATE OR REPLACE FUNCTION public.pauta_lote_publicacao_v1(p_job uuid, p_school uuid, p_turma uuid, p_period uuid, p_tipo text, p_actor uuid, p_action text, p_token uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE item_id uuid; anchor uuid; p public.pautas_oficiais%ROWTYPE; op public.balcao_academic_operacoes%ROWTYPE; claim jsonb; token uuid; job_payload jsonb;
BEGIN
 IF p_action IS NULL OR p_action NOT IN('reserve','confirm','fail') THEN RAISE EXCEPTION 'DOCUMENT_BATCH_ACTION' USING ERRCODE='22023'; END IF;
 item_id:=internal.pauta_lote_scope_v1(p_job,p_school,p_turma,p_period,p_tipo,p_actor,p_action='fail');
 job_payload:=jsonb_build_object('job_id',p_job,'turma_id',p_turma,'periodo_id',p_period,'tipo',p_tipo);
 SELECT * INTO op FROM public.balcao_academic_operacoes WHERE actor_id=p_actor AND chave=item_id FOR UPDATE;
 IF FOUND AND (op.escola_id<>p_school OR op.acao<>'preparar_publicacao' OR op.payload IS DISTINCT FROM job_payload)
 THEN RAISE EXCEPTION 'DOCUMENT_BATCH_IDEMPOTENCY_CONFLICT' USING ERRCODE='23505'; END IF;
 IF p_action='reserve' THEN
   -- Reuse any immutable published artifact; never reissue it on a retry.
   INSERT INTO public.pautas_oficiais(escola_id,turma_id,periodo_letivo_id,tipo,status,pdf_path,hash)
   VALUES(p_school,p_turma,p_period,p_tipo,'PENDING','',gen_random_uuid()::text)
   ON CONFLICT(escola_id,turma_id,periodo_letivo_id,tipo) DO NOTHING;
 END IF;
 SELECT * INTO p FROM public.pautas_oficiais WHERE escola_id=p_school AND turma_id=p_turma AND periodo_letivo_id=p_period AND tipo=p_tipo FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'DOCUMENT_BATCH_PUBLICATION_MISSING' USING ERRCODE='23514'; END IF;
 IF p_action='reserve' THEN
   IF p.status='SUCCESS' AND length(coalesce(p.pdf_path,''))>0 THEN
     RETURN jsonb_build_object('id',p.id,'status','SUCCESS','pdf_path',p.pdf_path,'reused',true);
   END IF;
   IF p.status='PROCESSING' AND p.updated_at>now()-interval '15 minutes' THEN
     IF EXISTS(SELECT 1 FROM public.balcao_academic_operacoes x WHERE x.chave=item_id AND x.escola_id=p_school AND x.acao='preparar_publicacao'
       AND x.payload=job_payload AND x.resultado->>'token'=p.hash AND x.resultado->>'status'='PROCESSING')
     THEN RAISE EXCEPTION 'DOCUMENT_BATCH_ITEM_IN_PROGRESS' USING ERRCODE='55P03'; END IF;
     RAISE EXCEPTION 'DOCUMENT_BATCH_PUBLICATION_BUSY' USING ERRCODE='55P03';
   END IF;
   SELECT m.id INTO anchor FROM public.matriculas m JOIN public.turmas t ON t.id=m.turma_id AND t.escola_id=m.escola_id AND t.session_id=m.session_id
    WHERE m.escola_id=p_school AND m.turma_id=p_turma AND m.ativo AND m.status IN('ativo','ativa','active') ORDER BY m.id LIMIT 1;
   IF anchor IS NULL THEN RAISE EXCEPTION 'DOCUMENT_BATCH_EMPTY_CLASS' USING ERRCODE='23514'; END IF;
   token:=gen_random_uuid();
   claim:=jsonb_build_object('id',p.id,'status','PROCESSING','token',token,'previous',to_jsonb(p),
      'pdf_path',p_school::text||'/'||p_turma::text||'/'||p_period::text||'/balcao/'||item_id::text||'/'||token::text||'.pdf',
      'period_number',(SELECT numero FROM public.periodos_letivos WHERE id=p_period),
      'source_version',CASE WHEN internal.matricula_curricular_enabled_v1() THEN internal.pauta_publication_source_v1(p_tipo) END);
   UPDATE public.pautas_oficiais SET status='PROCESSING',hash=token::text,updated_at=now(),error_message=NULL WHERE id=p.id;
   IF op.id IS NULL THEN
     INSERT INTO public.balcao_academic_operacoes(escola_id,matricula_id,actor_id,chave,acao,payload,resultado)
     VALUES(p_school,anchor,p_actor,item_id,'preparar_publicacao',job_payload,claim);
   ELSE
     UPDATE public.balcao_academic_operacoes SET resultado=claim,matricula_id=anchor WHERE id=op.id;
   END IF;
   INSERT INTO public.audit_logs(escola_id,actor_id,action,entity,entity_id,portal,details)
    VALUES(p_school,p_actor,'PAUTA_LOTE_VERSION_RESERVED','pautas_oficiais',p.id::text,'secretaria',job_payload||jsonb_build_object('token',token));
   RETURN claim;
 END IF;
 IF op.id IS NULL OR p_token IS NULL OR op.resultado->>'token' IS DISTINCT FROM p_token::text OR op.resultado->>'id' IS DISTINCT FROM p.id::text OR p.hash IS DISTINCT FROM p_token::text THEN
   RAISE EXCEPTION 'DOCUMENT_BATCH_PUBLICATION_CLAIM_INVALID' USING ERRCODE='23514';
 END IF;
 IF p.status='SUCCESS' AND op.resultado->>'status'='SUCCESS' AND p.pdf_path=op.resultado->>'pdf_path' THEN RETURN op.resultado; END IF;
 IF p.status<>'PROCESSING' OR op.resultado->>'status'<>'PROCESSING' THEN RAISE EXCEPTION 'DOCUMENT_BATCH_PUBLICATION_CLAIM_INVALID' USING ERRCODE='23514'; END IF;
 IF p_action='confirm' THEN
   IF internal.matricula_curricular_enabled_v1() AND op.resultado->>'source_version' IS DISTINCT FROM internal.pauta_publication_source_v1(p_tipo) THEN
     RAISE EXCEPTION 'PAUTA_SOURCE_CHANGED' USING ERRCODE='40001';
   END IF;
   IF NOT EXISTS(SELECT 1 FROM storage.objects o WHERE o.bucket_id='pautas_oficiais_fechadas' AND o.name=op.resultado->>'pdf_path'
    AND coalesce((o.metadata->>'size')::bigint,0)>=800 AND o.metadata->>'mimetype'='application/pdf')
   THEN RAISE EXCEPTION 'ACADEMIC_PUBLICATION_FILE_MISSING' USING ERRCODE='23514'; END IF;
 END IF;
 claim:=op.resultado||jsonb_build_object('status',CASE WHEN p_action='confirm' THEN 'SUCCESS' ELSE 'FAILED' END);
 UPDATE public.pautas_oficiais SET status=claim->>'status',updated_at=now(),
  pdf_path=CASE WHEN p_action='confirm' THEN claim->>'pdf_path' ELSE pdf_path END,
  generated_at=CASE WHEN p_action='confirm' THEN now() ELSE generated_at END,
  error_message=CASE WHEN p_action='confirm' THEN NULL ELSE 'Falha de emissão em lote' END
  WHERE id=p.id;
 UPDATE public.balcao_academic_operacoes SET resultado=claim WHERE id=op.id;
 INSERT INTO public.audit_logs(escola_id,actor_id,action,entity,entity_id,portal,details)
  VALUES(p_school,p_actor,'PAUTA_LOTE_'||(claim->>'status'),'pautas_oficiais',p.id::text,'secretaria',job_payload||jsonb_build_object('token',p_token));
 RETURN claim;
END $function$
;
CREATE OR REPLACE FUNCTION public.documento_final_lote_item(p_job_id uuid, p_turma_id uuid, p_matricula_id uuid, p_tipo text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE v_job record; v_m record;
BEGIN
  IF coalesce(nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'role',current_setting('request.jwt.claim.role',true)) IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'AUTH_FORBIDDEN' USING ERRCODE='42501'; END IF;
  IF p_tipo IS NULL OR p_tipo NOT IN ('certificado','boletim_trimestral') THEN RAISE EXCEPTION 'DOCUMENT_TYPE_INVALID' USING ERRCODE='22023'; END IF;
  SELECT j.escola_id,j.created_by INTO v_job FROM public.pautas_lote_jobs j
    JOIN public.pautas_lote_itens i ON i.job_id=j.id AND i.turma_id=p_turma_id
    WHERE j.id=p_job_id AND j.tipo=p_tipo AND j.status='PROCESSING' AND j.cancel_requested_at IS NULL;
  IF v_job.created_by IS NULL OR NOT EXISTS (SELECT 1 FROM public.escola_users u WHERE u.escola_id=v_job.escola_id AND u.user_id=v_job.created_by
    AND u.papel IN ('secretaria','secretaria_financeiro','admin_financeiro','admin_secretaria','admin','admin_escola','staff_admin','diretor')) THEN RAISE EXCEPTION 'BATCH_AUTH_FORBIDDEN' USING ERRCODE='42501'; END IF;
  SELECT m.aluno_id,m.session_id INTO v_m FROM public.matriculas m JOIN public.turmas t ON t.id=m.turma_id AND t.escola_id=m.escola_id AND t.session_id=m.session_id
    WHERE m.id=p_matricula_id AND m.escola_id=v_job.escola_id AND t.id=p_turma_id AND m.status IN ('concluido','reprovado');
  IF v_m.session_id IS NULL THEN RAISE EXCEPTION 'BATCH_ENROLLMENT_INVALID' USING ERRCODE='42501'; END IF;
  RETURN public._documento_final_persistir(v_job.escola_id,v_m.aluno_id,v_m.session_id,p_matricula_id,p_tipo,v_job.created_by,false);
END;
$function$
;
CREATE OR REPLACE FUNCTION klasse_private.pedagogical_academic_job_read(p_school uuid, p_job uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
 IF NOT klasse_private.pedagogical_operation_capability(p_school,'documents.academic.read') THEN RETURN false; END IF;
 RETURN coalesce(EXISTS(SELECT 1 FROM public.pautas_lote_jobs j JOIN public.anos_letivos y
   ON y.id=j.ano_letivo_id AND y.escola_id=j.escola_id
   WHERE j.id=p_job AND j.escola_id=p_school
     AND j.documento_tipo=CASE j.tipo WHEN 'trimestral' THEN 'pauta_trimestral'
       WHEN 'anual' THEN 'pauta_anual' WHEN 'boletim_trimestral' THEN 'boletim_trimestral'
       WHEN 'attendance' THEN 'mapa_frequencia' ELSE NULL END
     AND (j.periodo_letivo_id IS NULL OR EXISTS(SELECT 1 FROM public.periodos_letivos p
       WHERE p.id=j.periodo_letivo_id AND p.escola_id=j.escola_id AND p.ano_letivo_id=j.ano_letivo_id))
     AND EXISTS(SELECT 1 FROM public.pautas_lote_itens i WHERE i.job_id=j.id)
     AND NOT EXISTS(SELECT 1 FROM public.pautas_lote_itens i WHERE i.job_id=j.id
       AND klasse_private.pedagogical_operation_turma_scope(j.escola_id,'documents.academic.read',i.turma_id,j.ano_letivo_id) IS DISTINCT FROM true)),false);
END $function$
;
CREATE OR REPLACE FUNCTION public.klasse_pedagogical_job_metadata_v1(p_school uuid, p_job uuid DEFAULT NULL::uuid, p_offset integer DEFAULT 0)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
END $function$
;
REVOKE ALL ON FUNCTION public.pauta_lote_publicacao_v1(uuid,uuid,uuid,uuid,text,uuid,text,uuid),public.pauta_lote_curricular_v1(uuid,uuid,uuid,uuid,text,uuid,uuid[]),public.documento_final_lote_item(uuid,uuid,uuid,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.pauta_lote_publicacao_v1(uuid,uuid,uuid,uuid,text,uuid,text,uuid),public.pauta_lote_curricular_v1(uuid,uuid,uuid,uuid,text,uuid,uuid[]),public.documento_final_lote_item(uuid,uuid,uuid,text) TO service_role;
CREATE TABLE public.fixture_document_contract_baseline AS SELECT oid,proowner,prosecdef,pronargdefaults FROM pg_proc WHERE oid IN(
 'public.documento_final_lote_item(uuid,uuid,uuid,text)'::regprocedure,
 'public.pauta_lote_publicacao_v1(uuid,uuid,uuid,uuid,text,uuid,text,uuid)'::regprocedure,
 'internal.pauta_lote_scope_v1(uuid,uuid,uuid,uuid,text,uuid,boolean)'::regprocedure,
 'public.klasse_pedagogical_job_metadata_v1(uuid,uuid,integer)'::regprocedure);
