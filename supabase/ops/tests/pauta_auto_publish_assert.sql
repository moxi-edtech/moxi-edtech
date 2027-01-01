-- Disposable PG17; existing historical batch fixture remains print-only.
CREATE FUNCTION public.qa_auto_path() RETURNS text LANGUAGE sql IMMUTABLE AS $$
 SELECT '11111111-1111-4111-8111-111111111111/22222222-2222-4222-8222-222222222224/33333333-3333-4333-8333-333333333333/balcao/44444444-4444-4444-8444-444444444445/cccccccc-cccc-4ccc-8ccc-cccccccccccd.pdf'
$$;
CREATE FUNCTION public.qa_auto_proof() RETURNS text LANGUAGE sql IMMUTABLE AS $$
 SELECT encode(sha256(convert_to('klasse:pauta-verificacao:v1:parcial:44444444-4444-4444-8444-444444444445:cccccccc-cccc-4ccc-8ccc-cccccccccccd','UTF8')),'hex')
$$;
CREATE FUNCTION public.qa_auto_status(expected text) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE r jsonb;
BEGIN
 r:=public.pauta_aluno_consulta_v1('parcial','44444444-4444-4444-8444-444444444445',public.qa_auto_proof());
 IF r->>'status' IS DISTINCT FROM expected THEN RAISE EXCEPTION 'AUTO_BATCH_STATUS % expected %',r,expected; END IF;
 RETURN r;
END $$;
INSERT INTO public.alunos VALUES
 ('10000000-0000-4000-8000-000000000021','11111111-1111-4111-8111-111111111111','20000000-0000-4000-8000-000000000021',NULL),
 ('10000000-0000-4000-8000-000000000022','11111111-1111-4111-8111-111111111111','20000000-0000-4000-8000-000000000022',NULL);
INSERT INTO public.escola_users VALUES
 ('11111111-1111-4111-8111-111111111111','20000000-0000-4000-8000-000000000021','aluno'),
 ('11111111-1111-4111-8111-111111111111','20000000-0000-4000-8000-000000000022','aluno');
INSERT INTO public.matriculas VALUES
 ('30000000-0000-4000-8000-000000000021','10000000-0000-4000-8000-000000000021','11111111-1111-4111-8111-111111111111','22222222-2222-4222-8222-222222222224','77777777-7777-4777-8777-777777777777','ativo',true),
 ('30000000-0000-4000-8000-000000000022','10000000-0000-4000-8000-000000000022','11111111-1111-4111-8111-111111111111','22222222-2222-4222-8222-222222222224','77777777-7777-4777-8777-777777777777','ativo',true);
INSERT INTO public.pautas_oficiais(id,escola_id,turma_id,periodo_letivo_id,tipo,pdf_path,status,hash)
 VALUES('66666666-6666-4666-8666-666666666669','11111111-1111-4111-8111-111111111111','22222222-2222-4222-8222-222222222224','33333333-3333-4333-8333-333333333333','trimestral','','PROCESSING','cccccccc-cccc-4ccc-8ccc-cccccccccccd');
INSERT INTO public.pautas_lote_jobs VALUES
 ('88888888-8888-4888-8888-888888888889','11111111-1111-4111-8111-111111111111','33333333-3333-4333-8333-333333333333','77777777-7777-4777-8777-777777777777','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb','trimestral','PROCESSING',NULL);
INSERT INTO public.pautas_lote_itens VALUES
 ('44444444-4444-4444-8444-444444444445','88888888-8888-4888-8888-888888888889','22222222-2222-4222-8222-222222222224',public.qa_auto_path(),'PROCESSING',NULL,NULL);
INSERT INTO public.balcao_academic_operacoes(id,chave,actor_id,escola_id,acao,payload,resultado,matricula_id)
 SELECT gen_random_uuid(),i.id,j.created_by,j.escola_id,'preparar_publicacao',
 jsonb_build_object('job_id',j.id,'turma_id',i.turma_id,'periodo_id',j.periodo_letivo_id,'tipo',j.tipo),
 jsonb_build_object('id','66666666-6666-4666-8666-666666666669','status','PROCESSING','pdf_path',i.pdf_path,'token','cccccccc-cccc-4ccc-8ccc-cccccccccccd'),
 '30000000-0000-4000-8000-000000000021'
 FROM public.pautas_lote_itens i JOIN public.pautas_lote_jobs j ON j.id=i.job_id WHERE i.id='44444444-4444-4444-8444-444444444445';
INSERT INTO storage.objects(bucket_id,name,metadata,user_metadata) VALUES('pautas_oficiais_fechadas',public.qa_auto_path(),'{"mimetype":"application/pdf","size":15000}',
 jsonb_build_object('klasse_pauta_verificacao','v1','klasse_pauta_kind','parcial','klasse_pauta_sha256',repeat('e',64)));
CREATE FUNCTION public.qa_auto_submit() RETURNS boolean LANGUAGE sql AS $$
 SELECT public.pauta_aluno_snapshot_prepare_v1('66666666-6666-4666-8666-666666666669','cccccccc-cccc-4ccc-8ccc-cccccccccccd',public.qa_auto_path(),repeat('e',64),
 '[{"aluno_id":"10000000-0000-4000-8000-000000000021","disciplinas":[{"nome":"Matemática","componentes":[{"codigo":"MAC","valor":0},{"codigo":"NPT","valor":null},{"codigo":"MT","valor":null}]}]},
   {"aluno_id":"10000000-0000-4000-8000-000000000022","disciplinas":[{"nome":"Física","componentes":[{"codigo":"MAC","valor":12},{"codigo":"NPT","valor":16},{"codigo":"MT","valor":14}]}]}]'::jsonb)
