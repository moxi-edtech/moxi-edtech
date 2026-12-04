BEGIN;
-- No replay and no replacement of the existing financial algorithm. Defer its
-- invocation ONLY for a transaction-scoped, authorised CRM enrollment.
ALTER TABLE klasse_private.crm_batch_capability ADD COLUMN billing_phase text CHECK(billing_phase IN ('defer','generate','generated'));

CREATE FUNCTION klasse_private.crm_intake_benefit_matches(p_m public.matriculas,p_percent numeric,p_start date)
RETURNS boolean LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT coalesce(CASE WHEN p_percent=0 THEN NOT p_m.bolsa_integral AND coalesce(p_m.bolsa_parcial_periodos,'[]'::jsonb)='[]'::jsonb AND coalesce(p_m.bolsa_parcial_percentagem,0)=0
 WHEN p_percent=100 THEN p_m.bolsa_integral AND p_m.bolsa_integral_inicio=p_start AND coalesce(p_m.percentagem_desconto,0)=0 AND coalesce(p_m.bolsa_parcial_periodos,'[]'::jsonb)='[]'::jsonb
 WHEN p_percent>0 AND p_percent<100 THEN NOT p_m.bolsa_integral AND coalesce(p_m.percentagem_desconto,0)=0 AND p_m.bolsa_parcial_percentagem=p_percent AND jsonb_array_length(p_m.bolsa_parcial_periodos)=1 AND (p_m.bolsa_parcial_periodos->0->>'inicio')::date=p_start
 ELSE false END,false)
$$;
REVOKE ALL ON FUNCTION klasse_private.crm_intake_benefit_matches(public.matriculas,numeric,date) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION klasse_private.crm_intake_price(p_school uuid,p_year int,p_course uuid,p_class uuid)
RETURNS numeric LANGUAGE sql STABLE SET search_path='' AS $$
 WITH candidates AS (SELECT valor_mensalidade,CASE WHEN curso_id=p_course AND classe_id=p_class THEN 1 WHEN curso_id=p_course AND classe_id IS NULL THEN 2 ELSE 3 END AS priority
 FROM public.financeiro_tabelas WHERE escola_id=p_school AND ano_letivo=p_year AND ((curso_id=p_course AND (classe_id=p_class OR classe_id IS NULL)) OR (curso_id IS NULL AND classe_id IS NULL))),
 chosen AS (SELECT valor_mensalidade FROM candidates WHERE priority=(SELECT min(priority) FROM candidates))
 SELECT CASE WHEN count(*)=1 AND min(valor_mensalidade)>0 AND min(valor_mensalidade)::text NOT IN ('NaN','Infinity','-Infinity') THEN min(valor_mensalidade) END FROM chosen
