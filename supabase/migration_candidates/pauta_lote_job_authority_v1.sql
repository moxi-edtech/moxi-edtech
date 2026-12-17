-- Candidate: job-native authority over the SAME official publication row,
-- operation ledger and source fence used by the human entrypoints.
-- Requires pauta_publication_source_fence_v1. No impersonation or GUC claims.
BEGIN;
SET LOCAL lock_timeout = '3s';
CREATE FUNCTION internal.pauta_lote_scope_v1(p_job uuid,p_school uuid,p_turma uuid,p_period uuid,p_tipo text,p_actor uuid,p_cleanup boolean DEFAULT false)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $fn$
DECLARE j public.pautas_lote_jobs%ROWTYPE; i public.pautas_lote_itens%ROWTYPE;
BEGIN
 -- Installation is inert until the coordinated cutover. Never use job authority with legacy direct writers enabled.
 IF NOT internal.matricula_curricular_enabled_v1() OR EXISTS (
  SELECT 1 FROM unnest(ARRAY['anon','authenticated','service_role']) AS r(role_name)
  WHERE has_table_privilege(r.role_name,'public.pautas_oficiais','INSERT,UPDATE,DELETE,TRUNCATE')
 ) THEN RAISE EXCEPTION 'DOCUMENT_BATCH_CUTOVER_REQUIRED' USING ERRCODE='55000'; END IF;
 IF p_actor IS NULL OR p_tipo IS NULL OR p_tipo NOT IN('anual','trimestral') THEN RAISE EXCEPTION 'DOCUMENT_BATCH_SCOPE' USING ERRCODE='42501'; END IF;
 SELECT * INTO j FROM public.pautas_lote_jobs WHERE id=p_job AND escola_id=p_school AND tipo=p_tipo AND periodo_letivo_id=p_period FOR UPDATE;
 IF NOT FOUND OR (NOT p_cleanup AND (j.status<>'PROCESSING' OR j.cancel_requested_at IS NOT NULL)) THEN RAISE EXCEPTION 'DOCUMENT_BATCH_SCOPE' USING ERRCODE='42501'; END IF;
 SELECT * INTO i FROM public.pautas_lote_itens WHERE job_id=j.id AND turma_id=p_turma FOR UPDATE;
 IF NOT FOUND OR (NOT p_cleanup AND i.status<>'PROCESSING') THEN RAISE EXCEPTION 'DOCUMENT_BATCH_SCOPE' USING ERRCODE='42501'; END IF;
 -- Actor comes from the signed server event, never job.created_by or client JSON.
 -- Revalidate authorization at every successful operation, not a cached role.
 IF NOT p_cleanup AND NOT EXISTS(SELECT 1 FROM public.escola_users eu
 JOIN auth.users u ON u.id=eu.user_id
 JOIN public.profiles pr ON pr.user_id=u.id AND pr.deleted_at IS NULL
 WHERE eu.escola_id=p_school AND eu.user_id=p_actor AND (u.banned_until IS NULL OR u.banned_until<=now())
 AND eu.papel::text IN('admin','admin_escola','diretor','secretaria','admin_secretaria','secretaria_financeiro'))
 THEN RAISE EXCEPTION 'DOCUMENT_BATCH_ACTOR_REVOKED' USING ERRCODE='42501'; END IF;
 -- Exact year and canonical trimester, including annual closing period.
 PERFORM 1 FROM public.turmas t JOIN public.periodos_letivos p ON p.id=p_period AND p.escola_id=t.escola_id AND p.ano_letivo_id=t.session_id
 JOIN public.anos_letivos y ON y.id=t.session_id AND y.escola_id=t.escola_id
 WHERE t.id=p_turma AND t.escola_id=p_school AND (p_cleanup OR y.ativo)
 AND p.tipo::text='TRIMESTRE' AND p.numero BETWEEN 1 AND 3 AND (p_tipo<>'anual' OR p.numero=3)
 FOR UPDATE OF t NOWAIT FOR SHARE OF p,y NOWAIT;
 IF NOT FOUND THEN RAISE EXCEPTION 'DOCUMENT_BATCH_PERIOD_SCOPE' USING ERRCODE='23514'; END IF;
 RETURN i.id;
