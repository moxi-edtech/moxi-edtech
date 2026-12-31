-- Candidate: future official partial emissions automatically publish their exact
-- immutable individual roster. No historical replay, new grant, or financial change.
-- Apply BEFORE deploying the renderer. Old workers without receipts remain print-only.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $gate$
BEGIN
 IF (SELECT md5(pg_get_functiondef(oid)) FROM pg_proc WHERE oid=to_regprocedure('public.pauta_aluno_snapshot_prepare_v1(uuid,uuid,text,text,jsonb)')) IS DISTINCT FROM '295dcf5e2b6c86bd56e92ffb3331f552'
 OR (SELECT md5(pg_get_functiondef(oid)) FROM pg_proc WHERE oid=to_regprocedure('public.pauta_validacao_publica_v1(text,uuid,text)')) IS DISTINCT FROM '9c3aab0f8a9a79c5b851164039b5ff11'
 OR (SELECT md5(pg_get_functiondef(oid)) FROM pg_proc WHERE oid=to_regprocedure('public.pauta_aluno_consulta_v1(text,uuid,text)')) IS DISTINCT FROM '0acd4453c02f8b770a2922fcba5941c4'
 THEN RAISE EXCEPTION 'PAUTA_AUTO_PUBLISH_BASELINE_CHANGED' USING ERRCODE='40001'; END IF;
