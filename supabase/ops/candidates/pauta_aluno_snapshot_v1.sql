-- Candidate only, after pauta_public_validation_v1. No RLS policy, existing
-- boletim/payment RPC, or public document contract is altered.
BEGIN;
CREATE TABLE internal.pauta_aluno_edicoes_v1 (
 pdf_path text PRIMARY KEY,
 publication_id uuid NOT NULL,
 escola_id uuid NOT NULL,
 turma_id uuid NOT NULL,
 periodo_id uuid NOT NULL,
 session_id uuid NOT NULL,
 checksum_sha256 text NOT NULL CHECK (checksum_sha256 ~ '^[0-9a-f]{64}$'),
 roster_digest text NOT NULL CHECK (roster_digest ~ '^[0-9a-f]{64}$'),
 roster_count integer NOT NULL CHECK (roster_count BETWEEN 1 AND 1000),
 prepared_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE internal.pauta_aluno_notas_v1 (
 pdf_path text NOT NULL REFERENCES internal.pauta_aluno_edicoes_v1(pdf_path),
 aluno_id uuid NOT NULL,
 matricula_id uuid NOT NULL,
 disciplinas jsonb NOT NULL CHECK (jsonb_typeof(disciplinas)='array'),
 PRIMARY KEY(pdf_path,aluno_id), UNIQUE(pdf_path,matricula_id)
);
ALTER TABLE internal.pauta_aluno_edicoes_v1 ENABLE ROW LEVEL SECURITY;
ALTER TABLE internal.pauta_aluno_notas_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON internal.pauta_aluno_edicoes_v1,internal.pauta_aluno_notas_v1 FROM PUBLIC,anon,authenticated,service_role;

-- The existing trusted renderer prepares one immutable receipt and roster in
-- one transaction, AFTER uploading the exact PDF and BEFORE confirming its
-- existing canonical publication. No student or human provider can invoke it.
CREATE FUNCTION public.pauta_aluno_snapshot_prepare_v1(p_publication_id uuid,p_token uuid,p_path text,p_checksum text,p_roster jsonb)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $prepare$
DECLARE p public.pautas_oficiais%ROWTYPE; op public.balcao_academic_operacoes%ROWTYPE;
 v_period uuid; v_year uuid; v_count int; v_digest text; existing_receipt internal.pauta_aluno_edicoes_v1%ROWTYPE;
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
 IF NOT EXISTS(SELECT 1 FROM storage.objects o WHERE o.bucket_id='pautas_oficiais_fechadas' AND o.name=p_path AND o.archived_at IS NULL
 AND NOT coalesce(o.is_delete_marker,false) AND o.metadata->>'mimetype'='application/pdf' AND coalesce((o.metadata->>'size')::bigint,0)>=800
 AND o.user_metadata->>'klasse_pauta_verificacao'='v1' AND o.user_metadata->>'klasse_pauta_kind'='oficial'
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
REVOKE ALL ON FUNCTION public.pauta_aluno_snapshot_prepare_v1(uuid,uuid,text,text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.pauta_aluno_snapshot_prepare_v1(uuid,uuid,text,text,jsonb) TO service_role;

-- Dedicated information-only policy: no fee or payment look-up. The existing
-- RLS, portal and document-download/boletim authorizations remain unchanged.
-- Scope by the sealed edition roster, NOT the pupil's current class.
CREATE FUNCTION public.pauta_aluno_consulta_v1(p_public_id uuid,p_proof text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $read$
DECLARE public_result jsonb; p public.pautas_oficiais%ROWTYPE;
 receipt internal.pauta_aluno_edicoes_v1%ROWTYPE; result jsonb; n int;
BEGIN
 IF auth.role() IS DISTINCT FROM 'authenticated' OR auth.uid() IS NULL
 OR public.klasse_auth_session_live() IS DISTINCT FROM true
 THEN RETURN jsonb_build_object('status','denied'); END IF;
 public_result:=public.pauta_validacao_publica_v1('oficial',p_public_id,p_proof);
 IF public_result IS NULL OR public_result->>'tipo'<>'trimestral'
 THEN RETURN jsonb_build_object('status','unavailable'); END IF;
 SELECT * INTO p FROM public.pautas_oficiais WHERE id=p_public_id AND tipo='trimestral' AND status='SUCCESS';
 IF NOT FOUND OR p.escola_id IS DISTINCT FROM public.current_tenant_escola_id()
 OR NOT EXISTS(SELECT 1 FROM public.escola_users eu WHERE eu.user_id=auth.uid() AND eu.escola_id=p.escola_id AND eu.papel::text='aluno')
 OR (SELECT count(*) FROM public.alunos a WHERE a.escola_id=p.escola_id AND (a.profile_id=auth.uid() OR a.usuario_auth_id=auth.uid()))<>1
 THEN RETURN jsonb_build_object('status','denied'); END IF;
 SELECT * INTO receipt FROM internal.pauta_aluno_edicoes_v1 e WHERE e.pdf_path=p.pdf_path AND e.publication_id=p.id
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
REVOKE ALL ON FUNCTION public.pauta_aluno_consulta_v1(uuid,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.pauta_aluno_consulta_v1(uuid,text) TO authenticated;
COMMIT;

 OR jsonb_typeof(p_roster) IS DISTINCT FROM 'array' OR octet_length(p_roster::text)>4000000
 THEN RAISE EXCEPTION 'PAUTA_ALUNO_SNAPSHOT_INVALID' USING ERRCODE='22023'; END IF;
 v_count:=jsonb_array_length(p_roster);
 IF v_count<1 OR v_count>1000 THEN RAISE EXCEPTION 'PAUTA_ALUNO_ROSTER_INVALID' USING ERRCODE='22023'; END IF;
 v_digest:=encode(sha256(convert_to(p_roster::text,'UTF8')),'hex');
 -- Same operation -> publication lock order as canonical confirmation. The
 -- exact reservation identifies a single trusted upload; no arbitrary path.
 SELECT * INTO STRICT op FROM public.balcao_academic_operacoes b
 WHERE b.acao='preparar_publicacao' AND b.resultado->>'id'=p_publication_id::text
   AND b.resultado->>'token'=p_token::text AND b.resultado->>'pdf_path'=p_path
   AND b.chave::text=split_part(p_path,'/',5) FOR UPDATE;
 SELECT * INTO STRICT p FROM public.pautas_oficiais WHERE id=p_publication_id AND escola_id=op.escola_id FOR SHARE;
 IF p.tipo<>'trimestral' OR op.payload->>'tipo'<>'trimestral'
 OR op.payload->>'periodo_id' IS DISTINCT FROM p.periodo_letivo_id::text
 OR p_path IS DISTINCT FROM p.escola_id::text||'/'||p.turma_id::text||'/'||p.periodo_letivo_id::text||'/balcao/'||op.chave::text||'/'||p_token::text||'.pdf'
 THEN RAISE EXCEPTION 'PAUTA_ALUNO_RESERVATION_INVALID' USING ERRCODE='42501'; END IF;
 SELECT * INTO old FROM internal.pauta_aluno_edicoes_v1 WHERE pdf_path=p_path;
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
 IF NOT EXISTS(SELECT 1 FROM storage.objects o WHERE o.bucket_id='pautas_oficiais_fechadas' AND o.name=p_path AND o.archived_at IS NULL
 AND NOT coalesce(o.is_delete_marker,false) AND o.metadata->>'mimetype'='application/pdf' AND coalesce((o.metadata->>'size')::bigint,0)>=800
 AND o.user_metadata->>'klasse_pauta_verificacao'='v1' AND o.user_metadata->>'klasse_pauta_kind'='oficial'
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
REVOKE ALL ON FUNCTION public.pauta_aluno_snapshot_prepare_v1(uuid,uuid,text,text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.pauta_aluno_snapshot_prepare_v1(uuid,uuid,text,text,jsonb) TO service_role;

-- Dedicated information-only policy: no fee or payment look-up. The existing
-- RLS, portal and document-download/boletim authorizations remain unchanged.
-- Scope by the sealed edition roster, NOT the pupil's current class.
CREATE FUNCTION public.pauta_aluno_consulta_v1(p_public_id uuid,p_proof text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $read$
DECLARE public_result jsonb; p public.pautas_oficiais%ROWTYPE;
 receipt internal.pauta_aluno_edicoes_v1%ROWTYPE; result jsonb; n int;
BEGIN
 IF auth.role() IS DISTINCT FROM 'authenticated' OR auth.uid() IS NULL
 OR public.klasse_auth_session_live() IS DISTINCT FROM true
 THEN RETURN jsonb_build_object('status','denied'); END IF;
 public_result:=public.pauta_validacao_publica_v1('oficial',p_public_id,p_proof);
 IF public_result IS NULL OR public_result->>'tipo'<>'trimestral'
 THEN RETURN jsonb_build_object('status','unavailable'); END IF;
 SELECT * INTO p FROM public.pautas_oficiais WHERE id=p_public_id AND tipo='trimestral' AND status='SUCCESS';
 IF NOT FOUND OR p.escola_id IS DISTINCT FROM public.current_tenant_escola_id()
 OR NOT EXISTS(SELECT 1 FROM public.escola_users eu WHERE eu.user_id=auth.uid() AND eu.escola_id=p.escola_id AND eu.papel::text='aluno')
 OR NOT EXISTS(SELECT 1 FROM public.alunos a WHERE a.escola_id=p.escola_id AND (a.profile_id=auth.uid() OR a.usuario_auth_id=auth.uid()))
 THEN RETURN jsonb_build_object('status','denied'); END IF;
 SELECT * INTO receipt FROM internal.pauta_aluno_edicoes_v1 e WHERE e.pdf_path=p.pdf_path AND e.publication_id=p.id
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
REVOKE ALL ON FUNCTION public.pauta_aluno_consulta_v1(uuid,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.pauta_aluno_consulta_v1(uuid,text) TO authenticated;
COMMIT;
