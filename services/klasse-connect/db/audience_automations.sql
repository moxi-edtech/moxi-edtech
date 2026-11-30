-- Candidate after renewal_automations.sql. No SMS provider or new scheduler.
BEGIN;
CREATE TABLE klasse_connect_private.sms_audience_batches (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 escola_id uuid NOT NULL REFERENCES public.escolas(id) ON DELETE CASCADE,
 event_key text NOT NULL REFERENCES klasse_connect_private.sms_event_catalog(key),
 entity_id uuid NOT NULL,
 source_version text NOT NULL,
 session_id uuid NOT NULL,
 turma_id uuid,
 matricula_id uuid,
 offering_id uuid,
 captured_at timestamptz NOT NULL,
 expires_at timestamptz NOT NULL,
 after_matricula uuid,
 completed_at timestamptz,
 invalidated_at timestamptz,
 seen_count integer NOT NULL DEFAULT 0,
 queued_count integer NOT NULL DEFAULT 0,
 skipped_count integer NOT NULL DEFAULT 0,
 UNIQUE(escola_id,id),
 CHECK(expires_at>captured_at),
 CHECK(event_key IN ('exam.scheduled','results.published','review.decision','schedule.changed','calendar.changed','announcement.published'))
);
CREATE UNIQUE INDEX sms_audience_current_idx ON klasse_connect_private.sms_audience_batches(escola_id,event_key,entity_id)
 WHERE invalidated_at IS NULL;
CREATE INDEX sms_audience_pending_idx ON klasse_connect_private.sms_audience_batches(escola_id,captured_at,id)
 WHERE invalidated_at IS NULL AND completed_at IS NULL;
CREATE TABLE klasse_connect_private.sms_audience_targets (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 escola_id uuid NOT NULL,
 batch_id uuid NOT NULL,
 matricula_id uuid NOT NULL,
 FOREIGN KEY(escola_id,batch_id) REFERENCES klasse_connect_private.sms_audience_batches(escola_id,id) ON DELETE CASCADE,
 UNIQUE(batch_id,matricula_id)
);
ALTER TABLE klasse_connect_private.sms_audience_batches ENABLE ROW LEVEL SECURITY;
ALTER TABLE klasse_connect_private.sms_audience_targets ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE klasse_connect_private.sms_audience_batches,klasse_connect_private.sms_audience_targets FROM PUBLIC,anon,authenticated,service_role;