END $fn$;
REVOKE ALL ON FUNCTION internal.pauta_lote_scope_v1(uuid,uuid,uuid,uuid,text,uuid,boolean) FROM PUBLIC,anon,authenticated,service_role;

-- Service-only boundary; authority is the signed dispatch + exact stored job/item.
-- No direct access to curricular options or change to the human RPC's ACL.
CREATE FUNCTION public.pauta_lote_curricular_v1(p_job uuid,p_school uuid,p_turma uuid,p_period uuid,p_tipo text,p_actor uuid,p_matriculas uuid[])
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $fn$
DECLARE item_id uuid; result jsonb; n integer; enabled boolean;
BEGIN
 item_id:=internal.pauta_lote_scope_v1(p_job,p_school,p_turma,p_period,p_tipo,p_actor,false);
 IF p_matriculas IS NULL OR cardinality(p_matriculas)>200 OR array_position(p_matriculas,NULL) IS NOT NULL OR cardinality(p_matriculas)<>(SELECT count(DISTINCT x) FROM unnest(p_matriculas) x)
 THEN RAISE EXCEPTION 'DOCUMENT_BATCH_ROSTER_INVALID' USING ERRCODE='22023'; END IF;
 SELECT count(*) INTO n FROM public.matriculas m JOIN public.turmas t ON t.id=m.turma_id AND t.escola_id=m.escola_id AND t.session_id=m.session_id
 WHERE m.id=ANY(p_matriculas) AND m.escola_id=p_school AND t.id=p_turma AND m.status IN('ativo','ativa','active');
 IF n<>cardinality(p_matriculas) THEN RAISE EXCEPTION 'DOCUMENT_BATCH_ROSTER_SCOPE' USING ERRCODE='42501'; END IF;
 enabled:=internal.matricula_curricular_enabled_v1();
 -- Shared canonical predicate also checks frozen offer identity drift.
 SELECT coalesce(jsonb_object_agg(m.id::text,jsonb_build_object(
 'enabled',enabled,'revision',r.revision,'boletim_ready',r.revision IS NULL OR coalesce((SELECT refreshed_version=dirty_version FROM internal.boletim_refresh_state WHERE singleton),false),
 'items',coalesce((SELECT jsonb_agg(jsonb_build_object('offering_id',f.offering_id,'disciplina_id',f.disciplina_id,'nome',d.nome,'obrigatoria',f.obrigatoria,
 'selected',internal.matricula_curricular_eligible_v1(m.escola_id,m.id,f.offering_id)) ORDER BY d.nome,f.offering_id)
 FROM internal.matricula_curricular_offers_v1(m.escola_id,m.id) f JOIN public.disciplinas_catalogo d ON d.id=f.disciplina_id AND d.escola_id=m.escola_id),'[]'::jsonb)
 )), '{}'::jsonb) INTO result
 FROM public.matriculas m
 CROSS JOIN LATERAL (SELECT (array_agg(DISTINCT o.revision))[1] revision,count(DISTINCT o.revision) versions FROM internal.matricula_curricular_opcoes o WHERE o.matricula_id=m.id) r
 WHERE m.id=ANY(p_matriculas) AND m.escola_id=p_school AND m.turma_id=p_turma AND r.versions<=1;
 IF (SELECT count(*) FROM jsonb_object_keys(result))<>cardinality(p_matriculas) THEN RAISE EXCEPTION 'CURRICULAR_SELECTION_CONFLICT' USING ERRCODE='40001'; END IF;
 RETURN result;
END $fn$;
REVOKE ALL ON FUNCTION public.pauta_lote_curricular_v1(uuid,uuid,uuid,uuid,text,uuid,uuid[]) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.pauta_lote_curricular_v1(uuid,uuid,uuid,uuid,text,uuid,uuid[]) TO service_role;

