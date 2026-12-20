\set ON_ERROR_STOP on
CREATE SCHEMA auth;
CREATE ROLE anon NOLOGIN;
CREATE ROLE authenticated NOLOGIN;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
CREATE FUNCTION public.user_has_role_in_school(uuid,text[]) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT $1='10000000-0000-0000-0000-000000000001'::uuid AND auth.uid()='20000000-0000-0000-0000-000000000001'::uuid $$;
GRANT USAGE ON SCHEMA auth TO authenticated;
CREATE TABLE public.alunos(id uuid PRIMARY KEY, escola_id uuid NOT NULL, nome text, nome_completo text,pai_nome text,mae_nome text,encarregado_nome text,encarregado_telefone text,deleted_at timestamptz);
ALTER TABLE public.alunos ENABLE ROW LEVEL SECURITY;
CREATE POLICY alunos_school ON public.alunos TO authenticated USING (public.user_has_role_in_school(escola_id,ARRAY['admin_financeiro']));
GRANT SELECT ON public.alunos TO authenticated;
INSERT INTO public.alunos(id,escola_id,nome,pai_nome,mae_nome,encarregado_nome,encarregado_telefone)
SELECT gen_random_uuid(),'10000000-0000-0000-0000-000000000001','Aluno '||i,'Pai '||i,'Mae '||i,'Tutor '||i,'9'||lpad(i::text,8,'0') FROM generate_series(1,30000) i;
INSERT INTO public.alunos(id,escola_id,nome,pai_nome,mae_nome,encarregado_nome,encarregado_telefone,deleted_at) VALUES
 ('30000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000001','Alvo','João Manuel','Maria António','Tutor Silva','+244 923 456 789',NULL),
 ('30000000-0000-0000-0000-000000000002','10000000-0000-0000-0000-000000000001','Irmao','JOAO MANUEL','Maria António','Outro Tutor',NULL,NULL),
 ('30000000-0000-0000-0000-000000000003','10000000-0000-0000-0000-000000000001','Meio irmao','Joao Manuel','Outra Pessoa','Tutor Silva','00244 923456789',NULL),
 ('30000000-0000-0000-0000-000000000004','10000000-0000-0000-0000-000000000002','Outra escola','João Manuel','Maria António','Tutor Silva','923456789',NULL),
 ('30000000-0000-0000-0000-000000000005','10000000-0000-0000-0000-000000000001','Apagado','João Manuel','Maria António','Tutor Silva','923456789',now()),
 ('30000000-0000-0000-0000-000000000006','10000000-0000-0000-0000-000000000001','Tutor comum',NULL,NULL,'Tutor Silva','923456789',NULL),
 ('30000000-0000-0000-0000-000000000007','10000000-0000-0000-0000-000000000001','Somente telefone',NULL,NULL,'Outro Tutor','923456789',NULL),
 ('30000000-0000-0000-0000-000000000008','10000000-0000-0000-0000-000000000001','Ambiguo','Pai Comum','Mae Comum',NULL,NULL,NULL);
INSERT INTO public.alunos(id,escola_id,nome,pai_nome,mae_nome)
SELECT gen_random_uuid(),'10000000-0000-0000-0000-000000000001','Comum '||i,'Pai Comum','Mae Comum' FROM generate_series(1,15) i;
\ir ../../migrations/20280127000400_family_suggestions_indexed.sql
ANALYZE public.alunos;

DO $$
BEGIN
 IF public.klasse_family_name_v1(' João -- Manuel ') IS DISTINCT FROM 'joao manuel'
 OR public.klasse_family_name_v1('Não declarado') IS NOT NULL
 OR public.klasse_family_phone_v1('00244 923456789') IS DISTINCT FROM '923456789'
 OR public.klasse_family_phone_v1('999999999') IS NOT NULL THEN RAISE EXCEPTION 'FAIL normalization'; END IF;
 IF has_function_privilege('anon','public.klasse_sugerir_irmaos_v1(uuid,uuid)','EXECUTE') THEN RAISE EXCEPTION 'FAIL anon grants'; END IF;
END $$;
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','20000000-0000-0000-0000-000000000001',false);
DO $$
DECLARE s uuid:='10000000-0000-0000-0000-000000000001'; result jsonb;
BEGIN
 SELECT jsonb_agg(to_jsonb(r)) INTO result FROM public.klasse_sugerir_irmaos_v1(s,'30000000-0000-0000-0000-000000000001') r;
 IF jsonb_array_length(result) IS DISTINCT FROM 3 OR result->0->>'reason' IS DISTINCT FROM 'Mesmos pais declarados'
 OR result->1->>'reason' IS DISTINCT FROM 'Filiação e contacto coincidentes'
 OR result->2->>'reason' IS DISTINCT FROM 'Mesmo encarregado e contacto' THEN RAISE EXCEPTION 'FAIL candidate matching %',result; END IF;
 IF EXISTS(SELECT 1 FROM public.klasse_sugerir_irmaos_v1(s,'30000000-0000-0000-0000-000000000004')) THEN RAISE EXCEPTION 'FAIL cross-school source'; END IF;
 IF EXISTS(SELECT 1 FROM public.klasse_sugerir_irmaos_v1(s,'30000000-0000-0000-0000-000000000008')) THEN RAISE EXCEPTION 'FAIL ambiguous bucket'; END IF;
 BEGIN
  PERFORM public.klasse_sugerir_irmaos_v1('10000000-0000-0000-0000-000000000002','30000000-0000-0000-0000-000000000004');
  RAISE EXCEPTION 'FAIL authorization';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 RAISE NOTICE 'OK: ranking, tenant isolation, ambiguity, normalization, authorization';
END $$;
EXPLAIN (ANALYZE,BUFFERS) SELECT id FROM public.alunos WHERE escola_id='10000000-0000-0000-0000-000000000001' AND deleted_at IS NULL AND family_pai_key='joao manuel' AND family_mae_key='maria antonio' LIMIT 13;
EXPLAIN (ANALYZE,BUFFERS) SELECT id FROM public.alunos WHERE escola_id='10000000-0000-0000-0000-000000000001' AND deleted_at IS NULL AND family_pai_key='joao manuel' AND family_phone_key='923456789' LIMIT 13;
EXPLAIN (ANALYZE,BUFFERS) SELECT id FROM public.alunos WHERE escola_id='10000000-0000-0000-0000-000000000001' AND deleted_at IS NULL AND family_mae_key='maria antonio' AND family_phone_key='923456789' LIMIT 13;
EXPLAIN (ANALYZE,BUFFERS) SELECT id FROM public.alunos WHERE escola_id='10000000-0000-0000-0000-000000000001' AND deleted_at IS NULL AND family_guardian_key='tutor silva' AND family_phone_key='923456789' LIMIT 13;


RESET ROLE;
