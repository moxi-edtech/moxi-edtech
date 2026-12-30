-- Disposable PG17 only. Shape matches the installed read contracts; no real data.
CREATE ROLE anon;
CREATE ROLE authenticated;
CREATE ROLE service_role;
CREATE SCHEMA storage;
CREATE SCHEMA internal;
CREATE TABLE public.escolas(id uuid PRIMARY KEY,nome text);
CREATE TABLE public.anos_letivos(id uuid PRIMARY KEY,escola_id uuid,ano integer);
CREATE TABLE public.turmas(id uuid PRIMARY KEY,escola_id uuid,session_id uuid,nome text);
CREATE TABLE public.periodos_letivos(id uuid PRIMARY KEY,escola_id uuid,ano_letivo_id uuid,numero integer);
CREATE TABLE public.pautas_oficiais(id uuid PRIMARY KEY,escola_id uuid,turma_id uuid,periodo_letivo_id uuid,tipo text,pdf_path text,status text,generated_at timestamptz,hash text);
CREATE TABLE public.pautas_lote_jobs(id uuid PRIMARY KEY,escola_id uuid,periodo_letivo_id uuid,ano_letivo_id uuid,created_by uuid,tipo text,status text,cancel_requested_at timestamptz);
CREATE TABLE public.pautas_lote_itens(id uuid PRIMARY KEY,job_id uuid,turma_id uuid,pdf_path text,status text,checksum_sha256 text,artifact_expires_at timestamptz);
CREATE TABLE public.balcao_academic_operacoes(id uuid PRIMARY KEY,chave uuid,actor_id uuid,escola_id uuid,acao text,payload jsonb,resultado jsonb);
CREATE TABLE storage.objects(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),bucket_id text,name text,created_at timestamptz DEFAULT now(),metadata jsonb,user_metadata jsonb,archived_at timestamptz,is_delete_marker boolean DEFAULT false,UNIQUE(bucket_id,name));
-- RLS not weakened or modified by candidate; roles have NO table grants.
ALTER TABLE public.pautas_oficiais ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pautas_lote_itens ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.balcao_academic_operacoes ENABLE ROW LEVEL SECURITY;
ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;

INSERT INTO public.escolas VALUES ('11111111-1111-4111-8111-111111111111','Escola fictícia'),('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','Outra escola');
INSERT INTO public.anos_letivos VALUES ('77777777-7777-4777-8777-777777777777','11111111-1111-4111-8111-111111111111',2026);
INSERT INTO public.turmas VALUES ('22222222-2222-4222-8222-222222222222','11111111-1111-4111-8111-111111111111','77777777-7777-4777-8777-777777777777','10 A'),('22222222-2222-4222-8222-222222222224','11111111-1111-4111-8111-111111111111','77777777-7777-4777-8777-777777777777','10 B');
INSERT INTO public.periodos_letivos VALUES ('33333333-3333-4333-8333-333333333333','11111111-1111-4111-8111-111111111111','77777777-7777-4777-8777-777777777777',1);

INSERT INTO public.pautas_oficiais VALUES
 ('66666666-6666-4666-8666-666666666666','11111111-1111-4111-8111-111111111111','22222222-2222-4222-8222-222222222222','33333333-3333-4333-8333-333333333333',
  'trimestral','11111111-1111-4111-8111-111111111111/22222222-2222-4222-8222-222222222222/33333333-3333-4333-8333-333333333333/balcao/99999999-9999-4999-8999-999999999999/55555555-5555-4555-8555-555555555555.pdf','PROCESSING',now(),'55555555-5555-4555-8555-555555555555');
INSERT INTO storage.objects(bucket_id,name,metadata,user_metadata)
 SELECT 'pautas_oficiais_fechadas',pdf_path,'{"mimetype":"application/pdf","size":15000}'::jsonb,
    jsonb_build_object('klasse_pauta_verificacao','v1','klasse_pauta_kind','oficial','klasse_pauta_sha256',repeat('a',64))
 FROM public.pautas_oficiais;

INSERT INTO public.pautas_lote_jobs VALUES
 ('88888888-8888-4888-8888-888888888888','11111111-1111-4111-8111-111111111111','33333333-3333-4333-8333-333333333333','77777777-7777-4777-8777-777777777777','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb','trimestral','PROCESSING',NULL);
INSERT INTO public.pautas_lote_itens VALUES
 ('44444444-4444-4444-8444-444444444444','88888888-8888-4888-8888-888888888888','22222222-2222-4222-8222-222222222224',
 '11111111-1111-4111-8111-111111111111/22222222-2222-4222-8222-222222222224/33333333-3333-4333-8333-333333333333/balcao/44444444-4444-4444-8444-444444444444/cccccccc-cccc-4ccc-8ccc-cccccccccccc.pdf','SUCCESS',repeat('b',64),NULL);
INSERT INTO storage.objects(bucket_id,name,metadata,user_metadata)
 SELECT 'pautas_oficiais_fechadas',pdf_path,'{"mimetype":"application/pdf","size":12000}'::jsonb,
    jsonb_build_object('klasse_pauta_verificacao','v1','klasse_pauta_kind','parcial','klasse_pauta_sha256',repeat('b',64))
 FROM public.pautas_lote_itens;
INSERT INTO public.balcao_academic_operacoes
 SELECT gen_random_uuid(),i.id,j.created_by,j.escola_id,'preparar_publicacao',
 jsonb_build_object('job_id',j.id,'turma_id',i.turma_id,'periodo_id',j.periodo_letivo_id,'tipo',j.tipo),
 jsonb_build_object('status','SUCCESS','partial',true,'pdf_path',i.pdf_path,'token','cccccccc-cccc-4ccc-8ccc-cccccccccccc','private_payload','Nome de aluno fictício e nota 20')
 FROM public.pautas_lote_itens i JOIN public.pautas_lote_jobs j ON j.id=i.job_id;
