-- Disposable PostgreSQL only. Actor scope is reduced; real JWT/polo/queue
-- authorization and rendering run in pedagogical-documents-agenda-http.yml.
CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
CREATE SCHEMA internal; CREATE SCHEMA klasse_private; CREATE SCHEMA auth;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT '00000000-0000-4000-8000-000000000004'::uuid $$;
CREATE TABLE public.anos_letivos(id uuid PRIMARY KEY, escola_id uuid, ano int, data_inicio date,data_fim date);
CREATE TABLE public.calendarios_oficiais_anos(ano_base int,estado text,data_inicio date,data_fim date);
CREATE TABLE public.calendario_templates(id uuid PRIMARY KEY,ano_base int,calendario_canonico_ano int,is_oficial boolean,estado text,subsistema text);
CREATE TABLE public.calendario_template_items(id uuid PRIMARY KEY,template_id uuid,tipo text,numero int,data_inicio date,data_fim date,peso numeric,nome text);
CREATE TABLE public.periodos_letivos(id uuid PRIMARY KEY,escola_id uuid,ano_letivo_id uuid,offering_id uuid,tipo text,numero int,trava_notas_em timestamptz,source_template_id uuid,source_item_id uuid,data_inicio date,data_fim date,peso numeric);
CREATE TABLE public.cursos(id uuid,escola_id uuid);
CREATE TABLE public.school_education_offerings(id uuid,escola_id uuid,course_id uuid,status text,education_subsystem text);
CREATE TABLE public.school_offering_med_year_profiles(escola_id uuid,offering_id uuid,ano_letivo_id uuid,calendar_profile_id uuid);
CREATE TABLE public.calendario_eventos(escola_id uuid,ano_letivo_id uuid,source_template_id uuid,source_item_id uuid,tipo text,nome text,data_inicio date,data_fim date);
CREATE TABLE public.pautas_lote_jobs(id uuid DEFAULT gen_random_uuid() PRIMARY KEY,escola_id uuid,created_by uuid,tipo text,documento_tipo text,ano_letivo_id uuid,periodo_letivo_id uuid,status text,total_turmas int,idempotency_key text,cancel_requested_at timestamptz);
CREATE TABLE public.pautas_lote_itens(job_id uuid,turma_id uuid,status text);
CREATE TABLE public.audit_logs(escola_id uuid,actor_id uuid,action text,entity text,entity_id text,portal text,details jsonb);
CREATE FUNCTION klasse_private.pedagogical_document_turma_scope(p_school uuid,p_year uuid,p_turma uuid,p_cap text,p_active boolean) RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT p_school='00000000-0000-4000-8000-000000000001'::uuid AND p_turma='00000000-0000-4000-8000-000000000003'::uuid AND p_cap='documents.academic.issue'
$$;
INSERT INTO public.anos_letivos VALUES('00000000-0000-4000-8000-000000000002','00000000-0000-4000-8000-000000000001',2026,'2026-09-01','2027-07-31');
INSERT INTO public.calendarios_oficiais_anos VALUES(2026,'PUBLICADO','2026-09-01','2027-07-31');
INSERT INTO public.calendario_templates VALUES('00000000-0000-4000-8000-000000000005',2026,2026,true,'PUBLICADO','geral');
INSERT INTO public.calendario_template_items SELECT ('00000000-0000-4000-8000-00000000001'||i)::uuid,'00000000-0000-4000-8000-000000000005','PERIODO_LETIVO',i,'2026-09-01'::date+(i-1)*75,'2026-09-01'::date+i*75,1,'Trimestre '||i FROM generate_series(1,3) i;
INSERT INTO public.periodos_letivos SELECT ('00000000-0000-4000-8000-00000000002'||numero)::uuid,'00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000002',null,'TRIMESTRE',numero,'2027-07-30',template_id,id,data_inicio,data_fim,peso FROM public.calendario_template_items;
INSERT INTO public.cursos VALUES('00000000-0000-4000-8000-000000000006','00000000-0000-4000-8000-000000000001');
INSERT INTO public.school_education_offerings VALUES('00000000-0000-4000-8000-000000000007','00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000006','active','geral');
INSERT INTO public.school_offering_med_year_profiles VALUES('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000007','00000000-0000-4000-8000-000000000002','00000000-0000-4000-8000-000000000005');
INSERT INTO public.calendario_eventos SELECT '00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000002',template_id,id,tipo,nome,data_inicio,data_fim FROM public.calendario_template_items;
