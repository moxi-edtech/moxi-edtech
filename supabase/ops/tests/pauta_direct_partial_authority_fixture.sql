-- PG17 disposable only. This installs the exact installed direct-confirm
-- source under a synthetic schema/actors to exercise the guarded increment.
CREATE SCHEMA IF NOT EXISTS auth;
CREATE SCHEMA IF NOT EXISTS internal;
CREATE SCHEMA IF NOT EXISTS klasse_private;
CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$SELECT nullif(current_setting('qa.uid',true),'')::uuid$$;
CREATE OR REPLACE FUNCTION auth.role() RETURNS text LANGUAGE sql STABLE AS $$SELECT nullif(current_setting('qa.role',true),'')$$;
CREATE OR REPLACE FUNCTION public.current_tenant_escola_id() RETURNS uuid LANGUAGE sql STABLE AS $$SELECT nullif(current_setting('qa.school',true),'')::uuid$$;
CREATE OR REPLACE FUNCTION public.klasse_auth_session_live() RETURNS boolean LANGUAGE sql STABLE AS $$SELECT coalesce(current_setting('qa.live',true)='yes',false)$$;
CREATE TABLE IF NOT EXISTS public.alunos(id uuid PRIMARY KEY,escola_id uuid,profile_id uuid,usuario_auth_id uuid);
CREATE TABLE IF NOT EXISTS public.escola_users(escola_id uuid,user_id uuid,papel text);
CREATE TABLE IF NOT EXISTS public.matriculas(id uuid PRIMARY KEY,aluno_id uuid,escola_id uuid,turma_id uuid,session_id uuid,status text,ativo boolean);
ALTER TABLE public.anos_letivos ADD COLUMN IF NOT EXISTS ativo boolean DEFAULT true;
ALTER TABLE public.periodos_letivos ADD COLUMN IF NOT EXISTS tipo text DEFAULT 'TRIMESTRE';
ALTER TABLE public.pautas_oficiais ADD COLUMN IF NOT EXISTS updated_at timestamptz DEFAULT now();
ALTER TABLE public.pautas_oficiais ADD COLUMN IF NOT EXISTS error_message text;
ALTER TABLE public.balcao_academic_operacoes ADD COLUMN IF NOT EXISTS matricula_id uuid;
CREATE TABLE public.audit_logs(escola_id uuid,actor_id uuid,action text,entity text,entity_id text,portal text,details jsonb);
CREATE FUNCTION internal.matricula_curricular_enabled_v1() RETURNS boolean LANGUAGE sql STABLE AS $$SELECT true$$;
CREATE FUNCTION internal.student_private_access_v1(uuid) RETURNS boolean LANGUAGE sql STABLE AS $$SELECT EXISTS(SELECT 1 FROM public.escola_users WHERE escola_id=$1 AND user_id=auth.uid() AND papel='secretaria')$$;
CREATE FUNCTION internal.pauta_publication_source_v1(text) RETURNS text LANGUAGE sql AS $$SELECT 'qa-version'::text$$;
CREATE FUNCTION internal.klasse_grade_storage_staff(text) RETURNS boolean LANGUAGE sql STABLE AS $$SELECT EXISTS(SELECT 1 FROM public.escola_users WHERE escola_id::text=split_part($1,'/',1) AND user_id=auth.uid() AND papel='secretaria')$$;
CREATE FUNCTION klasse_private.pauta_cells_v2(uuid,uuid,uuid[],uuid,uuid) RETURNS TABLE(pendentes integer,tipo text) LANGUAGE sql STABLE AS $$
 SELECT CASE WHEN current_setting('qa.pending',true)='yes' THEN 1 ELSE 0 END,
 CASE WHEN current_setting('qa.pending',true)='unresolved' THEN 'MODELO_PENDENTE' ELSE 'NORMAL' END
