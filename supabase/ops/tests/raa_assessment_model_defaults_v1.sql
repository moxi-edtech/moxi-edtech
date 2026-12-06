\set ON_ERROR_STOP on
-- Disposable PG17 fixture; simplified tables and deliberately broad grants.
CREATE SCHEMA auth; CREATE SCHEMA internal;
CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN;
GRANT USAGE ON SCHEMA internal TO authenticated;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('fixture.actor',true),'')::uuid $$;
CREATE FUNCTION public.current_tenant_escola_id() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('fixture.school',true),'')::uuid $$;
CREATE TABLE public.escolas(id uuid PRIMARY KEY);
CREATE TABLE public.cursos(id uuid PRIMARY KEY,escola_id uuid NOT NULL REFERENCES public.escolas,nome text NOT NULL);
CREATE TABLE public.escola_users(escola_id uuid,user_id uuid,papel text);
CREATE FUNCTION public.raa_has_exact_school_role(uuid,text[]) RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT EXISTS(SELECT 1 FROM public.escola_users WHERE escola_id=$1 AND user_id=auth.uid() AND papel=ANY($2))
$$;
CREATE TABLE public.modelos_avaliacao(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),escola_id uuid NOT NULL,curso_id uuid REFERENCES public.cursos ON DELETE SET NULL,
 nome text NOT NULL,tipo text NOT NULL DEFAULT 'trimestral',componentes jsonb NOT NULL DEFAULT '{}',regras jsonb NOT NULL DEFAULT '{}',
 formula jsonb NOT NULL DEFAULT '{}',is_default boolean DEFAULT false,created_at timestamptz DEFAULT now(),updated_at timestamptz DEFAULT now(),updated_by uuid,
 UNIQUE(escola_id,nome));
CREATE UNIQUE INDEX modelos_avaliacao_curso_default_ux ON public.modelos_avaliacao(escola_id,curso_id) WHERE curso_id IS NOT NULL AND is_default IS TRUE;
GRANT SELECT,INSERT,UPDATE ON public.modelos_avaliacao TO authenticated;
GRANT SELECT ON public.cursos TO authenticated;
INSERT INTO public.escolas VALUES ('00000000-0000-4000-8000-000000000010'),('00000000-0000-4000-8000-000000000099');
INSERT INTO public.cursos VALUES ('00000000-0000-4000-8000-000000000020','00000000-0000-4000-8000-000000000010','Construção Civil'),
 ('00000000-0000-4000-8000-000000000021','00000000-0000-4000-8000-000000000010','Enfermagem'),
 ('00000000-0000-4000-8000-000000000029','00000000-0000-4000-8000-000000000099','Outro curso');
INSERT INTO public.escola_users VALUES ('00000000-0000-4000-8000-000000000010','00000000-0000-4000-8000-000000000011','diretor'),
 ('00000000-0000-4000-8000-000000000010','00000000-0000-4000-8000-000000000012','admin_financeiro');
INSERT INTO public.modelos_avaliacao(id,escola_id,nome,tipo,is_default,formula) VALUES
 ('00000000-0000-4000-8000-000000000030','00000000-0000-4000-8000-000000000010','Trimestral','trimestral',true,'{"tipo":"trimestral"}'),
 ('00000000-0000-4000-8000-000000000031','00000000-0000-4000-8000-000000000010','Estágio','estagio',false,'{"tipo":"estagio"}'),
 ('00000000-0000-4000-8000-000000000032','00000000-0000-4000-8000-000000000010','PAP','pap',false,'{"tipo":"pap"}'),
 ('00000000-0000-4000-8000-000000000039','00000000-0000-4000-8000-000000000099','Externo','pap',false,'{}');
\ir ../../migration_candidates/raa_assessment_model_defaults_v1.sql
SELECT set_config('fixture.school','00000000-0000-4000-8000-000000000010',false),
 set_config('fixture.actor','00000000-0000-4000-8000-000000000011',false);
DO $$ BEGIN
 SET LOCAL ROLE authenticated;
 BEGIN
 PERFORM public.raa_set_model_default_v1('00000000-0000-4000-8000-000000000010','00000000-0000-4000-8000-000000000020','pap','00000000-0000-4000-8000-000000000032');
 RAISE EXCEPTION 'activation gate bypassed';
 EXCEPTION WHEN check_violation THEN IF SQLERRM NOT LIKE '%activation_gate%' THEN RAISE; END IF; END;
 RESET ROLE;
 IF (SELECT count(*) FROM public.modelos_avaliacao)<>4 THEN RAISE EXCEPTION 'failed clone escaped rollback'; END IF;
END $$;
BEGIN;
ALTER TABLE public.modelos_avaliacao DROP CONSTRAINT raa_typed_model_default_activation_gate_v1;
DO $$
DECLARE e uuid:='00000000-0000-4000-8000-000000000010'; c uuid:='00000000-0000-4000-8000-000000000020';
 t uuid:='00000000-0000-4000-8000-000000000030'; st uuid:='00000000-0000-4000-8000-000000000031';
 p uuid:='00000000-0000-4000-8000-000000000032'; dt uuid; ds uuid; dp uuid; reused uuid; new_model public.modelos_avaliacao%ROWTYPE;
