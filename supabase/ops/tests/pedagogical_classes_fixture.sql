-- Reduced disposable schema, exact generation/materialization/assessment
-- functions installed by the runner. Existing teacher triggers are retained.
ALTER TABLE public.turmas ALTER COLUMN id SET DEFAULT gen_random_uuid();
ALTER TABLE public.turmas ADD COLUMN turma_codigo text, ADD COLUMN turma_code text, ADD COLUMN classe_num integer, ADD COLUMN letra text, ADD COLUMN capacidade_maxima integer DEFAULT 70, ADD COLUMN opcoes_curriculares_turma jsonb DEFAULT '{}'::jsonb, ADD COLUMN updated_at timestamptz DEFAULT now(), ADD COLUMN updated_by uuid;
ALTER TABLE public.turmas ADD UNIQUE(escola_id,curso_id,classe_id,ano_letivo,nome,turno);
CREATE UNIQUE INDEX fixture_turma_code ON public.turmas(escola_id,ano_letivo,turma_code) WHERE turma_code IS NOT NULL;
ALTER TABLE public.classes ADD COLUMN numero integer;
ALTER TABLE public.cursos ADD COLUMN course_code text, ADD COLUMN codigo text;
ALTER TABLE public.curso_curriculos ADD COLUMN created_at timestamptz DEFAULT now();
ALTER TABLE public.curso_matriz ADD COLUMN grupo_opcao_turma text;
ALTER TABLE public.turma_disciplinas ADD COLUMN created_at timestamptz DEFAULT now(),ADD COLUMN periodos_ativos integer[] DEFAULT ARRAY[1,2,3],ADD COLUMN avaliacao_modelo_snapshot jsonb DEFAULT '{"tipo":"trimestral"}';
ALTER TABLE public.turma_disciplinas ADD UNIQUE(escola_id,turma_id,curso_matriz_id);
ALTER TABLE public.audit_logs ADD COLUMN id bigint GENERATED ALWAYS AS IDENTITY,ADD COLUMN created_at timestamptz DEFAULT now();
ALTER TABLE public.avaliacoes ALTER COLUMN id SET DEFAULT gen_random_uuid();
ALTER TABLE public.avaliacoes ADD COLUMN nome text, ADD COLUMN tipo text, ADD COLUMN peso numeric, ADD COLUMN nota_max numeric;
ALTER TABLE public.avaliacoes ADD UNIQUE(escola_id,turma_disciplina_id,ano_letivo,trimestre,tipo);
CREATE OR REPLACE FUNCTION public.safe_auth_uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT auth.uid() $$;
-- All fixture offers have an explicit trimestral snapshot. This fallback
-- is not the RAA resolver and must not be reached by the test.
CREATE FUNCTION internal.raa_offering_assessment_type_v1(uuid,uuid) RETURNS text LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'FIXTURE_EXPECTED_EXPLICIT_SNAPSHOT'; END $$;
ALTER TABLE public.turmas ENABLE ROW LEVEL SECURITY;
GRANT SELECT,INSERT,UPDATE,DELETE ON public.turmas TO authenticated;
CREATE POLICY fixture_turmas_permissive ON public.turmas FOR ALL TO authenticated USING(escola_id=public.current_tenant_escola_id()) WITH CHECK(escola_id=public.current_tenant_escola_id());
CREATE POLICY fixture_turmas_polo ON public.turmas AS RESTRICTIVE FOR ALL TO authenticated USING(cc_security.allowed_turma(escola_id,id,ano_letivo)) WITH CHECK(cc_security.allowed_turma(escola_id,id,ano_letivo));

-- Mirror the installed production audit-actor trigger; it runs before the metadata fence.
CREATE OR REPLACE FUNCTION public.set_updated_by() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN NEW.updated_by := public.safe_auth_uid(); RETURN NEW; END $$;
CREATE TRIGGER trg_set_updated_by BEFORE UPDATE ON public.turmas FOR EACH ROW EXECUTE FUNCTION public.set_updated_by();