$$;
CREATE OR REPLACE FUNCTION public.balcao_concluir_publicacao(p_escola_id uuid, p_matricula_id uuid, p_chave uuid, p_token uuid, p_sucesso boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE op public.balcao_academic_operacoes%ROWTYPE; pauta public.pautas_oficiais%ROWTYPE; final jsonb;
BEGIN
 IF auth.uid() IS NULL OR NOT EXISTS(SELECT 1 FROM public.escola_users eu WHERE eu.escola_id=p_escola_id
   AND eu.user_id=auth.uid() AND eu.papel::text IN ('admin','admin_escola','diretor','secretaria','admin_secretaria','secretaria_financeiro')) THEN
   RAISE EXCEPTION 'ACADEMIC_FORBIDDEN' USING ERRCODE='42501';
 END IF;
 IF internal.matricula_curricular_enabled_v1() AND NOT internal.student_private_access_v1(p_escola_id) THEN RAISE EXCEPTION 'ACADEMIC_FORBIDDEN' USING ERRCODE='42501'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(auth.uid()::text||p_chave::text,0));
 -- Same source-before-publication lock order as the reservation path.
 PERFORM m.id FROM public.matriculas m WHERE m.id=p_matricula_id AND m.escola_id=p_escola_id FOR SHARE;
 IF p_sucesso IS TRUE AND NOT EXISTS(SELECT 1 FROM public.matriculas m JOIN public.anos_letivos y ON y.id=m.session_id AND y.escola_id=p_escola_id
   WHERE m.id=p_matricula_id AND m.escola_id=p_escola_id AND m.status='ativo' AND m.ativo=true AND y.ativo=true) THEN
   RAISE EXCEPTION 'RAA_LEGAL_LOCK' USING ERRCODE='23514';
 END IF;
 SELECT * INTO op FROM public.balcao_academic_operacoes WHERE actor_id=auth.uid() AND chave=p_chave
   AND escola_id=p_escola_id AND matricula_id=p_matricula_id AND acao='preparar_publicacao' FOR UPDATE;
 IF NOT FOUND OR op.resultado->>'token' IS DISTINCT FROM p_token::text THEN
   RAISE EXCEPTION 'ACADEMIC_PUBLICATION_CLAIM_INVALID' USING ERRCODE='23514';
 END IF;
 SELECT * INTO pauta FROM public.pautas_oficiais WHERE id=(op.resultado->>'id')::uuid
   AND escola_id=p_escola_id FOR UPDATE;
 IF NOT FOUND OR pauta.hash IS DISTINCT FROM p_token::text THEN
   RAISE EXCEPTION 'ACADEMIC_PUBLICATION_CLAIM_EXPIRED' USING ERRCODE='23514';
 END IF;
 IF pauta.status='SUCCESS' AND op.resultado->>'status' IN ('SUCCESS','FAILED') THEN RETURN op.resultado; END IF;
 IF pauta.status<>'PROCESSING' THEN RAISE EXCEPTION 'ACADEMIC_PUBLICATION_CLAIM_INVALID' USING ERRCODE='23514'; END IF;
 IF p_sucesso IS TRUE AND internal.matricula_curricular_enabled_v1() THEN
   IF op.resultado->>'source_version' IS DISTINCT FROM internal.pauta_publication_source_v1(pauta.tipo) THEN RAISE EXCEPTION 'PAUTA_SOURCE_CHANGED' USING ERRCODE='40001'; END IF;
   IF NOT EXISTS(SELECT 1 FROM public.matriculas m JOIN public.periodos_letivos p ON p.id=pauta.periodo_letivo_id AND p.escola_id=m.escola_id AND p.ano_letivo_id=m.session_id WHERE m.id=p_matricula_id AND m.escola_id=p_escola_id AND m.turma_id=pauta.turma_id) THEN RAISE EXCEPTION 'PAUTA_CONTEXT_CHANGED' USING ERRCODE='40001'; END IF;
 END IF;
 IF p_sucesso IS TRUE AND NOT EXISTS(SELECT 1 FROM storage.objects o
   WHERE o.bucket_id='pautas_oficiais_fechadas' AND o.name=op.resultado->>'pdf_path'
   AND coalesce((o.metadata->>'size')::bigint,0)>=800 AND o.metadata->>'mimetype'='application/pdf') THEN
   RAISE EXCEPTION 'ACADEMIC_PUBLICATION_FILE_MISSING' USING ERRCODE='23514';
 END IF;
 final:=op.resultado||jsonb_build_object('status',CASE WHEN p_sucesso IS TRUE THEN 'SUCCESS' ELSE 'FAILED' END);
 UPDATE public.pautas_oficiais SET status=CASE WHEN p_sucesso IS TRUE THEN 'SUCCESS' WHEN op.resultado->'previous'->>'status'='SUCCESS' AND length(op.resultado->'previous'->>'pdf_path')>0 THEN 'SUCCESS' ELSE 'FAILED' END,updated_at=now(),
   pdf_path=CASE WHEN p_sucesso IS TRUE THEN op.resultado->>'pdf_path' ELSE pdf_path END,
   generated_at=CASE WHEN p_sucesso IS TRUE THEN now() ELSE generated_at END,
   error_message=CASE WHEN p_sucesso IS TRUE THEN NULL ELSE 'Falha de geração ou publicação no Balcão' END
   WHERE id=pauta.id AND escola_id=p_escola_id;
 UPDATE public.balcao_academic_operacoes SET resultado=final WHERE id=op.id;
 INSERT INTO public.audit_logs(escola_id,actor_id,action,entity,entity_id,portal,details)
   VALUES(p_escola_id,auth.uid(),'BALCAO_PAUTA_'||(final->>'status'),'pautas_oficiais',pauta.id::text,'secretaria',
     jsonb_build_object('chave',p_chave,'motivo',op.payload->>'motivo','resultado',final));
 RETURN final;
END;
$function$
;
REVOKE ALL ON FUNCTION public.balcao_concluir_publicacao(uuid,uuid,uuid,uuid,boolean) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.balcao_concluir_publicacao(uuid,uuid,uuid,uuid,boolean) TO authenticated;

