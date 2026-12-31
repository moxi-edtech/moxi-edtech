-- Candidate only, after public proof. Exact installed direct authority.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $gate$ BEGIN
 IF to_regprocedure('internal.pauta_direct_partial_edition_v1(uuid)') IS NULL OR to_regprocedure('klasse_private.pauta_cells_v2(uuid,uuid,uuid[],uuid,uuid)') IS NULL THEN RAISE EXCEPTION 'PAUTA_DIRECT_PARTIAL_PREREQUISITE'; END IF;
 IF (SELECT md5(prosrc) FROM pg_proc WHERE oid=to_regprocedure('public.balcao_concluir_publicacao(uuid,uuid,uuid,uuid,boolean)'))
 IS DISTINCT FROM 'c18532c5abbb70e1037534520d6b463e' THEN
 RAISE EXCEPTION 'PAUTA_DIRECT_CONFIRM_BASELINE_CHANGED' USING ERRCODE='40001'; END IF;
END $gate$;
CREATE OR REPLACE FUNCTION public.balcao_concluir_publicacao(p_escola_id uuid, p_matricula_id uuid, p_chave uuid, p_token uuid, p_sucesso boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE op public.balcao_academic_operacoes%ROWTYPE; pauta public.pautas_oficiais%ROWTYPE; final jsonb; v_missing boolean; v_unresolved boolean; v_year uuid; v_kind text; v_checksum text; v_receipt boolean;
BEGIN
 IF auth.uid() IS NULL OR NOT EXISTS(SELECT 1 FROM public.escola_users eu WHERE eu.escola_id=p_escola_id
   AND eu.user_id=auth.uid() AND eu.papel::text IN ('admin','admin_escola','diretor','secretaria','admin_secretaria','secretaria_financeiro')) THEN
   RAISE EXCEPTION 'ACADEMIC_FORBIDDEN' USING ERRCODE='42501';
 END IF;
 IF internal.matricula_curricular_enabled_v1() AND NOT internal.student_private_access_v1(p_escola_id) THEN RAISE EXCEPTION 'ACADEMIC_FORBIDDEN' USING ERRCODE='42501'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(auth.uid()::text||p_chave::text,0));
 -- Same source-before-publication lock order as the reservation path.
 PERFORM m.id FROM public.matriculas m WHERE m.id=p_matricula_id AND m.escola_id=p_escola_id FOR SHARE;
 IF p_sucesso IS TRUE AND NOT EXISTS(SELECT 1 FROM public.matriculas m JOIN public.anos_letivos y ON y.id=m.session_id AND y.escola_id=p_escola_id
   WHERE m.id=p_matricula_id AND m.escola_id=p_escola_id AND m.status='ativo' AND m.ativo=true AND y.ativo=true) THEN
   RAISE EXCEPTION 'RAA_LEGAL_LOCK' USING ERRCODE='23514';
 END IF;
 SELECT * INTO op FROM public.balcao_academic_operacoes WHERE actor_id=auth.uid() AND chave=p_chave
   AND escola_id=p_escola_id AND matricula_id=p_matricula_id AND acao='preparar_publicacao' FOR UPDATE;
 IF NOT FOUND OR op.resultado->>'token' IS DISTINCT FROM p_token::text THEN
   RAISE EXCEPTION 'ACADEMIC_PUBLICATION_CLAIM_INVALID' USING ERRCODE='23514';
 END IF;
 SELECT * INTO pauta FROM public.pautas_oficiais WHERE id=(op.resultado->>'id')::uuid
   AND escola_id=p_escola_id FOR UPDATE;
 IF FOUND AND op.resultado->>'direct_partial_v1'='true' AND op.resultado->>'status'='SUCCESS' THEN
   IF nullif(pauta.pdf_path,'') IS NOT NULL THEN RAISE EXCEPTION 'ACADEMIC_PUBLICATION_SUPERSEDED' USING ERRCODE='23514'; END IF;
   RETURN op.resultado;
 END IF;
 IF NOT FOUND OR pauta.hash IS DISTINCT FROM p_token::text THEN
   RAISE EXCEPTION 'ACADEMIC_PUBLICATION_CLAIM_EXPIRED' USING ERRCODE='23514';
 END IF;
 IF pauta.status='SUCCESS' AND op.resultado->>'status' IN ('SUCCESS','FAILED') THEN RETURN op.resultado; END IF;
 IF pauta.status<>'PROCESSING' THEN RAISE EXCEPTION 'ACADEMIC_PUBLICATION_CLAIM_INVALID' USING ERRCODE='23514'; END IF;
 IF p_sucesso IS TRUE AND internal.matricula_curricular_enabled_v1() THEN
   IF op.resultado->>'source_version' IS DISTINCT FROM internal.pauta_publication_source_v1(pauta.tipo) THEN RAISE EXCEPTION 'PAUTA_SOURCE_CHANGED' USING ERRCODE='40001'; END IF;
   IF NOT EXISTS(SELECT 1 FROM public.matriculas m JOIN public.periodos_letivos p ON p.id=pauta.periodo_letivo_id AND p.escola_id=m.escola_id AND p.ano_letivo_id=m.session_id WHERE m.id=p_matricula_id AND m.escola_id=p_escola_id AND m.turma_id=pauta.turma_id) THEN RAISE EXCEPTION 'PAUTA_CONTEXT_CHANGED' USING ERRCODE='40001'; END IF;
 END IF;
 IF p_sucesso IS TRUE AND NOT EXISTS(SELECT 1 FROM storage.objects o
   WHERE o.bucket_id='pautas_oficiais_fechadas' AND o.name=op.resultado->>'pdf_path'
   AND coalesce((o.metadata->>'size')::bigint,0)>=800 AND o.metadata->>'mimetype'='application/pdf') THEN
   RAISE EXCEPTION 'ACADEMIC_PUBLICATION_FILE_MISSING' USING ERRCODE='23514';
 END IF;
 -- The same source as batch confirm_partial, never infer from a renderer flag.
 IF p_sucesso IS TRUE AND pauta.tipo='trimestral' THEN
   SELECT t.session_id INTO STRICT v_year FROM public.turmas t WHERE t.id=pauta.turma_id AND t.escola_id=p_escola_id;
   SELECT coalesce(bool_or(pendentes>0),false),coalesce(bool_or(tipo='MODELO_PENDENTE'),false)
   INTO v_missing,v_unresolved FROM klasse_private.pauta_cells_v2(p_escola_id,v_year,ARRAY[pauta.turma_id],NULL,pauta.periodo_letivo_id);
   IF v_unresolved THEN RAISE EXCEPTION 'DOCUMENT_BATCH_MODEL_UNRESOLVED' USING ERRCODE='23514'; END IF;
   SELECT o.user_metadata->>'klasse_pauta_kind',o.user_metadata->>'klasse_pauta_sha256' INTO v_kind,v_checksum
   FROM storage.objects o WHERE o.bucket_id='pautas_oficiais_fechadas' AND o.name=op.resultado->>'pdf_path'
    AND o.user_metadata->>'klasse_pauta_verificacao'='v1' AND o.archived_at IS NULL AND NOT coalesce(o.is_delete_marker,false);
   IF (v_missing AND (v_kind IS DISTINCT FROM 'parcial' OR v_checksum IS NULL OR v_checksum !~ '^[0-9a-f]{64}$'))
     OR (NOT v_missing AND v_kind='parcial') THEN
      RAISE EXCEPTION 'DOCUMENT_BATCH_PENDING_MISMATCH' USING ERRCODE='23514';
   END IF;
   -- When the private snapshot candidate is installed, a QR published to
   -- pupils cannot race confirmation before its exact receipt is prepared.
   IF v_kind IN ('oficial','parcial') AND (NOT v_missing OR op.payload->>'publicar_alunos'='true')
     AND to_regprocedure('internal.pauta_aluno_receipt_ready_v1(text,uuid,text)') IS NOT NULL THEN
      EXECUTE 'SELECT internal.pauta_aluno_receipt_ready_v1($1,$2,$3)' INTO v_receipt USING op.resultado->>'pdf_path',pauta.id,v_checksum;
      IF v_receipt IS DISTINCT FROM true THEN RAISE EXCEPTION 'PAUTA_ALUNO_SNAPSHOT_PREPARATION_FAILED' USING ERRCODE='23514'; END IF;
   END IF;
   IF v_missing THEN
     IF public.klasse_auth_session_live() IS NOT TRUE OR public.current_tenant_escola_id() IS DISTINCT FROM p_escola_id THEN RAISE EXCEPTION 'ACADEMIC_FORBIDDEN' USING ERRCODE='42501'; END IF;
     -- Do not downgrade a previously complete official publication.
     IF nullif(pauta.pdf_path,'') IS NOT NULL OR op.resultado->'previous'->>'status'='SUCCESS' THEN
       RAISE EXCEPTION 'ACADEMIC_PUBLICATION_SUPERSEDED' USING ERRCODE='23514';
     END IF;
     final:=op.resultado||jsonb_build_object('status','SUCCESS','partial',true,'direct_partial_v1',true,
        'checksum_sha256',v_checksum,'issued_at',clock_timestamp(),'publicado_para_alunos',coalesce(op.payload->>'publicar_alunos'='true',false));
     UPDATE public.pautas_oficiais SET status='PENDING',hash=gen_random_uuid()::text,updated_at=now(),error_message=NULL
       WHERE id=pauta.id AND escola_id=p_escola_id;
     UPDATE public.balcao_academic_operacoes SET resultado=final WHERE id=op.id;
     INSERT INTO public.audit_logs(escola_id,actor_id,action,entity,entity_id,portal,details)
      VALUES(p_escola_id,auth.uid(),'BALCAO_PAUTA_OFFICIAL_WITH_PENDING','pautas_oficiais',pauta.id::text,'secretaria',
       jsonb_build_object('chave',p_chave,'publicado_para_alunos',final->'publicado_para_alunos'));
     RETURN final;
   END IF;
 END IF;
 final:=op.resultado||jsonb_build_object('status',CASE WHEN p_sucesso IS TRUE THEN 'SUCCESS' ELSE 'FAILED' END);
 UPDATE public.pautas_oficiais SET status=CASE WHEN p_sucesso IS TRUE THEN 'SUCCESS' WHEN op.resultado->'previous'->>'status'='SUCCESS' AND length(op.resultado->'previous'->>'pdf_path')>0 THEN 'SUCCESS' ELSE 'FAILED' END,updated_at=now(),
   pdf_path=CASE WHEN p_sucesso IS TRUE THEN op.resultado->>'pdf_path' ELSE pdf_path END,
   generated_at=CASE WHEN p_sucesso IS TRUE THEN now() ELSE generated_at END,
   error_message=CASE WHEN p_sucesso IS TRUE THEN NULL ELSE 'Falha de geração ou publicação no Balcão' END
   WHERE id=pauta.id AND escola_id=p_escola_id;
 UPDATE public.balcao_academic_operacoes SET resultado=final WHERE id=op.id;
 INSERT INTO public.audit_logs(escola_id,actor_id,action,entity,entity_id,portal,details)
   VALUES(p_escola_id,auth.uid(),'BALCAO_PAUTA_'||(final->>'status'),'pautas_oficiais',pauta.id::text,'secretaria',
     jsonb_build_object('chave',p_chave,'motivo',op.payload->>'motivo','resultado',final));
 RETURN final;
END;
$function$
;
-- Staff download still requires the same live tenant and Storage RLS.
CREATE FUNCTION public.pauta_direct_partial_read_v1(p_path text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $read$
 SELECT CASE WHEN auth.uid() IS NULL OR public.klasse_auth_session_live() IS NOT TRUE
  OR public.current_tenant_escola_id()::text IS DISTINCT FROM split_part(p_path,'/',1)
  OR internal.klasse_grade_storage_staff(p_path) IS NOT TRUE
  OR split_part(p_path,'/',5) !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
 THEN false ELSE EXISTS(SELECT 1 FROM internal.pauta_direct_partial_edition_v1(split_part(p_path,'/',5)::uuid) d WHERE d.pdf_path=p_path) END
$read$;
REVOKE ALL ON FUNCTION public.pauta_direct_partial_read_v1(text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.pauta_direct_partial_read_v1(text) TO authenticated;

COMMIT;
