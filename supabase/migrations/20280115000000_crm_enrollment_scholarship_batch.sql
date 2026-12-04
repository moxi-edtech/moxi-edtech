BEGIN;
-- Transaction-local capability: no tenant impersonation, fake school membership,
-- client-controlled GUC, or general expansion of the existing financial RPC ACL.
CREATE TABLE klasse_private.crm_batch_capability (
  transaction_id xid8 PRIMARY KEY, actor_id uuid NOT NULL, escola_id uuid NOT NULL,
  aluno_id uuid NOT NULL, matricula_id uuid, operation text NOT NULL CHECK(operation IN ('matricula','bolsa'))
);
ALTER TABLE klasse_private.crm_batch_capability ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON klasse_private.crm_batch_capability FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION klasse_private.crm_batch_authorized(p_school uuid,p_student uuid,p_enrollment uuid,p_operation text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT klasse_private.crm_admin() AND EXISTS(
  SELECT 1 FROM klasse_private.crm_batch_capability c
  WHERE c.transaction_id=pg_current_xact_id_if_assigned() AND c.actor_id=auth.uid()
    AND c.escola_id=p_school AND c.aluno_id=p_student AND c.matricula_id IS NOT DISTINCT FROM p_enrollment AND c.operation=p_operation)
$$;
REVOKE ALL ON FUNCTION klasse_private.crm_batch_authorized(uuid,uuid,uuid,text) FROM PUBLIC,anon,authenticated,service_role;

-- Preserve the bodies of the installed canonical functions. Only extend the
-- exact authorization predicates, and abort the migration on unexpected drift.
DO $patch$
DECLARE v_sql text; v_old text; v_new text; v_sig regprocedure; v_before text;
BEGIN
 v_sig:='public.matricula_criar_confirmar_por_turma_v1(uuid,uuid,uuid,uuid,uuid,uuid)'::regprocedure;
 v_sql:=pg_get_functiondef(v_sig);
 v_old:=$old$IF v_actor IS NULL OR v_tenant IS NULL OR p_escola_id IS DISTINCT FROM v_tenant THEN$old$;
 v_new:=$new$IF v_actor IS NULL OR ((v_tenant IS NULL OR p_escola_id IS DISTINCT FROM v_tenant) AND NOT klasse_private.crm_batch_authorized(p_escola_id,p_aluno_id,NULL,'matricula')) THEN$new$;
 IF (length(v_sql)-length(replace(v_sql,v_old,'')))<>length(v_old) THEN RAISE EXCEPTION 'CRM enrollment authorization drift'; END IF;
 v_sql:=replace(v_sql,v_old,v_new);
 v_old:=$old$IF NOT public.user_has_role_in_school(p_escola_id,
    ARRAY['secretaria','secretaria_financeiro','admin','admin_escola','staff_admin','admin_financeiro']::text[])
  THEN$old$;
 v_new:=$new$IF NOT public.user_has_role_in_school(p_escola_id,
    ARRAY['secretaria','secretaria_financeiro','admin','admin_escola','staff_admin','admin_financeiro']::text[])
    AND NOT klasse_private.crm_batch_authorized(p_escola_id,p_aluno_id,NULL,'matricula')
  THEN$new$;
 IF (length(v_sql)-length(replace(v_sql,v_old,'')))<>length(v_old) THEN RAISE EXCEPTION 'CRM enrollment role drift'; END IF;
 EXECUTE replace(v_sql,v_old,v_new);
 FOREACH v_sig IN ARRAY ARRAY['public.klasse_definir_bolsa_integral(uuid,uuid,uuid,boolean,text,date,boolean,text)'::regprocedure,'public.klasse_definir_bolsa_parcial(uuid,uuid,uuid,numeric,text,date,boolean,text)'::regprocedure,'public.klasse_autorizar_escrita_bolsa_matricula()'::regprocedure] LOOP
  v_sql:=pg_get_functiondef(v_sig); v_before:=v_sql;
  v_old:=$old$IF auth.uid() IS NULL OR NOT EXISTS ($old$;
  v_new:=$new$IF auth.uid() IS NULL OR (NOT EXISTS ($new$;
  IF (length(v_sql)-length(replace(v_sql,v_old,'')))<>length(v_old) THEN RAISE EXCEPTION 'CRM scholarship authorization drift: %',v_sig; END IF;
  v_sql:=replace(v_sql,v_old,v_new);
  IF v_sig='public.klasse_autorizar_escrita_bolsa_matricula()'::regprocedure THEN
   v_old:=$old$  ) THEN
    RAISE EXCEPTION 'FORBIDDEN: sem permissão para alterar bolsa integral'$old$;
   v_new:=$new$  ) AND NOT klasse_private.crm_batch_authorized(NEW.escola_id,NEW.aluno_id,NEW.id,'bolsa')) THEN
    RAISE EXCEPTION 'FORBIDDEN: sem permissão para alterar bolsa integral'$new$;
  ELSIF v_sig='public.klasse_definir_bolsa_integral(uuid,uuid,uuid,boolean,text,date,boolean,text)'::regprocedure THEN
   v_old:=$old$  ) THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='42501';$old$;
   v_new:=$new$  ) AND NOT klasse_private.crm_batch_authorized(p_escola_id,p_aluno_id,p_matricula_id,'bolsa')) THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='42501';$new$;
  ELSE
   v_old:=$old$  ) THEN RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='42501'; END IF;$old$;
   v_new:=$new$  ) AND NOT klasse_private.crm_batch_authorized(p_escola_id,p_aluno_id,p_matricula_id,'bolsa')) THEN RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='42501'; END IF;$new$;
  END IF;
  IF (length(v_sql)-length(replace(v_sql,v_old,'')))<>length(v_old) THEN RAISE EXCEPTION 'CRM scholarship role drift: %',v_sig; END IF;
  EXECUTE replace(v_sql,v_old,v_new);
 END LOOP;
