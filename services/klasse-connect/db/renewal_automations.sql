-- Candidate after scholarship_automations.sql. Do not enable the catalog until
-- full-schema parity and authorization are verified. No external I/O at START.
BEGIN;
CREATE TABLE klasse_connect_private.sms_renewal_scan (
 escola_id uuid PRIMARY KEY REFERENCES public.escolas(id) ON DELETE CASCADE,
 window_id uuid NOT NULL,
 after_student uuid,
 next_scan_at timestamptz NOT NULL
);
ALTER TABLE klasse_connect_private.sms_renewal_scan ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE klasse_connect_private.sms_renewal_scan FROM PUBLIC,anon,authenticated,service_role;

-- Conservative subset of portal eligibility; ambiguity means no notification.
-- The canonical RAA RPC resolves progression, never recalculate grades here.
CREATE FUNCTION klasse_connect_private.renewal_sms_window(p_school uuid)
RETURNS TABLE(window_id uuid,target_year integer) LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 WITH active_year AS (
   SELECT min(a.ano) ano FROM public.anos_letivos a
   WHERE a.escola_id=p_school AND a.ativo IS TRUE HAVING count(*)=1
 ), open_windows AS (
   SELECT w.id,w.ano_letivo FROM public.rematricula_janelas w JOIN active_year a ON w.ano_letivo>=a.ano
   WHERE w.escola_id=p_school AND w.ativa IS TRUE AND w.data_inicio<=statement_timestamp() AND w.data_fim>=statement_timestamp()
 )
 SELECT w.id,w.ano_letivo FROM open_windows w WHERE (SELECT count(*) FROM open_windows)=1;
$$;
REVOKE ALL ON FUNCTION klasse_connect_private.renewal_sms_window(uuid) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION klasse_connect_private.renewal_sms_eligible(p_school uuid,p_student uuid,p_window uuid)
RETURNS uuid LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE yr integer; origin record; turma record; raa jsonb; target_number integer; target_class uuid;
 svc record; fee numeric;
BEGIN
 SELECT w.target_year INTO yr FROM klasse_connect_private.renewal_sms_window(p_school) w WHERE w.window_id=p_window;
 IF yr IS NULL THEN RETURN NULL; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.alunos a WHERE a.escola_id=p_school AND a.id=p_student AND a.deleted_at IS NULL) THEN RETURN NULL; END IF;
 SELECT m.id,m.turma_id,m.ano_letivo INTO origin FROM public.matriculas m
 WHERE m.escola_id=p_school AND m.aluno_id=p_student AND m.ano_letivo<yr
 AND m.status::text IN ('ativo','concluido','transferido')
 ORDER BY m.ano_letivo DESC,m.created_at DESC,m.id DESC LIMIT 1;
 IF NOT FOUND OR origin.turma_id IS NULL THEN RETURN NULL; END IF;
 IF EXISTS(SELECT 1 FROM public.matriculas m WHERE m.escola_id=p_school AND m.aluno_id=p_student AND m.ano_letivo=yr
 AND (m.ativo IS TRUE OR m.status::text IN ('ativo','ativa','active','matriculado'))) THEN RETURN NULL; END IF;
 IF EXISTS(SELECT 1 FROM public.candidaturas c WHERE c.escola_id=p_school AND c.aluno_id=p_student AND c.ano_letivo=yr
 AND c.source='PORTAL_ALUNO_REMATRICULA' AND c.status::text IS DISTINCT FROM 'rejeitada') THEN RETURN NULL; END IF;
 -- Conservative: any existing live order for the target or source needs manual reconciliation, not a new invitation.
 IF EXISTS(SELECT 1 FROM public.servico_pedidos p WHERE p.escola_id=p_school AND p.aluno_id=p_student AND p.servico_codigo='SERV_REMATRICULA'
 AND p.status::text IN ('pending_payment','granted') AND (
 p.contexto->>'ano_letivo'=yr::text OR p.contexto->>'origem_matricula_id'=origin.id::text
 OR p.contexto->>'ano_letivo' IS NULL)) THEN RETURN NULL; END IF;
 IF EXISTS(SELECT 1 FROM public.mensalidades d WHERE d.escola_id=p_school AND d.aluno_id=p_student
 AND (d.matricula_id=origin.id OR d.ano_referencia=origin.ano_letivo)
 AND lower(coalesce(d.status::text,'')) NOT IN ('pago','isento','cancelado')
 AND coalesce(d.valor_previsto,d.valor,0)>coalesce(d.valor_pago_total,0)
 AND d.data_vencimento<(statement_timestamp() AT TIME ZONE 'Africa/Luanda')::date) THEN RETURN NULL; END IF;
 SELECT t.curso_id,t.classe_id,c.numero,c.nome INTO turma FROM public.turmas t JOIN public.classes c
 ON c.escola_id=t.escola_id AND c.id=t.classe_id AND c.curso_id=t.curso_id
 WHERE t.escola_id=p_school AND t.id=origin.turma_id;
 IF NOT FOUND OR turma.curso_id IS NULL THEN RETURN NULL; END IF;
 raa:=public.resolve_raa_progression_for_matricula(p_school,origin.id);
 IF raa IS NULL OR coalesce(raa->>'efetivacao_matricula_bloqueada','false')<>'false' THEN RETURN NULL; END IF;
 IF NOT ((raa->>'decision' IN ('transitou','inscricao_condicional') AND raa->>'destino'='proxima_etapa')
 OR (raa->>'decision'='retido' AND raa->>'destino'='mesma_etapa')) IS TRUE THEN RETURN NULL; END IF;
 target_number:=coalesce(nullif((raa->'regime'->>'classe_num')::integer,0),
 CASE WHEN turma.numero>0 THEN turma.numero ELSE substring(turma.nome from '[0-9]{1,2}')::integer END);
 IF target_number IS NULL OR target_number<1 THEN RETURN NULL; END IF;
 IF raa->>'destino'='proxima_etapa' THEN target_number:=target_number+1; END IF;
 -- More than one matching class is ambiguous; do not guess.
 SELECT (array_agg(c.id))[1] INTO target_class FROM public.classes c
 WHERE c.escola_id=p_school AND c.curso_id=turma.curso_id
 AND CASE WHEN c.numero>0 THEN c.numero ELSE substring(c.nome from '[0-9]{1,2}')::integer END=target_number
 HAVING count(*)=1;
 IF target_class IS NULL THEN RETURN NULL; END IF;
 SELECT p.id,p.valor_base INTO svc FROM public.servicos_escola p
 WHERE p.escola_id=p_school AND p.codigo='SERV_REMATRICULA' AND p.ativo IS TRUE
 ORDER BY p.nome,p.id LIMIT 1;
 IF NOT FOUND THEN RETURN NULL; END IF;
 -- Same specific > class > course > global and year > historical ordering
 -- as resolveTabelaPreco with legacy monthly fallback disabled.
 SELECT p.valor_confirmacao INTO fee FROM public.financeiro_tabelas p WHERE p.escola_id=p_school
 AND (p.curso_id=turma.curso_id OR p.curso_id IS NULL) AND (p.classe_id=target_class OR p.classe_id IS NULL)
 ORDER BY CASE WHEN p.curso_id IS NOT NULL AND p.classe_id IS NOT NULL THEN 0
 WHEN p.classe_id IS NOT NULL THEN 1 WHEN p.curso_id IS NOT NULL THEN 2 ELSE 3 END,
 (p.ano_letivo=yr) DESC NULLS LAST,p.ano_letivo DESC,p.updated_at DESC,p.created_at DESC LIMIT 1;
 IF coalesce(fee,svc.valor_base,0)<=0 THEN RETURN NULL; END IF;
 RETURN origin.id;
