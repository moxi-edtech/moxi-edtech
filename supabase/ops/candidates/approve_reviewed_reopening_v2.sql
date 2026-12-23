-- Validade escolhida por quem aprova: data/hora própria até 7 dias.
-- Mesma transição/auditoria/RLS da v1; só muda o parâmetro de validade.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $guard$
BEGIN
 IF to_regprocedure('public.approve_reviewed_reopening_v1(uuid,uuid,text,text,integer)') IS NULL
 OR to_regprocedure('public.approve_reviewed_reopening_v2(uuid,uuid,text,text,timestamp with time zone)') IS NOT NULL
 THEN RAISE EXCEPTION 'REOPENING_V2_BASELINE_CHANGED'; END IF;
END $guard$;
CREATE FUNCTION public.approve_reviewed_reopening_v2(p_school uuid,p_request uuid,p_revision text,p_reason text,p_expira_em timestamptz)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path='' AS $$
DECLARE result jsonb; previous text:=current_setting('klasse.reopening_review_revision',true);
BEGIN
 IF auth.uid() IS NULL OR public.klasse_auth_session_live() IS DISTINCT FROM true
 OR p_school IS DISTINCT FROM public.current_tenant_escola_id() THEN RAISE EXCEPTION 'REOPENING_REVIEW_DENIED' USING ERRCODE='42501'; END IF;
 IF p_request IS NULL OR p_revision IS NULL OR p_revision !~ '^[a-f0-9]{32}$'
 OR length(btrim(coalesce(p_reason,''))) NOT BETWEEN 5 AND 1000
 OR p_expira_em IS NULL
 OR p_expira_em < clock_timestamp() + interval '15 minutes'
 OR p_expira_em > clock_timestamp() + interval '7 days'
 THEN RAISE EXCEPTION 'REOPENING_VALIDITY_INVALID' USING ERRCODE='22023'; END IF;
 PERFORM set_config('klasse.reopening_review_revision',p_revision,true);
 UPDATE public.excecoes_pauta e SET status='APROVADO',aprovado_por=auth.uid(),decidido_em=clock_timestamp(),
  decisao_motivo=btrim(p_reason),expira_em=p_expira_em
 WHERE e.escola_id=p_school AND e.id=p_request AND e.status='PENDENTE' AND e.user_id<>auth.uid() AND e.expira_em>clock_timestamp()
 RETURNING jsonb_build_object('id',e.id,'status',e.status,'expira_em',e.expira_em,'decidido_em',e.decidido_em,'decisao_motivo',e.decisao_motivo) INTO result;
 PERFORM set_config('klasse.reopening_review_revision',coalesce(previous,''),true);
 IF result IS NULL THEN RAISE EXCEPTION 'REOPENING_REVIEW_CHANGED' USING ERRCODE='40001'; END IF;
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.approve_reviewed_reopening_v2(uuid,uuid,text,text,timestamptz) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.approve_reviewed_reopening_v2(uuid,uuid,text,text,timestamptz) TO authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;
