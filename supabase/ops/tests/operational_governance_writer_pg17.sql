\set ON_ERROR_STOP on
\ir operational_settings_intake_public_cutover_pg17.sql
CREATE ROLE service_role NOLOGIN;
ALTER TABLE public.escolas ADD COLUMN status text DEFAULT 'ativa';
ALTER TABLE public.anos_letivos ADD COLUMN data_inicio date DEFAULT current_date-10;
ALTER TABLE public.rematricula_janelas ADD COLUMN observacao text, ADD COLUMN created_at timestamptz DEFAULT now();
\ir ../candidates/operational_governance_writer.sql
-- Canonical writer must preserve baseline state, block direct writes, and serialize changes.
UPDATE public.escolas SET config_portal_admissao='{"modo_portal_admissoes":"pre_candidatura_proximo_ano","other_setting":"preserved"}' WHERE id='10000000-0000-0000-0000-000000000001';
SET ROLE authenticated;
DO $$
DECLARE s uuid:='10000000-0000-0000-0000-000000000001'; baseline jsonb; next_config jsonb; r jsonb; w jsonb; v text;
BEGIN
 SELECT config_portal_admissao INTO baseline FROM public.escolas WHERE id=s;
 next_config:=baseline||jsonb_build_object('public_admission_cutover',jsonb_build_object('year',2027,'starts_on',to_char((now() AT TIME ZONE 'Africa/Luanda')::date+30,'YYYY-MM-DD')));
 BEGIN
  UPDATE public.escolas SET config_portal_admissao=next_config WHERE id=s;
  RAISE EXCEPTION 'FAIL: direct configuration write';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN
  UPDATE public.rematricula_janelas SET ativa=false WHERE escola_id=s;
  RAISE EXCEPTION 'FAIL: direct window write';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 r:=public.klasse_governance_write_v1(s,'config',next_config,baseline);
 IF r->'config' IS DISTINCT FROM next_config THEN RAISE EXCEPTION 'FAIL: schedule not preserved'; END IF;
 BEGIN
  PERFORM public.klasse_governance_write_v1(s,'config',next_config,baseline);
  RAISE EXCEPTION 'FAIL: stale configuration';
 EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
 BEGIN
  PERFORM public.klasse_governance_write_v1(s,'config',next_config||'{"other_setting":"tampered"}',next_config);
  RAISE EXCEPTION 'FAIL: unrelated config overwritten';
 EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 SELECT to_jsonb(j) INTO w FROM public.rematricula_janelas j WHERE escola_id=s AND ativa;
 v:=w->>'updated_at';
 r:=public.klasse_governance_write_v1(s,'window_update',jsonb_build_object('id',w->>'id','data_fim',now()+interval '20 days'),to_jsonb(v));
 IF r->'item'->>'ativa'<>'true' OR (SELECT config_portal_admissao FROM public.escolas WHERE id=s) IS DISTINCT FROM next_config
 THEN RAISE EXCEPTION 'FAIL: independent rematriculation'; END IF;
 BEGIN
  PERFORM public.klasse_governance_write_v1(s,'window_update',jsonb_build_object('id',w->>'id','ativa',false),to_jsonb(v));
  RAISE EXCEPTION 'FAIL: stale window';
 EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
 BEGIN
  PERFORM public.klasse_governance_write_v1('10000000-0000-0000-0000-000000000002','config','{}',NULL);
  RAISE EXCEPTION 'FAIL: cross-school';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 r:=public.klasse_abrir_ingresso_proximo_ano_v1(s,2027,now(),now()+interval '10 days');
 IF r->>'candidaturas_agendadas'<>'true' OR (SELECT config_portal_admissao FROM public.escolas WHERE id=s) IS DISTINCT FROM next_config
 THEN RAISE EXCEPTION 'FAIL: compatibility adapter changed schedule'; END IF;
 r:=public.klasse_governance_write_v1(s,'config',next_config||'{"public_admission_cutover":null}',next_config);
 IF r->'config'->>'modo_portal_admissoes'<>'pre_candidatura_proximo_ano' THEN RAISE EXCEPTION 'FAIL: cancellation changed baseline'; END IF;
END $$;
RESET ROLE;
DO $$ BEGIN
 IF NOT EXISTS(SELECT FROM public.audit_logs WHERE action='ADMISSION_CONFIG_CHANGED')
 OR NOT EXISTS(SELECT FROM public.audit_logs WHERE action='REMATRICULA_WINDOW_CHANGED') THEN RAISE EXCEPTION 'FAIL: missing audit'; END IF;
END $$;
ALTER TABLE public.audit_logs ADD CONSTRAINT fixture_reject_new_audit CHECK(action<>'ADMISSION_CONFIG_CHANGED') NOT VALID;
SET ROLE authenticated;
DO $$
DECLARE s uuid:='10000000-0000-0000-0000-000000000001'; c jsonb;
BEGIN
 SELECT config_portal_admissao INTO c FROM public.escolas WHERE id=s;
 BEGIN
  PERFORM public.klasse_governance_write_v1(s,'config',c||'{"reserva_expiracao_horas":24}',c);
  RAISE EXCEPTION 'FAIL: audit failure ignored';
 EXCEPTION WHEN check_violation THEN NULL; END;
 IF (SELECT config_portal_admissao FROM public.escolas WHERE id=s) IS DISTINCT FROM c THEN RAISE EXCEPTION 'FAIL: partial config write'; END IF;
END $$;
RESET ROLE;
ALTER TABLE public.audit_logs DROP CONSTRAINT fixture_reject_new_audit;
UPDATE public.escola_users SET papel='professor';
SET ROLE authenticated;
DO $$ BEGIN
 BEGIN
  PERFORM public.klasse_governance_write_v1('10000000-0000-0000-0000-000000000001','config','{}',NULL);
  RAISE EXCEPTION 'FAIL: teacher writer';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
