-- Incremental migration. Source hash guards are mandatory; do not replay history.
-- Extract the installed readiness classification, do not create a parallel rule.
DO $guard$
BEGIN
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid='klasse_private.school_operational_readiness_core(uuid,integer,boolean)'::regprocedure) IS DISTINCT FROM 'f36ee264437b63ae36893b982f825737'
    OR (SELECT md5(prosrc) FROM pg_proc WHERE oid='public.get_classes_sem_preco(uuid,integer)'::regprocedure) IS DISTINCT FROM 'f042de54b8d413ad84d431ac0c7a17cd'
    OR (SELECT md5(prosrc) FROM pg_proc WHERE oid='public.financeiro_resolver_preco_v1(uuid,integer,uuid,uuid)'::regprocedure) IS DISTINCT FROM '6ab79d2ed31a27c4098381d59a1fcd5b'
  THEN RAISE EXCEPTION 'TUITION_READINESS_SOURCE_DRIFT'; END IF;
END $guard$;

CREATE FUNCTION klasse_private.school_tuition_readiness_rows(p_escola_id uuid,p_ano_letivo integer)
RETURNS TABLE(offer_course uuid,offer_class uuid,id uuid,curso_id uuid,classe_id uuid,
 valor_mensalidade numeric,valor_matricula numeric,valor_confirmacao numeric,
 dia_vencimento integer,multa_atraso_percentual numeric,propina_zero_confirmada boolean,updated_at timestamptz,
 missing_amount boolean,missing_due boolean,reason text)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path TO ''
AS $fn$
  WITH offers AS (
    SELECT DISTINCT t.curso_id, t.classe_id
    FROM public.turmas t
    WHERE t.escola_id=p_escola_id AND t.ano_letivo=p_ano_letivo
  ), resolved AS (
    SELECT o.curso_id AS offer_course, o.classe_id AS offer_class, f.*,
      (f.id IS NULL OR f.valor_mensalidade IS NULL OR f.valor_mensalidade < 0) AS missing_amount,
      (f.id IS NULL OR f.dia_vencimento IS NULL OR f.dia_vencimento NOT BETWEEN 1 AND 31) AS missing_due
    FROM offers o
    LEFT JOIN LATERAL public.financeiro_resolver_preco_v1(p_escola_id,p_ano_letivo,o.curso_id,o.classe_id) f ON true
  )
  SELECT r.offer_course,r.offer_class,r.id,r.curso_id,r.classe_id,
    r.valor_mensalidade,r.valor_matricula,r.valor_confirmacao,r.dia_vencimento,
    r.multa_atraso_percentual,r.propina_zero_confirmada,r.updated_at,r.missing_amount,r.missing_due,
    CASE WHEN r.missing_amount OR r.missing_due THEN 'preco'
      WHEN r.valor_mensalidade=0 AND NOT coalesce(r.propina_zero_confirmada,false) THEN 'gratuidade'
      ELSE NULL END
  FROM resolved r
$fn$;
REVOKE ALL ON FUNCTION klasse_private.school_tuition_readiness_rows(uuid,integer) FROM PUBLIC,anon,authenticated,service_role;

-- Move the classification out of the existing core while preserving its exact
-- aggregate and snapshot payload. Hash guard above prevents patching unknown code.
DO $patch$
DECLARE d text; a integer; b integer; z integer; old_cte text; select_part text;
BEGIN
  SELECT pg_get_functiondef(oid) INTO STRICT d FROM pg_proc
    WHERE oid='klasse_private.school_operational_readiness_core(uuid,integer,boolean)'::regprocedure;
  a:=strpos(d,'-- Resolve price once per distinct offer');
  IF a=0 THEN RAISE EXCEPTION 'TUITION_READINESS_ANCHOR_NOT_FOUND'; END IF;
  a:=a+strpos(substring(d from a),'    WITH offers AS (')-1;
  b:=strpos(d,'    SELECT count(*) FILTER (WHERE reason=''preco'')');
  IF a=0 OR b<=a THEN RAISE EXCEPTION 'TUITION_READINESS_BLOCK_NOT_FOUND'; END IF;
  old_cte:=substring(d from a for b-a);
  IF strpos(old_cte,'financeiro_resolver_preco_v1')=0 OR strpos(old_cte,'classified AS')=0 OR strpos(old_cte,';')>0 THEN
    RAISE EXCEPTION 'TUITION_READINESS_BLOCK_DRIFT';
  END IF;
  z:=strpos(substring(d from b),';');
  IF z=0 THEN RAISE EXCEPTION 'TUITION_READINESS_SELECT_END_NOT_FOUND'; END IF;
  select_part:=substring(d from b for z);
  IF strpos(select_part,'FROM classified r')=0 THEN RAISE EXCEPTION 'TUITION_READINESS_FROM_DRIFT'; END IF;
  d:=substring(d from 1 for a-1)||replace(select_part,'FROM classified r','FROM klasse_private.school_tuition_readiness_rows(p_escola_id,v_ano_letivo) r')||substring(d from b+z);
  EXECUTE d;
