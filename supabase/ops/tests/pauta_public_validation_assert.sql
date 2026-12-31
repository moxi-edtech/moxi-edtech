-- Synthetic proof vector; this helper exists only in the disposable fixture.
CREATE FUNCTION public.qa_proof(kind text,id uuid,token text) RETURNS text
LANGUAGE sql IMMUTABLE AS $$ SELECT encode(sha256(convert_to('klasse:pauta-verificacao:v1:'||kind||':'||id::text||':'||token,'UTF8')),'hex') $$;
CREATE FUNCTION public.qa_expect(kind text,id uuid,token text,expected boolean) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE data jsonb;
BEGIN
 data:=public.pauta_validacao_publica_v1(kind,id,public.qa_proof(kind,id,token));
 IF (data IS NOT NULL) IS DISTINCT FROM expected THEN RAISE EXCEPTION 'unexpected verification % %: %',kind,id,data; END IF;
 IF data IS NOT NULL AND
   ((SELECT count(*) FROM jsonb_object_keys(data))<>9 OR data->>'estado'<>kind OR data->>'escola'<>'Escola fictícia'
    OR data->>'turma'<>CASE WHEN kind='parcial' THEN '10 B' ELSE '10 A' END OR (data->>'publicado_para_alunos')::boolean IS DISTINCT FROM (kind='oficial') OR data->>'ano'<>'2026' OR data::text LIKE '%private_payload%' OR data::text LIKE '%nota 20%'
    OR data::text LIKE '%pdf_path%' OR data::text LIKE '%cccccccc%')
 THEN RAISE EXCEPTION 'unexpected public shape %',data; END IF;
END $$;

SET ROLE anon;
DO $$ BEGIN
 IF has_table_privilege(current_user,'public.pautas_oficiais','SELECT') OR has_table_privilege(current_user,'public.balcao_academic_operacoes','SELECT')
    OR has_table_privilege(current_user,(SELECT c.oid FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='storage' AND c.relname='objects'),'SELECT') THEN RAISE EXCEPTION 'unexpected raw grants'; END IF;
END $$;
-- Uploaded but not yet confirmed, even an otherwise valid proof is invalid.
SELECT public.qa_expect('oficial','66666666-6666-4666-8666-666666666666','55555555-5555-4555-8555-555555555555',false);
SELECT public.qa_expect('parcial','44444444-4444-4444-8444-444444444444','cccccccc-cccc-4ccc-8ccc-cccccccccccc',false);
RESET ROLE;
UPDATE public.pautas_oficiais SET status='SUCCESS';
UPDATE public.pautas_lote_jobs SET status='SUCCESS';
SET ROLE anon;
SELECT public.qa_expect('oficial','66666666-6666-4666-8666-666666666666','55555555-5555-4555-8555-555555555555',true);
SELECT public.qa_expect('parcial','44444444-4444-4444-8444-444444444444','cccccccc-cccc-4ccc-8ccc-cccccccccccc',true);
SELECT public.qa_expect('oficial','44444444-4444-4444-8444-444444444444','cccccccc-cccc-4ccc-8ccc-cccccccccccc',false);
SELECT public.qa_expect('parcial','66666666-6666-4666-8666-666666666666','55555555-5555-4555-8555-555555555555',false);
SELECT public.qa_expect('oficial','66666666-6666-4666-8666-666666666666','cccccccc-cccc-4ccc-8ccc-cccccccccccc',false);
SELECT public.qa_expect('oficial','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','55555555-5555-4555-8555-555555555555',false);
-- Partial checksum is the checksum in the completed batch ledger.
DO $$ BEGIN
 IF public.pauta_validacao_publica_v1('parcial','44444444-4444-4444-8444-444444444444',public.qa_proof('parcial','44444444-4444-4444-8444-444444444444','cccccccc-cccc-4ccc-8ccc-cccccccccccc'))->>'checksum_sha256' IS DISTINCT FROM repeat('b',64) THEN
 RAISE EXCEPTION 'partial checksum mismatch'; END IF;
END $$;
RESET ROLE;
-- Failed attempt can rotate private p.hash while previous canonical artifact
-- remains SUCCESS; the old QR still represents the known current file.
UPDATE public.pautas_oficiais SET hash='new-attempt-token';
SET ROLE anon;
SELECT public.qa_expect('oficial','66666666-6666-4666-8666-666666666666','55555555-5555-4555-8555-555555555555',true);
RESET ROLE;
-- A replacement invalidates the older proof, even though its bytes remain.
INSERT INTO storage.objects(bucket_id,name,metadata,user_metadata)
 SELECT bucket_id,replace(name,'55555555-5555-4555-8555-555555555555.pdf','dddddddd-dddd-4ddd-8ddd-dddddddddddd.pdf'),metadata,user_metadata
 FROM storage.objects WHERE user_metadata->>'klasse_pauta_kind'='oficial';
