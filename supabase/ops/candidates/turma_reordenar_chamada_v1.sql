-- Forward-only upgrade: one authorised writer, same lock as enrolment numbering.
BEGIN;
SET LOCAL lock_timeout='5s';

CREATE FUNCTION public.turma_reordenar_chamada_v1(
 p_escola_id uuid,p_turma_id uuid,p_mode text,p_revision text DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $roll$
DECLARE
 actor uuid:=auth.uid();
 year_id uuid;
 items jsonb;
 revision text;
 changed integer;
 actual integer;
BEGIN
 IF p_mode IS NULL OR p_mode NOT IN ('check','preview','apply')
    OR ((p_mode='apply') IS DISTINCT FROM (p_revision IS NOT NULL))
 THEN RAISE EXCEPTION 'INVALID_ROLL_REQUEST' USING ERRCODE='22023'; END IF;
 IF actor IS NULL OR NOT coalesce(public.klasse_auth_session_live(),false)
    OR p_escola_id IS NULL OR p_escola_id IS DISTINCT FROM public.current_tenant_escola_id()
 THEN RAISE EXCEPTION 'ROLL_FORBIDDEN' USING ERRCODE='42501'; END IF;

 IF p_mode='apply' THEN
   PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('matriculas_numero_chamada:'||p_turma_id::text));
   PERFORM 1 FROM public.turmas WHERE escola_id=p_escola_id AND id=p_turma_id FOR SHARE;
 END IF;
 SELECT t.session_id INTO year_id FROM public.turmas t
 JOIN public.anos_letivos y ON y.escola_id=t.escola_id AND y.id=t.session_id
   AND y.id=t.ano_letivo_id AND y.ano=t.ano_letivo AND y.ativo AND y.arquivado_em IS NULL
 WHERE t.escola_id=p_escola_id AND t.id=p_turma_id AND t.status_validacao='ativo' AND t.status_fecho='ABERTO'
   AND cc_security.allowed_turma(t.escola_id,t.id,t.ano_letivo)
   AND (klasse_private.pedagogical_class_edit_allowed(t.escola_id,t.id,y.id)
     OR ((public.klasse_institutional_membership_authority(t.escola_id)->>'membership_role') IN ('diretor_geral','admin','admin_escola')));
 IF year_id IS NULL THEN
   IF p_mode='check' THEN RETURN jsonb_build_object('ok',true,'allowed',false); END IF;
   RAISE EXCEPTION 'ROLL_FORBIDDEN' USING ERRCODE='42501';
 END IF;
 IF p_mode='check' THEN RETURN jsonb_build_object('ok',true,'allowed',true); END IF;

 IF p_mode='apply' THEN
   -- A simultaneous enrolment update aborts the reordering instead of mixing lists.
   PERFORM 1 FROM public.matriculas m WHERE m.escola_id=p_escola_id AND m.turma_id=p_turma_id
      AND m.session_id=year_id ORDER BY m.id FOR UPDATE NOWAIT;
 END IF;
 WITH roster AS (
   SELECT m.id AS matricula_id,a.nome,m.numero_chamada AS anterior,
      row_number() OVER (ORDER BY nullif(public.normalize_search_text(btrim(a.nome)),'') COLLATE "C" NULLS LAST,m.id)::integer AS novo
   FROM public.matriculas m
   JOIN public.alunos a ON a.id=m.aluno_id AND a.escola_id=m.escola_id
   WHERE m.escola_id=p_escola_id AND m.turma_id=p_turma_id AND m.session_id=year_id
     AND m.ativo IS TRUE AND public.canonicalize_matricula_status_text(m.status)='ativo'
   LIMIT 201
 )
 SELECT coalesce(jsonb_agg(to_jsonb(r) ORDER BY r.novo),'[]'::jsonb),
        count(*) FILTER(WHERE r.anterior IS DISTINCT FROM r.novo)::int
 INTO items,changed FROM roster r;
 IF jsonb_array_length(items)>200 THEN RAISE EXCEPTION 'ROLL_TOO_LARGE' USING ERRCODE='23514'; END IF;
 revision:=pg_catalog.md5(jsonb_build_array(p_escola_id,p_turma_id,year_id,items)::text);
 IF p_mode='preview' THEN
   RETURN jsonb_build_object('ok',true,'items',items,'changed',changed,'revision',revision);
 END IF;
 IF p_revision IS DISTINCT FROM revision THEN RAISE EXCEPTION 'ROLL_CHANGED' USING ERRCODE='PT409'; END IF;

 UPDATE public.matriculas m
 SET numero_chamada=r.novo,updated_at=clock_timestamp()
 FROM jsonb_to_recordset(items) AS r(matricula_id uuid,anterior integer,novo integer)
 WHERE m.id=r.matricula_id AND m.escola_id=p_escola_id AND m.turma_id=p_turma_id AND m.session_id=year_id
   AND m.ativo IS TRUE AND public.canonicalize_matricula_status_text(m.status)='ativo'
   AND m.numero_chamada IS NOT DISTINCT FROM r.anterior AND r.anterior IS DISTINCT FROM r.novo;
 GET DIAGNOSTICS actual=ROW_COUNT;
 IF actual<>changed THEN RAISE EXCEPTION 'ROLL_CHANGED' USING ERRCODE='PT409'; END IF;
 IF actual>0 THEN
   INSERT INTO public.audit_logs(escola_id,actor_id,action,entity,entity_id,portal,details)
   VALUES(p_escola_id,actor,'CLASS_ROLL_REORDERED','turmas',p_turma_id,'academico',
     jsonb_build_object('ano_letivo_id',year_id,'alterados',actual,'revision',revision,
       'changes',(SELECT jsonb_agg(x-'nome') FROM jsonb_array_elements(items) x WHERE x->'anterior' IS DISTINCT FROM x->'novo')));
 END IF;
 RETURN jsonb_build_object('ok',true,'changed',actual,'total',jsonb_array_length(items));
END $roll$;
REVOKE ALL ON FUNCTION public.turma_reordenar_chamada_v1(uuid,uuid,text,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.turma_reordenar_chamada_v1(uuid,uuid,text,text) TO authenticated;
-- Keep the legacy maintenance function, but no direct unscoped authenticated RPC.
REVOKE EXECUTE ON FUNCTION public.renumerar_matriculas_turma(uuid) FROM PUBLIC,anon,authenticated;
COMMIT;