END $gate$;
-- No receipt = no publication for partial batch artifacts created before this
-- change. Confirmed item + completed non-cancelled job + exact sealed checksum,
-- canonical class and period. The public proof still checks the stored PDF.
CREATE FUNCTION internal.pauta_batch_student_edition_v1(p_item uuid)
RETURNS TABLE(publication_id uuid,pdf_path text,checksum text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $batch$
 SELECT p.id,i.pdf_path,i.checksum_sha256
 FROM public.pautas_lote_itens i
 JOIN public.pautas_lote_jobs j ON j.id=i.job_id
 JOIN public.balcao_academic_operacoes b ON b.chave=i.id AND b.actor_id=j.created_by AND b.escola_id=j.escola_id
 JOIN public.pautas_oficiais p ON p.id::text=b.resultado->>'id'
   AND p.escola_id=j.escola_id AND p.turma_id=i.turma_id AND p.periodo_letivo_id=j.periodo_letivo_id AND p.tipo='trimestral'
 JOIN internal.pauta_aluno_edicoes_v1 e ON e.pdf_path=i.pdf_path
   AND e.publication_id=p.id AND e.escola_id=p.escola_id AND e.turma_id=p.turma_id
   AND e.periodo_id=p.periodo_letivo_id AND e.session_id=j.ano_letivo_id
   AND e.checksum_sha256=i.checksum_sha256
 WHERE i.id=p_item AND j.tipo='trimestral' AND j.status='SUCCESS' AND j.cancel_requested_at IS NULL
 AND i.status='SUCCESS' AND (i.artifact_expires_at IS NULL OR i.artifact_expires_at>now())
 AND b.acao='preparar_publicacao' AND b.payload=jsonb_build_object('job_id',j.id,'turma_id',i.turma_id,'periodo_id',j.periodo_letivo_id,'tipo',j.tipo)
 AND b.resultado->>'status'='SUCCESS' AND b.resultado->>'partial'='true'
 AND b.resultado->>'pdf_path'=i.pdf_path
 AND i.pdf_path=j.escola_id::text||'/'||i.turma_id::text||'/'||j.periodo_letivo_id::text||'/balcao/'||i.id::text||'/'||(b.resultado->>'token')||'.pdf'
 AND nullif(p.pdf_path,'') IS NULL
 AND internal.pauta_aluno_receipt_ready_v1(i.pdf_path,p.id,i.checksum_sha256)
$batch$;
REVOKE ALL ON FUNCTION internal.pauta_batch_student_edition_v1(uuid) FROM PUBLIC,anon,authenticated,service_role;
CREATE OR REPLACE FUNCTION public.pauta_aluno_snapshot_prepare_v1(p_publication_id uuid,p_token uuid,p_path text,p_checksum text,p_roster jsonb)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $prepare$
DECLARE p public.pautas_oficiais%ROWTYPE; op public.balcao_academic_operacoes%ROWTYPE;
 v_period uuid; v_year uuid; v_count int; v_digest text; v_kind text; existing_receipt internal.pauta_aluno_edicoes_v1%ROWTYPE;
BEGIN
 IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'PAUTA_ALUNO_WRITER_DENIED' USING ERRCODE='42501'; END IF;
 IF p_publication_id IS NULL OR p_token IS NULL OR p_path IS NULL OR p_checksum IS NULL OR p_checksum !~ '^[0-9a-f]{64}$'
 OR p_path !~ '^[0-9a-f-]{36}/[0-9a-f-]{36}/[0-9a-f-]{36}/balcao/[0-9a-f-]{36}/[0-9a-f-]{36}[.]pdf$'
 OR jsonb_typeof(p_roster) IS DISTINCT FROM 'array' OR octet_length(p_roster::text)>4000000
 THEN RAISE EXCEPTION 'PAUTA_ALUNO_SNAPSHOT_INVALID' USING ERRCODE='22023'; END IF;
 v_count:=jsonb_array_length(p_roster);
 IF v_count<1 OR v_count>1000 THEN RAISE EXCEPTION 'PAUTA_ALUNO_ROSTER_INVALID' USING ERRCODE='22023'; END IF;
 v_digest:=encode(sha256(convert_to(p_roster::text,'UTF8')),'hex');
 -- Same operation -> publication lock order as canonical confirmation. The
 -- exact reservation identifies a single trusted upload; no arbitrary path.
 SELECT * INTO STRICT op FROM public.balcao_academic_operacoes b
 WHERE b.chave=split_part(p_path,'/',5)::uuid AND b.escola_id=split_part(p_path,'/',1)::uuid
   AND b.acao='preparar_publicacao' AND b.resultado->>'id'=p_publication_id::text
   AND b.resultado->>'token'=p_token::text AND b.resultado->>'pdf_path'=p_path
   AND b.chave::text=split_part(p_path,'/',5) FOR UPDATE;
 SELECT * INTO STRICT p FROM public.pautas_oficiais WHERE id=p_publication_id AND escola_id=op.escola_id FOR SHARE;
 IF p.tipo<>'trimestral' OR op.payload->>'tipo'<>'trimestral'
 OR op.payload->>'periodo_id' IS DISTINCT FROM p.periodo_letivo_id::text
 OR p_path IS DISTINCT FROM p.escola_id::text||'/'||p.turma_id::text||'/'||p.periodo_letivo_id::text||'/balcao/'||op.chave::text||'/'||p_token::text||'.pdf'
 THEN RAISE EXCEPTION 'PAUTA_ALUNO_RESERVATION_INVALID' USING ERRCODE='42501'; END IF;
 SELECT * INTO existing_receipt FROM internal.pauta_aluno_edicoes_v1 WHERE pdf_path=p_path;
 IF FOUND THEN
   IF existing_receipt.publication_id=p.id AND existing_receipt.checksum_sha256=p_checksum AND existing_receipt.roster_digest=v_digest AND existing_receipt.roster_count=v_count
      AND (SELECT count(*) FROM internal.pauta_aluno_notas_v1 WHERE pdf_path=p_path)=v_count
   THEN RETURN true; END IF;
   RAISE EXCEPTION 'PAUTA_ALUNO_IMMUTABLE_CONFLICT' USING ERRCODE='23505';
 END IF;
 IF p.status<>'PROCESSING' OR p.hash IS DISTINCT FROM p_token::text OR op.resultado->>'status' IS DISTINCT FROM 'PROCESSING'
 THEN RAISE EXCEPTION 'PAUTA_ALUNO_RESERVATION_STALE' USING ERRCODE='42501'; END IF;
 SELECT pe.id,pe.ano_letivo_id INTO STRICT v_period,v_year FROM public.periodos_letivos pe
 JOIN public.turmas t ON t.id=p.turma_id AND t.escola_id=p.escola_id AND t.session_id=pe.ano_letivo_id
 WHERE pe.id=p.periodo_letivo_id AND pe.escola_id=p.escola_id AND pe.tipo='TRIMESTRE' AND pe.numero BETWEEN 1 AND 3;
 SELECT o.user_metadata->>'klasse_pauta_kind' INTO v_kind FROM storage.objects o WHERE o.bucket_id='pautas_oficiais_fechadas' AND o.name=p_path;
 IF v_kind IS NULL OR v_kind NOT IN('oficial','parcial') THEN RAISE EXCEPTION 'PAUTA_ALUNO_NOT_PUBLISHED' USING ERRCODE='42501'; END IF;
 -- New official batch emissions may seal a partial edition. Validate the exact
 -- live job/reservation; do not take job locks after the operation lock.
 -- Canonical confirmation rechecks authority and cancellation under its locks.
 IF v_kind='parcial' AND op.payload?'job_id' THEN
   IF NOT EXISTS(
     SELECT 1 FROM public.pautas_lote_itens i
     JOIN public.pautas_lote_jobs j ON j.id=i.job_id
     WHERE i.id=op.chave AND i.turma_id=p.turma_id AND i.status='PROCESSING'
       AND j.id::text=op.payload->>'job_id' AND j.escola_id=p.escola_id
       AND j.created_by=op.actor_id AND j.tipo='trimestral'
       AND j.periodo_letivo_id=p.periodo_letivo_id AND j.ano_letivo_id=v_year
       AND j.status='PROCESSING' AND j.cancel_requested_at IS NULL
       AND op.payload=jsonb_build_object('job_id',j.id,'turma_id',i.turma_id,'periodo_id',j.periodo_letivo_id,'tipo',j.tipo)
   ) THEN RAISE EXCEPTION 'PAUTA_ALUNO_BATCH_SCOPE' USING ERRCODE='42501'; END IF;
 ELSIF v_kind='parcial' AND op.payload->>'publicar_alunos' IS DISTINCT FROM 'true' THEN
   RAISE EXCEPTION 'PAUTA_ALUNO_NOT_PUBLISHED' USING ERRCODE='42501';
 END IF;
 IF NOT EXISTS(SELECT 1 FROM storage.objects o WHERE o.bucket_id='pautas_oficiais_fechadas' AND o.name=p_path AND o.archived_at IS NULL
 AND NOT coalesce(o.is_delete_marker,false) AND o.metadata->>'mimetype'='application/pdf' AND coalesce((o.metadata->>'size')::bigint,0)>=800
 AND o.user_metadata->>'klasse_pauta_verificacao'='v1' AND o.user_metadata->>'klasse_pauta_kind'=v_kind
 AND o.user_metadata->>'klasse_pauta_sha256'=p_checksum)
 THEN RAISE EXCEPTION 'PAUTA_ALUNO_PDF_MISMATCH' USING ERRCODE='23514'; END IF;
 -- Validate the shape and prove the roster equals the active exact class/year
 -- used by the renderer; reject duplicates and concurrent misalignment.
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(p_roster) r WHERE jsonb_typeof(r)<>'object'
 OR (SELECT count(*) FROM jsonb_object_keys(r))<>2 OR NOT (r?'aluno_id' AND r?'disciplinas')
 OR r->>'aluno_id' IS NULL OR r->>'aluno_id' !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
 OR jsonb_typeof(r->'disciplinas') IS DISTINCT FROM 'array' OR jsonb_array_length(r->'disciplinas')>100)
 THEN RAISE EXCEPTION 'PAUTA_ALUNO_ROSTER_INVALID' USING ERRCODE='22023'; END IF;
 IF (SELECT count(DISTINCT r->>'aluno_id') FROM jsonb_array_elements(p_roster) r)<>v_count
 OR (SELECT count(*) FROM public.matriculas m JOIN public.alunos a ON a.id=m.aluno_id AND a.escola_id=m.escola_id
     WHERE m.escola_id=p.escola_id AND m.turma_id=p.turma_id AND m.session_id=v_year
       AND m.ativo=true AND m.status::text IN('ativo','ativa','active'))<>v_count
 OR (SELECT count(*) FROM jsonb_array_elements(p_roster) r JOIN public.matriculas m ON m.aluno_id=(r->>'aluno_id')::uuid
     JOIN public.alunos a ON a.id=m.aluno_id AND a.escola_id=m.escola_id
     WHERE m.escola_id=p.escola_id AND m.turma_id=p.turma_id AND m.session_id=v_year
       AND m.ativo=true AND m.status::text IN('ativo','ativa','active'))<>v_count
 OR (SELECT count(DISTINCT m.aluno_id) FROM jsonb_array_elements(p_roster) r JOIN public.matriculas m ON m.aluno_id=(r->>'aluno_id')::uuid
     WHERE m.escola_id=p.escola_id AND m.turma_id=p.turma_id AND m.session_id=v_year
       AND m.ativo=true AND m.status::text IN('ativo','ativa','active'))<>v_count
 THEN RAISE EXCEPTION 'PAUTA_ALUNO_ROSTER_CHANGED' USING ERRCODE='40001'; END IF;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(p_roster) r CROSS JOIN LATERAL jsonb_array_elements(r->'disciplinas') d
   WHERE jsonb_typeof(d)<>'object' OR (SELECT count(*) FROM jsonb_object_keys(d))<>2 OR NOT(d?'nome' AND d?'componentes')
   OR jsonb_typeof(d->'nome') IS DISTINCT FROM 'string' OR char_length(btrim(d->>'nome')) NOT BETWEEN 1 AND 220
   OR jsonb_typeof(d->'componentes') IS DISTINCT FROM 'array' OR jsonb_array_length(d->'componentes') NOT BETWEEN 1 AND 4)
 THEN RAISE EXCEPTION 'PAUTA_ALUNO_GRADE_SHAPE' USING ERRCODE='22023'; END IF;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(p_roster) r CROSS JOIN LATERAL jsonb_array_elements(r->'disciplinas') d
 CROSS JOIN LATERAL jsonb_array_elements(d->'componentes') c WHERE jsonb_typeof(c)<>'object'
 OR (SELECT count(*) FROM jsonb_object_keys(c))<>2 OR NOT(c?'codigo' AND c?'valor')
 OR coalesce(c->>'codigo','') NOT IN('MAC','NPP','NPT','MT')
 OR NOT (c->'valor'='null'::jsonb OR c->'valor'='"IS"'::jsonb OR CASE WHEN jsonb_typeof(c->'valor')='number' THEN (c->>'valor')::numeric BETWEEN 0 AND 20 ELSE false END))
 OR EXISTS(SELECT 1 FROM jsonb_array_elements(p_roster) r CROSS JOIN LATERAL jsonb_array_elements(r->'disciplinas') d
 WHERE (SELECT count(DISTINCT c->>'codigo') FROM jsonb_array_elements(d->'componentes') c)<>jsonb_array_length(d->'componentes'))
 THEN RAISE EXCEPTION 'PAUTA_ALUNO_GRADE_SHAPE' USING ERRCODE='22023'; END IF;
 INSERT INTO internal.pauta_aluno_edicoes_v1(pdf_path,publication_id,escola_id,turma_id,periodo_id,session_id,checksum_sha256,roster_digest,roster_count)
 VALUES(p_path,p.id,p.escola_id,p.turma_id,v_period,v_year,p_checksum,v_digest,v_count);
 INSERT INTO internal.pauta_aluno_notas_v1(pdf_path,aluno_id,matricula_id,disciplinas)
 SELECT p_path,m.aluno_id,m.id,r->'disciplinas' FROM jsonb_array_elements(p_roster) r
 JOIN public.matriculas m ON m.aluno_id=(r->>'aluno_id')::uuid AND m.escola_id=p.escola_id AND m.turma_id=p.turma_id AND m.session_id=v_year
 WHERE m.ativo=true AND m.status::text IN('ativo','ativa','active');
 IF (SELECT count(*) FROM internal.pauta_aluno_notas_v1 WHERE pdf_path=p_path)<>v_count
 THEN RAISE EXCEPTION 'PAUTA_ALUNO_ROSTER_CHANGED' USING ERRCODE='40001'; END IF;
 RETURN true;
