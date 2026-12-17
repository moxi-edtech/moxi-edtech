\set ON_ERROR_STOP on
-- Minimal dependency schema for the reviewed functions; no live data.
ALTER TABLE public.classes ADD COLUMN IF NOT EXISTS nome text, ADD COLUMN IF NOT EXISTS numero int;
ALTER TABLE public.turmas ADD COLUMN IF NOT EXISTS nome text, ADD COLUMN IF NOT EXISTS turno text,
 ADD COLUMN IF NOT EXISTS capacidade_maxima int, ADD COLUMN IF NOT EXISTS status_validacao text,
 ADD COLUMN IF NOT EXISTS letra text, ADD COLUMN IF NOT EXISTS sala text;
ALTER TABLE public.turmas ALTER COLUMN id SET DEFAULT gen_random_uuid();
ALTER TABLE public.curso_curriculos ADD COLUMN IF NOT EXISTS curso_id uuid, ADD COLUMN IF NOT EXISTS classe_id uuid;
ALTER TABLE public.turma_disciplinas ALTER COLUMN id SET DEFAULT gen_random_uuid();
ALTER TABLE public.periodos_letivos ADD COLUMN IF NOT EXISTS peso numeric;
ALTER TABLE public.financeiro_tabelas ADD COLUMN IF NOT EXISTS session_id uuid,
 ADD COLUMN IF NOT EXISTS valor_matricula numeric, ADD COLUMN IF NOT EXISTS multa_diaria numeric,
 ADD COLUMN IF NOT EXISTS multa_atraso_percentual numeric;
ALTER TABLE public.financeiro_tabelas ALTER COLUMN id SET DEFAULT gen_random_uuid();
CREATE UNIQUE INDEX fixture_price_key ON public.financeiro_tabelas(escola_id,classe_id,curso_id,ano_letivo);
CREATE UNIQUE INDEX fixture_class_key ON public.turmas(escola_id,curso_id,classe_id,ano_letivo,nome,turno);
CREATE UNIQUE INDEX fixture_period_key ON public.periodos_letivos(escola_id,ano_letivo_id,tipo,numero);
CREATE UNIQUE INDEX fixture_subject_key ON public.turma_disciplinas(escola_id,turma_id,curso_matriz_id);
CREATE SCHEMA IF NOT EXISTS internal;
CREATE FUNCTION internal.med_year_readiness(uuid,uuid) RETURNS jsonb LANGUAGE sql STABLE AS $$ SELECT jsonb_build_object('ok',current_setting('fixture.med_ready',true) IS DISTINCT FROM 'no') $$;
CREATE SCHEMA IF NOT EXISTS klasse_private;
CREATE FUNCTION klasse_private.school_operational_readiness_core(uuid,integer) RETURNS jsonb LANGUAGE sql STABLE AS $$ SELECT jsonb_build_object('ok',true,'badges',jsonb_build_object('curriculo_published_ok',true,'turmas_ok',true,'precos_ok',current_setting('fixture.ready',true) IS DISTINCT FROM 'no')) $$;
-- Fixture hydration models the target-curriculum invariant of the installed trigger.
CREATE FUNCTION public.fixture_hydrate_turma() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.nome IS NOT NULL THEN
  INSERT INTO public.turma_disciplinas(escola_id,turma_id,curso_matriz_id,avaliacao_disciplina_id,professor_id)
  SELECT NEW.escola_id,NEW.id,m.id,m.avaliacao_disciplina_id,NULL FROM public.curso_matriz m
  JOIN public.curso_curriculos c ON c.id=m.curso_curriculo_id
  WHERE m.escola_id=NEW.escola_id AND c.ano_letivo_id=NEW.session_id AND c.status='published'
   AND m.curso_id=NEW.curso_id AND m.classe_id=NEW.classe_id AND m.ativo;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER fixture_hydrate_turma AFTER INSERT ON public.turmas FOR EACH ROW EXECUTE FUNCTION public.fixture_hydrate_turma();
\ir operational_governance_installed_functions_fixture.generated.sql