-- Same official row, token and source fence as Balcão. Item identity is the
-- idempotency key in the existing operation ledger; no competing ledger.
CREATE FUNCTION public.pauta_lote_publicacao_v1(p_job uuid,p_school uuid,p_turma uuid,p_period uuid,p_tipo text,p_actor uuid,p_action text,p_token uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $fn$
DECLARE item_id uuid; anchor uuid; p public.pautas_oficiais%ROWTYPE; op public.balcao_academic_operacoes%ROWTYPE; claim jsonb; token uuid; job_payload jsonb;
BEGIN
 IF p_action IS NULL OR p_action NOT IN('reserve','confirm','fail') THEN RAISE EXCEPTION 'DOCUMENT_BATCH_ACTION' USING ERRCODE='22023'; END IF;
 item_id:=internal.pauta_lote_scope_v1(p_job,p_school,p_turma,p_period,p_tipo,p_actor,p_action='fail');
 job_payload:=jsonb_build_object('job_id',p_job,'turma_id',p_turma,'periodo_id',p_period,'tipo',p_tipo);
 SELECT * INTO op FROM public.balcao_academic_operacoes WHERE actor_id=p_actor AND chave=item_id FOR UPDATE;
 IF FOUND AND (op.escola_id<>p_school OR op.acao<>'preparar_publicacao' OR op.payload IS DISTINCT FROM job_payload)
 THEN RAISE EXCEPTION 'DOCUMENT_BATCH_IDEMPOTENCY_CONFLICT' USING ERRCODE='23505'; END IF;
 IF p_action='reserve' THEN
   -- Reuse any immutable published artifact; never reissue it on a retry.
   INSERT INTO public.pautas_oficiais(escola_id,turma_id,periodo_letivo_id,tipo,status,pdf_path,hash)
   VALUES(p_school,p_turma,p_period,p_tipo,'PENDING','',gen_random_uuid()::text)
   ON CONFLICT(escola_id,turma_id,periodo_letivo_id,tipo) DO NOTHING;
 END IF;
 SELECT * INTO p FROM public.pautas_oficiais WHERE escola_id=p_school AND turma_id=p_turma AND periodo_letivo_id=p_period AND tipo=p_tipo FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'DOCUMENT_BATCH_PUBLICATION_MISSING' USING ERRCODE='23514'; END IF;
 IF p_action='reserve' THEN
   IF p.status='SUCCESS' AND length(coalesce(p.pdf_path,''))>0 THEN
     RETURN jsonb_build_object('id',p.id,'status','SUCCESS','pdf_path',p.pdf_path,'reused',true);
   END IF;
   IF p.status='PROCESSING' AND p.updated_at>now()-interval '15 minutes' THEN
     IF EXISTS(SELECT 1 FROM public.balcao_academic_operacoes x WHERE x.chave=item_id AND x.escola_id=p_school AND x.acao='preparar_publicacao'
       AND x.payload=job_payload AND x.resultado->>'token'=p.hash AND x.resultado->>'status'='PROCESSING')
     THEN RAISE EXCEPTION 'DOCUMENT_BATCH_ITEM_IN_PROGRESS' USING ERRCODE='55P03'; END IF;
     RAISE EXCEPTION 'DOCUMENT_BATCH_PUBLICATION_BUSY' USING ERRCODE='55P03';
   END IF;
   SELECT m.id INTO anchor FROM public.matriculas m JOIN public.turmas t ON t.id=m.turma_id AND t.escola_id=m.escola_id AND t.session_id=m.session_id
    WHERE m.escola_id=p_school AND m.turma_id=p_turma AND m.ativo AND m.status IN('ativo','ativa','active') ORDER BY m.id LIMIT 1;
   IF anchor IS NULL THEN RAISE EXCEPTION 'DOCUMENT_BATCH_EMPTY_CLASS' USING ERRCODE='23514'; END IF;
   token:=gen_random_uuid();
   claim:=jsonb_build_object('id',p.id,'status','PROCESSING','token',token,'previous',to_jsonb(p),
      'pdf_path',p_school::text||'/'||p_turma::text||'/'||p_period::text||'/balcao/'||item_id::text||'/'||token::text||'.pdf',
      'period_number',(SELECT numero FROM public.periodos_letivos WHERE id=p_period),
      'source_version',CASE WHEN internal.matricula_curricular_enabled_v1() THEN internal.pauta_publication_source_v1(p_tipo) END);
   UPDATE public.pautas_oficiais SET status='PROCESSING',hash=token::text,updated_at=now(),error_message=NULL WHERE id=p.id;
   IF op.id IS NULL THEN
     INSERT INTO public.balcao_academic_operacoes(escola_id,matricula_id,actor_id,chave,acao,payload,resultado)
     VALUES(p_school,anchor,p_actor,item_id,'preparar_publicacao',job_payload,claim);
   ELSE
     UPDATE public.balcao_academic_operacoes SET resultado=claim,matricula_id=anchor WHERE id=op.id;
   END IF;
   INSERT INTO public.audit_logs(escola_id,actor_id,action,entity,entity_id,portal,details)
    VALUES(p_school,p_actor,'PAUTA_LOTE_VERSION_RESERVED','pautas_oficiais',p.id::text,'secretaria',job_payload||jsonb_build_object('token',token));
   RETURN claim;
 END IF;
 IF op.id IS NULL OR p_token IS NULL OR op.resultado->>'token' IS DISTINCT FROM p_token::text OR op.resultado->>'id' IS DISTINCT FROM p.id::text OR p.hash IS DISTINCT FROM p_token::text THEN
   RAISE EXCEPTION 'DOCUMENT_BATCH_PUBLICATION_CLAIM_INVALID' USING ERRCODE='23514';
 END IF;
 IF p.status='SUCCESS' AND op.resultado->>'status'='SUCCESS' AND p.pdf_path=op.resultado->>'pdf_path' THEN RETURN op.resultado; END IF;
 IF p.status<>'PROCESSING' OR op.resultado->>'status'<>'PROCESSING' THEN RAISE EXCEPTION 'DOCUMENT_BATCH_PUBLICATION_CLAIM_INVALID' USING ERRCODE='23514'; END IF;
 IF p_action='confirm' THEN
   IF internal.matricula_curricular_enabled_v1() AND op.resultado->>'source_version' IS DISTINCT FROM internal.pauta_publication_source_v1(p_tipo) THEN
     RAISE EXCEPTION 'PAUTA_SOURCE_CHANGED' USING ERRCODE='40001';
   END IF;
   IF NOT EXISTS(SELECT 1 FROM storage.objects o WHERE o.bucket_id='pautas_oficiais_fechadas' AND o.name=op.resultado->>'pdf_path'
    AND coalesce((o.metadata->>'size')::bigint,0)>=800 AND o.metadata->>'mimetype'='application/pdf')
   THEN RAISE EXCEPTION 'ACADEMIC_PUBLICATION_FILE_MISSING' USING ERRCODE='23514'; END IF;
 END IF;
 claim:=op.resultado||jsonb_build_object('status',CASE WHEN p_action='confirm' THEN 'SUCCESS' ELSE 'FAILED' END);
 UPDATE public.pautas_oficiais SET status=claim->>'status',updated_at=now(),
  pdf_path=CASE WHEN p_action='confirm' THEN claim->>'pdf_path' ELSE pdf_path END,
  generated_at=CASE WHEN p_action='confirm' THEN now() ELSE generated_at END,
  error_message=CASE WHEN p_action='confirm' THEN NULL ELSE 'Falha de emissão em lote' END
  WHERE id=p.id;
 UPDATE public.balcao_academic_operacoes SET resultado=claim WHERE id=op.id;
 INSERT INTO public.audit_logs(escola_id,actor_id,action,entity,entity_id,portal,details)
  VALUES(p_school,p_actor,'PAUTA_LOTE_'||(claim->>'status'),'pautas_oficiais',p.id::text,'secretaria',job_payload||jsonb_build_object('token',p_token));
 RETURN claim;
END $fn$;
REVOKE ALL ON FUNCTION public.pauta_lote_publicacao_v1(uuid,uuid,uuid,uuid,text,uuid,text,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.pauta_lote_publicacao_v1(uuid,uuid,uuid,uuid,text,uuid,text,uuid) TO service_role;
COMMIT;