$$;
REVOKE ALL ON FUNCTION klasse_private.crm_intake_price(uuid,int,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;

-- Retain the installed canonical generator, including local production fixes.
-- The extra trigger is inert for every ordinary update, including direct clients.
DO $patch$
DECLARE v_sql text; v_guard text;
BEGIN
 v_sql:=pg_get_functiondef('public.gerar_mensalidades_nova_matricula()'::regprocedure);
 IF v_sql !~* 'begin[[:space:]]+select[[:space:]]+m.id,' THEN RAISE EXCEPTION 'tuition generator shape changed'; END IF;
 v_guard:=$guard$
BEGIN
  IF TG_NAME='trg_crm_generate_reviewed_tuition' THEN
    IF NOT klasse_private.crm_batch_authorized(NEW.escola_id,NEW.aluno_id,NEW.id,'bolsa') THEN RETURN NEW; END IF;
    UPDATE klasse_private.crm_batch_capability SET billing_phase='generated'
    WHERE transaction_id=pg_current_xact_id() AND billing_phase='generate' AND matricula_id=NEW.id;
    IF NOT FOUND THEN RETURN NEW; END IF;
  ELSIF TG_OP='INSERT' AND klasse_private.crm_batch_authorized(NEW.escola_id,NEW.aluno_id,NULL,'matricula')
    AND EXISTS(SELECT 1 FROM klasse_private.crm_batch_capability WHERE transaction_id=pg_current_xact_id() AND billing_phase='defer') THEN
    RETURN NEW;
  END IF;
  SELECT m.id,$guard$;
 EXECUTE regexp_replace(v_sql,'begin[[:space:]]+select[[:space:]]+m.id,',v_guard,'i');
END $patch$;
CREATE TRIGGER trg_crm_generate_reviewed_tuition AFTER UPDATE OF updated_at ON public.matriculas
 FOR EACH ROW EXECUTE FUNCTION public.gerar_mensalidades_nova_matricula();

-- A received scholarship file is reviewed once and reconciled with the
-- imported identities. This is an intake plan, never a second financial ledger.
CREATE TABLE klasse_private.crm_intake_scholarship_plans (
 upload_id uuid PRIMARY KEY REFERENCES public.onboarding_uploads(id) ON DELETE RESTRICT,
 onboarding_id uuid NOT NULL REFERENCES public.onboarding_requests(id) ON DELETE RESTRICT,
 escola_id uuid NOT NULL, ano_letivo int NOT NULL, file_path text NOT NULL,
 source_updated_at timestamptz, fingerprint text NOT NULL, actor_id uuid NOT NULL, updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE klasse_private.crm_intake_scholarship_items (
 upload_id uuid NOT NULL REFERENCES klasse_private.crm_intake_scholarship_plans(upload_id) ON DELETE CASCADE,
 aluno_id uuid NOT NULL, percentagem numeric(5,2) NOT NULL CHECK(percentagem>0 AND percentagem<=100),
 vigencia date NOT NULL, justification text, PRIMARY KEY(upload_id,aluno_id)
);
ALTER TABLE klasse_private.crm_intake_scholarship_plans ENABLE ROW LEVEL SECURITY;
ALTER TABLE klasse_private.crm_intake_scholarship_items ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON klasse_private.crm_intake_scholarship_plans,klasse_private.crm_intake_scholarship_items FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION klasse_private.crm_intake_prepare_scholarships(p_upload_id uuid,p_hash text,p_mapping jsonb,p_rows jsonb,p_apply boolean,p_justification text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_u public.onboarding_uploads%ROWTYPE; v_r public.onboarding_requests%ROWTYPE; v_y public.anos_letivos%ROWTYPE;
 v_old klasse_private.crm_intake_scholarship_plans%ROWTYPE; v_row record; v_id uuid; v_seen uuid[]:='{}'; v_items jsonb:='[]'; v_issues jsonb:='[]';
 v_error text; v_total int; v_fingerprint text; v_now date:=date_trunc('month',timezone('Africa/Luanda',now()))::date;
BEGIN
 IF auth.uid() IS NULL OR NOT klasse_private.crm_admin() THEN RAISE EXCEPTION 'forbidden' USING ERRCODE='42501'; END IF;
 PERFORM 1 FROM public.profiles p JOIN auth.users u ON u.id=p.user_id WHERE p.user_id=auth.uid() AND p.deleted_at IS NULL
 AND p.role::text IN ('super_admin','global_admin','superadmin') AND u.email_confirmed_at IS NOT NULL AND (u.banned_until IS NULL OR u.banned_until<=now()) FOR SHARE OF p,u;
 IF NOT FOUND THEN RAISE EXCEPTION 'forbidden' USING ERRCODE='42501'; END IF;
 IF p_hash IS NULL OR p_hash !~ '^[a-f0-9]{64}$' OR jsonb_typeof(p_rows) IS DISTINCT FROM 'array' OR jsonb_typeof(p_mapping) IS DISTINCT FROM 'object' OR p_apply IS NULL OR length(coalesce(p_justification,''))>500 THEN RAISE EXCEPTION 'invalid source' USING ERRCODE='22023'; END IF;
 v_total:=jsonb_array_length(p_rows);
 IF v_total NOT BETWEEN 1 AND 1000 OR EXISTS(SELECT 1 FROM jsonb_to_recordset(p_rows) AS x(line int) GROUP BY line HAVING line IS NULL OR line<2 OR count(*)>1) THEN RAISE EXCEPTION 'invalid source rows' USING ERRCODE='22023'; END IF;
 SELECT * INTO v_u FROM public.onboarding_uploads WHERE id=p_upload_id FOR UPDATE;
 IF NOT FOUND OR v_u.intake_category IS DISTINCT FROM 'bolseiros' OR v_u.status IS DISTINCT FROM 'aprovado' THEN RAISE EXCEPTION 'approve source first' USING ERRCODE='23514'; END IF;
 SELECT * INTO v_r FROM public.onboarding_requests WHERE id=v_u.onboarding_id FOR UPDATE;
 IF NOT FOUND OR v_r.escola_id IS NULL OR v_r.status='cancelado' OR coalesce(v_r.ano_letivo,'') !~ '^20[0-9]{2}$' OR p_mapping->>'ano_letivo' IS DISTINCT FROM v_r.ano_letivo THEN RAISE EXCEPTION 'invalid school/year' USING ERRCODE='23514'; END IF;
 SELECT * INTO STRICT v_y FROM public.anos_letivos WHERE escola_id=v_r.escola_id AND ano=v_r.ano_letivo::int FOR SHARE;
 IF p_apply THEN PERFORM internal.archived_identity_fence(v_r.escola_id); END IF;
 v_fingerprint:=encode(sha256(convert_to(jsonb_build_array(p_hash,p_mapping,p_rows,btrim(coalesce(p_justification,'')))::text,'UTF8')),'hex');
 SELECT * INTO v_old FROM klasse_private.crm_intake_scholarship_plans WHERE upload_id=p_upload_id FOR UPDATE;
 IF FOUND AND v_old.fingerprint=v_fingerprint AND v_old.file_path=v_u.file_path AND v_old.source_updated_at IS NOT DISTINCT FROM v_u.updated_at AND v_old.escola_id=v_r.escola_id AND v_old.ano_letivo=v_y.ano THEN
  RETURN jsonb_build_object('ok',true,'total',v_total,'processed',v_total,'changed',0,'preserved',v_total,'remaining',0,'issues',0,'rows','[]'::jsonb);
 END IF;
 FOR v_row IN SELECT * FROM jsonb_to_recordset(p_rows) AS x(line int,nome text,processo text,bi text,nascimento date,percentagem numeric,vigencia date) ORDER BY line LOOP
  v_error:=NULL;
  v_id:=klasse_private.crm_intake_student(v_r.escola_id,v_row.nome,v_row.processo,v_row.bi,v_row.nascimento);
  IF v_id IS NULL THEN v_error:='Importe primeiro o cadastro e confirme a identidade do aluno';
  ELSIF v_id=ANY(v_seen) THEN v_error:='Aluno repetido na lista';
  ELSIF v_row.percentagem IS NULL OR v_row.percentagem::text IN ('NaN','Infinity','-Infinity') OR v_row.percentagem<=0 OR v_row.percentagem>100 OR v_row.percentagem<>round(v_row.percentagem,2) THEN v_error:='Percentagem inválida';
  ELSIF v_row.vigencia IS NULL OR v_row.vigencia<>date_trunc('month',v_row.vigencia)::date OR v_row.vigencia<date_trunc('month',v_y.data_inicio)::date OR v_row.vigencia>date_trunc('month',v_y.data_fim)::date THEN v_error:='Vigência fora do ano lectivo';
  ELSIF v_row.vigencia<v_now AND length(btrim(coalesce(p_justification,''))) NOT BETWEEN 10 AND 500 THEN v_error:='Indique a justificação da bolsa retroactiva';
  END IF;
  IF v_error IS NOT NULL THEN v_issues:=v_issues||jsonb_build_array(jsonb_build_object('line',v_row.line,'error',v_error));
  ELSE
   v_seen:=array_append(v_seen,v_id);
   v_items:=v_items||jsonb_build_array(jsonb_build_object('aluno_id',v_id,'percentagem',v_row.percentagem,'vigencia',v_row.vigencia));
  END IF;
 END LOOP;
 IF NOT p_apply OR jsonb_array_length(v_issues)>0 THEN RETURN jsonb_build_object('ok',true,'total',v_total,'processed',0,'changed',0,'preserved',0,'remaining',v_total,'issues',jsonb_array_length(v_issues),'rows',(SELECT coalesce(jsonb_agg(e),'[]') FROM (SELECT e FROM jsonb_array_elements(v_issues) e LIMIT 100) q)); END IF;
 INSERT INTO klasse_private.crm_intake_scholarship_plans(upload_id,onboarding_id,escola_id,ano_letivo,file_path,source_updated_at,fingerprint,actor_id) VALUES(p_upload_id,v_r.id,v_r.escola_id,v_y.ano,v_u.file_path,v_u.updated_at,v_fingerprint,auth.uid())
 ON CONFLICT(upload_id) DO UPDATE SET onboarding_id=EXCLUDED.onboarding_id,escola_id=EXCLUDED.escola_id,ano_letivo=EXCLUDED.ano_letivo,file_path=EXCLUDED.file_path,source_updated_at=EXCLUDED.source_updated_at,fingerprint=EXCLUDED.fingerprint,actor_id=EXCLUDED.actor_id,updated_at=now();
 DELETE FROM klasse_private.crm_intake_scholarship_items WHERE upload_id=p_upload_id;
 INSERT INTO klasse_private.crm_intake_scholarship_items(upload_id,aluno_id,percentagem,vigencia,justification) SELECT p_upload_id,x.aluno_id,x.percentagem,x.vigencia,nullif(btrim(p_justification),'') FROM jsonb_to_recordset(v_items) AS x(aluno_id uuid,percentagem numeric,vigencia date);
 RETURN jsonb_build_object('ok',true,'total',v_total,'processed',v_total,'changed',v_total,'preserved',0,'remaining',0,'issues',0,'rows','[]'::jsonb);
END; $$;
REVOKE ALL ON FUNCTION klasse_private.crm_intake_prepare_scholarships(uuid,text,jsonb,jsonb,boolean,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION klasse_private.crm_intake_prepare_scholarships(uuid,text,jsonb,jsonb,boolean,text) TO authenticated;
CREATE FUNCTION public.crm_intake_prepare_scholarships(p_upload_id uuid,p_hash text,p_mapping jsonb,p_rows jsonb,p_apply boolean,p_justification text DEFAULT NULL) RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$ SELECT klasse_private.crm_intake_prepare_scholarships(p_upload_id,p_hash,p_mapping,p_rows,p_apply,p_justification) $$;
REVOKE ALL ON FUNCTION public.crm_intake_prepare_scholarships(uuid,text,jsonb,jsonb,boolean,text) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.crm_intake_prepare_scholarships(uuid,text,jsonb,jsonb,boolean,text) TO authenticated;

CREATE OR REPLACE FUNCTION klasse_private.crm_intake_apply_batch(p_upload_id uuid,p_operation text,p_hash text,p_mapping jsonb,p_rows jsonb,p_apply boolean,p_justification text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
 v_source public.onboarding_uploads%ROWTYPE; v_request public.onboarding_requests%ROWTYPE;
 v_import public.import_migrations%ROWTYPE; v_year public.anos_letivos%ROWTYPE;
 v_run klasse_private.crm_intake_batch_runs%ROWTYPE; v_m public.matriculas%ROWTYPE; v_t public.turmas%ROWTYPE;
 v_row record; v_ids uuid[]; v_student uuid; v_turma uuid; v_existing numeric; v_start date; v_error text;
 v_fingerprint text; v_total int; v_count int:=0; v_bad int:=0; v_changed int:=0; v_preserved int:=0;
 v_offset int:=0; v_processed int:=0; v_plan jsonb:='[]'::jsonb; v_seen uuid[]:='{}'; v_out jsonb;
 v_price numeric; v_new_enrollment boolean; v_plan_version jsonb:='[]'; v_grants int; v_grant_percent numeric; v_grant_start date; v_grant_reason text; v_benefit_reason text; v_unknown_positive boolean; v_now date:=date_trunc('month',timezone('Africa/Luanda',now()))::date;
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
  IF NOT FOUND OR v_import.escola_id IS DISTINCT FROM v_request.escola_id OR v_import.file_hash IS DISTINCT FROM p_hash OR v_import.column_map IS DISTINCT FROM (p_mapping-'confirm_unlisted') OR v_import.status IS DISTINCT FROM 'imported' THEN RAISE EXCEPTION 'registration source not imported or changed' USING ERRCODE='23514'; END IF;
  -- Freeze the staging rows while checking the approved original document.
  IF p_apply THEN PERFORM 1 FROM public.staging_alunos WHERE import_id=v_import.id AND escola_id=v_request.escola_id ORDER BY row_number FOR SHARE; END IF;
  IF (SELECT count(*) FROM public.staging_alunos WHERE import_id=v_import.id AND escola_id=v_request.escola_id) IS DISTINCT FROM v_import.total_rows::bigint THEN RAISE EXCEPTION 'staging count changed' USING ERRCODE='23514'; END IF;
  -- Prevent the batch from enrolling arbitrary students via a different staging file.
  IF p_operation='matricula' AND v_total IS DISTINCT FROM v_import.total_rows THEN RAISE EXCEPTION 'registration row count changed' USING ERRCODE='23514'; END IF;
  IF EXISTS(SELECT 1 FROM jsonb_to_recordset(p_rows) AS x(line int,nome text,processo text,bi text,nascimento date,turma text,curso text,classe int,turno text,letra text,percentagem numeric)
   WHERE NOT EXISTS(SELECT 1 FROM public.staging_alunos st WHERE st.import_id=v_import.id AND st.escola_id=v_request.escola_id AND st.ano_letivo=v_year.ano AND st.row_number=x.line AND st.nome=x.nome AND st.numero_processo IS NOT DISTINCT FROM x.processo AND st.bi_numero IS NOT DISTINCT FROM x.bi AND st.data_nascimento IS NOT DISTINCT FROM x.nascimento
    AND (p_operation='bolsa' OR (st.turma_codigo IS NOT DISTINCT FROM x.turma AND st.curso_codigo IS NOT DISTINCT FROM x.curso AND st.classe_numero IS NOT DISTINCT FROM x.classe AND st.turno_codigo IS NOT DISTINCT FROM x.turno AND st.turma_letra IS NOT DISTINCT FROM x.letra))
    AND ((p_operation='matricula' AND ((st.raw_data->>'bolsa_indicada'='none' AND x.percentagem=0) OR (st.raw_data->>'bolsa_indicada'='unknown' AND x.percentagem IS NULL) OR (st.raw_data->>'bolsa_indicada'='grant' AND (st.raw_data->>'bolsa_percentagem')::numeric=x.percentagem))) OR (p_operation='bolsa' AND st.raw_data->>'bolsa_indicada'='grant' AND (st.raw_data->>'bolsa_percentagem')::numeric=x.percentagem)))) THEN RAISE EXCEPTION 'registration source rows changed' USING ERRCODE='23514'; END IF;
 END IF;
 IF p_operation='matricula' THEN
  IF p_apply THEN PERFORM 1 FROM public.onboarding_uploads WHERE onboarding_id=v_request.id AND intake_category='bolseiros' ORDER BY id FOR SHARE NOWAIT; END IF;
  IF EXISTS(SELECT 1 FROM public.onboarding_uploads u LEFT JOIN klasse_private.crm_intake_scholarship_plans sp ON sp.upload_id=u.id
   WHERE u.onboarding_id=v_request.id AND u.intake_category='bolseiros' AND u.status IS DISTINCT FROM 'rejeitado'
   AND (u.status IS DISTINCT FROM 'aprovado' OR sp.upload_id IS NULL OR sp.escola_id IS DISTINCT FROM v_request.escola_id OR sp.ano_letivo IS DISTINCT FROM v_year.ano OR sp.file_path IS DISTINCT FROM u.file_path OR sp.source_updated_at IS DISTINCT FROM u.updated_at)) THEN
   RAISE EXCEPTION 'scholarship documents not reconciled' USING ERRCODE='23514';
  END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_array(u.id,sp.fingerprint,u.updated_at) ORDER BY u.id),'[]') INTO v_plan_version FROM public.onboarding_uploads u JOIN klasse_private.crm_intake_scholarship_plans sp ON sp.upload_id=u.id WHERE u.onboarding_id=v_request.id AND u.intake_category='bolseiros' AND u.status='aprovado';
 END IF;
 -- Original document, exact mapping, operation and normalized rows are immutable once a chunk is committed.
 v_fingerprint:=encode(sha256(convert_to((CASE WHEN p_operation='matricula' THEN jsonb_build_array(p_hash,p_mapping,p_rows,btrim(coalesce(p_justification,'')),v_plan_version) ELSE jsonb_build_array(p_hash,p_mapping,p_rows,btrim(coalesce(p_justification,''))) END)::text,'UTF8')),'hex');
 SELECT * INTO v_run FROM klasse_private.crm_intake_batch_runs WHERE upload_id=p_upload_id AND operation=p_operation FOR UPDATE;
 IF FOUND THEN
  IF v_run.fingerprint IS DISTINCT FROM v_fingerprint OR v_run.total IS DISTINCT FROM v_total THEN RAISE EXCEPTION 'batch changed after processing' USING ERRCODE='40001'; END IF;
  v_offset:=v_run.processed;
  IF v_offset=v_total THEN RETURN jsonb_build_object('ok',true,'total',v_total,'processed',v_offset,'changed',v_run.changed,'preserved',v_run.preserved,'remaining',0,'issues',0,'rows','[]'::jsonb); END IF;
 END IF;
 IF p_apply THEN PERFORM internal.archived_identity_fence(v_request.escola_id); END IF;
 IF p_operation='matricula' AND p_apply THEN
  -- A bounded transaction locks the pricing configuration, not the title history.
  -- Protect against an inserted, changed or removed more-specific price.
  LOCK TABLE public.financeiro_tabelas IN SHARE MODE NOWAIT;
  LOCK TABLE public.financeiro_politicas_desconto_familiar IN SHARE MODE NOWAIT;
 END IF;
 -- Resolve every unprocessed row before writing, and reject duplicate destinations in the entire list.
 FOR v_row IN SELECT x.*,ord::int AS position FROM jsonb_array_elements(p_rows) WITH ORDINALITY AS j(item,ord) CROSS JOIN LATERAL jsonb_to_record(j.item) AS x(line int,nome text,processo text,bi text,nascimento date,turma text,curso text,classe int,turno text,letra text,percentagem numeric,vigencia date) ORDER BY ord LOOP
  v_count:=v_count+1; v_error:=NULL; v_benefit_reason:=p_justification; v_turma:=NULL; v_m:=NULL; v_existing:=NULL;
  v_student:=klasse_private.crm_intake_student(v_request.escola_id,v_row.nome,v_row.processo,v_row.bi,v_row.nascimento);
  IF v_student IS NULL THEN v_error:='Identidade não confirmada nesta escola';
  ELSIF v_student=ANY(v_seen) THEN v_error:='Aluno repetido no lote';
  ELSE v_seen:=array_append(v_seen,v_student); END IF;
  IF v_error IS NULL AND v_row.position>v_offset THEN
   SELECT array_agg(m.id ORDER BY m.id) INTO v_ids FROM public.matriculas m WHERE m.escola_id=v_request.escola_id AND m.aluno_id=v_student AND m.ano_letivo=v_year.ano;
   IF coalesce(cardinality(v_ids),0)>1 THEN v_error:='Matrículas duplicadas no ano lectivo';
   ELSIF cardinality(v_ids)=1 THEN SELECT * INTO v_m FROM public.matriculas WHERE id=v_ids[1]; END IF;
   IF v_error IS NULL AND p_operation='matricula' THEN
    v_benefit_reason:=p_justification;
    SELECT count(DISTINCT (i.percentagem,i.vigencia)),min(i.percentagem),min(i.vigencia),max(i.justification)
    INTO v_grants,v_grant_percent,v_grant_start,v_grant_reason
    FROM klasse_private.crm_intake_scholarship_items i JOIN public.onboarding_uploads u ON u.id=i.upload_id
    WHERE u.onboarding_id=v_request.id AND u.status='aprovado' AND u.intake_category='bolseiros' AND i.aluno_id=v_student;
    IF v_grants>1 THEN v_error:='Listas de bolseiros divergentes';
    ELSIF v_grants=1 THEN
     IF v_row.percentagem=0 OR (v_row.percentagem IS NOT NULL AND v_row.percentagem IS DISTINCT FROM v_grant_percent) OR (v_row.vigencia IS NOT NULL AND v_row.vigencia IS DISTINCT FROM v_grant_start) THEN v_error:='Bolsa da lista de alunos diverge da lista de bolseiros';
     ELSE v_row.percentagem:=v_grant_percent; v_row.vigencia:=v_grant_start; v_benefit_reason:=coalesce(v_grant_reason,p_justification); END IF;
    ELSIF v_row.percentagem IS NULL THEN
     SELECT (nullif(btrim(st.raw_data->>'bolsa'),'') IS NOT NULL OR nullif(btrim(st.raw_data->>'vigencia'),'') IS NOT NULL) INTO v_unknown_positive FROM public.staging_alunos st WHERE st.import_id=v_import.id AND st.row_number=v_row.line AND st.escola_id=v_request.escola_id;
     IF coalesce(v_unknown_positive,false) OR p_mapping->'confirm_unlisted' IS DISTINCT FROM 'true'::jsonb THEN v_error:='Confirme se o aluno tem bolsa'; ELSE v_row.percentagem:=0; END IF;
    END IF;
    IF v_error IS NULL THEN
    SELECT array_agg(t.id ORDER BY t.id) INTO v_ids FROM public.turmas t JOIN public.cursos c ON c.id=t.curso_id AND c.escola_id=t.escola_id JOIN public.classes cl ON cl.id=t.classe_id AND cl.escola_id=t.escola_id AND cl.curso_id=t.curso_id
     WHERE t.escola_id=v_request.escola_id AND t.ano_letivo=v_year.ano AND t.session_id=v_year.id AND t.ano_letivo_id=v_year.id
       AND (upper(btrim(t.turma_codigo))=upper(btrim(v_row.turma)) OR internal.archived_student_name(t.nome)=internal.archived_student_name(v_row.turma) OR (v_row.classe IS NOT NULL AND v_row.turno IS NOT NULL AND upper(btrim(t.letra))=upper(btrim(v_row.letra))))
       AND (v_row.classe IS NULL OR cl.numero=v_row.classe) AND (v_row.turno IS NULL OR t.turno=v_row.turno)
       AND (nullif(btrim(v_row.curso),'') IS NULL OR internal.archived_student_name(v_row.curso) IN (internal.archived_student_name(c.nome),internal.archived_student_name(c.codigo),internal.archived_student_name(c.course_code)));
    IF coalesce(cardinality(v_ids),0)<>1 THEN v_error:='Turma inexistente ou ambígua';
    ELSE
     v_turma:=v_ids[1]; SELECT * INTO v_t FROM public.turmas WHERE id=v_turma;
     IF v_t.status_validacao IS DISTINCT FROM 'ativo' OR coalesce(v_t.status_fecho,'') NOT IN ('aberto','open') THEN v_error:='Turma fechada ou inactiva';
     ELSIF v_m.id IS NOT NULL AND (v_m.turma_id IS DISTINCT FROM v_turma OR v_m.session_id IS DISTINCT FROM v_year.id OR v_m.ativo IS DISTINCT FROM true OR v_m.status IS DISTINCT FROM 'ativo') THEN v_error:='Matrícula existente requer revisão; não será transferida';
     ELSIF v_row.percentagem IS NULL OR v_row.percentagem::text IN ('NaN','Infinity','-Infinity') OR v_row.percentagem<0 OR v_row.percentagem>100 OR v_row.percentagem<>round(v_row.percentagem,2) THEN v_error:='Confirme se o aluno tem bolsa';
     ELSIF v_row.percentagem=0 AND v_row.vigencia IS NOT NULL THEN v_error:='Aluno sem bolsa não pode ter vigência';
     ELSIF v_row.percentagem>0 AND (v_row.vigencia IS NULL OR v_row.vigencia<>date_trunc('month',v_row.vigencia)::date OR v_row.vigencia<date_trunc('month',v_year.data_inicio)::date OR v_row.vigencia>date_trunc('month',v_year.data_fim)::date) THEN v_error:='Vigência da bolsa fora do ano lectivo';
     ELSIF v_row.percentagem>0 AND v_row.vigencia<v_now AND length(btrim(coalesce(v_benefit_reason,''))) NOT BETWEEN 10 AND 500 THEN v_error:='Indique a justificação da bolsa retroactiva';
     ELSIF v_m.id IS NOT NULL AND NOT klasse_private.crm_intake_benefit_matches(v_m,v_row.percentagem,v_row.vigencia) THEN v_error:='Benefício da matrícula existente diverge; revisão individual';
     ELSIF v_m.id IS NULL AND klasse_private.crm_intake_price(v_request.escola_id,v_year.ano,v_t.curso_id,v_t.classe_id) IS NULL THEN v_error:='Configure um preçário inequívoco antes da matrícula';
     ELSIF v_m.id IS NULL AND EXISTS(SELECT 1 FROM public.financeiro_politicas_desconto_familiar f WHERE f.escola_id=v_request.escola_id AND f.ano_letivo_id=v_year.id AND f.ativo) THEN v_error:='Política de desconto familiar activa; revisão individual';
     ELSIF v_m.id IS NULL AND EXISTS(SELECT 1 FROM public.mensalidades mn WHERE mn.escola_id=v_request.escola_id AND mn.aluno_id=v_student AND mn.ano_letivo=v_year.ano::text) THEN v_error:='Existem propinas anteriores à matrícula; revisão individual'; END IF;
    END IF;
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
  v_plan:=v_plan||jsonb_build_array(jsonb_build_object('position',v_row.position,'line',v_row.line,'studentId',v_student,'percentagem',v_row.percentagem,'vigencia',v_row.vigencia,'justification',v_benefit_reason,'turmaId',v_turma,'turmaVersion',CASE WHEN v_turma IS NOT NULL THEN v_t.updated_at::text END,'matriculaId',v_m.id,'existing',v_existing,'error',v_error));
 END LOOP;
 IF NOT p_apply OR v_bad>0 THEN RETURN jsonb_build_object('ok',true,'total',v_total,'processed',v_offset,'changed',coalesce(v_run.changed,0),'preserved',coalesce(v_run.preserved,0),'remaining',v_total-v_offset,'issues',v_bad,'rows',(SELECT coalesce(jsonb_agg(e),'[]'::jsonb) FROM (SELECT jsonb_build_object('line',e->'line','error',e->'error') AS e FROM jsonb_array_elements(v_plan) e WHERE e->>'error' IS NOT NULL LIMIT 100) limited)); END IF;
 -- Preflight all rows above. Execute the next bounded chunk with canonical guards.
 FOR v_row IN SELECT x.*,ord::int AS position FROM jsonb_array_elements(p_rows) WITH ORDINALITY AS j(item,ord) CROSS JOIN LATERAL jsonb_to_record(j.item) AS x(line int,nome text,processo text,bi text,nascimento date,turma text,curso text,classe int,turno text,letra text,percentagem numeric,vigencia date) WHERE ord>v_offset AND ord<=v_offset+100 ORDER BY ord LOOP
  v_student:=(v_plan->(v_row.position-1)->>'studentId')::uuid;
  PERFORM 1 FROM public.alunos WHERE id=v_student AND escola_id=v_request.escola_id AND deleted_at IS NULL FOR SHARE;
  IF NOT FOUND OR klasse_private.crm_intake_student(v_request.escola_id,v_row.nome,v_row.processo,v_row.bi,v_row.nascimento) IS DISTINCT FROM v_student OR internal.resolve_student_identity(v_request.escola_id,v_row.nome,v_row.nascimento,v_row.bi,NULL,v_student) IS DISTINCT FROM v_student THEN RAISE EXCEPTION 'student identity changed' USING ERRCODE='40001'; END IF;
  IF NOT pg_try_advisory_xact_lock(hashtextextended('financeiro:student:'||v_request.escola_id::text||':'||v_student::text,0)) THEN RAISE EXCEPTION 'financial operation in progress' USING ERRCODE='40001'; END IF;
  IF p_operation='matricula' THEN
   v_row.percentagem:=(v_plan->(v_row.position-1)->>'percentagem')::numeric;
   v_row.vigencia:=(v_plan->(v_row.position-1)->>'vigencia')::date;
   v_benefit_reason:=v_plan->(v_row.position-1)->>'justification';
   v_turma:=(v_plan->(v_row.position-1)->>'turmaId')::uuid;
   SELECT * INTO STRICT v_t FROM public.turmas WHERE id=v_turma AND escola_id=v_request.escola_id AND session_id=v_year.id FOR UPDATE;
   IF v_t.updated_at::text IS DISTINCT FROM (v_plan->(v_row.position-1)->>'turmaVersion') THEN RAISE EXCEPTION 'class changed; review again' USING ERRCODE='40001'; END IF;
   -- Re-read under the same student/year and financial locks used by canonical operations.
   PERFORM pg_advisory_xact_lock(hashtextextended(v_request.escola_id::text||':'||v_student::text||':'||v_year.ano::text,0));
   SELECT * INTO v_m FROM public.matriculas WHERE escola_id=v_request.escola_id AND aluno_id=v_student AND ano_letivo=v_year.ano FOR UPDATE;
   v_new_enrollment:=NOT FOUND;
   IF NOT v_new_enrollment AND NOT klasse_private.crm_intake_benefit_matches(v_m,v_row.percentagem,v_row.vigencia) THEN RAISE EXCEPTION 'existing benefit changed' USING ERRCODE='40001'; END IF;
   IF v_new_enrollment THEN
    v_price:=klasse_private.crm_intake_price(v_request.escola_id,v_year.ano,v_t.curso_id,v_t.classe_id);
    IF v_price IS NULL OR EXISTS(SELECT 1 FROM public.financeiro_politicas_desconto_familiar f WHERE f.escola_id=v_request.escola_id AND f.ano_letivo_id=v_year.id AND f.ativo) OR EXISTS(SELECT 1 FROM public.mensalidades mn WHERE mn.escola_id=v_request.escola_id AND mn.aluno_id=v_student AND mn.ano_letivo=v_year.ano::text) THEN RAISE EXCEPTION 'pricing or financial history requires review' USING ERRCODE='23514'; END IF;
   END IF;
   INSERT INTO klasse_private.crm_batch_capability(transaction_id,actor_id,escola_id,aluno_id,matricula_id,operation,billing_phase)
   VALUES(pg_current_xact_id(),auth.uid(),v_request.escola_id,v_student,NULL,'matricula',CASE WHEN v_new_enrollment THEN 'defer' ELSE NULL END);
   v_out:=public.matricula_criar_confirmar_por_turma_v1(v_request.escola_id,v_student,v_turma,v_year.id,v_t.classe_id,v_t.curso_id);
   IF NOT coalesce((v_out->>'ok')::boolean,false) THEN RAISE EXCEPTION 'canonical enrollment refused' USING ERRCODE='23514'; END IF;
   SELECT * INTO STRICT v_m FROM public.matriculas WHERE escola_id=v_request.escola_id AND aluno_id=v_student AND ano_letivo=v_year.ano AND turma_id=v_turma FOR UPDATE;
   IF v_new_enrollment THEN
    -- No titles may have been produced before the financial decision.
    IF EXISTS(SELECT 1 FROM public.mensalidades mn WHERE mn.escola_id=v_request.escola_id AND mn.aluno_id=v_student AND mn.ano_letivo=v_year.ano::text) THEN RAISE EXCEPTION 'premature tuition generation' USING ERRCODE='23514'; END IF;
    UPDATE klasse_private.crm_batch_capability SET operation='bolsa',matricula_id=v_m.id WHERE transaction_id=pg_current_xact_id();
    IF v_row.percentagem=100 THEN
     v_out:=public.klasse_definir_bolsa_integral(v_request.escola_id,v_student,v_m.id,true,'Bolsa informada pela escola',v_row.vigencia,v_row.vigencia<v_now,v_benefit_reason);
    ELSIF v_row.percentagem>0 THEN
     v_out:=public.klasse_definir_bolsa_parcial(v_request.escola_id,v_student,v_m.id,v_row.percentagem,'Bolsa informada pela escola',v_row.vigencia,v_row.vigencia<v_now,v_benefit_reason);
    ELSE v_out:='{"ok":true}'::jsonb; END IF;
    IF NOT coalesce((v_out->>'ok')::boolean,false) OR coalesce((v_out->>'pendentes_revisao_fiscal')::int,0)>0 OR coalesce((v_out->>'pendentes_revisao_pagamento')::int,0)>0 THEN RAISE EXCEPTION 'scholarship requires individual review (line %)',v_row.line USING ERRCODE='23514'; END IF;
    SELECT * INTO STRICT v_m FROM public.matriculas WHERE id=v_m.id FOR UPDATE;
    IF NOT klasse_private.crm_intake_benefit_matches(v_m,v_row.percentagem,v_row.vigencia) THEN RAISE EXCEPTION 'scholarship postcondition failed' USING ERRCODE='23514'; END IF;
    -- Same original generator, invoked only after the canonical scholarship RPC has finished.
    UPDATE klasse_private.crm_batch_capability SET billing_phase='generate' WHERE transaction_id=pg_current_xact_id();
    UPDATE public.matriculas SET updated_at=now() WHERE id=v_m.id;
    -- The generator marks the capability as consumed. Missing/disabled trigger aborts.
    IF NOT EXISTS(SELECT 1 FROM klasse_private.crm_batch_capability WHERE transaction_id=pg_current_xact_id() AND billing_phase='generated') THEN RAISE EXCEPTION 'tuition generation did not complete' USING ERRCODE='23514'; END IF;
    -- Verify all generated titles are at the approved price and correct benefit, never a fallback.
    IF EXISTS(SELECT 1 FROM public.mensalidades mn WHERE mn.escola_id=v_request.escola_id AND mn.aluno_id=v_student AND mn.matricula_id=v_m.id AND (
      mn.valor_original IS DISTINCT FROM v_price OR
      (v_row.percentagem=100 AND date_trunc('month',mn.data_vencimento)::date>=v_row.vigencia AND (mn.status::text<>'isento' OR coalesce(mn.valor_previsto,mn.valor,0)<>0)) OR
      (v_row.percentagem<100 AND date_trunc('month',mn.data_vencimento)::date>=coalesce(v_row.vigencia,'0001-01-01'::date) AND coalesce(mn.valor_previsto,mn.valor) IS DISTINCT FROM CASE WHEN v_row.percentagem=0 THEN v_price ELSE greatest(0.01,round(v_price*(1-v_row.percentagem/100),2)) END)
    )) THEN RAISE EXCEPTION 'tuition postcondition failed' USING ERRCODE='23514'; END IF;
    v_changed:=v_changed+1;
   ELSE v_preserved:=v_preserved+1; END IF;
   DELETE FROM klasse_private.crm_batch_capability WHERE transaction_id=pg_current_xact_id();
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

COMMIT;
