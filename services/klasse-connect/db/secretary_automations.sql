-- Candidate after admission_automations.sql. A document must be issued AND
-- accessible through the canonical portal policy, not just paid.
BEGIN;
CREATE FUNCTION klasse_connect_private.secretary_document_type(p_type text)
RETURNS text LANGUAGE sql IMMUTABLE SECURITY INVOKER SET search_path='' AS $$
 SELECT CASE p_type
 WHEN 'certificado' THEN 'DOC_CERTIFICADO_HABILITACOES'
 WHEN 'historico' THEN 'DOC_HISTORICO_ESCOLAR'
 WHEN 'declaracao_notas' THEN 'DOC_DECLARACAO_NOTAS'
 WHEN 'declaracao_frequencia' THEN 'DOC_DECLARACAO_FREQUENCIA'
 ELSE NULL END;
$$;
REVOKE ALL ON FUNCTION klasse_connect_private.secretary_document_type(text) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION klasse_connect_private.capture_secretary_document_sms()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE p text; pedido uuid;
BEGIN
 IF NEW.revoked_at IS NOT NULL OR NEW.aluno_id IS NULL
 OR klasse_connect_private.secretary_document_type(NEW.tipo::text) IS NULL THEN RETURN NEW; END IF;
 IF TG_OP='INSERT' THEN
   PERFORM klasse_connect_private.capture_sms_signal(NEW.escola_id,'document.available',NEW.id);
 END IF;
 p:=NEW.dados_snapshot->>'servico_pedido_id';
 IF p IS NULL OR NOT pg_input_is_valid(p,'uuid') THEN RETURN NEW; END IF;
 IF TG_OP='UPDATE' THEN
   IF OLD.dados_snapshot->>'servico_pedido_id' IS NOT DISTINCT FROM p THEN RETURN NEW; END IF;
 END IF;
 pedido:=p::uuid;
 IF EXISTS(SELECT 1 FROM public.servico_pedidos s WHERE s.escola_id=NEW.escola_id
 AND s.id=pedido AND s.aluno_id=NEW.aluno_id AND s.status::text='granted'
 AND s.servico_codigo=klasse_connect_private.secretary_document_type(NEW.tipo::text)
 AND s.matricula_id::text=NEW.dados_snapshot->>'matricula_id') THEN
   PERFORM klasse_connect_private.capture_sms_signal(NEW.escola_id,'service.completed',pedido);
   UPDATE klasse_connect_private.sms_source_signals SET source_version=NEW.id::text
   WHERE escola_id=NEW.escola_id AND event_key='service.completed' AND source_id=pedido
     AND processed_at IS NULL AND source_version IS NULL;
 END IF;
 RETURN NEW;
EXCEPTION WHEN OTHERS THEN
 RAISE WARNING 'klasse_sms_capture_secretary_document_failed: %',SQLSTATE;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION klasse_connect_private.capture_secretary_document_sms() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER klasse_sms_secretary_document_capture AFTER INSERT OR UPDATE OF dados_snapshot ON public.documentos_emitidos
 FOR EACH ROW EXECUTE FUNCTION klasse_connect_private.capture_secretary_document_sms();

-- Bind to the exact document, school, student and enrollment; use the existing
-- internal portal policy including academic history, current payment and approval.
-- Do not simulate a student JWT or bypass the portal policy with staff context.
CREATE FUNCTION klasse_connect_private.secretary_sms_document(p_school uuid,p_event text,p_source uuid,p_version text)
RETURNS TABLE(aluno_id uuid) LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE d record; m record; p record; access_result jsonb; doc_id uuid;
BEGIN
 IF p_event='document.available' THEN doc_id:=p_source;
 ELSIF p_event='service.completed' AND pg_input_is_valid(p_version,'uuid') THEN doc_id:=p_version::uuid;
 ELSE RETURN; END IF;
 SELECT x.id,x.aluno_id,x.tipo,x.dados_snapshot INTO d FROM public.documentos_emitidos x
 WHERE x.escola_id=p_school AND x.id=doc_id AND x.revoked_at IS NULL
 AND x.aluno_id IS NOT NULL AND klasse_connect_private.secretary_document_type(x.tipo::text) IS NOT NULL;
 IF NOT FOUND OR NOT coalesce(pg_input_is_valid(d.dados_snapshot->>'matricula_id','uuid'),false) THEN RETURN; END IF;
 SELECT x.id,x.session_id INTO m FROM public.matriculas x WHERE x.escola_id=p_school AND x.aluno_id=d.aluno_id
 AND x.id=(d.dados_snapshot->>'matricula_id')::uuid;
 IF NOT FOUND OR m.session_id IS NULL THEN RETURN; END IF;
 access_result:=public._documento_individual_politica(p_school,d.aluno_id,m.session_id,d.tipo::text,m.id,true);
 IF access_result->>'ok' IS DISTINCT FROM 'true' OR access_result->>'granted' IS DISTINCT FROM 'true'
 OR access_result->>'matricula_id' IS DISTINCT FROM m.id::text THEN RETURN; END IF;
 IF p_event='service.completed' THEN
   SELECT x.id INTO p FROM public.servico_pedidos x WHERE x.escola_id=p_school AND x.id=p_source
   AND x.aluno_id=d.aluno_id AND x.matricula_id=m.id AND x.status::text='granted'
   AND x.servico_codigo=klasse_connect_private.secretary_document_type(d.tipo::text)
   AND d.dados_snapshot->>'servico_pedido_id'=x.id::text
   AND access_result->>'pedido_id'=x.id::text;
   IF NOT FOUND THEN RETURN; END IF;
 END IF;
 RETURN QUERY SELECT d.aluno_id;