-- Exact current business entity, tenant, academic session and audience.
-- Only IDs and a version digest are retained, never message text or grades.
CREATE FUNCTION klasse_connect_private.sms_audience_source(p_school uuid,p_event text,p_entity uuid)
RETURNS TABLE(session_id uuid,turma_id uuid,matricula_id uuid,offering_id uuid,source_version text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
 CASE p_event
 WHEN 'exam.scheduled' THEN
   RETURN QUERY SELECT e.ano_letivo_id,e.turma_id,NULL::uuid,NULL::uuid,
   md5(jsonb_build_array(e.ano_letivo_id,e.turma_id,e.turma_disciplina_id,e.periodo_letivo_id,e.data,e.inicio,e.fim,e.tipo,e.published_at)::text)
   FROM public.calendario_avaliacoes e
   JOIN public.anos_letivos y ON y.escola_id=e.escola_id AND y.id=e.ano_letivo_id AND y.ativo
   JOIN public.turmas t ON t.escola_id=e.escola_id AND t.id=e.turma_id AND t.session_id=y.id AND t.ano_letivo_id=y.id AND t.status_validacao='ativo'
   JOIN public.turma_disciplinas td ON td.escola_id=e.escola_id AND td.id=e.turma_disciplina_id AND td.turma_id=t.id
   JOIN public.periodos_letivos pl ON pl.escola_id=e.escola_id AND pl.id=e.periodo_letivo_id AND pl.ano_letivo_id=y.id
   WHERE e.escola_id=p_school AND e.id=p_entity AND e.estado='publicado' AND e.published_at IS NOT NULL
   AND e.data>=(statement_timestamp() AT TIME ZONE 'Africa/Luanda')::date
   AND e.data BETWEEN pl.data_inicio AND pl.data_fim
   AND (pl.offering_id IS NULL OR EXISTS(SELECT 1 FROM public.school_education_offerings o WHERE o.escola_id=p_school AND o.id=pl.offering_id AND o.course_id=t.curso_id AND o.status='active'));
 WHEN 'results.published' THEN
   RETURN QUERY SELECT pl.ano_letivo_id,p.turma_id,NULL::uuid,NULL::uuid,
   md5(jsonb_build_array(p.turma_id,p.periodo_letivo_id,p.tipo,p.generated_at,p.hash,p.pdf_path)::text)
   FROM public.pautas_oficiais p JOIN public.periodos_letivos pl ON pl.escola_id=p.escola_id AND pl.id=p.periodo_letivo_id
   JOIN public.anos_letivos y ON y.escola_id=p.escola_id AND y.id=pl.ano_letivo_id AND y.ativo
   JOIN public.turmas t ON t.escola_id=p.escola_id AND t.id=p.turma_id AND t.session_id=y.id AND t.ano_letivo_id=y.id AND t.status_validacao='ativo'
   WHERE p.escola_id=p_school AND p.id=p_entity AND p.status='SUCCESS'
   AND p.generated_at IS NOT NULL AND nullif(btrim(p.pdf_path),'') IS NOT NULL
   AND (p.tipo='anual' OR (p.tipo='trimestral' AND pl.tipo::text='TRIMESTRE' AND pl.numero BETWEEN 1 AND 3));
 WHEN 'review.decision' THEN
   RETURN QUERY SELECT p.ano_letivo_id,p.turma_id,p.matricula_id,NULL::uuid,
   md5(jsonb_build_array(p.ano_letivo_id,p.turma_id,p.matricula_id,p.aluno_id,p.turma_disciplina_id,p.estado,p.decidido_em,p.decidido_por)::text)
   FROM public.reapreciacao_pedidos p
   JOIN public.matriculas m ON m.escola_id=p.escola_id AND m.id=p.matricula_id AND m.aluno_id=p.aluno_id AND m.turma_id=p.turma_id AND m.session_id=p.ano_letivo_id
   JOIN public.turma_disciplinas td ON td.escola_id=p.escola_id AND td.id=p.turma_disciplina_id AND td.turma_id=p.turma_id
   JOIN public.anos_letivos y ON y.escola_id=p.escola_id AND y.id=p.ano_letivo_id AND y.ativo
   WHERE p.escola_id=p_school AND p.id=p_entity AND p.estado IN ('deferido','indeferido')
   AND p.decidido_em IS NOT NULL AND p.decidido_por IS NOT NULL AND p.resultado_publicado_em IS NOT NULL;
 WHEN 'schedule.changed' THEN
   RETURN QUERY SELECT t.session_id,v.turma_id,NULL::uuid,NULL::uuid,
   md5(jsonb_build_array(v.turma_id,t.session_id,v.publicado_em)::text)
   FROM public.horario_versoes v JOIN public.turmas t ON t.escola_id=v.escola_id AND t.id=v.turma_id AND t.status_validacao='ativo'
   JOIN public.anos_letivos y ON y.escola_id=t.escola_id AND y.id=t.session_id AND y.id=t.ano_letivo_id AND y.ativo
   WHERE v.escola_id=p_school AND v.id=p_entity AND v.status='publicada' AND v.publicado_em IS NOT NULL
   AND EXISTS(SELECT 1 FROM public.quadro_horarios q WHERE q.escola_id=v.escola_id AND q.versao_id=v.id AND q.turma_id=v.turma_id);
 WHEN 'calendar.changed' THEN
   -- Official MED template changes require a separate grade-aware publication
   -- contract; never broaden them to all courses. Only local general events.
   RETURN QUERY SELECT e.ano_letivo_id,NULL::uuid,NULL::uuid,e.offering_id,
   md5(jsonb_build_array(e.ano_letivo_id,e.offering_id,e.tipo,e.data_inicio,e.data_fim)::text)
   FROM public.calendario_eventos e
   JOIN public.anos_letivos y ON y.escola_id=e.escola_id AND y.id=e.ano_letivo_id AND y.ativo
   WHERE e.escola_id=p_school AND e.id=p_entity AND e.tipo::text='EVENTO_GERAL'
   AND e.source_template_id IS NULL AND e.data_fim>=(statement_timestamp() AT TIME ZONE 'Africa/Luanda')::date;
 WHEN 'announcement.published' THEN
   -- Teacher-only notices must not be sent to guardians.
   RETURN QUERY SELECT y.id,NULL::uuid,NULL::uuid,NULL::uuid,
   md5(jsonb_build_array(y.id,n.publico_alvo,n.criado_em)::text)
   FROM public.notices n JOIN public.anos_letivos y ON y.escola_id=n.escola_id AND y.ativo
   WHERE n.escola_id=p_school AND n.id=p_entity AND n.publico_alvo IN ('todos','alunos','responsaveis')
   AND n.criado_em IS NOT NULL AND (SELECT count(*) FROM public.anos_letivos yy WHERE yy.escola_id=p_school AND yy.ativo)=1;
 ELSE RETURN;
 END CASE;
END $$;
REVOKE ALL ON FUNCTION klasse_connect_private.sms_audience_source(uuid,text,uuid) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION klasse_connect_private.capture_sms_audience()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE k text:=TG_ARGV[0]; school uuid; entity uuid; src record; n timestamptz:=clock_timestamp(); deadline timestamptz; x uuid:=gen_random_uuid(); err text;
BEGIN
 IF TG_OP='DELETE' THEN school:=OLD.escola_id;entity:=OLD.id;
 ELSE school:=NEW.escola_id;entity:=NEW.id; END IF;
 IF TG_OP='UPDATE' AND (OLD.escola_id IS DISTINCT FROM NEW.escola_id OR OLD.id IS DISTINCT FROM NEW.id) THEN
   DELETE FROM klasse_connect_private.sms_capture_recovery WHERE escola_id=OLD.escola_id AND event_key=k AND entity_id=OLD.id;
   UPDATE klasse_connect_private.sms_audience_batches SET invalidated_at=n
   WHERE escola_id=OLD.escola_id AND event_key=k AND entity_id=OLD.id AND invalidated_at IS NULL;
 END IF;
 IF TG_OP<>'DELETE' AND coalesce(TG_ARGV[1],'')<>'invalidate_only' THEN
   SELECT * INTO src FROM klasse_connect_private.sms_audience_source(school,k,entity);
   IF FOUND THEN
     IF EXISTS(SELECT 1 FROM klasse_connect_private.sms_audience_batches b WHERE b.escola_id=school AND b.event_key=k AND b.entity_id=entity
      AND b.source_version=src.source_version AND b.invalidated_at IS NULL) OR EXISTS(
      SELECT 1 FROM klasse_connect_private.sms_capture_recovery r WHERE r.escola_id=school AND r.event_key=k AND r.entity_id=entity
      AND r.source_version=src.source_version) THEN RETURN NEW; END IF;
     DELETE FROM klasse_connect_private.sms_capture_recovery WHERE escola_id=school AND event_key=k AND entity_id=entity;
     UPDATE klasse_connect_private.sms_audience_batches SET invalidated_at=n
     WHERE escola_id=school AND event_key=k AND entity_id=entity AND invalidated_at IS NULL;
     IF EXISTS(SELECT 1 FROM klasse_connect_private.school_modem m
        JOIN klasse_connect_private.sms_event_preferences p ON p.escola_id=m.escola_id AND p.event_key=k AND p.enabled
        JOIN klasse_connect_private.sms_event_catalog c ON c.key=p.event_key AND c.implemented
        WHERE m.escola_id=school AND m.automation_enabled) THEN
       deadline:=least(n+interval '6 hours',(((n AT TIME ZONE 'Africa/Luanda')::date+1)::timestamp AT TIME ZONE 'Africa/Luanda'));
       BEGIN
        INSERT INTO klasse_connect_private.sms_audience_batches(id,escola_id,event_key,entity_id,source_version,session_id,turma_id,matricula_id,offering_id,captured_at,expires_at)
        VALUES(x,school,k,entity,src.source_version,src.session_id,src.turma_id,src.matricula_id,src.offering_id,n,deadline);
       EXCEPTION WHEN OTHERS THEN
        GET STACKED DIAGNOSTICS err=RETURNED_SQLSTATE;
        INSERT INTO klasse_connect_private.sms_capture_recovery(escola_id,event_key,source_id,entity_id,source_version,session_id,turma_id,matricula_id,offering_id,captured_at,next_attempt_at,last_sqlstate)
         VALUES(school,k,x,entity,src.source_version,src.session_id,src.turma_id,src.matricula_id,src.offering_id,n,n,err)
         ON CONFLICT DO NOTHING;
        PERFORM klasse_connect_private.record_sms_prequeue_fault(school,k,'capture',err);
       END;
     END IF;
     RETURN NEW;
   END IF;
 END IF;
 DELETE FROM klasse_connect_private.sms_capture_recovery WHERE escola_id=school AND event_key=k AND entity_id=entity;
 UPDATE klasse_connect_private.sms_audience_batches SET invalidated_at=n
 WHERE escola_id=school AND event_key=k AND entity_id=entity AND invalidated_at IS NULL;
 IF TG_OP='DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
EXCEPTION WHEN OTHERS THEN
 PERFORM klasse_connect_private.record_sms_prequeue_fault(school,k,'capture',SQLSTATE);
 RAISE WARNING 'klasse_sms_audience_capture_failed: %, %',k,SQLSTATE;
 IF TG_OP='DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
END $$;
REVOKE ALL ON FUNCTION klasse_connect_private.capture_sms_audience() FROM PUBLIC,anon,authenticated,service_role;

-- Bind updates to semantic transitions, not generic updated_at/no-op writes.
CREATE TRIGGER klasse_sms_exam_insert AFTER INSERT OR DELETE ON public.calendario_avaliacoes FOR EACH ROW EXECUTE FUNCTION klasse_connect_private.capture_sms_audience('exam.scheduled');
CREATE TRIGGER klasse_sms_exam_change AFTER UPDATE OF estado,published_at,data,inicio,fim,tipo,periodo_letivo_id ON public.calendario_avaliacoes FOR EACH ROW
 WHEN ((OLD.estado,OLD.published_at,OLD.data,OLD.inicio,OLD.fim,OLD.tipo,OLD.periodo_letivo_id) IS DISTINCT FROM (NEW.estado,NEW.published_at,NEW.data,NEW.inicio,NEW.fim,NEW.tipo,NEW.periodo_letivo_id))
 EXECUTE FUNCTION klasse_connect_private.capture_sms_audience('exam.scheduled');
CREATE TRIGGER klasse_sms_pauta_insert AFTER INSERT OR DELETE ON public.pautas_oficiais FOR EACH ROW EXECUTE FUNCTION klasse_connect_private.capture_sms_audience('results.published');
CREATE TRIGGER klasse_sms_pauta_change AFTER UPDATE OF status,generated_at,hash,pdf_path,tipo,periodo_letivo_id ON public.pautas_oficiais FOR EACH ROW
 WHEN ((OLD.status,OLD.generated_at,OLD.hash,OLD.pdf_path,OLD.tipo,OLD.periodo_letivo_id) IS DISTINCT FROM (NEW.status,NEW.generated_at,NEW.hash,NEW.pdf_path,NEW.tipo,NEW.periodo_letivo_id))
 EXECUTE FUNCTION klasse_connect_private.capture_sms_audience('results.published');
CREATE TRIGGER klasse_sms_review_insert AFTER INSERT OR DELETE ON public.reapreciacao_pedidos FOR EACH ROW EXECUTE FUNCTION klasse_connect_private.capture_sms_audience('review.decision');
CREATE TRIGGER klasse_sms_review_change AFTER UPDATE OF estado,decidido_em,decidido_por ON public.reapreciacao_pedidos FOR EACH ROW
 WHEN ((OLD.estado,OLD.decidido_em,OLD.decidido_por) IS DISTINCT FROM (NEW.estado,NEW.decidido_em,NEW.decidido_por))
 EXECUTE FUNCTION klasse_connect_private.capture_sms_audience('review.decision');
CREATE TRIGGER klasse_sms_schedule_insert AFTER INSERT OR DELETE ON public.horario_versoes FOR EACH ROW EXECUTE FUNCTION klasse_connect_private.capture_sms_audience('schedule.changed');
CREATE TRIGGER klasse_sms_schedule_change AFTER UPDATE OF status,publicado_em ON public.horario_versoes FOR EACH ROW
 WHEN ((OLD.status,OLD.publicado_em) IS DISTINCT FROM (NEW.status,NEW.publicado_em))
 EXECUTE FUNCTION klasse_connect_private.capture_sms_audience('schedule.changed');
CREATE TRIGGER klasse_sms_calendar_insert AFTER INSERT OR DELETE ON public.calendario_eventos FOR EACH ROW EXECUTE FUNCTION klasse_connect_private.capture_sms_audience('calendar.changed');
CREATE TRIGGER klasse_sms_calendar_change AFTER UPDATE OF tipo,data_inicio,data_fim,offering_id,source_template_id ON public.calendario_eventos FOR EACH ROW
 WHEN ((OLD.tipo,OLD.data_inicio,OLD.data_fim,OLD.offering_id,OLD.source_template_id) IS DISTINCT FROM (NEW.tipo,NEW.data_inicio,NEW.data_fim,NEW.offering_id,NEW.source_template_id))
 EXECUTE FUNCTION klasse_connect_private.capture_sms_audience('calendar.changed');
CREATE TRIGGER klasse_sms_notice_insert AFTER INSERT ON public.notices FOR EACH ROW EXECUTE FUNCTION klasse_connect_private.capture_sms_audience('announcement.published');
CREATE TRIGGER klasse_sms_notice_invalidate AFTER UPDATE OR DELETE ON public.notices FOR EACH ROW EXECUTE FUNCTION klasse_connect_private.capture_sms_audience('announcement.published','invalidate_only');

-- A target is the exact matrícula, not a phone copied into a batch.
-- Validate academic scope, publication, current contact, and recipient membership.
CREATE FUNCTION klasse_connect_private.sms_audience_recipient(p_school uuid,p_batch uuid,p_matricula uuid)
RETURNS TABLE(aluno_id uuid,phone text) LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT a.id,klasse_connect_private.angola_mobile(a.telefone_responsavel)
 FROM klasse_connect_private.sms_audience_batches b
 JOIN LATERAL klasse_connect_private.sms_audience_source(b.escola_id,b.event_key,b.entity_id) src ON
  src.source_version=b.source_version AND src.session_id=b.session_id
  AND src.turma_id IS NOT DISTINCT FROM b.turma_id AND src.matricula_id IS NOT DISTINCT FROM b.matricula_id
  AND src.offering_id IS NOT DISTINCT FROM b.offering_id
 JOIN public.matriculas m ON m.escola_id=b.escola_id AND m.id=p_matricula AND m.session_id=b.session_id
 JOIN public.turmas t ON t.escola_id=m.escola_id AND t.id=m.turma_id AND t.session_id=m.session_id AND t.ano_letivo_id=m.session_id AND t.status_validacao='ativo'
 JOIN public.alunos a ON a.escola_id=m.escola_id AND a.id=m.aluno_id
 WHERE b.escola_id=p_school AND b.id=p_batch AND b.invalidated_at IS NULL AND b.expires_at>statement_timestamp()
 AND m.status='ativo' AND m.ativo IS TRUE AND m.created_at<=b.captured_at
 AND (b.turma_id IS NULL OR b.turma_id=m.turma_id) AND (b.matricula_id IS NULL OR b.matricula_id=m.id)
 AND (b.event_key<>'results.published' OR EXISTS(
    SELECT 1 FROM public.pautas_oficiais p JOIN public.periodos_letivos pl ON pl.escola_id=p.escola_id AND pl.id=p.periodo_letivo_id
    WHERE p.escola_id=b.escola_id AND p.id=b.entity_id
    AND internal.klasse_grade_publication(b.escola_id,m.id,CASE WHEN p.tipo='anual' THEN 0 ELSE pl.numero::integer END)))
 AND (b.event_key<>'calendar.changed' OR EXISTS(
    SELECT 1 FROM public.school_education_offerings o JOIN public.anos_letivos y ON y.escola_id=o.escola_id AND y.id=m.session_id
    WHERE o.escola_id=b.escola_id AND o.course_id=t.curso_id AND o.status='active'
    AND (b.offering_id IS NULL OR b.offering_id=o.id)
    AND (SELECT count(*) FROM public.school_education_offerings oo WHERE oo.escola_id=o.escola_id AND oo.course_id=o.course_id AND oo.status='active')=1
    AND (y.ano<2026 OR EXISTS(SELECT 1 FROM public.calendario_templates cp WHERE cp.id=o.calendar_profile_id AND cp.ano_base=y.ano AND cp.is_oficial AND cp.estado='PUBLICADO'))))
 AND klasse_connect_private.student_sms_policy_allowed(b.escola_id,a.id,klasse_connect_private.angola_mobile(a.telefone_responsavel));
$$;
REVOKE ALL ON FUNCTION klasse_connect_private.sms_audience_recipient(uuid,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION klasse_connect_private.sms_audience_target_source(p_school uuid,p_event text,p_source uuid)
RETURNS TABLE(aluno_id uuid,phone text) LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT x.aluno_id,x.phone FROM klasse_connect_private.sms_audience_targets t
 JOIN klasse_connect_private.sms_audience_batches b ON b.escola_id=t.escola_id AND b.id=t.batch_id AND b.event_key=p_event
 CROSS JOIN LATERAL klasse_connect_private.sms_audience_recipient(t.escola_id,t.batch_id,t.matricula_id) x
 WHERE t.escola_id=p_school AND t.id=p_source;
$$;
REVOKE ALL ON FUNCTION klasse_connect_private.sms_audience_target_source(uuid,text,uuid) FROM PUBLIC,anon,authenticated,service_role;

-- Keyset pages: at most one event and 10 enrolments per existing worker claim.
-- No group-wide insert in source triggers. Same queue, caps, idempotency and START.
CREATE INDEX IF NOT EXISTS klasse_sms_matricula_audience_idx ON public.matriculas(escola_id,session_id,turma_id,id) WHERE status='ativo' AND ativo IS TRUE;
CREATE INDEX IF NOT EXISTS klasse_sms_matricula_session_idx ON public.matriculas(escola_id,session_id,id) WHERE status='ativo' AND ativo IS TRUE;
CREATE FUNCTION klasse_connect_private.discover_sms_audiences(p_school uuid)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE b record; m record; tid uuid; result jsonb; n timestamptz:=clock_timestamp(); d date:=(n AT TIME ZONE 'Africa/Luanda')::date;
 checked integer:=0; queued integer:=0; skipped integer:=0; last_id uuid; budget integer;
BEGIN
 PERFORM 1 FROM klasse_connect_private.school_modem WHERE escola_id=p_school AND automation_enabled FOR UPDATE;
 IF NOT FOUND THEN RETURN 0; END IF;
 budget:=klasse_connect_private.sms_daily_budget(p_school,d);
 IF budget=0 THEN RETURN 0; END IF;
 SELECT x.* INTO b FROM klasse_connect_private.sms_audience_batches x
 JOIN klasse_connect_private.sms_event_catalog e ON e.key=x.event_key AND e.implemented
 JOIN klasse_connect_private.sms_event_preferences p ON p.escola_id=x.escola_id AND p.event_key=x.event_key AND p.enabled
 WHERE x.escola_id=p_school AND x.completed_at IS NULL AND x.invalidated_at IS NULL AND x.expires_at>n
 AND klasse_connect_private.sms_event_budget(p_school,d,x.event_key)>0
 ORDER BY klasse_connect_private.sms_signal_priority(x.event_key),x.captured_at,x.id LIMIT 1 FOR UPDATE OF x SKIP LOCKED;
 IF NOT FOUND THEN RETURN 0; END IF;
 budget:=klasse_connect_private.sms_event_budget(p_school,d,b.event_key);
 IF NOT EXISTS(SELECT 1 FROM klasse_connect_private.sms_audience_source(p_school,b.event_key,b.entity_id) s
 WHERE s.source_version=b.source_version AND s.session_id=b.session_id) THEN
   UPDATE klasse_connect_private.sms_audience_batches SET invalidated_at=n WHERE id=b.id AND escola_id=p_school;
   RETURN 0;
 END IF;
 FOR m IN SELECT x.id FROM public.matriculas x
 WHERE x.escola_id=p_school AND x.session_id=b.session_id AND x.status='ativo' AND x.ativo IS TRUE
 AND (b.turma_id IS NULL OR b.turma_id=x.turma_id) AND (b.matricula_id IS NULL OR b.matricula_id=x.id)
 AND (b.after_matricula IS NULL OR x.id>b.after_matricula)
 ORDER BY x.id LIMIT 10 LOOP
   EXIT WHEN budget=0;
   checked:=checked+1;last_id:=m.id;
   IF NOT EXISTS(SELECT 1 FROM klasse_connect_private.sms_audience_recipient(p_school,b.id,m.id)) THEN skipped:=skipped+1;CONTINUE; END IF;
   INSERT INTO klasse_connect_private.sms_audience_targets(escola_id,batch_id,matricula_id)
   VALUES(p_school,b.id,m.id) ON CONFLICT(batch_id,matricula_id) DO NOTHING RETURNING id INTO tid;
   IF NOT FOUND THEN skipped:=skipped+1;CONTINUE; END IF;
   result:=klasse_connect_private.automation_enqueue(p_school,b.event_key,ARRAY[tid]);
   IF result->>'queued'='1' THEN queued:=queued+1;budget:=budget-1; ELSE skipped:=skipped+1; END IF;
 END LOOP;
 UPDATE klasse_connect_private.sms_audience_batches SET after_matricula=coalesce(last_id,after_matricula),
 completed_at=CASE WHEN checked<10 AND budget>0 THEN n ELSE NULL END,
 seen_count=seen_count+checked,queued_count=queued_count+queued,skipped_count=skipped_count+skipped
 WHERE escola_id=p_school AND id=b.id;
 RETURN queued;
END $$;
REVOKE ALL ON FUNCTION klasse_connect_private.discover_sms_audiences(uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION klasse_connect_private.discover_sms_audiences(uuid) TO service_role;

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
 WHERE p_event IN ('payment.confirmed','receipt.available','attendance.absence','attendance.limit','enrollment.confirmed')
 UNION ALL
 SELECT x.aluno_id,x.phone FROM klasse_connect_private.secretary_sms_source(p_school,p_event,p_source) x
 WHERE p_event IN ('document.available','service.completed')
 UNION ALL
 SELECT b.aluno_id,b.phone FROM klasse_connect_private.scholarship_sms_source(p_school,p_source) b
 WHERE p_event='scholarship.changed'
 UNION ALL
 SELECT w.aluno_id,w.phone FROM klasse_connect_private.renewal_sms_source(p_school,p_source) w
 WHERE p_event='enrollment.renewal'
 UNION ALL
 SELECT x.aluno_id,x.phone FROM klasse_connect_private.sms_audience_target_source(p_school,p_event,p_source) x
 WHERE p_event IN ('exam.scheduled','results.published','review.decision','schedule.changed','calendar.changed','announcement.published');
$$;




-- Candidate adapters; do not enable until fixture, real-schema and capacity gates pass.
COMMIT;