END $patch$;

CREATE TABLE klasse_private.crm_intake_batch_runs (
 upload_id uuid NOT NULL REFERENCES public.onboarding_uploads(id) ON DELETE RESTRICT,
 operation text NOT NULL CHECK(operation IN ('matricula','bolsa')),
 fingerprint text NOT NULL, total integer NOT NULL CHECK(total>0), processed integer NOT NULL DEFAULT 0,
 changed integer NOT NULL DEFAULT 0, preserved integer NOT NULL DEFAULT 0,
 actor_id uuid NOT NULL, updated_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(upload_id,operation),
 CHECK(processed=changed+preserved AND processed BETWEEN 0 AND total)
);
ALTER TABLE klasse_private.crm_intake_batch_runs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON klasse_private.crm_intake_batch_runs FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION klasse_private.crm_intake_student(p_school uuid,p_name text,p_process text,p_bi text,p_birth date)
RETURNS uuid LANGUAGE plpgsql STABLE SET search_path='' AS $$
DECLARE v_ids uuid[]; v_a public.alunos%ROWTYPE;
BEGIN
 IF nullif(btrim(p_name),'') IS NULL OR (nullif(btrim(p_process),'') IS NULL AND internal.archived_student_doc(p_bi) IS NULL) THEN RETURN NULL; END IF;
 SELECT array_agg(a.id ORDER BY a.id) INTO v_ids FROM public.alunos a WHERE a.escola_id=p_school AND (
  (nullif(btrim(p_process),'') IS NOT NULL AND (a.numero_processo=btrim(p_process) OR a.numero_processo_legado=btrim(p_process))) OR
  (internal.archived_student_doc(p_bi) IS NOT NULL AND (internal.archived_student_doc(a.bi_numero)=internal.archived_student_doc(p_bi) OR internal.archived_student_doc(a.numero_documento)=internal.archived_student_doc(p_bi))));
 IF coalesce(cardinality(v_ids),0)<>1 THEN RETURN NULL; END IF;
 SELECT * INTO v_a FROM public.alunos WHERE id=v_ids[1] AND escola_id=p_school;
 IF v_a.deleted_at IS NOT NULL OR internal.archived_student_name(coalesce(nullif(btrim(v_a.nome),''),v_a.nome_completo)) IS DISTINCT FROM internal.archived_student_name(p_name)
 OR (p_birth IS NOT NULL AND v_a.data_nascimento IS DISTINCT FROM p_birth)
 OR (nullif(btrim(p_process),'') IS NOT NULL AND btrim(p_process) IS DISTINCT FROM v_a.numero_processo AND btrim(p_process) IS DISTINCT FROM v_a.numero_processo_legado)
 OR (internal.archived_student_doc(p_bi) IS NOT NULL AND internal.archived_student_doc(p_bi) IS DISTINCT FROM internal.archived_student_doc(v_a.bi_numero) AND internal.archived_student_doc(p_bi) IS DISTINCT FROM internal.archived_student_doc(v_a.numero_documento)) THEN RETURN NULL; END IF;
 RETURN v_a.id;
