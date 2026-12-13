-- Synthetic reduced schema: real authority/polo/calendar bodies, no signed JWT.
CREATE SCHEMA cc_security;
CREATE FUNCTION public.check_super_admin_role() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
CREATE FUNCTION public.user_has_role_in_school(p_escola_id uuid,p_roles text[]) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT EXISTS(SELECT 1 FROM public.escola_users e WHERE e.escola_id=p_escola_id AND e.user_id=auth.uid() AND e.papel=ANY(p_roles))
$$;
CREATE TABLE cc_security.enforced_schools(escola_id uuid,enabled boolean);
CREATE TABLE public.escola_polos(escola_id uuid,id uuid,ativo boolean);
CREATE TABLE public.escola_user_polos(escola_id uuid,user_id uuid,polo_id uuid);
CREATE TABLE public.escola_turma_polos(escola_id uuid,turma_id uuid,ano_letivo integer,polo_id uuid);
CREATE TABLE public.anos_letivos(id uuid PRIMARY KEY,escola_id uuid,ano integer,ativo boolean,arquivado_em timestamptz,data_inicio date,data_fim date);
CREATE TABLE public.turmas(id uuid PRIMARY KEY,escola_id uuid,session_id uuid,ano_letivo_id uuid,ano_letivo integer,curso_id uuid,status_validacao text,status_fecho text);
CREATE TABLE public.periodos_letivos(id uuid PRIMARY KEY,escola_id uuid,ano_letivo_id uuid,offering_id uuid,numero integer,data_inicio date,data_fim date);
CREATE TABLE public.professores(id uuid PRIMARY KEY,escola_id uuid,profile_id uuid);
CREATE TABLE public.turma_disciplinas(id uuid PRIMARY KEY,escola_id uuid,turma_id uuid,professor_id uuid);
CREATE TABLE public.school_education_offerings(id uuid PRIMARY KEY,escola_id uuid,course_id uuid);
ALTER TABLE public.planos_aula ADD COLUMN turma_disciplina_id uuid, ADD COLUMN professor_id uuid,
 ADD COLUMN status text DEFAULT 'enviado', ADD COLUMN tema text DEFAULT 'Preservar',
 ADD COLUMN returned_reason text, ADD COLUMN approved_by uuid, ADD COLUMN approved_at timestamptz,
 ADD COLUMN created_at timestamptz DEFAULT now(), ADD COLUMN updated_at timestamptz DEFAULT now(), ADD COLUMN updated_by uuid;
ALTER TABLE public.matriculas ADD COLUMN turma_id uuid, ADD COLUMN session_id uuid;
ALTER TABLE public.pautas_lote_jobs ADD COLUMN tipo text, ADD COLUMN documento_tipo text, ADD COLUMN periodo_letivo_id uuid;
ALTER TABLE public.pautas_lote_itens ADD COLUMN turma_id uuid;
CREATE TABLE public.frequencias(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),escola_id uuid,matricula_id uuid,periodo_letivo_id uuid,data date,status text);
CREATE TABLE public.frequencia_status_periodo(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),escola_id uuid,matricula_id uuid,periodo_letivo_id uuid,turma_id uuid,status text);
CREATE TABLE public.calendario_eventos(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),escola_id uuid,ano_letivo_id uuid,nome text);
CREATE TABLE public.calendario_avaliacoes(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),escola_id uuid,ano_letivo_id uuid,periodo_letivo_id uuid,turma_id uuid,turma_disciplina_id uuid,
 tipo text DEFAULT 'Teste',descricao text,data date,inicio time DEFAULT '08:00',fim time DEFAULT '09:00',estado text DEFAULT 'rascunho',
 created_at timestamptz DEFAULT now(),created_by uuid,updated_at timestamptz DEFAULT now(),updated_by uuid,published_at timestamptz,published_by uuid,
 realizacao_confirmada_em timestamptz,realizacao_confirmada_por uuid,realizacao_revisao_motivo text);
DO $$ DECLARE rel text;
BEGIN
 FOREACH rel IN ARRAY ARRAY['anos_letivos','turmas','periodos_letivos','professores','turma_disciplinas','school_education_offerings','frequencias','frequencia_status_periodo','calendario_eventos','calendario_avaliacoes'] LOOP
  EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',rel);
  EXECUTE format('GRANT SELECT,INSERT,UPDATE,DELETE ON public.%I TO authenticated',rel);
  EXECUTE format('CREATE POLICY fixture_tenant ON public.%I FOR SELECT TO authenticated USING(escola_id=public.current_tenant_escola_id())',rel);
  EXECUTE format('CREATE POLICY fixture_legacy_write ON public.%I FOR ALL TO authenticated USING(escola_id=public.current_tenant_escola_id() AND public.user_has_role_in_school(escola_id,ARRAY[''admin_financeiro'',''secretaria''])) WITH CHECK(escola_id=public.current_tenant_escola_id() AND public.user_has_role_in_school(escola_id,ARRAY[''admin_financeiro'',''secretaria'']))',rel);
  EXECUTE format('CREATE POLICY fixture_live ON public.%I AS RESTRICTIVE FOR ALL TO authenticated USING(public.klasse_auth_session_live()) WITH CHECK(public.klasse_auth_session_live())',rel);
 END LOOP;
