-- PostgreSQL 17, disposable database only. No production data or replay.
\set ON_ERROR_STOP on
CREATE ROLE anon;
CREATE ROLE authenticated;
CREATE ROLE service_role;
CREATE SCHEMA extensions;
CREATE SCHEMA klasse_private;
CREATE SCHEMA auth;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$SELECT '00000000-0000-0000-0000-000000000099'::uuid$$;
CREATE TABLE public.audit_logs(user_id uuid,acao text,entity text,entity_id text,details jsonb);
GRANT USAGE ON SCHEMA klasse_private TO authenticated;
CREATE FUNCTION klasse_private.crm_admin() RETURNS boolean LANGUAGE sql STABLE AS $$SELECT coalesce(current_setting('fixture.admin',true),'')='true'$$;
GRANT EXECUTE ON FUNCTION klasse_private.crm_admin() TO authenticated;
CREATE EXTENSION pgcrypto WITH SCHEMA extensions;
CREATE TABLE public.onboarding_requests(id uuid PRIMARY KEY, escola_nome text, escola_id uuid, tracking_token text UNIQUE, status text, utilizadores jsonb, condicoes_publicadas jsonb);
ALTER TABLE public.onboarding_requests ADD COLUMN updated_at timestamptz DEFAULT now(), ADD COLUMN escola_nif text, ADD COLUMN escola_provincia text, ADD COLUMN escola_municipio text, ADD COLUMN escola_morada text, ADD COLUMN escola_email text, ADD COLUMN escola_tel text, ADD COLUMN director_nome text, ADD COLUMN director_tel text, ADD COLUMN ano_letivo text, ADD COLUMN cursos_curriculares jsonb, ADD COLUMN curso_personalizado jsonb;
CREATE TABLE public.onboarding_steps(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),onboarding_id uuid,step_code text,title text,status text,owner_type text,sla_days int,deadline_at timestamptz,completed_at timestamptz,created_at timestamptz DEFAULT now());
CREATE TABLE public.onboarding_uploads(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),onboarding_id uuid,step_code text,file_path text,status text,rejection_reason text,partner_review_note text,document_type text,created_by text,created_at timestamptz DEFAULT now(),intake_category text,original_name text);
CREATE TABLE public.onboarding_doubts(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),onboarding_id uuid,sender_type text,sender_name text,message text,step_code text,created_at timestamptz DEFAULT now());
ALTER TABLE public.onboarding_uploads ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.onboarding_doubts ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON public.onboarding_uploads,public.onboarding_doubts TO anon,authenticated;
CREATE POLICY old_upload_read ON public.onboarding_uploads FOR SELECT USING(true);
CREATE POLICY onboarding_doubts_select_policy ON public.onboarding_doubts FOR SELECT USING(true);
CREATE FUNCTION public.onboarding_step_sort_order(text) RETURNS int LANGUAGE sql IMMUTABLE AS $$SELECT 1$$;
CREATE FUNCTION public.check_public_rate_limit(text,text,int,int,int) RETURNS jsonb LANGUAGE sql AS $$SELECT jsonb_build_object('allowed',coalesce(current_setting('fixture.limited',true),'') <> 'true')$$;
\ir ../../migrations/20270718190000_harden_onboarding_tracking_payload.sql
\ir ../../migrations/20280122000000_school_tracking_public_portal.sql
INSERT INTO public.onboarding_requests(id,escola_nome,escola_id,tracking_token,status,utilizadores,condicoes_publicadas) VALUES
('00000000-0000-0000-0000-000000000001','School A',NULL,'AAAA-BBBB-CCCC','pendente','{"contactos_primeiro_acesso":[{"email":"private@test.invalid"}]}','{"plano":"profissional","mensalidade_kz":50000,"taxa_ativacao_kz":0,"dias_teste":15,"internal":"secret"}'),
('00000000-0000-0000-0000-000000000002','School B',NULL,'DDDD-EEEE-FFFF','pendente','{}',NULL),
('00000000-0000-0000-0000-000000000003','Cancelled',NULL,'GGGG-HHHH-IIII','cancelado','{}',NULL);
INSERT INTO public.onboarding_steps(onboarding_id,step_code,title,status,owner_type) VALUES ('00000000-0000-0000-0000-000000000001','planilhas','Ficheiros','pendente','escola');
INSERT INTO public.onboarding_uploads(onboarding_id,step_code,file_path,status,partner_review_note,created_by,intake_category,original_name) VALUES
('00000000-0000-0000-0000-000000000001','planilhas','private/path.xlsx','aprovado','secret note','escola','alunos','alunos.xlsx'),
('00000000-0000-0000-0000-000000000002','planilhas','other/private.xlsx','pendente',NULL,'escola','bolseiros','other.xlsx'),
('00000000-0000-0000-0000-000000000001','planilhas','internal/path.xlsx','pendente',NULL,'parceiro','outros','internal.xlsx');
INSERT INTO public.onboarding_doubts(onboarding_id,sender_type,sender_name,message) VALUES
('00000000-0000-0000-0000-000000000001','parceiro','old partner','Reply A'),
('00000000-0000-0000-0000-000000000002','escola','School B','Secret B');
SET ROLE anon;
DO $$DECLARE p jsonb; BEGIN
 p:=public.get_onboarding_tracking_payload('aaaa-bbbb-cccc');
 IF p::text LIKE '%private/path%' OR p::text LIKE '%secret note%' OR p::text LIKE '%internal/path%' THEN RAISE EXCEPTION 'raw payload unsafe'; END IF;
 IF EXISTS(SELECT 1 FROM public.onboarding_uploads) THEN RAISE EXCEPTION 'direct documents accessible'; END IF;
 IF has_table_privilege(current_user,'public.onboarding_doubts','SELECT') THEN RAISE EXCEPTION 'public messages grant'; END IF;
 p:=public.get_onboarding_tracking_with_terms('aaaa-bbbb-cccc');
 IF p->>'ok'<>'true' OR jsonb_array_length(p->'uploads')<>1 OR p->'uploads'->0->>'original_name'<>'alunos.xlsx' OR p->'uploads'->0->>'intake_category'<>'alunos' OR p->>'contacts_received'<>'true' OR jsonb_array_length(p->'messages')<>1 OR p->'messages'->0->>'sender_name'<>'Equipa KLASSE' THEN RAISE EXCEPTION 'wrong projection: %',p; END IF;
 IF p::text LIKE '%private/path%' OR p::text LIKE '%secret note%' OR p::text LIKE '%private@test.invalid%' OR p::text LIKE '%other.xlsx%' OR p::text LIKE '%Secret B%' OR p::text LIKE '%old partner%' OR (p->'condicoes')?'internal' THEN RAISE EXCEPTION 'projection leaked data: %',p; END IF;
 p:=public.create_onboarding_doubt_by_token('AAAA-BBBB-CCCC','Director','Test message','planilhas');
 IF p->>'sender_type'<>'escola' OR p?'onboarding_id' THEN RAISE EXCEPTION 'bad message projection'; END IF;
 BEGIN PERFORM public.create_onboarding_doubt_by_token('AAAA-BBBB-CCCC','Director','Test message','fake'); RAISE EXCEPTION 'invalid step accepted'; EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 BEGIN PERFORM public.create_onboarding_doubt_by_token('GGGG-HHHH-IIII','Director','Test message',NULL); RAISE EXCEPTION 'cancelled request accepted'; EXCEPTION WHEN no_data_found THEN NULL; END;
 p:=public.get_onboarding_tracking_with_terms('GGGG-HHHH-IIII');
 IF jsonb_array_length(p->'uploads')<>0 OR jsonb_array_length(p->'messages')<>0 THEN RAISE EXCEPTION 'cancelled request exposed details'; END IF;
 p:=public.get_onboarding_tracking_with_terms('XXXX-YYYY-ZZZZ');
 IF p->>'ok'<>'false' THEN RAISE EXCEPTION 'unknown token accepted'; END IF;
 PERFORM set_config('fixture.limited','true',false);
 BEGIN PERFORM public.create_onboarding_doubt_by_token('AAAA-BBBB-CCCC','Director','Test message',NULL); RAISE EXCEPTION 'limit bypass'; EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'rate_limit_exceeded' THEN RAISE; END IF; END;
 p:=public.get_onboarding_tracking_with_terms('AAAA-BBBB-CCCC');
 IF p->>'error'<>'rate_limited' THEN RAISE EXCEPTION 'tracking limit bypass'; END IF;