END; $$;
REVOKE ALL ON FUNCTION klasse_private.crm_intake_student(uuid,text,text,text,date) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION klasse_private.crm_intake_financial_evidence(p_school uuid,p_student uuid,p_enrollment uuid,p_turma uuid,p_year int,p_start date)
RETURNS boolean LANGUAGE sql STABLE SET search_path='' AS $$ SELECT EXISTS(SELECT 1 FROM public.mensalidades mn WHERE mn.escola_id=p_school AND mn.aluno_id=p_student AND (mn.matricula_id=p_enrollment OR (mn.matricula_id IS NULL AND mn.turma_id=p_turma AND mn.ano_letivo=p_year::text)) AND mn.status::text IN ('pendente','atrasado','parcial','pago_parcial') AND (mn.data_vencimento IS NULL OR date_trunc('month',mn.data_vencimento)::date>=p_start) AND (
      coalesce(mn.valor_pago_total,0)<>0 OR mn.fiscal_documento_id IS NOT NULL OR coalesce(mn.status_fiscal,'pending')<>'pending'
      OR EXISTS(SELECT 1 FROM public.pagamentos p WHERE p.escola_id=p_school AND p.mensalidade_id=mn.id)
      OR EXISTS(SELECT 1 FROM public.documentos_emitidos d WHERE d.escola_id=p_school AND d.mensalidade_id=mn.id)
      OR EXISTS(SELECT 1 FROM public.financeiro_pagamento_alocacoes a WHERE a.escola_id=p_school AND a.mensalidade_id=mn.id)
      OR EXISTS(SELECT 1 FROM public.financeiro_cobrancas c WHERE c.escola_id=p_school AND c.mensalidade_id=mn.id)
      OR EXISTS(SELECT 1 FROM public.payment_references r WHERE r.school_id=p_school AND r.obligation_id=mn.id AND r.status::text IN ('pending','active'))
      OR EXISTS(SELECT 1 FROM public.finance_payment_intents pi WHERE pi.escola_id=p_school AND pi.mensalidade_id=mn.id AND pi.status::text='pending')
      OR EXISTS(SELECT 1 FROM public.pagamento_intents pi WHERE pi.escola_id=p_school AND pi.aluno_id=p_student AND pi.meta->>'mensalidade_id'=mn.id::text AND coalesce(pi.status,'') NOT IN ('settled','canceled','cancelado','cancelled','failed','expired')))) $$;
REVOKE ALL ON FUNCTION klasse_private.crm_intake_financial_evidence(uuid,uuid,uuid,uuid,int,date) FROM PUBLIC,anon,authenticated,service_role;

