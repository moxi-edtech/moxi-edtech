-- Extension of the teacher PG17 disposable fixture. No production data.
ALTER TABLE public.turmas ADD COLUMN IF NOT EXISTS ano_letivo integer;
UPDATE public.turmas t SET ano_letivo=y.ano FROM public.anos_letivos y WHERE y.id=t.ano_letivo_id AND y.escola_id=t.escola_id;
ALTER TABLE public.curso_matriz ADD COLUMN IF NOT EXISTS classificacao text DEFAULT 'core',
 ADD COLUMN IF NOT EXISTS periodos_ativos integer[] DEFAULT ARRAY[1,2,3],
 ADD COLUMN IF NOT EXISTS avaliacao_mode text DEFAULT 'inherit_school',
 ADD COLUMN IF NOT EXISTS avaliacao_disciplina_id uuid,
 ADD COLUMN IF NOT EXISTS avaliacao_modelo_id uuid,
 ADD COLUMN IF NOT EXISTS conta_para_media_med boolean DEFAULT true,
 ADD COLUMN IF NOT EXISTS created_at timestamptz DEFAULT now(),
 ADD COLUMN IF NOT EXISTS ordem integer DEFAULT 1;
ALTER TABLE public.turma_disciplinas ALTER COLUMN id SET DEFAULT gen_random_uuid(),
 ADD COLUMN IF NOT EXISTS classificacao text,
 ADD COLUMN IF NOT EXISTS periodos_ativos integer[],
 ADD COLUMN IF NOT EXISTS avaliacao_mode text,
 ADD COLUMN IF NOT EXISTS avaliacao_disciplina_id uuid,
 ADD COLUMN IF NOT EXISTS modelo_avaliacao_id uuid,
 ADD COLUMN IF NOT EXISTS conta_para_media_med boolean;
CREATE UNIQUE INDEX joint_offering_key ON public.turma_disciplinas(escola_id,turma_id,curso_matriz_id);
CREATE TABLE public.periodos_letivos(id uuid PRIMARY KEY,escola_id uuid NOT NULL,ano_letivo_id uuid NOT NULL,tipo text NOT NULL,numero smallint NOT NULL);
CREATE TABLE public.modelos_avaliacao(id uuid PRIMARY KEY,escola_id uuid NOT NULL,is_default boolean,updated_at timestamptz DEFAULT now());
CREATE TABLE public.avaliacoes(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),escola_id uuid NOT NULL,turma_disciplina_id uuid REFERENCES public.turma_disciplinas,periodo_letivo_id uuid REFERENCES public.periodos_letivos,ano_letivo integer,trimestre smallint,nome text,tipo text,peso numeric,nota_max numeric,UNIQUE(escola_id,turma_disciplina_id,ano_letivo,trimestre,tipo));
CREATE TABLE public.notas(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),avaliacao_id uuid REFERENCES public.avaliacoes,valor numeric);
CREATE FUNCTION public.has_access_to_escola(uuid) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT auth.uid() IS NOT NULL AND $1=public.current_tenant_escola_id() $$;
-- Only the existing preflight validator is simulated. Both new candidate
-- engines and the existing assignment/workload and timetable RPCs are real.
CREATE FUNCTION public.curriculo_publish_single(p_escola_id uuid,p_curso_id uuid,p_ano_letivo_id uuid,p_version integer,p_rebuild_turmas boolean,p_classe_id uuid)
RETURNS TABLE(ok boolean,message text,published_curriculo_id uuid,previous_published_curriculo_id uuid,pendencias jsonb,pendencias_count integer)
LANGUAGE plpgsql AS $$
DECLARE target uuid; prev uuid;
BEGIN
 IF p_rebuild_turmas THEN RAISE EXCEPTION 'DESTRUCTIVE_LOW_LEVEL_CALL'; END IF;
 SELECT id INTO target FROM public.curso_curriculos WHERE escola_id=p_escola_id AND curso_id=p_curso_id AND ano_letivo_id=p_ano_letivo_id AND version=p_version AND classe_id=p_classe_id;
 SELECT id INTO prev FROM public.curso_curriculos WHERE escola_id=p_escola_id AND curso_id=p_curso_id AND ano_letivo_id=p_ano_letivo_id AND status='published' AND classe_id=p_classe_id;
 IF target IS NULL THEN RETURN QUERY SELECT false,'not found',NULL::uuid,NULL::uuid,'[]'::jsonb,0; RETURN; END IF;
 UPDATE public.curso_curriculos SET status='archived' WHERE id=prev AND id<>target;
 UPDATE public.curso_curriculos SET status='published' WHERE id=target;
 RETURN QUERY SELECT true,'published',target,prev,'[]'::jsonb,0;