$$;
UPDATE public.pautas_lote_jobs SET cancel_requested_at=now() WHERE id='88888888-8888-4888-8888-888888888889';
SET ROLE service_role; SET qa.role='service_role';
DO $$ BEGIN
 BEGIN PERFORM public.qa_auto_submit(); RAISE EXCEPTION 'CANCELLED_BATCH_PREPARED';
 EXCEPTION WHEN insufficient_privilege THEN IF SQLERRM<>'PAUTA_ALUNO_BATCH_SCOPE' THEN RAISE; END IF; END;
END $$;
RESET ROLE;
UPDATE public.pautas_lote_jobs SET cancel_requested_at=NULL WHERE id='88888888-8888-4888-8888-888888888889';
SET ROLE service_role; SET qa.role='service_role';
DO $$ BEGIN
 IF public.qa_auto_submit() IS DISTINCT FROM true OR public.qa_auto_submit() IS DISTINCT FROM true THEN RAISE EXCEPTION 'BATCH_RECEIPT_FAILED'; END IF;
END $$;
RESET ROLE;
SET ROLE authenticated; SET qa.role='authenticated'; SET qa.uid='20000000-0000-4000-8000-000000000021'; SET qa.live='yes'; SET qa.school='11111111-1111-4111-8111-111111111111';
SELECT public.qa_auto_status('unavailable');
RESET ROLE;
-- Emulate confirmation and terminal job state in this disposable schema;
-- the real authenticated HTTP workflow exercises actual worker confirmation.
UPDATE public.balcao_academic_operacoes SET resultado=resultado||'{"status":"SUCCESS","partial":true}' WHERE chave='44444444-4444-4444-8444-444444444445';
UPDATE public.pautas_oficiais SET status='PENDING' WHERE id='66666666-6666-4666-8666-666666666669';
UPDATE public.pautas_lote_itens SET status='SUCCESS',checksum_sha256=repeat('e',64) WHERE id='44444444-4444-4444-8444-444444444445';
SET ROLE authenticated; SELECT public.qa_auto_status('unavailable'); RESET ROLE;
UPDATE public.pautas_lote_jobs SET status='SUCCESS' WHERE id='88888888-8888-4888-8888-888888888889';
SET ROLE anon;
DO $$ DECLARE v jsonb; old jsonb; BEGIN
 v:=public.pauta_validacao_publica_v1('parcial','44444444-4444-4444-8444-444444444445',public.qa_auto_proof());
 IF v->>'publicado_para_alunos' IS DISTINCT FROM 'true' OR v::text LIKE '%Matemática%' OR v::text LIKE '%Física%' THEN RAISE EXCEPTION 'MISSING_AUTO_CTA_OR_PUBLIC_GRADES'; END IF;
 old:=public.pauta_validacao_publica_v1('parcial','44444444-4444-4444-8444-444444444444',
  encode(sha256(convert_to('klasse:pauta-verificacao:v1:parcial:44444444-4444-4444-8444-444444444444:cccccccc-cccc-4ccc-8ccc-cccccccccccc','UTF8')),'hex'));
 IF old->>'publicado_para_alunos' IS DISTINCT FROM 'false' THEN RAISE EXCEPTION 'LEGACY_BATCH_RETROACTIVE_PUBLICATION'; END IF;
END $$;
RESET ROLE;
SET ROLE authenticated; SET qa.role='authenticated';
DO $$ DECLARE r jsonb; BEGIN
 r:=public.qa_auto_status('available');
 IF r::text LIKE '%Física%' OR r->'disciplinas'->0->'componentes'->0->>'valor'<>'0'
 OR r->'disciplinas'->0->'componentes'->1->'valor'<>'null'::jsonb THEN RAISE EXCEPTION 'WRONG_PARTIAL_VALUES'; END IF;
END $$;
SET qa.uid='20000000-0000-4000-8000-000000000022';
DO $$ DECLARE r jsonb; BEGIN
 r:=public.qa_auto_status('available'); IF r::text LIKE '%Matemática%' OR r->'disciplinas'->0->>'nome'<>'Física' THEN RAISE EXCEPTION 'OTHER_STUDENT_LEAK'; END IF;
END $$;
SET qa.uid='20000000-0000-4000-8000-000000000003'; SELECT public.qa_auto_status('absent');
SET qa.uid='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'; SELECT public.qa_auto_status('denied');
SET qa.uid='20000000-0000-4000-8000-000000000004'; SET qa.school='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'; SELECT public.qa_auto_status('denied');
SET qa.uid='20000000-0000-4000-8000-000000000021'; SET qa.school='11111111-1111-4111-8111-111111111111'; SET qa.live='no'; SELECT public.qa_auto_status('denied');
SET qa.live='yes'; RESET ROLE;
UPDATE public.pautas_lote_jobs SET cancel_requested_at=now() WHERE id='88888888-8888-4888-8888-888888888889';
SET ROLE authenticated; SELECT public.qa_auto_status('unavailable'); RESET ROLE;
UPDATE public.pautas_lote_jobs SET cancel_requested_at=NULL WHERE id='88888888-8888-4888-8888-888888888889';
UPDATE public.pautas_lote_itens SET checksum_sha256=repeat('f',64) WHERE id='44444444-4444-4444-8444-444444444445';
SET ROLE authenticated; SELECT public.qa_auto_status('unavailable'); RESET ROLE;
UPDATE public.pautas_lote_itens SET checksum_sha256=repeat('e',64) WHERE id='44444444-4444-4444-8444-444444444445';
UPDATE public.pautas_oficiais SET pdf_path='next-official.pdf',status='SUCCESS' WHERE id='66666666-6666-4666-8666-666666666669';
SET ROLE authenticated; SELECT public.qa_auto_status('unavailable'); RESET ROLE;