END $$;
-- The real calendar has no broad tenant-only SELECT; pedagogical read must be explicit.
DROP POLICY fixture_tenant ON public.calendario_avaliacoes;
GRANT USAGE ON SCHEMA cc_security TO authenticated;
GRANT SELECT ON public.escolas,public.escola_polos,public.escola_user_polos,public.escola_turma_polos,cc_security.enforced_schools TO authenticated;
INSERT INTO public.anos_letivos VALUES
 ('a0000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000001',2026,true,NULL,current_date-100,current_date+100),
 ('a0000000-0000-4000-8000-000000000002','00000000-0000-4000-8000-000000000001',2025,false,now(),current_date-500,current_date-101),
 ('a0000000-0000-4000-8000-000000000003','00000000-0000-4000-8000-000000000002',2026,true,NULL,current_date-100,current_date+100);
INSERT INTO public.turmas
 SELECT ('b0000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,y.escola_id,y.id,y.id,y.ano,NULL,'ativo','ABERTO'
 FROM generate_series(1,4) n JOIN public.anos_letivos y ON y.id=('a0000000-0000-4000-8000-'||lpad((CASE n WHEN 3 THEN 2 WHEN 4 THEN 3 ELSE 1 END)::text,12,'0'))::uuid;
INSERT INTO public.periodos_letivos SELECT ('c0000000-0000-4000-8000-'||right(id::text,12))::uuid,escola_id,id,NULL,1,data_inicio,data_fim FROM public.anos_letivos;
INSERT INTO public.professores VALUES('d0000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000003');
INSERT INTO public.turma_disciplinas SELECT ('e0000000-0000-4000-8000-'||right(id::text,12))::uuid,escola_id,id,'d0000000-0000-4000-8000-000000000001' FROM public.turmas;
INSERT INTO cc_security.enforced_schools VALUES('00000000-0000-4000-8000-000000000001',true);
INSERT INTO public.escola_polos VALUES
 ('00000000-0000-4000-8000-000000000001','f0000000-0000-4000-8000-000000000001',true),
 ('00000000-0000-4000-8000-000000000001','f0000000-0000-4000-8000-000000000002',true);
INSERT INTO public.escola_user_polos VALUES('00000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001','f0000000-0000-4000-8000-000000000001');
INSERT INTO public.escola_turma_polos SELECT escola_id,id,ano_letivo,('f0000000-0000-4000-8000-'||lpad((CASE WHEN right(id::text,1)='2' THEN 2 ELSE 1 END)::text,12,'0'))::uuid FROM public.turmas WHERE escola_id='00000000-0000-4000-8000-000000000001';
UPDATE public.planos_aula SET turma_disciplina_id='e0000000-0000-4000-8000-000000000001',professor_id='d0000000-0000-4000-8000-000000000001';
INSERT INTO public.planos_aula(id,escola_id,turma_disciplina_id,professor_id)
 VALUES('21000000-0000-4000-8000-000000000002','00000000-0000-4000-8000-000000000001','e0000000-0000-4000-8000-000000000002','d0000000-0000-4000-8000-000000000001'),
 ('21000000-0000-4000-8000-000000000003','00000000-0000-4000-8000-000000000001','e0000000-0000-4000-8000-000000000003','d0000000-0000-4000-8000-000000000001'),
 ('21000000-0000-4000-8000-000000000004','00000000-0000-4000-8000-000000000001','e0000000-0000-4000-8000-000000000001','d0000000-0000-4000-8000-000000000001');
INSERT INTO public.matriculas(id,escola_id,turma_id,session_id) SELECT ('91000000-0000-4000-8000-'||right(id::text,12))::uuid,escola_id,id,session_id FROM public.turmas;
INSERT INTO public.frequencias(escola_id,matricula_id,periodo_letivo_id,data,status) SELECT escola_id,id,('c0000000-0000-4000-8000-'||right(session_id::text,12))::uuid,current_date,'presente' FROM public.matriculas;
INSERT INTO public.frequencia_status_periodo(escola_id,matricula_id,periodo_letivo_id,turma_id,status) SELECT escola_id,id,('c0000000-0000-4000-8000-'||right(session_id::text,12))::uuid,turma_id,'regular' FROM public.matriculas;
INSERT INTO public.calendario_eventos(escola_id,ano_letivo_id,nome) SELECT escola_id,id,'MED' FROM public.anos_letivos;
INSERT INTO public.calendario_avaliacoes(id,escola_id,ano_letivo_id,periodo_letivo_id,turma_id,turma_disciplina_id,data)
 SELECT ('92000000-0000-4000-8000-'||right(id::text,12))::uuid,escola_id,session_id,('c0000000-0000-4000-8000-'||right(session_id::text,12))::uuid,id,('e0000000-0000-4000-8000-'||right(id::text,12))::uuid,current_date-1 FROM public.turmas;
CREATE TABLE public.fixture_calendar_meta AS SELECT oid,proowner,proacl,prosecdef,prorettype FROM pg_proc WHERE false;