END $$;
CREATE FUNCTION public.curriculo_publish_legacy(p_escola_id uuid,p_curso_id uuid,p_ano_letivo_id uuid,p_version integer,p_rebuild_turmas boolean)
RETURNS TABLE(ok boolean,message text,published_curriculo_id uuid,previous_published_curriculo_id uuid,pendencias jsonb,pendencias_count integer)
LANGUAGE sql AS $$ SELECT false,'legacy fixture not available',NULL::uuid,NULL::uuid,'[]'::jsonb,0 $$;
INSERT INTO public.periodos_letivos SELECT sync_fixture_id(500+y.ano-2025+CASE WHEN y.escola_id=sync_fixture_id(2) THEN 100 ELSE 0 END+10*n),y.escola_id,y.id,'TRIMESTRE',n FROM public.anos_letivos y CROSS JOIN generate_series(1,3)n;
INSERT INTO public.curso_curriculos(id,escola_id,ano_letivo_id,curso_id,classe_id,status,version)
SELECT sync_fixture_id(440),escola_id,ano_letivo_id,curso_id,classe_id,'draft',2 FROM public.curso_curriculos WHERE id=sync_fixture_id(40);
INSERT INTO public.curso_matriz(id,escola_id,curso_id,classe_id,disciplina_id,curso_curriculo_id,carga_horaria_semanal,ativo,entra_no_horario,classificacao,periodos_ativos,avaliacao_mode,avaliacao_disciplina_id,avaliacao_modelo_id,conta_para_media_med,ordem)
SELECT CASE WHEN id=sync_fixture_id(50) THEN sync_fixture_id(450) ELSE sync_fixture_id(451) END,escola_id,curso_id,classe_id,disciplina_id,sync_fixture_id(440),carga_horaria_semanal,ativo,entra_no_horario,classificacao,periodos_ativos,avaliacao_mode,avaliacao_disciplina_id,avaliacao_modelo_id,conta_para_media_med,ordem
FROM public.curso_matriz WHERE curso_curriculo_id=sync_fixture_id(40);
UPDATE public.escola_users SET papel='admin' WHERE user_id IN(sync_fixture_id(100),sync_fixture_id(101));
GRANT SELECT ON public.escola_users TO authenticated;
GRANT SELECT,INSERT,UPDATE,DELETE ON public.curso_curriculos,public.curso_matriz,public.turmas,public.anos_letivos,public.periodos_letivos,public.modelos_avaliacao,public.avaliacoes TO authenticated;
DO $rls$ DECLARE t text; BEGIN
 FOR t IN SELECT unnest(ARRAY['curso_curriculos','curso_matriz','turmas','anos_letivos','periodos_letivos','modelos_avaliacao','avaliacoes']) LOOP
  EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',t);
  EXECUTE format('CREATE POLICY joint_tenant ON public.%I TO authenticated USING(escola_id=public.current_tenant_escola_id()) WITH CHECK(escola_id=public.current_tenant_escola_id())',t);
 END LOOP;
END $rls$;
-- Establish existing official teacher and note, via actual assignment engine.
BEGIN;
SELECT set_config('app.test_uid',sync_fixture_id(100)::text,true),set_config('app.test_school',sync_fixture_id(1)::text,true),set_config('request.jwt.claim.role','authenticated',true);
SET LOCAL ROLE authenticated;
SELECT * FROM public.assign_professor_turma_disciplina_atomic(sync_fixture_id(1),sync_fixture_id(20),sync_fixture_id(50),sync_fixture_id(90));
COMMIT;
INSERT INTO public.avaliacoes(id,escola_id,turma_disciplina_id,periodo_letivo_id,ano_letivo,trimestre,nome,tipo,peso,nota_max)
VALUES(sync_fixture_id(600),sync_fixture_id(1),sync_fixture_id(220),sync_fixture_id(511),2026,1,'MAC','MAC',1,20);
INSERT INTO public.notas(avaliacao_id,valor) VALUES(sync_fixture_id(600),15);

-- Model the effective attendance identity (aulas.id, turma_disciplina_id and
-- frequencias.aula_id ON DELETE CASCADE), not a made-up direct offering FK.
-- The exact hosted schema has no aula -> turma_disciplina FK, so assert the
-- join independently: preserved orphan rows must not pass this test.
CREATE TABLE public.aulas(
 id uuid PRIMARY KEY,escola_id uuid NOT NULL,turma_disciplina_id uuid NOT NULL,
 data date NOT NULL,conteudo text,professor_id uuid,status text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE public.frequencias(
 id uuid PRIMARY KEY,matricula_id uuid NOT NULL,routine_id uuid,curso_oferta_id uuid,
 data date NOT NULL,status text NOT NULL,escola_id uuid NOT NULL,
 aula_id uuid REFERENCES public.aulas(id) ON DELETE CASCADE,observacao text,periodo_letivo_id uuid,
 UNIQUE(escola_id,matricula_id,data,aula_id));
INSERT INTO public.aulas(id,escola_id,turma_disciplina_id,data,conteudo,professor_id,status)
VALUES(sync_fixture_id(610),sync_fixture_id(1),sync_fixture_id(220),DATE '2026-10-12','Aula anterior',sync_fixture_id(90),'finalizada'),
(sync_fixture_id(611),sync_fixture_id(2),sync_fixture_id(223),DATE '2026-10-12','Outra escola',sync_fixture_id(93),'finalizada');
INSERT INTO public.frequencias(id,matricula_id,data,status,escola_id,aula_id,observacao,periodo_letivo_id)
VALUES(sync_fixture_id(620),sync_fixture_id(630),DATE '2026-10-12','presente',sync_fixture_id(1),sync_fixture_id(610),'Registo anterior',sync_fixture_id(511)),
(sync_fixture_id(621),sync_fixture_id(631),DATE '2026-10-12','falta',sync_fixture_id(1),sync_fixture_id(610),'Justificação pendente',sync_fixture_id(511)),
(sync_fixture_id(622),sync_fixture_id(632),DATE '2026-10-12','presente',sync_fixture_id(2),sync_fixture_id(611),'Outra escola',NULL);
-- Keep a complete byte-for-byte snapshot independent of the publication role.
CREATE TABLE internal.joint_attendance_snapshot AS
 SELECT a.id aula_id,to_jsonb(a) aula,to_jsonb(f) frequencia
 FROM public.aulas a JOIN public.frequencias f ON f.aula_id=a.id AND f.escola_id=a.escola_id;