EXCEPTION WHEN OTHERS THEN
 -- Missing/changed schema or inaccessible policy cannot authorize START.
 RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION klasse_connect_private.renewal_sms_eligible(uuid,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION klasse_connect_private.renewal_sms_source(p_school uuid,p_source uuid)
RETURNS TABLE(aluno_id uuid,phone text) LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT a.id,klasse_connect_private.angola_mobile(a.telefone_responsavel)
 FROM klasse_connect_private.sms_source_signals s
 JOIN public.matriculas m ON m.escola_id=s.escola_id AND m.id=s.source_id
 JOIN public.alunos a ON a.escola_id=m.escola_id AND a.id=m.aluno_id
 JOIN klasse_connect_private.sms_guardian_consent c ON c.escola_id=a.escola_id AND c.aluno_id=a.id
 AND c.phone=klasse_connect_private.angola_mobile(a.telefone_responsavel)
 AND c.recorded_at<=s.captured_at AND c.revoked_at IS NULL AND c.expires_at>statement_timestamp()
 WHERE s.escola_id=p_school AND s.event_key='enrollment.renewal' AND s.source_id=p_source
 AND s.captured_at>statement_timestamp()-interval '6 hours'
 AND (s.captured_at AT TIME ZONE 'Africa/Luanda')::date=(statement_timestamp() AT TIME ZONE 'Africa/Luanda')::date
 AND klasse_connect_private.renewal_sms_eligible(p_school,a.id,CASE WHEN pg_input_is_valid(s.source_version,'uuid') THEN s.source_version::uuid END)=m.id;
$$;
REVOKE ALL ON FUNCTION klasse_connect_private.renewal_sms_source(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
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
 WHERE p_event='enrollment.renewal';
$$;



-- Reuse the authenticated modem claim and existing enqueue budget. Scan only
-- opted-in contacts by the existing (escola_id,aluno_id) primary key; no OFFSET.
CREATE FUNCTION klasse_connect_private.discover_renewal_sms(p_school uuid)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE w record; scan record; c record; src uuid; result jsonb; last_id uuid; checked integer:=0; queued integer:=0; n timestamptz:=clock_timestamp(); d date:=(n AT TIME ZONE 'Africa/Luanda')::date;
BEGIN
 PERFORM 1 FROM klasse_connect_private.school_modem WHERE escola_id=p_school AND automation_enabled FOR UPDATE;
 IF NOT FOUND OR NOT EXISTS(SELECT 1 FROM klasse_connect_private.sms_event_preferences p JOIN klasse_connect_private.sms_event_catalog e
 ON e.key=p.event_key AND e.implemented WHERE p.escola_id=p_school AND p.event_key='enrollment.renewal' AND p.enabled) THEN RETURN 0; END IF;
 IF (SELECT count(*) FROM klasse_connect_private.sms_outbox WHERE escola_id=p_school AND origin_kind='automation' AND origin_day=d)>=20 THEN RETURN 0; END IF;
 SELECT * INTO w FROM klasse_connect_private.renewal_sms_window(p_school);
 IF NOT FOUND THEN RETURN 0; END IF;
 INSERT INTO klasse_connect_private.sms_renewal_scan(escola_id,window_id,next_scan_at)
 VALUES(p_school,w.window_id,n) ON CONFLICT(escola_id) DO UPDATE SET window_id=excluded.window_id,after_student=NULL,next_scan_at=n
 WHERE sms_renewal_scan.window_id IS DISTINCT FROM excluded.window_id;
 SELECT * INTO scan FROM klasse_connect_private.sms_renewal_scan WHERE escola_id=p_school FOR UPDATE;
 IF scan.next_scan_at>n THEN RETURN 0; END IF;
 FOR c IN SELECT aluno_id,phone FROM klasse_connect_private.sms_guardian_consent
 WHERE escola_id=p_school AND (scan.after_student IS NULL OR aluno_id>scan.after_student)
 ORDER BY aluno_id LIMIT 5 LOOP
   checked:=checked+1;last_id:=c.aluno_id;
   IF NOT EXISTS(SELECT 1 FROM klasse_connect_private.sms_guardian_consent x JOIN public.alunos a
   ON a.escola_id=x.escola_id AND a.id=x.aluno_id AND x.phone=klasse_connect_private.angola_mobile(a.telefone_responsavel)
   WHERE x.escola_id=p_school AND x.aluno_id=c.aluno_id AND x.revoked_at IS NULL AND x.expires_at>n) THEN CONTINUE; END IF;
   IF EXISTS(SELECT 1 FROM klasse_connect_private.sms_outbox o WHERE o.escola_id=p_school AND o.origin_kind='automation'
   AND ((o.destination=c.phone AND o.origin_day=d) OR (o.automation_event='enrollment.renewal' AND o.origin_aluno=c.aluno_id
   AND EXISTS(SELECT 1 FROM klasse_connect_private.sms_source_signals x WHERE x.escola_id=p_school AND x.event_key='enrollment.renewal'
   AND x.source_id=o.automation_source AND x.source_version=w.window_id::text)))) THEN CONTINUE; END IF;
   src:=klasse_connect_private.renewal_sms_eligible(p_school,c.aluno_id,w.window_id);
   IF src IS NULL THEN CONTINUE; END IF;
   INSERT INTO klasse_connect_private.sms_source_signals(escola_id,event_key,source_id,captured_at,source_version)
   VALUES(p_school,'enrollment.renewal',src,clock_timestamp(),w.window_id::text) ON CONFLICT DO NOTHING;
   IF NOT FOUND THEN CONTINUE; END IF;
   result:=klasse_connect_private.automation_enqueue(p_school,'enrollment.renewal',ARRAY[src]);
   IF result->>'queued'='1' THEN
      queued:=queued+1;
      UPDATE klasse_connect_private.sms_source_signals SET processed_at=clock_timestamp()
      WHERE escola_id=p_school AND event_key='enrollment.renewal' AND source_id=src;
   ELSE
      -- Quota/daily suppression is not a terminal decision: retry on later sweep.
      DELETE FROM klasse_connect_private.sms_source_signals WHERE escola_id=p_school AND event_key='enrollment.renewal' AND source_id=src AND processed_at IS NULL;
   END IF;
 END LOOP;
 UPDATE klasse_connect_private.sms_renewal_scan SET after_student=CASE WHEN checked<5 THEN NULL ELSE last_id END,
 next_scan_at=n+CASE WHEN checked<5 THEN interval '15 minutes' ELSE interval '30 seconds' END WHERE escola_id=p_school;
 RETURN queued;
END $$;
REVOKE ALL ON FUNCTION klasse_connect_private.discover_renewal_sms(uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION klasse_connect_private.discover_renewal_sms(uuid) TO service_role;
-- Intentionally disabled in the catalog until real-schema equivalence and concurrency
-- tests pass. Synthetic fixture explicitly opts in only in its disposable database.
COMMIT;
