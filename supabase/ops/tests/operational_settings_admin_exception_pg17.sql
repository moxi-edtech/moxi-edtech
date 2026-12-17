\set ON_ERROR_STOP on
\ir audit_grade_reopening.sql
ALTER TABLE public.anos_letivos ADD COLUMN ativo boolean DEFAULT true;
ALTER TABLE public.turmas ADD COLUMN session_id uuid, ADD COLUMN curso_id uuid, ADD COLUMN classe_id uuid;
ALTER TABLE public.curso_matriz ADD COLUMN ativo boolean DEFAULT true, ADD COLUMN curso_id uuid, ADD COLUMN classe_id uuid;
UPDATE public.turmas SET session_id=ano_letivo_id,curso_id='00000000-0000-4000-8000-000000009001',classe_id='00000000-0000-4000-8000-000000009002';
UPDATE public.curso_matriz SET curso_id='00000000-0000-4000-8000-000000009001',classe_id='00000000-0000-4000-8000-000000009002';
CREATE TABLE public.periodos_letivos(escola_id uuid,ano_letivo_id uuid,tipo text,numero int,data_inicio date,data_fim date,trava_notas_em timestamptz);
INSERT INTO public.periodos_letivos VALUES('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000001201','TRIMESTRE',1,current_date-60,current_date-1,now()-interval '1 day');
CREATE SCHEMA cc_security;
CREATE FUNCTION cc_security.allowed_turma(uuid,uuid,integer) RETURNS boolean LANGUAGE sql STABLE AS $$SELECT true$$;
CREATE FUNCTION public.klasse_auth_session_live() RETURNS boolean LANGUAGE sql STABLE AS $$SELECT current_setting('request.jwt.claim.live',true)='yes'$$;
\ir ../candidates/operational_settings_admin_exception.sql
DO $$ BEGIN IF NOT EXISTS(SELECT FROM pg_roles WHERE rolname='service_role') THEN CREATE ROLE service_role NOLOGIN; END IF; END $$;
\ir ../candidates/operational_governance_decision_reason.sql
SELECT set_config('request.jwt.claim.live','yes',false);
SELECT set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000101',false);
SET ROLE authenticated;
DO $$ BEGIN
 BEGIN
 INSERT INTO public.excecoes_pauta(escola_id,turma_id,disciplina_id,disciplina_catalogo_id,trimestre,user_id,motivo,expira_em,criado_por,solicitado_por,aprovado_por,decidido_em,ano_letivo_id,status,decisao_motivo)
 VALUES('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000001501','00000000-0000-4000-8000-000000001401','00000000-0000-4000-8000-000000001401',1,'00000000-0000-4000-8000-000000000102','Rectificação autorizada',now()+interval '4 hours',auth.uid(),NULL,auth.uid(),now(),'00000000-0000-4000-8000-000000001201','APROVADO',NULL);
 RAISE EXCEPTION 'FAIL: missing approval reason accepted';
 EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
END $$;
INSERT INTO public.excecoes_pauta(escola_id,turma_id,disciplina_id,disciplina_catalogo_id,trimestre,user_id,motivo,expira_em,criado_por,solicitado_por,aprovado_por,decidido_em,ano_letivo_id,status,decisao_motivo)
VALUES('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000001501','00000000-0000-4000-8000-000000001401','00000000-0000-4000-8000-000000001401',1,'00000000-0000-4000-8000-000000000102','Rectificação autorizada',now()+interval '4 hours',auth.uid(),NULL,auth.uid(),now(),'00000000-0000-4000-8000-000000001201','APROVADO','Rectificação autorizada');
DO $$ BEGIN
 BEGIN
 INSERT INTO public.excecoes_pauta(escola_id,turma_id,disciplina_id,disciplina_catalogo_id,trimestre,user_id,motivo,expira_em,criado_por,solicitado_por,aprovado_por,decidido_em,ano_letivo_id,status,decisao_motivo)
 VALUES('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000001501','00000000-0000-4000-8000-000000001401','00000000-0000-4000-8000-000000001401',1,'00000000-0000-4000-8000-000000000202','Rectificação autorizada',now()+interval '4 hours',auth.uid(),NULL,auth.uid(),now(),'00000000-0000-4000-8000-000000001201','APROVADO','Rectificação autorizada');
 RAISE EXCEPTION 'FAIL: foreign teacher';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
SELECT set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000102',false);
SET ROLE authenticated;
DO $$ BEGIN
 IF (SELECT count(*) FROM public.excecoes_pauta WHERE status='APROVADO' AND solicitado_por IS NULL)<>1 THEN RAISE EXCEPTION 'FAIL: beneficiary cannot see authorization'; END IF;
 IF NOT public.can_bypass_pauta_lock('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000001501','00000000-0000-4000-8000-000000001901',auth.uid()) THEN RAISE EXCEPTION 'FAIL: no grade access'; END IF;
 BEGIN
 INSERT INTO public.excecoes_pauta(escola_id,turma_id,disciplina_id,disciplina_catalogo_id,trimestre,user_id,motivo,expira_em,criado_por,solicitado_por,aprovado_por,decidido_em,ano_letivo_id,status,decisao_motivo)
 VALUES('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000001501','00000000-0000-4000-8000-000000001401','00000000-0000-4000-8000-000000001401',1,auth.uid(),'Rectificação autorizada',now()+interval '4 hours',auth.uid(),NULL,auth.uid(),now(),'00000000-0000-4000-8000-000000001201','APROVADO','Rectificação autorizada');
 RAISE EXCEPTION 'FAIL: self grant';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
INSERT INTO public.notas(escola_id,avaliacao_id,nota) VALUES('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000001901',17);
RESET ROLE;
SELECT set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000101',false);
SET ROLE authenticated;
UPDATE public.excecoes_pauta SET status='EXPIRADO',aprovado_por=auth.uid(),decidido_em=now(),decisao_motivo='Revogado pela Direção',expira_em=now() WHERE status='APROVADO' AND solicitado_por IS NULL;
RESET ROLE;
SELECT set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000102',false);
SET ROLE authenticated;
DO $$ BEGIN
 IF public.can_bypass_pauta_lock('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000001501','00000000-0000-4000-8000-000000001901',auth.uid()) THEN RAISE EXCEPTION 'FAIL: revoked authorization'; END IF;
END $$;
RESET ROLE;
