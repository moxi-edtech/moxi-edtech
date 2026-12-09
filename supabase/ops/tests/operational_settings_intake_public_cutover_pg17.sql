\set ON_ERROR_STOP on
-- Disposable fixture: install original contract and check the existing negative/atomic cases first.
\ir operational_settings_intake_pg17.sql
\ir ../candidates/operational_intake_public_cutover.sql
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
