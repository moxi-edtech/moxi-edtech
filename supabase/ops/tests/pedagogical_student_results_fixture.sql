-- Disposable role fixture; reuse the existing synthetic school and class topology.
CREATE SCHEMA klasse_private;
CREATE SCHEMA internal;
ALTER TABLE public.turmas ADD COLUMN nome text, ADD COLUMN turno text;
CREATE TABLE public.alunos(id uuid PRIMARY KEY,escola_id uuid,nome text,deleted_at timestamptz);
CREATE TABLE public.matriculas(id uuid PRIMARY KEY,escola_id uuid,aluno_id uuid,turma_id uuid,session_id uuid,ano_letivo int,ativo boolean,status text,numero_chamada int);
CREATE TABLE public.avaliacoes(id uuid PRIMARY KEY,escola_id uuid,turma_disciplina_id uuid,nome text,tipo text,nota_max numeric,trimestre int,ano_letivo int);
CREATE TABLE public.notas(id uuid PRIMARY KEY,escola_id uuid,matricula_id uuid,avaliacao_id uuid,valor numeric,is_isento boolean,created_at timestamptz DEFAULT now());
CREATE TABLE public.disciplinas_catalogo(id uuid PRIMARY KEY,escola_id uuid,nome text);
CREATE TABLE public.historico_anos(id uuid PRIMARY KEY,escola_id uuid,matricula_id uuid,aluno_id uuid,turma_id uuid,ano_letivo int,ano_letivo_id uuid);
CREATE TABLE public.exame_sessoes(id uuid PRIMARY KEY,escola_id uuid,ano_letivo_id uuid,turma_id uuid);
CREATE TABLE public.exame_componentes(id uuid PRIMARY KEY,escola_id uuid,exame_sessao_id uuid);
CREATE TABLE public.exame_resultados(id uuid PRIMARY KEY,escola_id uuid,matricula_id uuid,aluno_id uuid,turma_disciplina_id uuid,exame_sessao_id uuid,exame_componente_id uuid);
CREATE FUNCTION cc_security.allowed_aluno(uuid,uuid) RETURNS boolean LANGUAGE sql STABLE AS $$SELECT $2<>'71000000-0000-4000-8000-000000000003'::uuid$$;
CREATE FUNCTION klasse_private.institutional_membership_authority(uuid) RETURNS jsonb LANGUAGE sql STABLE AS $$
 SELECT CASE WHEN current_setting('test.live',true)='yes' THEN jsonb_build_object('user_id',auth.uid(),'school_id',$1,'membership_role','diretor_pedagogico','capabilities',CASE WHEN current_setting('test.grades',true)='yes' THEN jsonb_build_array('grades.read','students.read') ELSE jsonb_build_array('students.read') END) ELSE NULL END
$$;
CREATE FUNCTION klasse_private.pedagogical_domain_restricted(uuid) RETURNS boolean LANGUAGE sql STABLE AS $$SELECT current_setting('test.dp',true)='yes'$$;
CREATE FUNCTION klasse_private.pedagogical_operation_turma_scope(uuid,text,uuid,uuid) RETURNS boolean LANGUAGE sql STABLE AS $$SELECT current_setting('test.live',true)='yes' AND current_setting('test.grades',true)='yes' AND cc_security.allowed_turma($1,$3,2026) AND $4='20000000-0000-4000-8000-000000000001'::uuid$$;
CREATE FUNCTION klasse_private.pedagogical_grade_view_allowed(uuid,uuid,uuid,uuid,integer) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT current_setting('test.live',true)='yes' AND current_setting('test.grades',true)='yes' AND $1=public.current_tenant_escola_id() AND cc_security.allowed_aluno($1,$3) AND cc_security.allowed_turma($1,$4,$5)
 AND EXISTS(SELECT 1 FROM public.matriculas m WHERE m.escola_id=$1 AND m.id=$2 AND m.aluno_id=$3 AND m.turma_id=$4 AND m.ano_letivo=$5)
$$;
CREATE FUNCTION internal.klasse_history_read(uuid,uuid,uuid,uuid,uuid,text) RETURNS boolean LANGUAGE sql STABLE AS $$SELECT true$$;
INSERT INTO public.disciplinas_catalogo VALUES('50000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000001','Matemática');
INSERT INTO public.alunos SELECT ('71000000-0000-4000-8000-00000000000'||i)::uuid,'00000000-0000-4000-8000-000000000001','Aluno '||i,NULL FROM generate_series(1,3) i;
INSERT INTO public.matriculas SELECT ('72000000-0000-4000-8000-00000000000'||i)::uuid,'00000000-0000-4000-8000-000000000001',('71000000-0000-4000-8000-00000000000'||i)::uuid,CASE WHEN i=3 THEN '80000000-0000-4000-8000-000000000002'::uuid ELSE '80000000-0000-4000-8000-000000000001'::uuid END,'20000000-0000-4000-8000-000000000001',2026,true,'ativo',i FROM generate_series(1,3) i;
INSERT INTO public.avaliacoes VALUES('73000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000001','60000000-0000-4000-8000-000000000001','MAC','MAC',20,1,2026);
INSERT INTO public.notas(id,escola_id,matricula_id,avaliacao_id,valor,is_isento) VALUES
('74000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000001','72000000-0000-4000-8000-000000000001','73000000-0000-4000-8000-000000000001',0,false),
('74000000-0000-4000-8000-000000000002','00000000-0000-4000-8000-000000000001','72000000-0000-4000-8000-000000000002','73000000-0000-4000-8000-000000000001',15,false);
INSERT INTO public.historico_anos SELECT id,escola_id,id,aluno_id,turma_id,ano_letivo,session_id FROM public.matriculas;
INSERT INTO public.exame_sessoes VALUES('75000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001',NULL);
INSERT INTO public.exame_componentes VALUES('76000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000001','75000000-0000-4000-8000-000000000001');
INSERT INTO public.exame_resultados SELECT id,escola_id,id,aluno_id,CASE WHEN turma_id='80000000-0000-4000-8000-000000000001' THEN '60000000-0000-4000-8000-000000000001'::uuid ELSE '60000000-0000-4000-8000-000000000002'::uuid END,'75000000-0000-4000-8000-000000000001','76000000-0000-4000-8000-000000000001' FROM public.matriculas;
ALTER TABLE public.historico_anos ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.exame_resultados ENABLE ROW LEVEL SECURITY;
CREATE POLICY fixture_history ON public.historico_anos FOR SELECT TO authenticated USING(true);
CREATE POLICY fixture_exam ON public.exame_resultados FOR SELECT TO authenticated USING(true);
GRANT USAGE ON SCHEMA klasse_private,cc_security,auth TO authenticated;
GRANT SELECT ON public.historico_anos,public.exame_resultados,public.exame_sessoes,public.exame_componentes,public.anos_letivos,public.turma_disciplinas,public.turmas TO authenticated;