END $prepare$;

CREATE OR REPLACE FUNCTION public.pauta_validacao_publica_v1(p_kind text,p_public_id uuid,p_proof text)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $verify$
 WITH candidatos AS (
   -- Definitive route: only the CURRENT confirmed canonical artifact. A
   -- failed republication may replace p.hash but keep the previous path;
   -- therefore derive the edition from the actual immutable filename.
   SELECT p.escola_id,p.turma_id,p.periodo_letivo_id,p.tipo,p.pdf_path,
     p.generated_at AS emitido_em,NULL::text AS item_checksum,(p.tipo='trimestral') AS publicado_para_alunos
   FROM public.pautas_oficiais p
   WHERE p_kind='oficial' AND p.id=p_public_id AND p.status='SUCCESS'
     AND p.tipo IN('trimestral','anual') AND p.generated_at IS NOT NULL
     AND p.generated_at<=now()
   UNION ALL
   -- A partial snapshot is NOT the definitive turma publication. It is
   -- verifiable only by the exact completed non-cancelled batch item,
   -- with the same server-attested operation, school, year and path.
   SELECT j.escola_id,i.turma_id,j.periodo_letivo_id,'trimestral',i.pdf_path,
     NULL::timestamptz,i.checksum_sha256,EXISTS(
       SELECT 1 FROM internal.pauta_batch_student_edition_v1(i.id) d
       WHERE d.pdf_path=i.pdf_path AND d.checksum=i.checksum_sha256)
   FROM public.pautas_lote_itens i
   JOIN public.pautas_lote_jobs j ON j.id=i.job_id
   JOIN public.balcao_academic_operacoes b ON b.chave=i.id AND b.actor_id=j.created_by
   JOIN public.turmas t ON t.id=i.turma_id AND t.escola_id=j.escola_id AND t.session_id=j.ano_letivo_id
   WHERE p_kind='parcial' AND i.id=p_public_id AND j.tipo='trimestral'
     AND j.status='SUCCESS' AND j.cancel_requested_at IS NULL
     AND i.status='SUCCESS' AND i.checksum_sha256 ~ '^[0-9a-f]{64}$'
     AND (i.artifact_expires_at IS NULL OR i.artifact_expires_at>now())
     AND b.escola_id=j.escola_id AND b.acao='preparar_publicacao'
     AND b.payload=jsonb_build_object('job_id',j.id,'turma_id',i.turma_id,'periodo_id',j.periodo_letivo_id,'tipo',j.tipo)
     AND b.resultado->>'status'='SUCCESS' AND b.resultado->>'partial'='true'
     AND b.resultado->>'pdf_path'=i.pdf_path
     AND i.pdf_path=j.escola_id::text||'/'||i.turma_id::text||'/'||j.periodo_letivo_id::text||'/balcao/'||i.id::text||'/'||(b.resultado->>'token')||'.pdf'
     AND NOT EXISTS (SELECT 1 FROM public.pautas_oficiais p WHERE p.escola_id=j.escola_id AND p.turma_id=i.turma_id AND p.periodo_letivo_id=j.periodo_letivo_id AND p.tipo='trimestral' AND nullif(p.pdf_path,'') IS NOT NULL)
   UNION ALL
   SELECT d.escola_id,d.turma_id,d.periodo_id,'trimestral',d.pdf_path,d.issued_at,d.checksum,d.publicado_para_alunos
   FROM internal.pauta_direct_partial_edition_v1(p_public_id) d WHERE p_kind='parcial'
 ), provado AS (
   SELECT c.*,o.created_at AS object_created_at,o.user_metadata->>'klasse_pauta_sha256' AS checksum,
     e.nome AS escola,t.nome AS turma,y.ano::text AS ano,pe.numero AS trimestre
   FROM candidatos c
   JOIN public.escolas e ON e.id=c.escola_id
   JOIN public.turmas t ON t.id=c.turma_id AND t.escola_id=c.escola_id
   JOIN public.periodos_letivos pe ON pe.id=c.periodo_letivo_id AND pe.escola_id=c.escola_id AND pe.ano_letivo_id=t.session_id
   JOIN public.anos_letivos y ON y.id=pe.ano_letivo_id AND y.escola_id=c.escola_id
   JOIN storage.objects o ON o.bucket_id='pautas_oficiais_fechadas' AND o.name=c.pdf_path
   CROSS JOIN LATERAL (SELECT split_part(c.pdf_path,'/',6) AS ficheiro) f
   WHERE p_proof ~ '^[0-9a-f]{64}$'
     AND c.pdf_path LIKE c.escola_id::text||'/'||c.turma_id::text||'/'||c.periodo_letivo_id::text||'/balcao/%'
     AND cardinality(string_to_array(c.pdf_path,'/'))=6
     AND split_part(c.pdf_path,'/',5) ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
     AND f.ficheiro ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}[.]pdf$'
     AND encode(sha256(convert_to('klasse:pauta-verificacao:v1:'||p_kind||':'||p_public_id::text||':'||left(f.ficheiro,-4),'UTF8')),'hex')=p_proof
     AND o.archived_at IS NULL AND coalesce(o.is_delete_marker,false)=false
     AND o.metadata->>'mimetype'='application/pdf'
     AND coalesce((o.metadata->>'size')::bigint,0)>=800
     AND o.user_metadata->>'klasse_pauta_verificacao'='v1'
     AND o.user_metadata->>'klasse_pauta_kind'=p_kind
     AND o.user_metadata->>'klasse_pauta_sha256' ~ '^[0-9a-f]{64}$'
     AND (p_kind<>'parcial' OR o.user_metadata->>'klasse_pauta_sha256'=c.item_checksum)
     AND (c.tipo<>'trimestral' OR pe.numero BETWEEN 1 AND 3)
     AND nullif(btrim(e.nome),'') IS NOT NULL AND nullif(btrim(t.nome),'') IS NOT NULL
 )
 SELECT CASE WHEN count(*)=1 THEN (jsonb_agg(jsonb_build_object(
   'tipo',tipo,'estado',p_kind,'escola',escola,'turma',turma,
   'ano',ano,'trimestre',CASE WHEN tipo='trimestral' THEN trimestre ELSE NULL END,
   'emitido_em',coalesce(emitido_em, object_created_at), 'checksum_sha256',checksum,'publicado_para_alunos',publicado_para_alunos
 ))->0) END FROM provado