EXCEPTION WHEN OTHERS THEN
 -- An unavailable policy must not authorize any message or break gateway polling.
 RETURN;
END $$;
REVOKE ALL ON FUNCTION klasse_connect_private.secretary_sms_document(uuid,text,uuid,text) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION klasse_connect_private.secretary_sms_source(p_school uuid,p_event text,p_source uuid)
RETURNS TABLE(aluno_id uuid,phone text) LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT a.id,klasse_connect_private.angola_mobile(a.telefone_responsavel)
 FROM klasse_connect_private.sms_source_signals s
 CROSS JOIN LATERAL klasse_connect_private.secretary_sms_document(s.escola_id,s.event_key,s.source_id,s.source_version) x
 JOIN public.alunos a ON a.escola_id=s.escola_id AND a.id=x.aluno_id
 JOIN klasse_connect_private.sms_guardian_consent c ON c.escola_id=a.escola_id AND c.aluno_id=a.id
 AND c.phone=klasse_connect_private.angola_mobile(a.telefone_responsavel)
 AND c.recorded_at<=s.captured_at AND c.revoked_at IS NULL AND c.expires_at>statement_timestamp()
 WHERE s.escola_id=p_school AND s.event_key=p_event AND s.source_id=p_source
 AND p_event IN ('document.available','service.completed')
 AND s.captured_at>statement_timestamp()-interval '6 hours'
 AND (s.captured_at AT TIME ZONE 'Africa/Luanda')::date=(statement_timestamp() AT TIME ZONE 'Africa/Luanda')::date;
$$;
REVOKE ALL ON FUNCTION klasse_connect_private.secretary_sms_source(uuid,text,uuid) FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION klasse_connect_private.automation_source(p_school uuid,p_event text,p_source uuid)
RETURNS TABLE(aluno_id uuid,phone text) LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT a.id,klasse_connect_private.angola_mobile(a.telefone_responsavel)
 FROM public.mensalidades d JOIN public.alunos a ON a.escola_id=d.escola_id AND a.id=d.aluno_id
 WHERE d.id=p_source AND d.escola_id=p_school
 AND ((p_event='tuition.due_3d' AND d.data_vencimento=(statement_timestamp() AT TIME ZONE 'Africa/Luanda')::date+3)
 OR (p_event='tuition.overdue' AND d.data_vencimento=(statement_timestamp() AT TIME ZONE 'Africa/Luanda')::date-1))
 AND lower(d.status::text) IN ('pendente','pago_parcial') AND coalesce(d.valor_previsto,d.valor,0)>coalesce(d.valor_pago_total,0)
 AND EXISTS(SELECT 1 FROM public.matriculas m WHERE m.escola_id=d.escola_id AND m.aluno_id=a.id AND m.ano_letivo::text=d.ano_letivo
 AND (lower(coalesce(m.status::text,'')) IN ('ativo','ativa','active') OR m.ativo IS TRUE))
 AND EXISTS(SELECT 1 FROM public.school_operating_profiles p WHERE p.school_id=d.escola_id AND p.status='active' AND p.finance_model='tuition'
 AND p.effective_from<=(statement_timestamp() AT TIME ZONE 'Africa/Luanda')::date AND (p.effective_until IS NULL OR p.effective_until>=(statement_timestamp() AT TIME ZONE 'Africa/Luanda')::date))
 UNION ALL
 SELECT o.aluno_id,o.phone FROM klasse_connect_private.operational_sms_source(p_school,p_event,p_source) o
 WHERE p_event IN ('payment.confirmed','receipt.available','attendance.absence','attendance.limit','enrollment.confirmed');
 UNION ALL
 SELECT x.aluno_id,x.phone FROM klasse_connect_private.secretary_sms_source(p_school,p_event,p_source) x
 WHERE p_event IN ('document.available','service.completed');
$$;

UPDATE klasse_connect_private.sms_event_catalog SET implemented=true WHERE key IN ('document.available','service.completed');
COMMIT;
