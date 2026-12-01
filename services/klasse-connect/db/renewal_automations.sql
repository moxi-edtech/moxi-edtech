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

-- One invitation per exact student/window, not one forever per historical
-- matricula. The opaque source ID is immutable once a queue item exists.
CREATE TABLE klasse_connect_private.sms_renewal_invites (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 escola_id uuid NOT NULL REFERENCES public.escolas(id) ON DELETE CASCADE,
 aluno_id uuid NOT NULL,
 window_id uuid NOT NULL,
 origin_matricula_id uuid NOT NULL,
 captured_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(escola_id,aluno_id,window_id)
);
ALTER TABLE klasse_connect_private.sms_renewal_invites ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE klasse_connect_private.sms_renewal_invites FROM PUBLIC,anon,authenticated,service_role;

-- Canonical database eligibility projection, shared by the portal verification gate and SMS.
-- Invitation suppression (an existing payment workflow) is separate from eligibility.
CREATE FUNCTION klasse_connect_private.renewal_sms_window(p_school uuid)
RETURNS TABLE(window_id uuid,target_year integer) LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 WITH active_year AS (
   SELECT a.ano FROM public.anos_letivos a
   WHERE a.escola_id=p_school AND a.ativo IS TRUE
   ORDER BY a.data_inicio DESC NULLS LAST,a.ano DESC,a.id LIMIT 1
 ), open_windows AS (
   SELECT w.id,w.ano_letivo FROM public.rematricula_janelas w JOIN active_year a ON w.ano_letivo>=a.ano
   WHERE w.escola_id=p_school AND w.ativa IS TRUE AND a.ano BETWEEN 1900 AND 3000
    AND w.data_inicio<=statement_timestamp() AND w.data_fim>=statement_timestamp()
 )
 SELECT w.id,w.ano_letivo FROM open_windows w JOIN public.rematricula_janelas j ON j.id=w.id AND j.escola_id=p_school
 ORDER BY w.ano_letivo,j.data_inicio DESC,w.id LIMIT 1;
$$;
REVOKE ALL ON FUNCTION klasse_connect_private.renewal_sms_window(uuid) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION klasse_connect_private.renewal_sms_eligible(p_school uuid,p_student uuid,p_window uuid,p_require_ratified_override boolean)
RETURNS uuid LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE yr integer; origin record; turma record; raa jsonb; target_number integer; target_class uuid;
 svc record; fee numeric;
