\set ON_ERROR_STOP on
\ir family_suggestions_indexed_pg17.sql
-- Reproduce deployed column ACL: identifiers are visible, matching keys are not.
REVOKE SELECT ON public.alunos FROM authenticated;
GRANT SELECT(id,escola_id,deleted_at,nome,nome_completo) ON public.alunos TO authenticated;
CREATE SCHEMA cc_security;
CREATE FUNCTION public.current_tenant_escola_id() RETURNS uuid LANGUAGE sql STABLE AS $$SELECT nullif(current_setting('request.jwt.claim.escola_id',true),'')::uuid$$;
CREATE FUNCTION public.klasse_auth_session_live() RETURNS boolean LANGUAGE sql STABLE AS $$SELECT coalesce(current_setting('request.jwt.claim.live',true)='yes',false)$$;
CREATE FUNCTION cc_security.allowed_aluno(uuid,uuid) RETURNS boolean LANGUAGE sql STABLE AS $$SELECT $2 <> '30000000-0000-0000-0000-000000000006'::uuid$$;
SELECT set_config('request.jwt.claim.escola_id','10000000-0000-0000-0000-000000000001',false);
SELECT set_config('request.jwt.claim.live','yes',false);
SET ROLE authenticated;
DO $$ BEGIN
 BEGIN
  PERFORM public.klasse_sugerir_irmaos_v1('10000000-0000-0000-0000-000000000001','30000000-0000-0000-0000-000000000001');
  RAISE EXCEPTION 'FAIL: deployed ACL regression not reproduced';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
\ir ../candidates/operational_settings_family_suggestions.sql
SET ROLE authenticated;
DO $$
DECLARE s uuid:='10000000-0000-0000-0000-000000000001'; a uuid:='30000000-0000-0000-0000-000000000001'; result jsonb;
BEGIN
 SELECT jsonb_agg(to_jsonb(r)) INTO result FROM public.klasse_sugerir_irmaos_v1(s,a) r;
 IF jsonb_array_length(result) IS DISTINCT FROM 2 OR result->0->>'reason' IS DISTINCT FROM 'Mesmos pais declarados'
 THEN RAISE EXCEPTION 'FAIL: family result or restricted campus %',result; END IF;
 IF EXISTS(SELECT 1 FROM public.klasse_sugerir_irmaos_v1(s,'30000000-0000-0000-0000-000000000006'))
 THEN RAISE EXCEPTION 'FAIL: restricted source'; END IF;
 BEGIN
  PERFORM family_pai_key FROM public.alunos LIMIT 1;
  RAISE EXCEPTION 'FAIL: raw key exposed';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 PERFORM set_config('request.jwt.claim.live','no',false);
 IF EXISTS(SELECT 1 FROM public.klasse_sugerir_irmaos_v1(s,a)) THEN RAISE EXCEPTION 'FAIL: revoked session'; END IF;
 PERFORM set_config('request.jwt.claim.live','yes',false);
 PERFORM set_config('request.jwt.claim.escola_id','10000000-0000-0000-0000-000000000002',false);
 IF EXISTS(SELECT 1 FROM public.klasse_sugerir_irmaos_v1(s,a)) THEN RAISE EXCEPTION 'FAIL: tenant mismatch'; END IF;
 RAISE NOTICE 'OK: reproduced ACL failure, constrained executor, campus, tenant, revoked session';
END $$;
RESET ROLE;