END$$;
RESET ROLE;
SET ROLE authenticated;
SELECT set_config('fixture.admin','false',false);
DO $$BEGIN
 IF EXISTS(SELECT 1 FROM public.onboarding_doubts) OR EXISTS(SELECT 1 FROM public.onboarding_uploads) THEN RAISE EXCEPTION 'non-admin direct read'; END IF;
 BEGIN PERFORM public.crm_reply_school('00000000-0000-0000-0000-000000000001','Reply'); RAISE EXCEPTION 'non-admin reply'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END$$;
SELECT set_config('fixture.admin','true',false);
SELECT set_config('fixture.limited','false',false);
DO $$DECLARE p jsonb; BEGIN
 IF (SELECT count(*) FROM public.onboarding_doubts)<2 THEN RAISE EXCEPTION 'admin read missing'; END IF;
 PERFORM public.crm_reply_school('00000000-0000-0000-0000-000000000001','Reply from KLASSE');
 BEGIN PERFORM public.crm_reply_school('00000000-0000-0000-0000-000000000003','Cancelled reply'); RAISE EXCEPTION 'cancelled reply accepted'; EXCEPTION WHEN no_data_found THEN NULL; END;
 p:=public.get_onboarding_tracking_with_terms('DDDD-EEEE-FFFF');
 IF p::text LIKE '%Reply from KLASSE%' OR p::text LIKE '%alunos.xlsx%' THEN RAISE EXCEPTION 'cross-school response'; END IF;
 p:=public.get_onboarding_tracking_with_terms('AAAA-BBBB-CCCC');
 IF NOT EXISTS(SELECT 1 FROM jsonb_array_elements(p->'messages') x WHERE x->>'message'='Reply from KLASSE') THEN RAISE EXCEPTION 'reply missing'; END IF;