$verify$;

CREATE OR REPLACE FUNCTION public.pauta_aluno_consulta_v1(p_kind text,p_public_id uuid,p_proof text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $read$
DECLARE public_result jsonb; p public.pautas_oficiais%ROWTYPE;
 receipt internal.pauta_aluno_edicoes_v1%ROWTYPE; result jsonb; n int; v_path text; v_publication_id uuid;
BEGIN
 IF auth.role() IS DISTINCT FROM 'authenticated' OR auth.uid() IS NULL
 OR public.klasse_auth_session_live() IS DISTINCT FROM true
 THEN RETURN jsonb_build_object('status','denied'); END IF;
 public_result:=public.pauta_validacao_publica_v1(p_kind,p_public_id,p_proof);
 IF public_result IS NULL OR public_result->>'tipo'<>'trimestral' OR public_result->>'publicado_para_alunos' IS DISTINCT FROM 'true'
 THEN RETURN jsonb_build_object('status','unavailable'); END IF;
 IF p_kind='oficial' THEN
   SELECT id,pdf_path INTO v_publication_id,v_path FROM public.pautas_oficiais WHERE id=p_public_id AND tipo='trimestral' AND status='SUCCESS';
 ELSIF p_kind='parcial' THEN
   SELECT d.publication_id,d.pdf_path INTO v_publication_id,v_path
     FROM (
       SELECT a.publication_id,a.pdf_path,a.checksum,a.publicado_para_alunos
       FROM internal.pauta_direct_partial_edition_v1(p_public_id) a
       UNION ALL
       SELECT b.publication_id,b.pdf_path,b.checksum,true
       FROM internal.pauta_batch_student_edition_v1(p_public_id) b
     ) d
     WHERE d.publicado_para_alunos AND d.checksum=public_result->>'checksum_sha256'
       AND encode(sha256(convert_to('klasse:pauta-verificacao:v1:parcial:'||p_public_id::text||':'||left(split_part(d.pdf_path,'/',6),-4),'UTF8')),'hex')=p_proof;
 ELSE RETURN jsonb_build_object('status','unavailable'); END IF;
 IF v_publication_id IS NULL OR v_path IS NULL THEN RETURN jsonb_build_object('status','unavailable'); END IF;
 SELECT * INTO p FROM public.pautas_oficiais WHERE id=v_publication_id AND tipo='trimestral';
 IF NOT FOUND OR p.escola_id IS DISTINCT FROM public.current_tenant_escola_id()
 OR NOT EXISTS(SELECT 1 FROM public.escola_users eu WHERE eu.user_id=auth.uid() AND eu.escola_id=p.escola_id AND eu.papel::text='aluno')
 OR (SELECT count(*) FROM public.alunos a WHERE a.escola_id=p.escola_id AND (a.profile_id=auth.uid() OR a.usuario_auth_id=auth.uid()))<>1
 THEN RETURN jsonb_build_object('status','denied'); END IF;
 SELECT * INTO receipt FROM internal.pauta_aluno_edicoes_v1 e WHERE e.pdf_path=v_path AND e.publication_id=p.id
 AND e.escola_id=p.escola_id AND e.turma_id=p.turma_id AND e.periodo_id=p.periodo_letivo_id
 AND e.checksum_sha256=public_result->>'checksum_sha256';
 IF NOT FOUND OR (SELECT count(*) FROM internal.pauta_aluno_notas_v1 r WHERE r.pdf_path=receipt.pdf_path)<>receipt.roster_count
 THEN RETURN jsonb_build_object('status','unknown'); END IF;
 SELECT count(*),jsonb_agg(r.disciplinas)->0 INTO n,result FROM internal.pauta_aluno_notas_v1 r
 JOIN public.alunos a ON a.id=r.aluno_id AND a.escola_id=receipt.escola_id
 WHERE r.pdf_path=receipt.pdf_path AND (a.profile_id=auth.uid() OR a.usuario_auth_id=auth.uid());
 IF n=0 THEN RETURN jsonb_build_object('status','absent'); END IF;
 IF n<>1 THEN RETURN jsonb_build_object('status','unknown'); END IF;
 RETURN jsonb_build_object('status','available','disciplinas',result);
END $read$;

-- CREATE OR REPLACE preserves the three existing owners and ACLs; verify.
DO $acl$ BEGIN
 IF has_function_privilege('anon','public.pauta_aluno_consulta_v1(text,uuid,text)','EXECUTE')
 OR has_function_privilege('authenticated','public.pauta_aluno_snapshot_prepare_v1(uuid,uuid,text,text,jsonb)','EXECUTE')
 OR has_function_privilege('service_role','public.pauta_aluno_consulta_v1(text,uuid,text)','EXECUTE')
 OR has_function_privilege('anon','internal.pauta_batch_student_edition_v1(uuid)','EXECUTE')
 OR has_function_privilege('authenticated','internal.pauta_batch_student_edition_v1(uuid)','EXECUTE')
 OR has_function_privilege('service_role','internal.pauta_batch_student_edition_v1(uuid)','EXECUTE')
 THEN RAISE EXCEPTION 'PAUTA_AUTO_PUBLICATION_ACL'; END IF;
END $acl$;
COMMIT;