-- Read and apply the same source-bound plan. At most 100 changes per transaction;
-- a failed chunk rolls back, a retry resumes from the durable cursor.
CREATE FUNCTION klasse_private.crm_intake_apply_batch(p_upload_id uuid,p_operation text,p_hash text,p_mapping jsonb,p_rows jsonb,p_apply boolean,p_justification text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
 v_source public.onboarding_uploads%ROWTYPE; v_request public.onboarding_requests%ROWTYPE;
 v_import public.import_migrations%ROWTYPE; v_year public.anos_letivos%ROWTYPE;
 v_run klasse_private.crm_intake_batch_runs%ROWTYPE; v_m public.matriculas%ROWTYPE; v_t public.turmas%ROWTYPE;
 v_row record; v_ids uuid[]; v_student uuid; v_turma uuid; v_existing numeric; v_start date; v_error text;
 v_fingerprint text; v_total int; v_count int:=0; v_bad int:=0; v_changed int:=0; v_preserved int:=0;
 v_offset int:=0; v_processed int:=0; v_plan jsonb:='[]'::jsonb; v_seen uuid[]:='{}'; v_out jsonb;
 v_now date:=date_trunc('month',timezone('Africa/Luanda',now()))::date;
BEGIN
 IF auth.uid() IS NULL OR NOT klasse_private.crm_admin() THEN RAISE EXCEPTION 'forbidden' USING ERRCODE='42501'; END IF;
 -- Lock live account and role, not just claims. Revocation waits for the current bounded transaction.
 PERFORM 1 FROM public.profiles p JOIN auth.users u ON u.id=p.user_id WHERE p.user_id=auth.uid() AND p.deleted_at IS NULL
  AND p.role::text IN ('super_admin','global_admin','superadmin') AND u.email_confirmed_at IS NOT NULL AND (u.banned_until IS NULL OR u.banned_until<=now()) FOR SHARE OF p,u;
 IF NOT FOUND THEN RAISE EXCEPTION 'forbidden' USING ERRCODE='42501'; END IF;
 IF p_operation IS NULL OR length(coalesce(p_justification,''))>500 OR p_operation NOT IN ('matricula','bolsa') OR p_hash IS NULL OR p_hash !~ '^[a-f0-9]{64}$' OR jsonb_typeof(p_rows) IS DISTINCT FROM 'array' OR jsonb_typeof(p_mapping) IS DISTINCT FROM 'object' OR p_apply IS NULL THEN RAISE EXCEPTION 'invalid batch' USING ERRCODE='22023'; END IF;
 v_total:=jsonb_array_length(p_rows); IF v_total NOT BETWEEN 1 AND 1000 THEN RAISE EXCEPTION 'invalid batch size' USING ERRCODE='22023'; END IF;
 IF EXISTS(SELECT 1 FROM jsonb_to_recordset(p_rows) AS x(line int) GROUP BY line HAVING line IS NULL OR line<2 OR count(*)>1) THEN RAISE EXCEPTION 'invalid source lines' USING ERRCODE='22023'; END IF;
 SELECT * INTO v_source FROM public.onboarding_uploads WHERE id=p_upload_id FOR UPDATE;
 IF NOT FOUND OR v_source.status IS DISTINCT FROM 'aprovado' OR (p_operation='matricula' AND v_source.intake_category IS DISTINCT FROM 'alunos') OR (p_operation='bolsa' AND coalesce(v_source.intake_category,'') NOT IN ('alunos','bolseiros')) THEN RAISE EXCEPTION 'approve source first' USING ERRCODE='23514'; END IF;
 SELECT * INTO v_request FROM public.onboarding_requests WHERE id=v_source.onboarding_id FOR UPDATE;
 IF NOT FOUND OR v_request.escola_id IS NULL OR v_request.status='cancelado' OR coalesce(v_request.ano_letivo,'') !~ '^20[0-9]{2}$' OR p_mapping->>'ano_letivo' IS DISTINCT FROM v_request.ano_letivo THEN RAISE EXCEPTION 'invalid school/year' USING ERRCODE='23514'; END IF;
 SELECT array_agg(id ORDER BY id) INTO v_ids FROM public.anos_letivos WHERE escola_id=v_request.escola_id AND ano=v_request.ano_letivo::int;
 IF coalesce(cardinality(v_ids),0)<>1 THEN RAISE EXCEPTION 'academic year missing or ambiguous' USING ERRCODE='23514'; END IF;
 SELECT * INTO v_year FROM public.anos_letivos WHERE id=v_ids[1] FOR SHARE;
 IF p_operation='matricula' AND NOT v_year.ativo THEN RAISE EXCEPTION 'academic year inactive' USING ERRCODE='23514'; END IF;
 IF v_source.intake_category='alunos' THEN
  SELECT * INTO v_import FROM public.import_migrations WHERE crm_source_upload_id=p_upload_id FOR SHARE;
  IF NOT FOUND OR v_import.escola_id IS DISTINCT FROM v_request.escola_id OR v_import.file_hash IS DISTINCT FROM p_hash OR v_import.column_map IS DISTINCT FROM p_mapping OR v_import.status IS DISTINCT FROM 'imported' THEN RAISE EXCEPTION 'registration source not imported or changed' USING ERRCODE='23514'; END IF;
  -- Freeze the staging rows while checking the approved original document.
  IF p_apply THEN PERFORM 1 FROM public.staging_alunos WHERE import_id=v_import.id AND escola_id=v_request.escola_id ORDER BY row_number FOR SHARE; END IF;
  IF (SELECT count(*) FROM public.staging_alunos WHERE import_id=v_import.id AND escola_id=v_request.escola_id) IS DISTINCT FROM v_import.total_rows::bigint THEN RAISE EXCEPTION 'staging count changed' USING ERRCODE='23514'; END IF;
  -- Prevent the batch from enrolling arbitrary students via a different staging file.
  IF p_operation='matricula' AND v_total IS DISTINCT FROM v_import.total_rows THEN RAISE EXCEPTION 'registration row count changed' USING ERRCODE='23514'; END IF;
  IF EXISTS(SELECT 1 FROM jsonb_to_recordset(p_rows) AS x(line int,nome text,processo text,bi text,nascimento date,turma text,curso text,classe int,turno text,letra text,percentagem numeric)
   WHERE NOT EXISTS(SELECT 1 FROM public.staging_alunos st WHERE st.import_id=v_import.id AND st.escola_id=v_request.escola_id AND st.ano_letivo=v_year.ano AND st.row_number=x.line AND st.nome=x.nome AND st.numero_processo IS NOT DISTINCT FROM x.processo AND st.bi_numero IS NOT DISTINCT FROM x.bi AND st.data_nascimento IS NOT DISTINCT FROM x.nascimento
    AND (p_operation='bolsa' OR (st.turma_codigo IS NOT DISTINCT FROM x.turma AND st.curso_codigo IS NOT DISTINCT FROM x.curso AND st.classe_numero IS NOT DISTINCT FROM x.classe AND st.turno_codigo IS NOT DISTINCT FROM x.turno AND st.turma_letra IS NOT DISTINCT FROM x.letra))
    AND (p_operation='matricula' OR (st.raw_data->>'bolsa_indicada'='grant' AND (st.raw_data->>'bolsa_percentagem')::numeric=x.percentagem)))) THEN RAISE EXCEPTION 'registration source rows changed' USING ERRCODE='23514'; END IF;
 END IF;
 -- Original document, exact mapping, operation and normalized rows are immutable once a chunk is committed.
 v_fingerprint:=encode(sha256(convert_to(jsonb_build_array(p_hash,p_mapping,p_rows,btrim(coalesce(p_justification,'')))::text,'UTF8')),'hex');
 SELECT * INTO v_run FROM klasse_private.crm_intake_batch_runs WHERE upload_id=p_upload_id AND operation=p_operation FOR UPDATE;
 IF FOUND THEN
  IF v_run.fingerprint IS DISTINCT FROM v_fingerprint OR v_run.total IS DISTINCT FROM v_total THEN RAISE EXCEPTION 'batch changed after processing' USING ERRCODE='40001'; END IF;
  v_offset:=v_run.processed;
  IF v_offset=v_total THEN RETURN jsonb_build_object('ok',true,'total',v_total,'processed',v_offset,'changed',v_run.changed,'preserved',v_run.preserved,'remaining',0,'issues',0,'rows','[]'::jsonb); END IF;
 END IF;
 IF p_apply THEN PERFORM internal.archived_identity_fence(v_request.escola_id); END IF;
 -- Resolve every unprocessed row before writing, and reject duplicate destinations in the entire list.
 FOR v_row IN SELECT x.*,ord::int AS position FROM jsonb_array_elements(p_rows) WITH ORDINALITY AS j(item,ord) CROSS JOIN LATERAL jsonb_to_record(j.item) AS x(line int,nome text,processo text,bi text,nascimento date,turma text,curso text,classe int,turno text,letra text,percentagem numeric,vigencia date) ORDER BY ord LOOP
  v_count:=v_count+1; v_error:=NULL; v_turma:=NULL; v_m:=NULL; v_existing:=NULL;
  v_student:=klasse_private.crm_intake_student(v_request.escola_id,v_row.nome,v_row.processo,v_row.bi,v_row.nascimento);
  IF v_student IS NULL THEN v_error:='Identidade não confirmada nesta escola';
  ELSIF v_student=ANY(v_seen) THEN v_error:='Aluno repetido no lote';
  ELSE v_seen:=array_append(v_seen,v_student); END IF;
  IF v_error IS NULL AND v_row.position>v_offset THEN
   SELECT array_agg(m.id ORDER BY m.id) INTO v_ids FROM public.matriculas m WHERE m.escola_id=v_request.escola_id AND m.aluno_id=v_student AND m.ano_letivo=v_year.ano;
   IF coalesce(cardinality(v_ids),0)>1 THEN v_error:='Matrículas duplicadas no ano lectivo';
   ELSIF cardinality(v_ids)=1 THEN SELECT * INTO v_m FROM public.matriculas WHERE id=v_ids[1]; END IF;
   IF v_error IS NULL AND p_operation='matricula' THEN
    SELECT array_agg(t.id ORDER BY t.id) INTO v_ids FROM public.turmas t JOIN public.cursos c ON c.id=t.curso_id AND c.escola_id=t.escola_id JOIN public.classes cl ON cl.id=t.classe_id AND cl.escola_id=t.escola_id AND cl.curso_id=t.curso_id
     WHERE t.escola_id=v_request.escola_id AND t.ano_letivo=v_year.ano AND t.session_id=v_year.id AND t.ano_letivo_id=v_year.id
       AND (upper(btrim(t.turma_codigo))=upper(btrim(v_row.turma)) OR internal.archived_student_name(t.nome)=internal.archived_student_name(v_row.turma) OR (v_row.classe IS NOT NULL AND v_row.turno IS NOT NULL AND upper(btrim(t.letra))=upper(btrim(v_row.letra))))
       AND (v_row.classe IS NULL OR cl.numero=v_row.classe) AND (v_row.turno IS NULL OR t.turno=v_row.turno)
       AND (nullif(btrim(v_row.curso),'') IS NULL OR internal.archived_student_name(v_row.curso) IN (internal.archived_student_name(c.nome),internal.archived_student_name(c.codigo),internal.archived_student_name(c.course_code)));
    IF coalesce(cardinality(v_ids),0)<>1 THEN v_error:='Turma inexistente ou ambígua';
    ELSE
     v_turma:=v_ids[1]; SELECT * INTO v_t FROM public.turmas WHERE id=v_turma;
     IF v_t.status_validacao IS DISTINCT FROM 'ativo' OR coalesce(v_t.status_fecho,'') NOT IN ('aberto','open') THEN v_error:='Turma fechada ou inactiva';
     ELSIF v_m.id IS NOT NULL AND (v_m.turma_id IS DISTINCT FROM v_turma OR v_m.session_id IS DISTINCT FROM v_year.id OR v_m.ativo IS DISTINCT FROM true OR v_m.status IS DISTINCT FROM 'ativo') THEN v_error:='Matrícula existente requer revisão; não será transferida'; END IF;
    END IF;
   ELSIF v_error IS NULL THEN
    v_start:=v_row.vigencia;
    IF v_row.percentagem IS NULL OR v_row.percentagem::text IN ('NaN','Infinity','-Infinity') OR v_row.percentagem<=0 OR v_row.percentagem>100 OR v_row.percentagem<>round(v_row.percentagem,2) THEN v_error:='Percentagem inválida';
    ELSIF v_start IS NULL OR v_start<>date_trunc('month',v_start)::date OR v_start<date_trunc('month',v_year.data_inicio)::date OR v_start>date_trunc('month',v_year.data_fim)::date THEN v_error:='Vigência fora do ano lectivo';
    ELSIF v_start<v_now AND length(btrim(coalesce(p_justification,''))) NOT BETWEEN 10 AND 500 THEN v_error:='Indique a justificação da bolsa retroactiva';
    ELSIF v_m.id IS NULL OR v_m.ativo IS DISTINCT FROM true OR v_m.status IS DISTINCT FROM 'ativo' OR v_m.session_id IS DISTINCT FROM v_year.id OR v_m.turma_id IS NULL THEN v_error:='Matrícula activa não encontrada';
    ELSE
     v_existing:=CASE WHEN v_m.bolsa_integral THEN 100 ELSE coalesce(v_m.bolsa_parcial_percentagem,0) END;
     IF v_m.bolsa_integral THEN
      IF v_row.percentagem<>100 OR v_m.bolsa_integral_inicio IS DISTINCT FROM v_start THEN v_error:='Bolsa integral existente diverge; revisão individual'; END IF;
     ELSIF coalesce(v_m.percentagem_desconto,0)<>0 THEN v_error:='Desconto existente exige revisão individual';
     ELSIF coalesce(v_m.bolsa_parcial_periodos,'[]'::jsonb)<>'[]'::jsonb THEN
      IF jsonb_array_length(v_m.bolsa_parcial_periodos)<>1 OR v_existing IS DISTINCT FROM v_row.percentagem OR (v_m.bolsa_parcial_periodos->0->>'inicio')::date IS DISTINCT FROM v_start THEN v_error:='Histórico de bolsa existente diverge; revisão individual'; END IF;
     END IF;
     IF v_error IS NULL AND v_existing=0 AND EXISTS(SELECT 1 FROM public.mensalidades mn WHERE mn.escola_id=v_request.escola_id AND mn.aluno_id=v_student AND (mn.matricula_id=v_m.id OR (mn.matricula_id IS NULL AND mn.turma_id=v_m.turma_id AND mn.ano_letivo=v_year.ano::text)) AND mn.status::text IN ('pendente','atrasado','parcial','pago_parcial') AND (mn.data_vencimento IS NULL OR date_trunc('month',mn.data_vencimento)::date>date_trunc('month',v_year.data_fim)::date)) THEN v_error:='Competência financeira fora do ano lectivo'; END IF;
     IF v_error IS NULL AND v_existing=0 AND klasse_private.crm_intake_financial_evidence(v_request.escola_id,v_student,v_m.id,v_m.turma_id,v_year.ano,v_start) THEN v_error:='Propina com pagamento ou documento; revisão individual'; END IF;
    END IF;
   END IF;
  END IF;
  IF v_error IS NOT NULL THEN v_bad:=v_bad+1; END IF;
  v_plan:=v_plan||jsonb_build_array(jsonb_build_object('position',v_row.position,'line',v_row.line,'studentId',v_student,'turmaId',v_turma,'turmaVersion',CASE WHEN v_turma IS NOT NULL THEN v_t.updated_at::text END,'matriculaId',v_m.id,'existing',v_existing,'error',v_error));
 END LOOP;
 IF NOT p_apply OR v_bad>0 THEN RETURN jsonb_build_object('ok',true,'total',v_total,'processed',v_offset,'changed',coalesce(v_run.changed,0),'preserved',coalesce(v_run.preserved,0),'remaining',v_total-v_offset,'issues',v_bad,'rows',(SELECT coalesce(jsonb_agg(e),'[]'::jsonb) FROM (SELECT e FROM jsonb_array_elements(v_plan) e WHERE e->>'error' IS NOT NULL LIMIT 100) limited)); END IF;
 -- Preflight all rows above. Execute the next bounded chunk with canonical guards.
 FOR v_row IN SELECT x.*,ord::int AS position FROM jsonb_array_elements(p_rows) WITH ORDINALITY AS j(item,ord) CROSS JOIN LATERAL jsonb_to_record(j.item) AS x(line int,nome text,processo text,bi text,nascimento date,turma text,curso text,classe int,turno text,letra text,percentagem numeric,vigencia date) WHERE ord>v_offset AND ord<=v_offset+100 ORDER BY ord LOOP
  v_student:=(v_plan->(v_row.position-1)->>'studentId')::uuid;
  PERFORM 1 FROM public.alunos WHERE id=v_student AND escola_id=v_request.escola_id AND deleted_at IS NULL FOR SHARE;
  IF NOT FOUND OR klasse_private.crm_intake_student(v_request.escola_id,v_row.nome,v_row.processo,v_row.bi,v_row.nascimento) IS DISTINCT FROM v_student OR internal.resolve_student_identity(v_request.escola_id,v_row.nome,v_row.nascimento,v_row.bi,NULL,v_student) IS DISTINCT FROM v_student THEN RAISE EXCEPTION 'student identity changed' USING ERRCODE='40001'; END IF;
  IF NOT pg_try_advisory_xact_lock(hashtextextended('financeiro:student:'||v_request.escola_id::text||':'||v_student::text,0)) THEN RAISE EXCEPTION 'financial operation in progress' USING ERRCODE='40001'; END IF;
  IF p_operation='matricula' THEN
   v_turma:=(v_plan->(v_row.position-1)->>'turmaId')::uuid;
   SELECT * INTO STRICT v_t FROM public.turmas WHERE id=v_turma AND escola_id=v_request.escola_id AND session_id=v_year.id FOR UPDATE;
   IF v_t.updated_at::text IS DISTINCT FROM (v_plan->(v_row.position-1)->>'turmaVersion') THEN RAISE EXCEPTION 'class changed; review again' USING ERRCODE='40001'; END IF;
   INSERT INTO klasse_private.crm_batch_capability VALUES(pg_current_xact_id(),auth.uid(),v_request.escola_id,v_student,NULL,'matricula');
   v_out:=public.matricula_criar_confirmar_por_turma_v1(v_request.escola_id,v_student,v_turma,v_year.id,v_t.classe_id,v_t.curso_id);
   DELETE FROM klasse_private.crm_batch_capability WHERE transaction_id=pg_current_xact_id();
   IF NOT coalesce((v_out->>'ok')::boolean,false) THEN RAISE EXCEPTION 'canonical enrollment refused' USING ERRCODE='23514'; END IF;
   IF coalesce((v_out->>'idempotent')::boolean,false) THEN v_preserved:=v_preserved+1; ELSE v_changed:=v_changed+1; END IF;
  ELSE
   SELECT * INTO STRICT v_m FROM public.matriculas WHERE id=(v_plan->(v_row.position-1)->>'matriculaId')::uuid AND escola_id=v_request.escola_id AND aluno_id=v_student AND ano_letivo=v_year.ano AND session_id=v_year.id AND status='ativo' AND ativo FOR UPDATE;
   v_start:=v_row.vigencia; v_existing:=CASE WHEN v_m.bolsa_integral THEN 100 ELSE coalesce(v_m.bolsa_parcial_percentagem,0) END;
   IF (v_m.bolsa_integral AND v_row.percentagem=100 AND v_m.bolsa_integral_inicio=v_start) OR (NOT v_m.bolsa_integral AND coalesce(v_m.percentagem_desconto,0)=0 AND jsonb_array_length(v_m.bolsa_parcial_periodos)=1 AND v_existing=v_row.percentagem AND (v_m.bolsa_parcial_periodos->0->>'inicio')::date=v_start) THEN
    v_preserved:=v_preserved+1; CONTINUE;
   END IF;
   IF v_m.bolsa_integral OR coalesce(v_m.percentagem_desconto,0)<>0 OR coalesce(v_m.bolsa_parcial_periodos,'[]'::jsonb)<>'[]'::jsonb THEN RAISE EXCEPTION 'existing benefit changed' USING ERRCODE='40001'; END IF;
   -- Lock titles and fail closed on any open title with financial evidence. Paid titles remain untouched by the canonical RPC.
   PERFORM 1 FROM public.mensalidades mn WHERE mn.escola_id=v_request.escola_id AND mn.aluno_id=v_student AND (mn.matricula_id=v_m.id OR (mn.matricula_id IS NULL AND mn.turma_id=v_m.turma_id AND mn.ano_letivo=v_year.ano::text)) ORDER BY mn.id FOR UPDATE;
   IF EXISTS(SELECT 1 FROM public.mensalidades mn WHERE mn.escola_id=v_request.escola_id AND mn.aluno_id=v_student AND (mn.matricula_id=v_m.id OR (mn.matricula_id IS NULL AND mn.turma_id=v_m.turma_id AND mn.ano_letivo=v_year.ano::text)) AND mn.status::text IN ('pendente','atrasado','parcial','pago_parcial') AND (mn.data_vencimento IS NULL OR date_trunc('month',mn.data_vencimento)::date>date_trunc('month',v_year.data_fim)::date)) THEN RAISE EXCEPTION 'scholarship requires individual review (line %)',v_row.line USING ERRCODE='23514'; END IF;
   IF klasse_private.crm_intake_financial_evidence(v_request.escola_id,v_student,v_m.id,v_m.turma_id,v_year.ano,v_start) THEN RAISE EXCEPTION 'financial evidence requires individual review (line %)',v_row.line USING ERRCODE='23514'; END IF;
   INSERT INTO klasse_private.crm_batch_capability VALUES(pg_current_xact_id(),auth.uid(),v_request.escola_id,v_student,v_m.id,'bolsa');
   IF v_row.percentagem=100 THEN v_out:=public.klasse_definir_bolsa_integral(v_request.escola_id,v_student,v_m.id,true,'Bolsa informada pela escola',v_start,v_start<v_now,p_justification);
   ELSE v_out:=public.klasse_definir_bolsa_parcial(v_request.escola_id,v_student,v_m.id,v_row.percentagem,'Bolsa informada pela escola',v_start,v_start<v_now,p_justification); END IF;
   DELETE FROM klasse_private.crm_batch_capability WHERE transaction_id=pg_current_xact_id();
   IF NOT coalesce((v_out->>'ok')::boolean,false) OR coalesce((v_out->>'pendentes_revisao_fiscal')::int,0)>0 OR coalesce((v_out->>'pendentes_revisao_pagamento')::int,0)>0 THEN RAISE EXCEPTION 'scholarship requires individual review (line %)',v_row.line USING ERRCODE='23514'; END IF;
   IF v_row.percentagem=100 AND EXISTS(SELECT 1 FROM public.mensalidades mn WHERE mn.escola_id=v_request.escola_id AND mn.aluno_id=v_student AND (mn.matricula_id=v_m.id OR (mn.matricula_id IS NULL AND mn.turma_id=v_m.turma_id AND mn.ano_letivo=v_year.ano::text)) AND mn.status::text IN ('pendente','atrasado','parcial','pago_parcial') AND date_trunc('month',mn.data_vencimento)::date>=v_start AND coalesce(mn.valor_previsto,mn.valor,0)>coalesce(mn.valor_pago_total,0)) THEN RAISE EXCEPTION 'scholarship requires individual review (line %)',v_row.line USING ERRCODE='23514'; END IF;
   v_changed:=v_changed+1;
  END IF;
 END LOOP;
 v_processed:=v_offset+v_changed+v_preserved;
 INSERT INTO klasse_private.crm_intake_batch_runs(upload_id,operation,fingerprint,total,processed,changed,preserved,actor_id) VALUES(p_upload_id,p_operation,v_fingerprint,v_total,v_processed,coalesce(v_run.changed,0)+v_changed,coalesce(v_run.preserved,0)+v_preserved,auth.uid())
 ON CONFLICT(upload_id,operation) DO UPDATE SET processed=EXCLUDED.processed,changed=EXCLUDED.changed,preserved=EXCLUDED.preserved,actor_id=auth.uid(),updated_at=now() RETURNING * INTO v_run;
 RETURN jsonb_build_object('ok',true,'total',v_total,'processed',v_run.processed,'changed',v_run.changed,'preserved',v_run.preserved,'remaining',v_total-v_run.processed,'issues',0,'rows','[]'::jsonb);
END; $$;
REVOKE ALL ON FUNCTION klasse_private.crm_intake_apply_batch(uuid,text,text,jsonb,jsonb,boolean,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION klasse_private.crm_intake_apply_batch(uuid,text,text,jsonb,jsonb,boolean,text) TO authenticated;
CREATE FUNCTION public.crm_intake_apply_batch(p_upload_id uuid,p_operation text,p_hash text,p_mapping jsonb,p_rows jsonb,p_apply boolean,p_justification text DEFAULT NULL)
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$ SELECT klasse_private.crm_intake_apply_batch(p_upload_id,p_operation,p_hash,p_mapping,p_rows,p_apply,p_justification) $$;
REVOKE ALL ON FUNCTION public.crm_intake_apply_batch(uuid,text,text,jsonb,jsonb,boolean,text) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.crm_intake_apply_batch(uuid,text,text,jsonb,jsonb,boolean,text) TO authenticated;
COMMIT;