END$$;
RESET ROLE;
SELECT 'School tracking privacy, help and lifecycle contract passed' AS result;

-- Exercise the same token-bound service operation as the public route.
SET ROLE service_role;
DO $$DECLARE a jsonb; b jsonb; BEGIN
 a:=public.crm_school_intake_token('AAAA-BBBB-CCCC','instituicao',0,'{"escola_nome":"School A revised","escola_nif":"123456789","escola_provincia":"Benguela","escola_municipio":"Benguela","escola_morada":"Rua QA","escola_email":"school@test.invalid","escola_tel":"123","director_nome":"Director","director_tel":"456"}');
 IF a->>'revision'<>'1' THEN RAISE EXCEPTION 'institution save'; END IF;
 a:=public.crm_school_intake_token('AAAA-BBBB-CCCC','contactos',0,'[{"nome":"Secretary","email":"secretary@test.invalid","telefone":"123","funcao":"secretaria"}]');
 a:=public.crm_school_intake_token('AAAA-BBBB-CCCC','estrutura',0,'{"ano_letivo":"2026","cursos_curriculares":[{"nome":"Primary","preset_id":null,"classes":[{"classe":"1","disciplinas":["Matematica"],"turmas":[{"turma":"A","turno":"M","sala":"1"}]}]}]}');
 b:=public.crm_school_intake_token('DDDD-EEEE-FFFF');
 IF jsonb_array_length(b->'entries')<>0 THEN RAISE EXCEPTION 'isolation'; END IF;
 a:=public.crm_school_intake_token('AAAA-BBBB-CCCC');
 IF jsonb_array_length(a->'entries')<>3 THEN RAISE EXCEPTION 'resume missing'; END IF;
 BEGIN PERFORM public.crm_school_intake_token('AAAA-BBBB-CCCC','instituicao',0,'{}'); RAISE EXCEPTION 'stale write'; EXCEPTION WHEN serialization_failure THEN NULL; END;
 BEGIN PERFORM public.crm_school_intake_token('GGGG-HHHH-IIII'); RAISE EXCEPTION 'cancelled read'; EXCEPTION WHEN no_data_found THEN NULL; END;