BEGIN
 SELECT w.target_year INTO yr FROM klasse_connect_private.renewal_sms_window(p_school) w WHERE w.window_id=p_window;
 IF yr IS NULL THEN RETURN NULL; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.alunos a WHERE a.escola_id=p_school AND a.id=p_student AND a.deleted_at IS NULL) THEN RETURN NULL; END IF;
 SELECT m.id,m.turma_id,m.ano_letivo,m.status_fecho_origem INTO origin FROM public.matriculas m
 WHERE m.escola_id=p_school AND m.aluno_id=p_student AND m.ano_letivo<yr
 AND m.status::text IN ('ativo','concluido','transferido')
 ORDER BY m.ano_letivo DESC,m.created_at DESC,m.id DESC LIMIT 1;
 IF NOT FOUND OR origin.turma_id IS NULL THEN RETURN NULL; END IF;
 -- A destination reservation is not proof of completed renewal.
 IF EXISTS(SELECT 1 FROM public.candidaturas c WHERE c.escola_id=p_school AND c.aluno_id=p_student AND c.ano_letivo=yr
 AND c.source='PORTAL_ALUNO_REMATRICULA' AND c.status::text<>'rejeitada') THEN RETURN NULL; END IF;
 -- Match the portal's newest contextual order among its 20 most recent live orders.
 IF EXISTS(
   WITH recent AS (
     SELECT p.* FROM public.servico_pedidos p WHERE p.escola_id=p_school AND p.aluno_id=p_student
     AND p.servico_codigo='SERV_REMATRICULA' AND p.status::text IN ('pending_payment','granted')
     ORDER BY p.created_at DESC,p.id DESC LIMIT 20
   ), matched AS (
     SELECT p.* FROM recent p WHERE
       (p.contexto->>'origem'='portal_rematricula' AND
        CASE WHEN pg_input_is_valid(p.contexto->>'ano_letivo','numeric') THEN (p.contexto->>'ano_letivo')::numeric=yr ELSE false END)
       OR (p.contexto->>'origem'='rematricula_balcao' AND p.contexto->>'origem_matricula_id'=origin.id::text
       AND jsonb_typeof(p.contexto->'matricula_destino_id')='string')
     ORDER BY p.created_at DESC,p.id DESC LIMIT 1
   )
   SELECT 1 FROM matched p JOIN public.matriculas m ON m.escola_id=p_school AND m.aluno_id=p_student
   AND m.id=CASE WHEN pg_input_is_valid(p.contexto->>'matricula_destino_id','uuid') THEN (p.contexto->>'matricula_destino_id')::uuid END
   WHERE p.status::text='granted' AND m.ano_letivo=yr AND lower(m.status::text) IN ('ativo','ativa','active')
   AND nullif(m.numero_matricula,'') IS NOT NULL
 ) THEN RETURN NULL; END IF;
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
 IF raa IS NULL OR raa->>'decision' IS NULL OR raa->>'destino' IS NULL THEN RETURN NULL; END IF;
 -- Automated invitation can use an override only if the shared RAA actually
 -- returned the ratified documentary result. Never infer it from status alone.
 IF p_require_ratified_override IS NOT FALSE AND origin.status_fecho_origem='override_admin'
 AND raa->>'fonte_decisao' IS DISTINCT FROM 'historico_documental_ratificado' THEN RETURN NULL; END IF;
 IF NOT ((raa->>'decision'='transitou' AND raa->>'destino' IN ('proxima_etapa','mesma_etapa'))
 OR (raa->>'decision'='inscricao_condicional' AND raa->>'destino'='proxima_etapa' AND coalesce(raa->>'efetivacao_matricula_bloqueada','false')='false')
 OR (raa->>'decision'='retido' AND raa->>'destino'='mesma_etapa')) IS TRUE THEN RETURN NULL; END IF;
 -- When canonical RAA omits its regime, use the same canonical regime resolver as the portal.
 IF raa->'regime' IS NULL OR raa->'regime'='null'::jsonb THEN
   raa:=raa||jsonb_build_object('regime',public.resolve_regime_academico(origin.turma_id));
 END IF;
 target_number:=coalesce((raa->'regime'->>'classe_num')::integer,
 CASE WHEN turma.numero>0 THEN turma.numero ELSE substring(turma.nome from '[0-9]{1,2}')::integer END);
 IF target_number IS NULL OR target_number<1 THEN RETURN NULL; END IF;
 IF raa->>'destino'='proxima_etapa' THEN target_number:=target_number+1; END IF;
 -- Same ordered candidate list as the portal; ID breaks ties deterministically.
 SELECT c.id INTO target_class FROM (
 SELECT x.id,x.numero,x.nome,x.created_at FROM public.classes x WHERE x.escola_id=p_school AND x.curso_id=turma.curso_id
 ORDER BY x.created_at DESC,x.id LIMIT 50
 ) c WHERE CASE WHEN c.numero>0 THEN c.numero ELSE substring(c.nome from '[0-9]{1,2}')::integer END=target_number
 ORDER BY c.created_at DESC,c.id LIMIT 1;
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
 (p.ano_letivo=yr) DESC NULLS LAST,p.ano_letivo DESC,p.updated_at DESC,p.created_at DESC,p.id LIMIT 1;
 -- JavaScript's finite-number gate must not interpret numeric NaN/infinity as a positive fee.
 IF fee::text IN ('NaN','Infinity','-Infinity') THEN fee:=NULL; END IF;
 IF coalesce(fee,svc.valor_base,0)::text IN ('NaN','Infinity','-Infinity') OR coalesce(fee,svc.valor_base,0)<=0 THEN RETURN NULL; END IF;
 RETURN origin.id;
EXCEPTION WHEN OTHERS THEN
 -- Fail closed and surface a non-PII diagnostic, rather than silently treating schema failures as ordinary ineligibility.
 RAISE WARNING 'klasse_sms_renewal_eligibility_failed: %',SQLSTATE;
 RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION klasse_connect_private.renewal_sms_eligible(uuid,uuid,uuid,boolean) FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION klasse_connect_private.renewal_sms_eligible(p_school uuid,p_student uuid,p_window uuid)
RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT klasse_connect_private.renewal_sms_eligible(p_school,p_student,p_window,false);
$$;
REVOKE ALL ON FUNCTION klasse_connect_private.renewal_sms_eligible(uuid,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;

-- Portal RPC delegates to the same DB decision, with ownership verified BEFORE resolving.
-- Never grant the raw resolver to a browser or gateway.
CREATE FUNCTION klasse_connect_private.portal_renewal_eligible(p_school uuid,p_student uuid)
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE w uuid;
BEGIN
 IF auth.uid() IS NULL THEN RETURN false; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.matriculas m WHERE m.escola_id=p_school AND m.aluno_id=p_student
 AND internal.klasse_grade_portal_owner(p_school,m.id))
 AND NOT (
   p_school IS NOT DISTINCT FROM public.current_tenant_escola_id()
   AND EXISTS(SELECT 1 FROM public.profiles p WHERE p.user_id=auth.uid() AND p.deleted_at IS NULL)
   AND EXISTS(SELECT 1 FROM public.escola_users u WHERE u.escola_id=p_school AND u.user_id=auth.uid() AND u.tenant_type='k12'
    AND lower(trim(coalesce(u.papel::text,u.role::text))) IN ('secretaria','admin_secretaria','admin_secretario','admin','admin_escola','staff_admin','diretor'))
 ) THEN RETURN false; END IF;
 SELECT window_id INTO w FROM klasse_connect_private.renewal_sms_window(p_school);
 RETURN w IS NOT NULL AND klasse_connect_private.renewal_sms_eligible(p_school,p_student,w) IS NOT NULL;
