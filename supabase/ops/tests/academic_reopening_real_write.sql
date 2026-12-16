\set ON_ERROR_STOP on
-- Actual grade RPC and actual installed trigger, not a replacement trigger.
ALTER TABLE public.notas ADD COLUMN metadata jsonb DEFAULT '{}';
CREATE TABLE public.calendario_templates(id uuid PRIMARY KEY,is_oficial boolean,estado text,ano_base integer);
CREATE TABLE public.calendario_template_items(id uuid PRIMARY KEY,template_id uuid,numero integer,tipo text,data_inicio date,data_fim date);
CREATE TABLE public.school_education_offerings(id uuid,escola_id uuid,course_id uuid);
INSERT INTO public.calendario_templates VALUES(fid(30),true,'PUBLICADO',2026);
INSERT INTO public.calendario_template_items SELECT source_item_id,source_template_id,numero,'PERIODO_LETIVO',data_inicio,data_fim FROM public.periodos_letivos;
CREATE FUNCTION public.curtume_2025_pode_espelhar_nota(uuid,uuid,uuid,numeric,jsonb) RETURNS boolean LANGUAGE sql STABLE AS $$SELECT false$$;
CREATE OR REPLACE FUNCTION public.academic_grade_window_state(date,date,timestamptz,timestamptz) RETURNS text LANGUAGE sql STABLE AS $$SELECT CASE WHEN $3 IS NOT NULL AND $3 <= $4 THEN 'locked' ELSE 'current' END$$;
CREATE OR REPLACE FUNCTION klasse_identity.require_teaching_write(uuid) RETURNS void LANGUAGE plpgsql AS $$BEGIN IF NOT public.klasse_identity_legacy_role_allowed($1,'teacher') OR NOT public.klasse_auth_session_live() THEN RAISE EXCEPTION 'TEACHING_ACCESS_BLOCKED' USING ERRCODE='42501'; END IF; END$$;
\ir academic_guard_grade_period_source_and_window_predecessor.sql
DO $$ BEGIN IF (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid='public.guard_grade_period_source_and_window()'::regprocedure)<>'422242fb9e0b5f0171f890e9b827613a' THEN RAISE EXCEPTION 'trigger drift'; END IF; END $$;
CREATE TRIGGER fixture_grade_guard BEFORE INSERT OR UPDATE ON public.notas FOR EACH ROW EXECUTE FUNCTION public.guard_grade_period_source_and_window();
BEGIN;
SELECT set_config('request.jwt.claims',jsonb_build_object('sub',fid(10),'escola_id',fid(1))::text,true),set_config('fixture.live','yes',true),set_config('fixture.teacher','yes',true);
UPDATE public.periodos_letivos SET trava_notas_em=now()-interval '1 minute' WHERE numero=1;
UPDATE public.excecoes_pauta SET status='PENDENTE';
DO $test$
DECLARE notes jsonb:=jsonb_build_array(jsonb_build_object('aluno_id',fid(7),'matricula_id',fid(8),'valor',15,'expected',NULL)); result jsonb; rev jsonb;
BEGIN
 BEGIN
  PERFORM public.klasse_professor_grade_save_v1(fid(1),fid(2),fid(3),fid(5),fid(6),1,'MAC',notes,'before-approval');
  RAISE EXCEPTION 'locked writer unexpectedly succeeded';
 EXCEPTION WHEN OTHERS THEN IF SQLERRM NOT LIKE '%ACADEMIC_PERIOD_LOCKED%' THEN RAISE; END IF; END;
 UPDATE public.excecoes_pauta SET status='APROVADO';
 result:=public.klasse_professor_grade_save_v1(fid(1),fid(2),fid(3),fid(5),fid(6),1,'MAC',notes,'after-approval');
 IF result->>'ok' IS DISTINCT FROM 'true' OR (SELECT valor FROM public.notas) IS DISTINCT FROM 15::numeric OR (SELECT count(*) FROM public.audit_logs)<>1 THEN RAISE EXCEPTION 'approval did not produce real note/audit'; END IF;
 SELECT jsonb_build_object('id',id,'updated_at',updated_at,'valor',valor,'is_isento',is_isento) INTO rev FROM public.notas;
 notes:=jsonb_build_array(jsonb_build_object('aluno_id',fid(7),'matricula_id',fid(8),'valor',17,'expected',rev));
 UPDATE public.excecoes_pauta SET status='EXPIRADO';
 BEGIN
  PERFORM public.klasse_professor_grade_save_v1(fid(1),fid(2),fid(3),fid(5),fid(6),1,'MAC',notes,'after-revocation');
  RAISE EXCEPTION 'revoked writer unexpectedly succeeded';
 EXCEPTION WHEN OTHERS THEN IF SQLERRM NOT LIKE '%ACADEMIC_PERIOD_LOCKED%' THEN RAISE; END IF; END;
 IF (SELECT valor FROM public.notas) IS DISTINCT FROM 15::numeric OR (SELECT count(*) FROM public.audit_logs)<>1 THEN RAISE EXCEPTION 'denied operation modified data'; END IF;
END $test$;
ROLLBACK;
SELECT 'REOPENING_REAL_GRADE_WRITE_PASSED';