END $patch$;

-- The public projection uses the same row source, without scanning unrelated
-- domains or exposing a price-rule snapshot. Existing financial staff roles
-- only, live session and exact current tenant. Preserve the pedagogical fence.
CREATE FUNCTION public.get_school_tuition_readiness(p_escola_id uuid,p_ano_letivo integer DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO ''
AS $fn$
DECLARE y integer; result jsonb;
BEGIN
  IF p_escola_id IS NULL OR auth.uid() IS NULL
    OR NOT coalesce(public.klasse_auth_session_live(),false)
    OR p_escola_id IS DISTINCT FROM public.current_tenant_escola_id()
    OR NOT coalesce(public.user_has_role_in_school(p_escola_id,ARRAY['admin','admin_escola','staff_admin','admin_financeiro','financeiro','secretaria','diretor']),false)
    OR coalesce(klasse_private.pedagogical_domain_restricted(p_escola_id),false)
  THEN RAISE EXCEPTION 'forbidden' USING ERRCODE='42501'; END IF;
  SELECT a.ano INTO y FROM public.anos_letivos a WHERE a.escola_id=p_escola_id
    AND ((p_ano_letivo IS NULL AND a.ativo) OR a.ano=p_ano_letivo)
    ORDER BY a.ano DESC LIMIT 1;
  IF y IS NULL THEN RAISE EXCEPTION 'ACADEMIC_YEAR_NOT_FOUND' USING ERRCODE='22023'; END IF;
  SELECT jsonb_build_object('ok',true,'escola_id',p_escola_id,'ano_letivo',y,
    'metrics',jsonb_build_object('ofertas_sem_preco',count(*) FILTER(WHERE r.reason='preco'),
      'ofertas_preco_zero_revisao',count(*) FILTER(WHERE r.reason='gratuidade')),
    -- Configuration facts, not another eligibility engine. Zero enrollment
    -- can be intentional; NULL confirmation inherits the existing service.
    'fee_configuration',jsonb_build_object(
      'offers',count(*),
      'matricula_zero',count(*) FILTER(WHERE r.id IS NOT NULL AND r.valor_matricula=0),
      'confirmacao_zero',count(*) FILTER(WHERE r.id IS NOT NULL AND r.valor_confirmacao=0),
      'confirmacao_sem_valor_proprio',count(*) FILTER(WHERE r.valor_confirmacao IS NULL),
      'servico_rematricula',(SELECT jsonb_build_object('valor_base',s.valor_base)
        FROM public.servicos_escola s WHERE s.escola_id=p_escola_id AND s.ativo AND s.codigo='SERV_REMATRICULA'
        ORDER BY s.nome,s.id LIMIT 1)),
    'items',coalesce(jsonb_agg(jsonb_build_object(
      'curso_id',r.offer_course,'classe_id',r.offer_class,
      'curso_nome',c.nome,'classe_nome',cl.nome,
      'missing_type',CASE WHEN r.id IS NULL THEN 'sem_configuracao'
        WHEN r.reason='gratuidade' THEN 'gratuidade_por_confirmar'
        WHEN r.missing_amount AND r.missing_due THEN 'propina_e_vencimento'
        WHEN r.missing_amount THEN 'propina_ausente' ELSE 'vencimento_ausente' END
      ) ORDER BY c.nome,cl.nome,r.offer_course,r.offer_class) FILTER(WHERE r.reason IS NOT NULL),'[]'::jsonb))
  INTO result FROM klasse_private.school_tuition_readiness_rows(p_escola_id,y) r
  LEFT JOIN public.cursos c ON c.escola_id=p_escola_id AND c.id=r.offer_course
  LEFT JOIN public.classes cl ON cl.escola_id=p_escola_id AND cl.id=r.offer_class;
  RETURN result;
END $fn$;
REVOKE ALL ON FUNCTION public.get_school_tuition_readiness(uuid,integer) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.get_school_tuition_readiness(uuid,integer) TO authenticated;

-- Compatibility projection, no independent scan and no unguarded DEFINER.
CREATE OR REPLACE FUNCTION public.get_classes_sem_preco(p_escola_id uuid,p_ano_letivo integer)
RETURNS TABLE(curso_nome text,classe_nome text,missing_type text)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path TO ''
AS $fn$
 SELECT x.curso_nome,x.classe_nome,x.missing_type
 FROM jsonb_to_recordset(public.get_school_tuition_readiness(p_escola_id,p_ano_letivo)->'items')
 AS x(curso_nome text,classe_nome text,missing_type text)
$fn$;
REVOKE ALL ON FUNCTION public.get_classes_sem_preco(uuid,integer) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.get_classes_sem_preco(uuid,integer) TO authenticated;