UPDATE public.pautas_oficiais SET pdf_path=replace(pdf_path,'55555555-5555-4555-8555-555555555555.pdf','dddddddd-dddd-4ddd-8ddd-dddddddddddd.pdf');
SET ROLE anon;
SELECT public.qa_expect('oficial','66666666-6666-4666-8666-666666666666','55555555-5555-4555-8555-555555555555',false);
SELECT public.qa_expect('oficial','66666666-6666-4666-8666-666666666666','dddddddd-dddd-4ddd-8ddd-dddddddddddd',true);
RESET ROLE;
UPDATE public.pautas_oficiais SET pdf_path=replace(pdf_path,'dddddddd-dddd-4ddd-8ddd-dddddddddddd.pdf','55555555-5555-4555-8555-555555555555.pdf');
-- A mismatched tenant on the current turma cannot validate either variant.
UPDATE public.turmas SET escola_id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
SET ROLE anon;
SELECT public.qa_expect('oficial','66666666-6666-4666-8666-666666666666','55555555-5555-4555-8555-555555555555',false);
SELECT public.qa_expect('parcial','44444444-4444-4444-8444-444444444444','cccccccc-cccc-4ccc-8ccc-cccccccccccc',false);
RESET ROLE;
UPDATE public.turmas SET escola_id='11111111-1111-4111-8111-111111111111';
-- Revocation / missing bytes / legacy metadata.
UPDATE public.pautas_oficiais SET status='FAILED';
SET ROLE anon;
SELECT public.qa_expect('oficial','66666666-6666-4666-8666-666666666666','55555555-5555-4555-8555-555555555555',false);
RESET ROLE;
UPDATE public.pautas_oficiais SET status='SUCCESS';
UPDATE storage.objects SET archived_at=now() WHERE user_metadata->>'klasse_pauta_kind'='oficial';
SET ROLE anon;
SELECT public.qa_expect('oficial','66666666-6666-4666-8666-666666666666','55555555-5555-4555-8555-555555555555',false);
RESET ROLE;
UPDATE storage.objects SET archived_at=NULL,user_metadata=NULL WHERE user_metadata->>'klasse_pauta_kind'='oficial';
SET ROLE anon;
SELECT public.qa_expect('oficial','66666666-6666-4666-8666-666666666666','55555555-5555-4555-8555-555555555555',false);
RESET ROLE;
UPDATE public.pautas_lote_itens SET checksum_sha256=repeat('c',64);
SET ROLE anon;
SELECT public.qa_expect('parcial','44444444-4444-4444-8444-444444444444','cccccccc-cccc-4ccc-8ccc-cccccccccccc',false);
RESET ROLE;
UPDATE public.pautas_lote_itens SET checksum_sha256=repeat('b',64),artifact_expires_at=now()-interval '1 minute';
SET ROLE anon;
SELECT public.qa_expect('parcial','44444444-4444-4444-8444-444444444444','cccccccc-cccc-4ccc-8ccc-cccccccccccc',false);
RESET ROLE;
UPDATE public.pautas_lote_itens SET artifact_expires_at=NULL;
UPDATE public.pautas_lote_jobs SET cancel_requested_at=now();
SET ROLE anon;
SELECT public.qa_expect('parcial','44444444-4444-4444-8444-444444444444','cccccccc-cccc-4ccc-8ccc-cccccccccccc',false);
RESET ROLE;
UPDATE public.pautas_lote_jobs SET cancel_requested_at=NULL;
UPDATE public.balcao_academic_operacoes SET escola_id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
SET ROLE authenticated;
SELECT public.qa_expect('parcial','44444444-4444-4444-8444-444444444444','cccccccc-cccc-4ccc-8ccc-cccccccccccc',false);
RESET ROLE;

-- A complete canonical edition supersedes the earlier partial QR, while its
-- bytes and original item remain available in the authorized archive.
UPDATE public.balcao_academic_operacoes SET escola_id='11111111-1111-4111-8111-111111111111';
SET ROLE anon;
SELECT public.qa_expect('parcial','44444444-4444-4444-8444-444444444444','cccccccc-cccc-4ccc-8ccc-cccccccccccc',true);
RESET ROLE;
INSERT INTO public.pautas_oficiais VALUES
 ('66666666-6666-4666-8666-666666666667','11111111-1111-4111-8111-111111111111','22222222-2222-4222-8222-222222222224','33333333-3333-4333-8333-333333333333','trimestral','canonical-replacement.pdf','SUCCESS',now(),'x');
SET ROLE anon;
SELECT public.qa_expect('parcial','44444444-4444-4444-8444-444444444444','cccccccc-cccc-4ccc-8ccc-cccccccccccc',false);
RESET ROLE;