BEGIN
 SET LOCAL ROLE authenticated;
 dt:=public.raa_set_model_default_v1(e,c,'trimestral',t);
 ds:=public.raa_set_model_default_v1(e,c,'estagio',st);
 dp:=public.raa_set_model_default_v1(e,c,'pap',p);
 reused:=public.raa_set_model_default_v1(e,c,'pap',p);
 IF reused IS DISTINCT FROM dp THEN RAISE EXCEPTION 'clone retry created another model'; END IF;
 IF (SELECT count(*) FROM public.modelos_avaliacao WHERE escola_id=e AND curso_id=c AND is_default)<>3
 OR (SELECT formula FROM public.modelos_avaliacao WHERE id=ds) IS DISTINCT FROM '{"tipo":"estagio"}'::jsonb
 OR (SELECT tipo FROM public.modelos_avaliacao WHERE id=dp) IS DISTINCT FROM 'pap'
 THEN RAISE EXCEPTION 'typed course defaults not isolated'; END IF;
 PERFORM public.raa_set_model_default_v1(e,c,'estagio',NULL);
 IF (SELECT count(*) FROM public.modelos_avaliacao WHERE escola_id=e AND curso_id=c AND is_default)<>2
 OR NOT (SELECT is_default FROM public.modelos_avaliacao WHERE id=dt)
 OR NOT (SELECT is_default FROM public.modelos_avaliacao WHERE id=dp)
 THEN RAISE EXCEPTION 'stage clear affected other types'; END IF;
 PERFORM public.raa_set_model_default_v1(e,c,'estagio',st);
 new_model:=public.raa_create_model_v1(e,'PAP escolar','pap','{}','{}','{"tipo":"pap-escola"}',true);
 PERFORM public.raa_set_model_default_v1(e,NULL,'estagio',st);
 IF (SELECT count(*) FROM public.modelos_avaliacao WHERE escola_id=e AND curso_id IS NULL AND is_default)<>3
 OR (SELECT count(*) FROM public.modelos_avaliacao WHERE escola_id=e AND curso_id=c AND is_default)<>3
 THEN RAISE EXCEPTION 'school creation changed unrelated defaults'; END IF;
 BEGIN PERFORM public.raa_set_model_default_v1(e,c,'trimestral',p); RAISE EXCEPTION 'cross type accepted';
 EXCEPTION WHEN check_violation THEN IF SQLERRM NOT LIKE '%TARGET_INVALID%' THEN RAISE; END IF; END;
 BEGIN PERFORM public.raa_set_model_default_v1(e,'00000000-0000-4000-8000-000000000029','pap',p); RAISE EXCEPTION 'foreign course accepted';
 EXCEPTION WHEN check_violation THEN IF SQLERRM NOT LIKE '%COURSE_INVALID%' THEN RAISE; END IF; END;
 BEGIN PERFORM public.raa_set_model_default_v1(e,c,'pap','00000000-0000-4000-8000-000000000039'); RAISE EXCEPTION 'foreign model accepted';
 EXCEPTION WHEN check_violation THEN IF SQLERRM NOT LIKE '%TARGET_INVALID%' THEN RAISE; END IF; END;
 BEGIN PERFORM public.raa_set_model_default_v1('00000000-0000-4000-8000-000000000099',NULL,'pap',NULL); RAISE EXCEPTION 'foreign school accepted';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN UPDATE public.modelos_avaliacao SET is_default=false WHERE escola_id=e; RAISE EXCEPTION 'legacy bulk reset accepted';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 IF (SELECT count(*) FROM public.modelos_avaliacao WHERE escola_id=e AND is_default)<>6 THEN RAISE EXCEPTION 'legacy reset partially applied'; END IF;
 PERFORM set_config('fixture.actor','00000000-0000-4000-8000-000000000012',true);
 BEGIN PERFORM public.raa_set_model_default_v1(e,c,'pap',NULL); RAISE EXCEPTION 'finance allowed';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 PERFORM set_config('fixture.actor','00000000-0000-4000-8000-000000000011',true);
 RESET ROLE;
 -- Unique indexes protect even privileged writers, independent of API.
 BEGIN UPDATE public.modelos_avaliacao SET is_default=true WHERE id=p; RAISE EXCEPTION 'duplicate global PAP accepted';
 EXCEPTION WHEN unique_violation THEN NULL; END;
 -- A changed source does not overwrite the previous course model's formula.
 UPDATE public.modelos_avaliacao SET formula='{"tipo":"pap-revisao"}' WHERE id=p;
 SET LOCAL ROLE authenticated;
 reused:=public.raa_set_model_default_v1(e,c,'pap',p);
 RESET ROLE;
 IF reused IS NOT DISTINCT FROM dp OR (SELECT formula FROM public.modelos_avaliacao WHERE id=dp) IS DISTINCT FROM '{"tipo":"pap"}'::jsonb
 THEN RAISE EXCEPTION 'old course model overwritten'; END IF;
 -- A failure after clearing the old default must restore it.
 BEGIN
  PERFORM public.raa_set_model_default_v1(e,c,'pap',NULL);
  RAISE EXCEPTION 'simulated failure' USING ERRCODE='23514';
 EXCEPTION WHEN check_violation THEN NULL; END;
 IF NOT (SELECT is_default FROM public.modelos_avaliacao WHERE id=reused) THEN RAISE EXCEPTION 'transaction failed to restore PAP'; END IF;
 DELETE FROM public.cursos WHERE id=c;
 IF (SELECT count(*) FROM public.modelos_avaliacao WHERE escola_id=e AND curso_id IS NULL AND is_default)<>3 THEN RAISE EXCEPTION 'deleted course promoted a default'; END IF;
END $$;
ROLLBACK;
SELECT 'RAA_ASSESSMENT_TYPED_DEFAULTS_FIXTURE_PASSED' AS marker;