INSERT INTO public.turmas VALUES('22222222-2222-4222-8222-222222222225','11111111-1111-4111-8111-111111111111','77777777-7777-4777-8777-777777777777','10 C');
INSERT INTO public.alunos VALUES
 ('10000000-0000-4000-8000-000000000011','11111111-1111-4111-8111-111111111111','20000000-0000-4000-8000-000000000011',NULL),
 ('10000000-0000-4000-8000-000000000012','11111111-1111-4111-8111-111111111111','20000000-0000-4000-8000-000000000012',NULL),
 ('10000000-0000-4000-8000-000000000013','11111111-1111-4111-8111-111111111111','20000000-0000-4000-8000-000000000013',NULL);
INSERT INTO public.escola_users VALUES
 ('11111111-1111-4111-8111-111111111111','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb','secretaria'),
 ('11111111-1111-4111-8111-111111111111','20000000-0000-4000-8000-000000000011','aluno'),
 ('11111111-1111-4111-8111-111111111111','20000000-0000-4000-8000-000000000012','aluno'),
 ('11111111-1111-4111-8111-111111111111','20000000-0000-4000-8000-000000000013','aluno');
INSERT INTO public.matriculas VALUES
 ('30000000-0000-4000-8000-000000000011','10000000-0000-4000-8000-000000000011','11111111-1111-4111-8111-111111111111','22222222-2222-4222-8222-222222222225','77777777-7777-4777-8777-777777777777','ativo',true),
 ('30000000-0000-4000-8000-000000000012','10000000-0000-4000-8000-000000000012','11111111-1111-4111-8111-111111111111','22222222-2222-4222-8222-222222222225','77777777-7777-4777-8777-777777777777','ativo',true);
INSERT INTO public.pautas_oficiais(id,escola_id,turma_id,periodo_letivo_id,tipo,pdf_path,status)
 VALUES('66666666-6666-4666-8666-666666666668','11111111-1111-4111-8111-111111111111','22222222-2222-4222-8222-222222222225','33333333-3333-4333-8333-333333333333','trimestral','','PENDING');
CREATE FUNCTION public.qa_direct_path(key uuid,token uuid) RETURNS text LANGUAGE sql IMMUTABLE AS $$
 SELECT '11111111-1111-4111-8111-111111111111/22222222-2222-4222-8222-222222222225/33333333-3333-4333-8333-333333333333/balcao/'||key::text||'/'||token::text||'.pdf'
$$;
-- Synthetic reservations, not production DML. The exact real confirm function
-- checks actor, matrícula, token, source version, PDF and authoritative cells.
CREATE FUNCTION public.qa_direct_reserve(key uuid,token uuid,kind text,published boolean) RETURNS void LANGUAGE plpgsql AS $$
DECLARE prior jsonb;
BEGIN
 SELECT to_jsonb(p) INTO prior FROM public.pautas_oficiais p WHERE id='66666666-6666-4666-8666-666666666668';
 UPDATE public.pautas_oficiais SET status='PROCESSING',hash=token::text WHERE id='66666666-6666-4666-8666-666666666668';
 INSERT INTO public.balcao_academic_operacoes(id,chave,actor_id,escola_id,acao,payload,resultado,matricula_id)
 VALUES(gen_random_uuid(),key,'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb','11111111-1111-4111-8111-111111111111','preparar_publicacao',
 jsonb_build_object('tipo','trimestral','periodo_id','33333333-3333-4333-8333-333333333333','motivo','QA synthetic official edition','publicar_alunos',published),
 jsonb_build_object('status','PROCESSING','id','66666666-6666-4666-8666-666666666668','token',token,'pdf_path',public.qa_direct_path(key,token),'previous',prior,'source_version','qa-version'),
 '30000000-0000-4000-8000-000000000011');
 INSERT INTO storage.objects(bucket_id,name,metadata,user_metadata) VALUES('pautas_oficiais_fechadas',public.qa_direct_path(key,token),'{"mimetype":"application/pdf","size":15000}',
 jsonb_build_object('klasse_pauta_verificacao','v1','klasse_pauta_kind',kind,'klasse_pauta_sha256',repeat('d',64)));
END $$;
CREATE FUNCTION public.qa_direct_confirm(key uuid,token uuid) RETURNS jsonb LANGUAGE sql AS $$
 SELECT public.balcao_concluir_publicacao('11111111-1111-4111-8111-111111111111','30000000-0000-4000-8000-000000000011',key,token,true)
$$;
CREATE FUNCTION public.qa_direct_proof(kind text,id uuid,token uuid) RETURNS text LANGUAGE sql IMMUTABLE AS $$
 SELECT encode(sha256(convert_to('klasse:pauta-verificacao:v1:'||kind||':'||id::text||':'||token::text,'UTF8')),'hex')
$$;
