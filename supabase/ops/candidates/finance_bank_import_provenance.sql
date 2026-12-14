-- Candidate: protect bank statement provenance and direct imported movement writes.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';
SET LOCAL search_path=public,extensions,pg_catalog;
DO $pre$
BEGIN
 IF md5(pg_get_functiondef('public.conciliar_transacoes_auto_match(uuid,uuid)'::regprocedure)) IS DISTINCT FROM 'b03ca1e029666b293ac8cc758daaa96d'
 OR NOT EXISTS(SELECT 1 FROM pg_class WHERE oid='public.conciliacao_uploads'::regclass AND relrowsecurity)
 OR NOT EXISTS(SELECT 1 FROM pg_class WHERE oid='public.financeiro_transacoes_importadas'::regclass AND relrowsecurity)
 THEN RAISE EXCEPTION 'CONCILIATION_BASELINE_CHANGED'; END IF;
END $pre$;
CREATE POLICY finance_upload_actor_fence ON public.conciliacao_uploads AS RESTRICTIVE FOR INSERT TO authenticated
 WITH CHECK (uploaded_by=auth.uid() AND klasse_private.finance_radar_view_allowed(escola_id) AND public.user_has_role_in_school(escola_id,ARRAY['secretaria','financeiro','secretaria_financeiro','admin_financeiro','admin_escola','admin','staff_admin']) AND status='pending_parsing');
CREATE POLICY finance_upload_read_fence ON public.conciliacao_uploads AS RESTRICTIVE FOR SELECT TO authenticated
 USING (klasse_private.finance_radar_view_allowed(escola_id) AND public.user_has_role_in_school(escola_id,ARRAY['secretaria','financeiro','secretaria_financeiro','admin_financeiro','admin_escola','admin','staff_admin']));
CREATE POLICY finance_upload_own_parsing_update ON public.conciliacao_uploads FOR UPDATE TO authenticated
 USING (uploaded_by=auth.uid() AND klasse_private.finance_radar_view_allowed(escola_id) AND public.user_has_role_in_school(escola_id,ARRAY['secretaria','financeiro','secretaria_financeiro','admin_financeiro','admin_escola','admin','staff_admin']) AND status='pending_parsing')
 WITH CHECK (uploaded_by=auth.uid() AND klasse_private.finance_radar_view_allowed(escola_id) AND public.user_has_role_in_school(escola_id,ARRAY['secretaria','financeiro','secretaria_financeiro','admin_financeiro','admin_escola','admin','staff_admin']) AND status IN ('parsed','error'));
CREATE POLICY finance_upload_update_fence ON public.conciliacao_uploads AS RESTRICTIVE FOR UPDATE TO authenticated
 USING (uploaded_by=auth.uid() AND klasse_private.finance_radar_view_allowed(escola_id) AND public.user_has_role_in_school(escola_id,ARRAY['secretaria','financeiro','secretaria_financeiro','admin_financeiro','admin_escola','admin','staff_admin']) AND status='pending_parsing')
 WITH CHECK (uploaded_by=auth.uid() AND klasse_private.finance_radar_view_allowed(escola_id) AND public.user_has_role_in_school(escola_id,ARRAY['secretaria','financeiro','secretaria_financeiro','admin_financeiro','admin_escola','admin','staff_admin']) AND status IN ('parsed','error'));
REVOKE UPDATE,DELETE,TRUNCATE ON public.conciliacao_uploads FROM PUBLIC,anon,authenticated;
GRANT UPDATE(status,processed_at,error_details) ON public.conciliacao_uploads TO authenticated;
CREATE POLICY finance_imported_read_fence ON public.financeiro_transacoes_importadas AS RESTRICTIVE FOR SELECT TO authenticated
 USING (klasse_private.finance_radar_view_allowed(escola_id) AND public.user_has_role_in_school(escola_id,ARRAY['secretaria','financeiro','secretaria_financeiro','admin_financeiro','admin_escola','admin','staff_admin']));
CREATE POLICY finance_imported_insert_fence ON public.financeiro_transacoes_importadas AS RESTRICTIVE FOR INSERT TO authenticated
 WITH CHECK (klasse_private.finance_radar_view_allowed(escola_id) AND public.user_has_role_in_school(escola_id,ARRAY['secretaria','financeiro','secretaria_financeiro','admin_financeiro','admin_escola','admin','staff_admin']) AND status='pendente' AND coalesce(match_confianca,0)=0 AND aluno_match_details IS NULL
 AND EXISTS(SELECT 1 FROM public.conciliacao_uploads u WHERE u.id=financeiro_transacoes_importadas.import_id
  AND u.escola_id=financeiro_transacoes_importadas.escola_id AND u.uploaded_by=auth.uid() AND u.status='pending_parsing'));