END $$;
REVOKE ALL ON FUNCTION klasse_connect_private.portal_renewal_eligible(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION klasse_connect_private.portal_renewal_eligible(uuid,uuid) TO authenticated;
CREATE FUNCTION public.klasse_rematricula_eligible(p_school uuid,p_student uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
 SELECT klasse_connect_private.portal_renewal_eligible(p_school,p_student);
$$;
REVOKE ALL ON FUNCTION public.klasse_rematricula_eligible(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.klasse_rematricula_eligible(uuid,uuid) TO authenticated;

-- A learner may be eligible to finish an existing payment, but must not
-- receive a new invitation while a live request already exists.
CREATE FUNCTION klasse_connect_private.renewal_sms_invitation_source(p_school uuid,p_student uuid,p_window uuid)
RETURNS uuid LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE src uuid; yr integer;
BEGIN
 src:=klasse_connect_private.renewal_sms_eligible(p_school,p_student,p_window,true);
 IF src IS NULL THEN RETURN NULL; END IF;
 SELECT target_year INTO yr FROM klasse_connect_private.renewal_sms_window(p_school) WHERE window_id=p_window;
 IF EXISTS(SELECT 1 FROM public.servico_pedidos p WHERE p.escola_id=p_school AND p.aluno_id=p_student
 AND p.servico_codigo='SERV_REMATRICULA' AND p.status::text IN ('pending_payment','granted')
 AND (CASE WHEN pg_input_is_valid(p.contexto->>'ano_letivo','numeric') THEN (p.contexto->>'ano_letivo')::numeric=yr ELSE false END
 OR p.contexto->>'origem_matricula_id'=src::text OR p.contexto->>'ano_letivo' IS NULL)) THEN RETURN NULL; END IF;
 RETURN src;
END $$;
REVOKE ALL ON FUNCTION klasse_connect_private.renewal_sms_invitation_source(uuid,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION klasse_connect_private.renewal_sms_source(p_school uuid,p_source uuid)
RETURNS TABLE(aluno_id uuid,phone text) LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT a.id,klasse_connect_private.angola_mobile(a.telefone_responsavel)
 FROM klasse_connect_private.sms_renewal_invites s
 JOIN public.matriculas m ON m.escola_id=s.escola_id AND m.id=s.origin_matricula_id AND m.aluno_id=s.aluno_id
 JOIN public.alunos a ON a.escola_id=m.escola_id AND a.id=m.aluno_id
 WHERE s.escola_id=p_school AND s.id=p_source
 AND s.captured_at>statement_timestamp()-interval '6 hours'
 AND (s.captured_at AT TIME ZONE 'Africa/Luanda')::date=(statement_timestamp() AT TIME ZONE 'Africa/Luanda')::date
 AND klasse_connect_private.renewal_sms_invitation_source(p_school,a.id,s.window_id)=m.id;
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



-- Reuse authenticated modem claim and existing enqueue budget. Scan registered
-- students by tenant/id cursor; the central school-policy guard filters refusals.
CREATE INDEX IF NOT EXISTS klasse_sms_alunos_school_id_idx ON public.alunos(escola_id,id);
CREATE FUNCTION klasse_connect_private.discover_renewal_sms(p_school uuid)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE w record; scan record; c record; src uuid; invite_id uuid; result jsonb; last_id uuid; checked integer:=0; queued integer:=0; n timestamptz:=clock_timestamp(); d date:=(n AT TIME ZONE 'Africa/Luanda')::date;
BEGIN
 PERFORM 1 FROM klasse_connect_private.school_modem WHERE escola_id=p_school AND automation_enabled FOR UPDATE;
 IF NOT FOUND OR NOT EXISTS(SELECT 1 FROM klasse_connect_private.sms_event_preferences p JOIN klasse_connect_private.sms_event_catalog e
 ON e.key=p.event_key AND e.implemented WHERE p.escola_id=p_school AND p.event_key='enrollment.renewal' AND p.enabled) THEN RETURN 0; END IF;
 IF klasse_connect_private.sms_event_budget(p_school,d,'enrollment.renewal')<=0 THEN RETURN 0; END IF;
 SELECT * INTO w FROM klasse_connect_private.renewal_sms_window(p_school);
 IF NOT FOUND THEN RETURN 0; END IF;
 INSERT INTO klasse_connect_private.sms_renewal_scan(escola_id,window_id,next_scan_at)
 VALUES(p_school,w.window_id,n) ON CONFLICT(escola_id) DO UPDATE SET window_id=excluded.window_id,after_student=NULL,next_scan_at=n
 WHERE sms_renewal_scan.window_id IS DISTINCT FROM excluded.window_id;
 SELECT * INTO scan FROM klasse_connect_private.sms_renewal_scan WHERE escola_id=p_school FOR UPDATE;
 IF scan.next_scan_at>n THEN RETURN 0; END IF;
 FOR c IN SELECT a.id AS aluno_id,klasse_connect_private.angola_mobile(a.telefone_responsavel) AS phone FROM public.alunos a
 WHERE a.escola_id=p_school AND (scan.after_student IS NULL OR a.id>scan.after_student)
 ORDER BY a.id LIMIT 5 LOOP
   checked:=checked+1;last_id:=c.aluno_id;
   IF NOT klasse_connect_private.student_sms_policy_allowed(p_school,c.aluno_id,c.phone) THEN CONTINUE; END IF;
   IF EXISTS(SELECT 1 FROM klasse_connect_private.sms_outbox o WHERE o.escola_id=p_school AND o.origin_kind='automation'
   AND o.destination=c.phone AND o.origin_day=d)
   OR EXISTS(SELECT 1 FROM klasse_connect_private.sms_renewal_invites i WHERE i.escola_id=p_school AND i.aluno_id=c.aluno_id AND i.window_id=w.window_id)
   THEN CONTINUE; END IF;
   src:=klasse_connect_private.renewal_sms_invitation_source(p_school,c.aluno_id,w.window_id);
   IF src IS NULL THEN CONTINUE; END IF;
   INSERT INTO klasse_connect_private.sms_renewal_invites(escola_id,aluno_id,window_id,origin_matricula_id)
   VALUES(p_school,c.aluno_id,w.window_id,src) ON CONFLICT DO NOTHING RETURNING id INTO invite_id;
   IF NOT FOUND THEN CONTINUE; END IF;
   result:=klasse_connect_private.automation_enqueue(p_school,'enrollment.renewal',ARRAY[invite_id]);
   IF result->>'queued'='1' THEN
      queued:=queued+1;
   ELSE
      -- No job was reserved. Later sweeps may retry this window, never an existing job.
      DELETE FROM klasse_connect_private.sms_renewal_invites WHERE escola_id=p_school AND id=invite_id;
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
