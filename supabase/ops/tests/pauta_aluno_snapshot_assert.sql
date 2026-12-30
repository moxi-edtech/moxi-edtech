CREATE FUNCTION public.qa_aluno_status(expected text, token text DEFAULT '55555555-5555-4555-8555-555555555555') RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE d jsonb;
BEGIN
 d:=public.pauta_aluno_consulta_v1('oficial','66666666-6666-4666-8666-666666666666', public.qa_aluno_proof(token));
 IF d->>'status' IS DISTINCT FROM expected THEN RAISE EXCEPTION 'unexpected student result % expected %',d,expected; END IF;
 IF d::text ~ '(aluno_id|matricula_id|pdf_path|checksum|10000000-|30000000-)' THEN RAISE EXCEPTION 'private metadata leaked'; END IF;
 RETURN d;
END $$;
-- Only service role prepare; no raw table grants even for authenticated or service role.
DO $$ BEGIN
 IF has_function_privilege('anon','public.pauta_aluno_consulta_v1(text,uuid,text)','EXECUTE')
 OR has_function_privilege('authenticated','public.pauta_aluno_snapshot_prepare_v1(uuid,uuid,text,text,jsonb)','EXECUTE')
 OR has_function_privilege('service_role','public.pauta_aluno_consulta_v1(text,uuid,text)','EXECUTE')
 OR has_table_privilege('anon','internal.pauta_aluno_notas_v1','SELECT')
 OR has_table_privilege('authenticated','internal.pauta_aluno_notas_v1','SELECT')
 OR has_table_privilege('service_role','internal.pauta_aluno_notas_v1','SELECT')
 THEN RAISE EXCEPTION 'raw or elevated privilege'; END IF;
 IF (SELECT count(*) FROM internal.pauta_aluno_edicoes_v1)<>1 OR (SELECT count(*) FROM internal.pauta_aluno_notas_v1)<>2 THEN RAISE EXCEPTION 'concurrent prepare duplicated'; END IF;
END $$;
SET ROLE service_role;
SET qa.role='service_role';
DO $$ BEGIN
 IF public.qa_aluno_submit() IS DISTINCT FROM true THEN RAISE EXCEPTION 'idempotent retry failed'; END IF;
 BEGIN PERFORM public.qa_aluno_submit(jsonb_set(public.qa_aluno_roster(),'{0,disciplinas,0,componentes,0,valor}','18')); RAISE EXCEPTION 'revised immutable row accepted';
 EXCEPTION WHEN unique_violation THEN NULL; END;
END $$;
RESET ROLE;
SET ROLE authenticated;
SET qa.role='authenticated'; SET qa.uid='20000000-0000-4000-8000-000000000001'; SET qa.school='11111111-1111-4111-8111-111111111111'; SET qa.live='yes';
-- Receipt exists; publication is still PROCESSING, so not readable.
SELECT public.qa_aluno_status('unavailable');
RESET ROLE;
UPDATE public.pautas_oficiais SET status='SUCCESS';
UPDATE public.balcao_academic_operacoes SET resultado=resultado||'{"status":"SUCCESS"}'::jsonb WHERE chave='99999999-9999-4999-8999-999999999999';
SET ROLE authenticated;
DO $$ DECLARE d jsonb; BEGIN
 d:=public.qa_aluno_status('available');
 IF d->'disciplinas'->0->>'nome'<>'Matemática' OR d->'disciplinas'->0->'componentes'->0->>'valor'<>'0'
 OR d::text LIKE '%Física%' THEN RAISE EXCEPTION 'own zero or isolation failed'; END IF;
 IF public.aluno_boletim_pago(NULL,NULL,NULL) IS DISTINCT FROM false THEN RAISE EXCEPTION 'payment policy changed'; END IF;
END $$;
SET qa.uid='20000000-0000-4000-8000-000000000002';
DO $$ DECLARE d jsonb; BEGIN
 d:=public.qa_aluno_status('available');
 IF d->'disciplinas'->0->>'nome'<>'Física' OR d::text LIKE '%Matemática%' OR d->'disciplinas'->0->'componentes'->1->>'codigo'<>'NPP' THEN RAISE EXCEPTION 'technical and isolation failed'; END IF;
END $$;
SET qa.uid='20000000-0000-4000-8000-000000000003';
SELECT public.qa_aluno_status('absent');
SET qa.uid='20000000-0000-4000-8000-000000000004'; SET qa.school='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
SELECT public.qa_aluno_status('denied');
SET qa.uid='20000000-0000-4000-8000-000000000005'; SET qa.school='11111111-1111-4111-8111-111111111111';
SELECT public.qa_aluno_status('denied');
SET qa.uid='20000000-0000-4000-8000-000000000001'; SET qa.live='no';
SELECT public.qa_aluno_status('denied');
SET qa.live='yes'; SELECT public.qa_aluno_status('unavailable','dddddddd-dddd-4ddd-8ddd-dddddddddddd');
RESET ROLE;
-- A transfer does not change who was printed: included pupil still reads the
-- edition; new member in that class is absent, irrespective of live notes.
UPDATE public.matriculas SET turma_id='22222222-2222-4222-8222-222222222223' WHERE aluno_id='10000000-0000-4000-8000-000000000001';
UPDATE public.matriculas SET turma_id='22222222-2222-4222-8222-222222222222' WHERE aluno_id='10000000-0000-4000-8000-000000000003';
SET ROLE authenticated;
SELECT public.qa_aluno_status('available');
SET qa.uid='20000000-0000-4000-8000-000000000003'; SELECT public.qa_aluno_status('absent');
RESET ROLE;
-- New canonical edition has no roster receipt (no replay). Old proof is
-- superseded and new proof cannot infer historic inclusion.
INSERT INTO storage.objects(bucket_id,name,metadata,user_metadata)
 SELECT bucket_id,replace(name,'55555555-5555-4555-8555-555555555555.pdf','dddddddd-dddd-4ddd-8ddd-dddddddddddd.pdf'),metadata,user_metadata
 FROM storage.objects WHERE user_metadata->>'klasse_pauta_kind'='oficial';
UPDATE public.pautas_oficiais SET pdf_path=replace(pdf_path,'55555555-5555-4555-8555-555555555555.pdf','dddddddd-dddd-4ddd-8ddd-dddddddddddd.pdf');
SET ROLE authenticated;
SET qa.uid='20000000-0000-4000-8000-000000000001';
SELECT public.qa_aluno_status('unavailable');
SELECT public.qa_aluno_status('unknown','dddddddd-dddd-4ddd-8ddd-dddddddddddd');
RESET ROLE;
-- Partial public verification never unlocks individual notes.
UPDATE public.pautas_lote_jobs SET status='SUCCESS';
SET ROLE authenticated;
DO $$ BEGIN
 IF public.pauta_aluno_consulta_v1('parcial','44444444-4444-4444-8444-444444444444',repeat('a',64))->>'status'<>'unavailable' THEN RAISE EXCEPTION 'partial leaked'; END IF;
END $$;
RESET ROLE;