REVOKE UPDATE,DELETE,TRUNCATE ON public.financeiro_transacoes_importadas FROM PUBLIC,anon,authenticated;
DO $post$
BEGIN
 IF has_any_column_privilege('authenticated','public.financeiro_transacoes_importadas','UPDATE')
 OR has_table_privilege('authenticated','public.financeiro_transacoes_importadas','DELETE')
 OR has_column_privilege('authenticated','public.conciliacao_uploads','uploaded_by','UPDATE')
 OR NOT has_column_privilege('authenticated','public.conciliacao_uploads','status','UPDATE')
 THEN RAISE EXCEPTION 'CONCILIATION_ACL_FAILED'; END IF;
END $post$;
CREATE OR REPLACE FUNCTION public.conciliar_transacoes_auto_match(p_escola_id uuid,p_import_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $function$
DECLARE v_tx record; v_aluno uuid; v_name text; v_turma text; v_candidates uuid[]; v_mens jsonb;
 v_details jsonb; v_conf int; v_total int:=0; v_matched int:=0;
BEGIN
 IF NOT coalesce(klasse_private.finance_radar_view_allowed(p_escola_id),false)
 OR NOT coalesce(public.user_has_role_in_school(p_escola_id,ARRAY['secretaria','financeiro','secretaria_financeiro','admin_financeiro','admin_escola','admin','staff_admin']),false)
 THEN RAISE EXCEPTION 'AUTH: forbidden' USING ERRCODE='42501'; END IF;
 FOR v_tx IN SELECT t.* FROM public.financeiro_transacoes_importadas t
   WHERE t.escola_id=p_escola_id AND t.status='pendente' AND t.tipo='credito'
   AND (p_import_id IS NULL OR t.import_id=p_import_id) ORDER BY t.id FOR UPDATE
 LOOP
  v_total:=v_total+1; v_details:=NULL; v_conf:=0;
  IF nullif(btrim(v_tx.referencia),'') IS NOT NULL THEN
   SELECT array_agg(a.id) INTO v_candidates FROM public.alunos a
    WHERE a.escola_id=p_escola_id AND a.deleted_at IS NULL
    AND (a.bi_numero=v_tx.referencia OR a.telefone_responsavel=v_tx.referencia);
   IF cardinality(v_candidates)=1 THEN
    v_aluno:=v_candidates[1];
    SELECT coalesce(a.nome_completo,a.nome), (SELECT t.nome FROM public.matriculas m JOIN public.turmas t ON t.id=m.turma_id AND t.escola_id=m.escola_id WHERE m.escola_id=p_escola_id AND m.aluno_id=a.id AND m.status IN ('ativa','ativo') ORDER BY m.created_at DESC,m.id LIMIT 1)
      INTO v_name,v_turma FROM public.alunos a WHERE a.id=v_aluno AND a.escola_id=p_escola_id;
    SELECT coalesce(jsonb_agg(jsonb_build_object('id',m.id,'mes',m.mes_referencia,'ano',m.ano_referencia,
     'valor',greatest(coalesce(m.valor_previsto,m.valor,0)-coalesce(m.valor_pago_total,0),0)) ORDER BY m.data_vencimento,m.id),'[]'::jsonb)
    INTO v_mens FROM public.mensalidades m WHERE m.escola_id=p_escola_id AND m.aluno_id=v_aluno AND m.status IN ('pendente','pago_parcial')
    AND coalesce(m.valor_previsto,m.valor,0)>coalesce(m.valor_pago_total,0);
    v_conf:=CASE WHEN EXISTS(SELECT 1 FROM jsonb_array_elements(v_mens) x WHERE (x->>'valor')::numeric=v_tx.valor) THEN 95 ELSE 90 END;
    v_details:=jsonb_build_object('alunoId',v_aluno,'alunoNome',v_name,'turma',v_turma,'mensalidadesPendentes',v_mens);
    v_matched:=v_matched+1;
   END IF;
  END IF;
  UPDATE public.financeiro_transacoes_importadas SET aluno_match_details=v_details,match_confianca=v_conf,updated_at=now()
   WHERE escola_id=p_escola_id AND id=v_tx.id AND status='pendente';
 END LOOP;
 INSERT INTO public.audit_logs(escola_id,actor_id,action,entity,entity_id,portal,details)
 VALUES(p_escola_id,auth.uid(),'CONCILIACAO_AUTO_MATCH','financeiro_transacoes_importadas',p_import_id::text,'financeiro',
 jsonb_build_object('total_processado',v_total,'total_matched',v_matched,'import_id',p_import_id));
 RETURN jsonb_build_object('ok',true,'matched_count',v_matched,'total_processed',v_total);
END;
$function$;
NOTIFY pgrst,'reload schema';
COMMIT;
