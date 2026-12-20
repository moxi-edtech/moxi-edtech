\set ON_ERROR_STOP on
-- Disposable fixture: install original contract and check the existing negative/atomic cases first.
\ir operational_settings_intake_pg17.sql
-- Minimal dependency fixture for the exact consolidated forward migration.
CREATE TABLE public.profiles(user_id uuid PRIMARY KEY, deleted_at timestamptz);
CREATE TABLE public.escola_users(escola_id uuid, user_id uuid, papel text, role text, tenant_type text);
CREATE TABLE public.cursos(id uuid PRIMARY KEY, escola_id uuid);
CREATE TABLE public.classes(id uuid PRIMARY KEY, escola_id uuid, curso_id uuid, ano_letivo_id uuid);
INSERT INTO public.profiles(user_id) VALUES ('20000000-0000-0000-0000-000000000001');
INSERT INTO public.escola_users VALUES ('10000000-0000-0000-0000-000000000001','20000000-0000-0000-0000-000000000001','diretor',NULL,'k12');
INSERT INTO public.cursos VALUES ('30000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000001'),('30000000-0000-0000-0000-000000000002','10000000-0000-0000-0000-000000000002');
INSERT INTO public.classes VALUES ('40000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000001','30000000-0000-0000-0000-000000000001',NULL),('40000000-0000-0000-0000-000000000002','10000000-0000-0000-0000-000000000002','30000000-0000-0000-0000-000000000002',NULL);
\ir ../../migrations/20280202000000_school_operational_governance.sql
UPDATE public.escolas SET config_portal_admissao=jsonb_build_object(
 'other_setting','preserved','ano_letivo_admissoes',2027,'public_admission_cutover',
 jsonb_build_object('year',2027,'starts_on',to_char((now() AT TIME ZONE 'Africa/Luanda')::date+30,'YYYY-MM-DD')))
WHERE id='10000000-0000-0000-0000-000000000001';
SET ROLE authenticated;
DO $$
DECLARE s uuid:='10000000-0000-0000-0000-000000000001'; before_config jsonb; r jsonb;
BEGIN
 SELECT config_portal_admissao INTO before_config FROM public.escolas WHERE id=s;
 r:=public.klasse_abrir_ingresso_proximo_ano_v1(s,2027,now(),now()+interval '10 days');
 IF r->>'candidaturas_formais_abertas'<>'false' OR r->>'candidaturas_agendadas'<>'true'
 OR r->>'rematriculas_abertas'<>'true'
 OR (SELECT config_portal_admissao FROM public.escolas WHERE id=s) IS DISTINCT FROM before_config
 OR (SELECT count(*) FROM public.rematricula_janelas)<>1
 THEN RAISE EXCEPTION 'FAIL: scheduled public cutover moved: %',r; END IF;
END $$;
RESET ROLE;
UPDATE public.escolas SET config_portal_admissao=jsonb_build_object('public_admission_cutover',jsonb_build_object('year',2027,'starts_on','2027-02-29'))
WHERE id='10000000-0000-0000-0000-000000000001';
SET ROLE authenticated;
DO $$
DECLARE s uuid:='10000000-0000-0000-0000-000000000001'; previous_end timestamptz;
BEGIN
 SELECT data_fim INTO previous_end FROM public.rematricula_janelas WHERE escola_id=s;
 BEGIN
  PERFORM public.klasse_abrir_ingresso_proximo_ano_v1(s,2027,now(),now()+interval '15 days');
  RAISE EXCEPTION 'FAIL: invalid date accepted';
 EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 IF (SELECT data_fim FROM public.rematricula_janelas WHERE escola_id=s) IS DISTINCT FROM previous_end
 THEN RAISE EXCEPTION 'FAIL: partial window update'; END IF;
END $$;
RESET ROLE;
UPDATE public.escolas SET config_portal_admissao=jsonb_build_object('other_setting','preserved','public_admission_cutover',
 jsonb_build_object('year',2026,'starts_on','2026-01-01'))
WHERE id='10000000-0000-0000-0000-000000000001';
SET ROLE authenticated;
DO $$
DECLARE s uuid:='10000000-0000-0000-0000-000000000001'; r jsonb;
BEGIN
 r:=public.klasse_abrir_ingresso_proximo_ano_v1(s,2027,now(),now()+interval '10 days');
 IF r->>'candidaturas_formais_abertas'<>'true'
 OR (SELECT config_portal_admissao ? 'public_admission_cutover' FROM public.escolas WHERE id=s)
 OR (SELECT config_portal_admissao->>'other_setting' FROM public.escolas WHERE id=s)<>'preserved'
 THEN RAISE EXCEPTION 'FAIL: stale cutover: %',r; END IF;
END $$;
RESET ROLE;

-- The draft is not a real turma or a second operational writer.
SET ROLE authenticated;
DO $$
DECLARE s uuid:='10000000-0000-0000-0000-000000000001';
 rows jsonb:='[{"classe_id":"40000000-0000-0000-0000-000000000001","nome":"10 A","turno":"Manhã","sala":"","vagas":30}]';
 r jsonb;
BEGIN
 IF has_table_privilege(current_user,'public.school_next_year_class_plans','SELECT') OR has_table_privilege(current_user,'public.school_next_year_class_plans','UPDATE') OR has_function_privilege('anon','public.school_next_year_class_plan(uuid,integer,integer,jsonb)','EXECUTE') THEN RAISE EXCEPTION 'FAIL: direct or anonymous access'; END IF;
 r:=public.school_next_year_class_plan(s,2027);
 IF r->>'rev'<>'0' THEN RAISE EXCEPTION 'FAIL: empty draft'; END IF;
 r:=public.school_next_year_class_plan(s,2027,0,rows);
 IF r->>'rev'<>'1' OR r->'turmas' IS DISTINCT FROM rows THEN RAISE EXCEPTION 'FAIL: saved draft'; END IF;
 BEGIN
  PERFORM public.school_next_year_class_plan(s,2027,0,rows);
  RAISE EXCEPTION 'FAIL: stale revision accepted';
 EXCEPTION WHEN serialization_failure THEN NULL; END;
 BEGIN
  PERFORM public.school_next_year_class_plan('10000000-0000-0000-0000-000000000002',2027);
  RAISE EXCEPTION 'FAIL: cross tenant';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN
  PERFORM public.school_next_year_class_plan(s,2027,1,jsonb_set(rows,'{0,classe_id}','"40000000-0000-0000-0000-000000000002"'));
  RAISE EXCEPTION 'FAIL: foreign class';
 EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 BEGIN
  PERFORM public.school_next_year_class_plan(s,2027,1,rows||rows);
  RAISE EXCEPTION 'FAIL: duplicate class';
 EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 BEGIN
  PERFORM public.school_next_year_class_plan(s,2028);
  RAISE EXCEPTION 'FAIL: wrong year';
 EXCEPTION WHEN serialization_failure THEN NULL; END;
 PERFORM set_config('request.jwt.claim.live','no',true);
 BEGIN
  PERFORM public.school_next_year_class_plan(s,2027);
  RAISE EXCEPTION 'FAIL: revoked session';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
UPDATE public.escola_users SET papel='professor';
SET ROLE authenticated;
DO $$ BEGIN
 BEGIN
  PERFORM public.school_next_year_class_plan('10000000-0000-0000-0000-000000000001',2027);
  RAISE EXCEPTION 'FAIL: role revoked';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
UPDATE public.escola_users SET papel='diretor';
