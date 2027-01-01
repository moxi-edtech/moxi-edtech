-- Candidate only. Explicit, verified profile backfill. Run BEFORE school_finance_capabilities_v1.sql.
-- Nothing is inferred: a school is only classified when its id is listed by the operator.
--   1. SELECT * FROM internal.school_profile_readiness_v1();
--   2. Review the list with the business owner.
--   3. SELECT internal.school_profile_backfill_v1(ARRAY['<id>',…]::uuid[], <number of listed ids>, '<reason>');
--   4. Repeat 1 until no row is returned. The enforcement candidate refuses to install otherwise.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL search_path='';

CREATE FUNCTION internal.school_profile_readiness_v1()
RETURNS TABLE(school_id uuid,problem text,monthly_fees bigint,payments bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT e.id,
  CASE WHEN p.id IS NULL THEN 'missing_profile' ELSE 'public_with_tuition' END,
  (SELECT count(*) FROM public.mensalidades m WHERE m.escola_id=e.id),
  (SELECT count(*) FROM public.pagamentos g WHERE g.escola_id=e.id)
 FROM public.escolas e
 LEFT JOIN public.school_operating_profiles p ON p.school_id=e.id AND p.status='active'
  AND p.effective_from<=CURRENT_DATE AND (p.effective_until IS NULL OR p.effective_until>=CURRENT_DATE)
 WHERE p.id IS NULL OR (p.school_sector='public' AND p.finance_model='tuition')
 ORDER BY e.id;
$$;

-- Only private schools that already charge tuition today. Any other institutional
-- choice is made one school at a time in the Central de Configurações.
CREATE FUNCTION internal.school_profile_backfill_v1(p_private_schools uuid[],p_expected integer,p_reason text)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_ids uuid[]; v_done integer;
BEGIN
 SELECT array_agg(DISTINCT x ORDER BY x) INTO v_ids FROM unnest(p_private_schools) x WHERE x IS NOT NULL;
 IF coalesce(cardinality(v_ids),0)=0 OR cardinality(v_ids) IS DISTINCT FROM p_expected OR length(btrim(coalesce(p_reason,'')))<10 THEN
  RAISE EXCEPTION 'PROFILE_BACKFILL_INVALID' USING ERRCODE='22023';
 END IF;
 PERFORM 1 FROM public.escolas WHERE id=ANY(v_ids) ORDER BY id FOR UPDATE;
 IF (SELECT count(*) FROM internal.school_profile_readiness_v1() r WHERE r.school_id=ANY(v_ids) AND r.problem='missing_profile')<>p_expected
  OR EXISTS(SELECT 1 FROM public.school_operating_profiles p WHERE p.school_id=ANY(v_ids) AND p.status='active')
 THEN RAISE EXCEPTION 'PROFILE_BACKFILL_STALE_LIST' USING ERRCODE='40001'; END IF;
 WITH created AS (
  INSERT INTO public.school_operating_profiles(school_id,school_sector,regulatory_profile,finance_model,assessment_policy,document_profile,effective_from,status)
  SELECT x,'private','angola_private_default','tuition','custom','private_default',CURRENT_DATE,'active' FROM unnest(v_ids) x
  RETURNING *
 ), audited AS (
  INSERT INTO public.school_profile_audit_logs(school_id,profile_id,action,reason,before,after,effective_from)
  SELECT c.school_id,c.id,'created',btrim(p_reason),NULL,to_jsonb(c),c.effective_from FROM created c RETURNING 1
 ) SELECT count(*) INTO v_done FROM audited;
 RETURN v_done;
END; $$;

REVOKE ALL ON FUNCTION internal.school_profile_readiness_v1(),internal.school_profile_backfill_v1(uuid[],integer,text)
 FROM PUBLIC,anon,authenticated,service_role;
COMMIT;