END$$;
RESET ROLE;
DO $$BEGIN
 IF (SELECT escola_nif FROM public.onboarding_requests WHERE tracking_token='AAAA-BBBB-CCCC') IS NOT NULL THEN RAISE EXCEPTION 'unreviewed data applied'; END IF;
 BEGIN UPDATE public.onboarding_requests SET status='activo' WHERE tracking_token='AAAA-BBBB-CCCC'; RAISE EXCEPTION 'premature activation'; EXCEPTION WHEN check_violation THEN NULL; END;
END$$;
SET ROLE authenticated;
SELECT set_config('fixture.admin','false',false);
DO $$BEGIN
 IF EXISTS(SELECT 1 FROM public.crm_school_intake) THEN RAISE EXCEPTION 'unauthorized read'; END IF;
 BEGIN PERFORM public.crm_review_school_intake('00000000-0000-0000-0000-000000000001','instituicao',1,'aprovado','',NULL); RAISE EXCEPTION 'unauthorized review'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 IF has_function_privilege(current_user,'public.crm_school_intake_token(text,text,integer,jsonb)','EXECUTE') THEN RAISE EXCEPTION 'service boundary'; END IF;
END$$;
RESET ROLE;
GRANT SELECT ON public.onboarding_requests TO authenticated;
SET ROLE authenticated;
SELECT set_config('fixture.admin','true',false);
DO $$DECLARE aid uuid:='00000000-0000-0000-0000-000000000001'; stamp timestamptz; BEGIN
 SELECT updated_at INTO stamp FROM public.onboarding_requests WHERE id=aid;
 PERFORM public.crm_review_school_intake(aid,'instituicao',1,'aprovado','',stamp);
 SELECT updated_at INTO stamp FROM public.onboarding_requests WHERE id=aid;
 PERFORM public.crm_review_school_intake(aid,'contactos',1,'corrigir','Confira o contacto',stamp);
END$$;
RESET ROLE;
SET ROLE service_role;
SELECT public.crm_school_intake_token('AAAA-BBBB-CCCC','contactos',1,'[{"nome":"Secretary QA","email":"secretary@test.invalid","telefone":"456","funcao":"secretaria"}]');
RESET ROLE;
SET ROLE authenticated;
DO $$DECLARE aid uuid:='00000000-0000-0000-0000-000000000001'; stamp timestamptz; BEGIN
 SELECT updated_at INTO stamp FROM public.onboarding_requests WHERE id=aid;
 PERFORM public.crm_review_school_intake(aid,'contactos',2,'aprovado','',stamp);
 SELECT updated_at INTO stamp FROM public.onboarding_requests WHERE id=aid;
 PERFORM public.crm_review_school_intake(aid,'estrutura',1,'aprovado','',stamp);
END$$;
RESET ROLE;
DO $$BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.onboarding_requests WHERE tracking_token='AAAA-BBBB-CCCC' AND escola_nif='123456789' AND utilizadores->'contactos_primeiro_acesso'->0->>'telefone'='456' AND cursos_curriculares->0->>'nome'='Primary' AND status='pendente') THEN RAISE EXCEPTION 'review application'; END IF;
 IF EXISTS(SELECT 1 FROM public.crm_school_intake WHERE status<>'aprovado') THEN RAISE EXCEPTION 'review incomplete'; END IF;
 IF EXISTS(SELECT 1 FROM public.onboarding_requests WHERE tracking_token='DDDD-EEEE-FFFF' AND escola_nif IS NOT NULL) THEN RAISE EXCEPTION 'cross-school mutation'; END IF;
END$$;
SELECT 'School intake submission, review and isolation contract passed' AS result;
