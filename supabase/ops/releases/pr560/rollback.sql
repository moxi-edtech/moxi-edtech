-- Recovery to production baseline; pause writes and revert application first.
-- Additive columns/checks retained. No school data deletion.
BEGIN;
SET LOCAL lock_timeout='5s'; SET LOCAL statement_timeout='90s';
LOCK TABLE public.turmas,public.curso_matriz IN SHARE ROW EXCLUSIVE MODE;
DO $guard$
BEGIN
 IF EXISTS(SELECT 1 FROM public.turmas WHERE opcoes_curriculares_turma <> '{}'::jsonb) OR EXISTS(SELECT 1 FROM public.curso_matriz WHERE grupo_opcao_turma IS NOT NULL) THEN RAISE EXCEPTION 'ROLLBACK_REQUIRES_FORWARD_FIX'; END IF;
END $guard$;
DROP TRIGGER trg_zz_guard_turma_cohort_choice_write_v1 ON public.turmas;
DROP TRIGGER trg_zy_guard_turma_editor_identity_v1 ON public.turmas;
DROP TRIGGER trg_guard_curricular_cohort_draft_edit ON public.curso_matriz;
DROP POLICY turmas_curricular_insert_v1 ON public.turmas;
DROP POLICY turmas_curricular_update_v1 ON public.turmas;
REVOKE INSERT (escola_id,curso_id,classe_id,ano_letivo,ano_letivo_id,session_id,nome,turma_codigo,turma_code,letra,turno,sala,capacidade_maxima,classe_num,is_classe_exame,status_validacao,opcoes_curriculares_turma,updated_at) ON public.turmas FROM authenticated;
REVOKE UPDATE (escola_id,curso_id,classe_id,ano_letivo,nome,turma_codigo,turma_code,letra,turno,sala,capacidade_maxima,classe_num,is_classe_exame,status_validacao,opcoes_curriculares_turma,updated_at) ON public.turmas FROM authenticated;
GRANT INSERT,UPDATE,TRUNCATE,TRIGGER ON public.turmas TO anon,authenticated;
CREATE OR REPLACE FUNCTION internal.assert_published_curriculum_materialized()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
DECLARE v_school uuid; v_course uuid; v_year uuid; v_class uuid;
BEGIN
 IF TG_OP='DELETE' THEN
   v_school:=OLD.escola_id; v_course:=OLD.curso_id; v_year:=OLD.ano_letivo_id; v_class:=OLD.classe_id;
 ELSE
   v_school:=NEW.escola_id; v_course:=NEW.curso_id; v_year:=NEW.ano_letivo_id; v_class:=NEW.classe_id;
 END IF;
 IF TG_OP='UPDATE' THEN
   IF (NEW.escola_id,NEW.curso_id,NEW.ano_letivo_id,NEW.classe_id) IS DISTINCT FROM
      (OLD.escola_id,OLD.curso_id,OLD.ano_letivo_id,OLD.classe_id)
      AND (OLD.status='published' OR NEW.status='published')
   THEN RAISE EXCEPTION 'CURRICULUM_PUBLISHED_IDENTITY_IMMUTABLE' USING ERRCODE='23514'; END IF;
   IF OLD.status<>'published' AND NEW.status<>'published' THEN RETURN NULL; END IF;
 ELSIF TG_OP='INSERT' AND NEW.status<>'published' THEN RETURN NULL;
 ELSIF TG_OP='DELETE' AND OLD.status<>'published' THEN RETURN NULL;
 END IF;
 -- Serialized with publication; a direct status mutation may already hold a
 -- curriculum row lock, so fail rather than wait on an inverted lock order.
 IF NOT pg_try_advisory_xact_lock(hashtextextended(v_school::text||':'||v_course::text||':'||v_year::text,0))
 THEN RAISE EXCEPTION 'ACADEMIC_CONTEXT_RETRY' USING ERRCODE='40001'; END IF;
 IF EXISTS (
   SELECT 1 FROM public.turmas t
   WHERE t.escola_id=v_school AND t.curso_id=v_course AND t.ano_letivo_id=v_year
     AND (v_class IS NULL OR t.classe_id=v_class)
     AND EXISTS(SELECT 1 FROM public.turma_disciplinas td WHERE td.escola_id=t.escola_id AND td.turma_id=t.id)
     AND NOT EXISTS(
       SELECT 1 FROM public.curso_curriculos cc WHERE cc.escola_id=t.escola_id AND cc.curso_id=t.curso_id
         AND cc.ano_letivo_id=t.ano_letivo_id AND cc.status='published' AND (cc.classe_id=t.classe_id OR cc.classe_id IS NULL)
     )
 ) OR EXISTS (
   SELECT 1 FROM public.turmas t
   JOIN public.curso_matriz cm ON cm.escola_id=t.escola_id AND cm.curso_id=t.curso_id AND cm.classe_id=t.classe_id AND cm.ativo
   JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=cm.escola_id
     AND cc.curso_id=t.curso_id AND cc.ano_letivo_id=t.ano_letivo_id AND cc.status='published'
     AND (cc.classe_id=t.classe_id OR cc.classe_id IS NULL)
   WHERE t.escola_id=v_school AND t.curso_id=v_course AND t.ano_letivo_id=v_year
     AND (v_class IS NULL OR t.classe_id=v_class)
     AND NOT EXISTS(SELECT 1 FROM public.turma_disciplinas td
       WHERE td.escola_id=t.escola_id AND td.turma_id=t.id AND td.curso_matriz_id=cm.id)
 ) THEN RAISE EXCEPTION 'CURRICULUM_PUBLICATION_NOT_MATERIALIZED' USING ERRCODE='23514'; END IF;
 RETURN NULL;
END $function$;
REVOKE ALL ON FUNCTION internal.assert_published_curriculum_materialized() FROM PUBLIC,anon,authenticated,service_role;


CREATE OR REPLACE FUNCTION internal.guard_curriculum_matrix_materialized()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
BEGIN
 IF EXISTS(SELECT 1 FROM public.curso_matriz cm JOIN public.curso_curriculos cc
   ON cc.id=cm.curso_curriculo_id AND cc.escola_id=cm.escola_id AND cc.status='published'
   JOIN public.turmas t ON t.escola_id=cm.escola_id AND t.curso_id=cm.curso_id AND t.classe_id=cm.classe_id
     AND t.ano_letivo_id=cc.ano_letivo_id
   WHERE cm.id=NEW.id AND cm.escola_id=NEW.escola_id AND cm.ativo
     AND NOT EXISTS(SELECT 1 FROM public.turma_disciplinas td WHERE td.escola_id=t.escola_id AND td.turma_id=t.id AND td.curso_matriz_id=cm.id))
 THEN RAISE EXCEPTION 'CURRICULUM_PUBLICATION_NOT_MATERIALIZED' USING ERRCODE='23514'; END IF;
 RETURN NULL;
END $function$;
REVOKE ALL ON FUNCTION internal.guard_curriculum_matrix_materialized() FROM PUBLIC,anon,authenticated,service_role;


CREATE OR REPLACE FUNCTION internal.matricula_curricular_eligible_v1(p_school uuid, p_enrollment uuid, p_offering uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
 IF NOT internal.matricula_curricular_enabled_v1() OR NOT EXISTS(
   SELECT 1 FROM internal.matricula_curricular_opcoes o WHERE o.matricula_id=p_enrollment
 ) THEN RETURN true; END IF;
 IF EXISTS(SELECT 1 FROM internal.matricula_curricular_opcoes o WHERE o.matricula_id=p_enrollment
   AND NOT EXISTS(SELECT 1 FROM public.matriculas m JOIN public.turma_disciplinas td
     ON td.escola_id=m.escola_id AND td.turma_id=m.turma_id
     JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=td.escola_id
     WHERE m.id=p_enrollment AND m.escola_id=p_school AND o.escola_id=m.escola_id
       AND o.turma_id=m.turma_id AND o.session_id=m.session_id AND o.turma_disciplina_id=td.id
       AND o.curso_matriz_id=cm.id AND cm.obrigatoria=false))
 OR EXISTS(SELECT 1 FROM internal.matricula_curricular_offers_v1(p_school,p_enrollment) f
   WHERE NOT f.obrigatoria AND NOT EXISTS(SELECT 1 FROM internal.matricula_curricular_opcoes o
     WHERE o.matricula_id=p_enrollment AND o.turma_disciplina_id=f.offering_id))
 THEN RAISE EXCEPTION 'CURRICULAR_SELECTION_CONTEXT_CHANGED' USING ERRCODE='40001'; END IF;
 RETURN EXISTS(SELECT 1 FROM internal.matricula_curricular_offers_v1(p_school,p_enrollment) f
   WHERE f.offering_id=p_offering AND f.selected);
END $function$;
REVOKE ALL ON FUNCTION internal.matricula_curricular_eligible_v1(uuid, uuid, uuid) FROM PUBLIC,anon,authenticated,service_role;


CREATE OR REPLACE FUNCTION internal.matricula_curricular_move_guard_v1()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE old_t public.turmas%ROWTYPE; new_t public.turmas%ROWTYPE; rev uuid; expected int; matched int; old_choices jsonb; new_choices jsonb;
BEGIN
 IF NOT internal.matricula_curricular_enabled_v1() OR
 (NEW.turma_id,NEW.escola_id,NEW.session_id) IS NOT DISTINCT FROM (OLD.turma_id,OLD.escola_id,OLD.session_id)
 OR NOT EXISTS(SELECT 1 FROM internal.matricula_curricular_opcoes o WHERE o.matricula_id=OLD.id)
 THEN RETURN NEW; END IF;
 IF NOT internal.student_private_access_v1(OLD.escola_id) OR NEW.escola_id IS DISTINCT FROM OLD.escola_id
 OR NEW.session_id IS DISTINCT FROM OLD.session_id THEN
 RAISE EXCEPTION 'CURRICULAR_TRANSFER_REQUIRES_RECONCILIATION' USING ERRCODE='23514'; END IF;
 -- Canonical transfer locks both classes before enrollment. Direct DML cannot
 -- wait in reverse order; NOWAIT rejects the competing transaction.
 PERFORM 1 FROM public.turmas WHERE escola_id=OLD.escola_id AND id IN(OLD.turma_id,NEW.turma_id) ORDER BY id FOR UPDATE NOWAIT;
 SELECT * INTO old_t FROM public.turmas WHERE id=OLD.turma_id AND escola_id=OLD.escola_id;
 SELECT * INTO new_t FROM public.turmas WHERE id=NEW.turma_id AND escola_id=OLD.escola_id;
 IF old_t.id IS NULL OR new_t.id IS NULL OR old_t.classe_id IS DISTINCT FROM new_t.classe_id OR old_t.curso_id IS DISTINCT FROM new_t.curso_id
 OR new_t.session_id IS DISTINCT FROM OLD.session_id OR new_t.ano_letivo_id IS DISTINCT FROM OLD.session_id
 OR new_t.status_validacao IS DISTINCT FROM 'ativo' OR new_t.status_fecho IS DISTINCT FROM 'ABERTO'
 THEN RAISE EXCEPTION 'CURRICULAR_TRANSFER_REQUIRES_RECONCILIATION' USING ERRCODE='23514'; END IF;
 IF EXISTS(SELECT 1 FROM public.pauta_conclusoes p JOIN public.turma_disciplinas td ON td.id=p.turma_disciplina_id AND td.escola_id=p.escola_id
 JOIN public.periodos_letivos pl ON pl.id=p.periodo_letivo_id AND pl.escola_id=p.escola_id
 WHERE p.escola_id=OLD.escola_id AND td.turma_id IN(OLD.turma_id,NEW.turma_id) AND pl.ano_letivo_id=OLD.session_id)
 OR EXISTS(SELECT 1 FROM public.pautas_oficiais p JOIN public.periodos_letivos pl ON pl.id=p.periodo_letivo_id AND pl.escola_id=p.escola_id
 WHERE p.escola_id=OLD.escola_id AND p.turma_id IN(OLD.turma_id,NEW.turma_id) AND pl.ano_letivo_id=OLD.session_id AND p.status IN ('PROCESSING','SUCCESS'))
 THEN RAISE EXCEPTION 'CURRICULAR_PUBLICATION_EXISTS' USING ERRCODE='23514'; END IF;
 -- Fail closed on any old selection drift.
 PERFORM internal.matricula_curricular_eligible_v1(OLD.escola_id,OLD.id,o.turma_disciplina_id)
 FROM internal.matricula_curricular_opcoes o WHERE o.matricula_id=OLD.id;
 SELECT count(*),jsonb_agg(jsonb_build_object('offering_id',o.turma_disciplina_id,'selected',o.selected,'revision',o.revision))
 INTO expected,old_choices FROM internal.matricula_curricular_opcoes o WHERE o.matricula_id=OLD.id;
 PERFORM 1 FROM public.turma_disciplinas td JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=td.escola_id
 JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=cm.escola_id
 WHERE td.escola_id=OLD.escola_id AND td.turma_id=NEW.turma_id ORDER BY td.id FOR SHARE OF td,cm,cc;
 SELECT count(*) INTO matched FROM public.turma_disciplinas td
 JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=td.escola_id
 JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=cm.escola_id
 JOIN internal.matricula_curricular_opcoes o ON o.matricula_id=OLD.id AND o.curso_matriz_id=cm.id
 WHERE td.escola_id=OLD.escola_id AND td.turma_id=NEW.turma_id AND cm.obrigatoria=false AND cm.ativo
 AND cc.status='published' AND cc.ano_letivo_id=OLD.session_id AND cm.classe_id=new_t.classe_id AND cm.curso_id=new_t.curso_id;
 IF matched<>expected OR expected<>(SELECT count(*) FROM public.turma_disciplinas td JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=td.escola_id WHERE td.escola_id=OLD.escola_id AND td.turma_id=NEW.turma_id AND cm.obrigatoria=false)
 OR EXISTS(SELECT 1 FROM internal.matricula_curricular_opcoes o WHERE o.matricula_id=OLD.id AND 1<>(SELECT count(*) FROM public.turma_disciplinas td WHERE td.escola_id=OLD.escola_id AND td.turma_id=NEW.turma_id AND td.curso_matriz_id=o.curso_matriz_id))
 THEN RAISE EXCEPTION 'CURRICULAR_TRANSFER_REQUIRES_RECONCILIATION' USING ERRCODE='23514'; END IF;
 rev:=gen_random_uuid();
 UPDATE internal.matricula_curricular_opcoes o SET turma_disciplina_id=td.id,turma_id=NEW.turma_id,revision=rev
 FROM public.turma_disciplinas td WHERE o.matricula_id=OLD.id AND td.escola_id=OLD.escola_id AND td.turma_id=NEW.turma_id AND td.curso_matriz_id=o.curso_matriz_id;
 SELECT jsonb_agg(jsonb_build_object('offering_id',o.turma_disciplina_id,'selected',o.selected,'revision',o.revision)) INTO new_choices
 FROM internal.matricula_curricular_opcoes o WHERE o.matricula_id=OLD.id;
 INSERT INTO public.audit_logs(escola_id,user_id,actor_id,portal,acao,tabela,registro_id,action,entity,entity_id,before,after)
 VALUES(OLD.escola_id,auth.uid(),auth.uid(),'secretaria','MATRICULA_CURRICULAR_TRANSFER','matriculas',OLD.id::text,'MATRICULA_CURRICULAR_TRANSFER','matriculas',OLD.id::text,old_choices,new_choices);
 RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION internal.matricula_curricular_move_guard_v1() FROM PUBLIC,anon,authenticated,service_role;


CREATE OR REPLACE FUNCTION internal.matricula_curricular_offers_v1(p_school uuid, p_enrollment uuid)
 RETURNS TABLE(offering_id uuid, disciplina_id uuid, matrix_id uuid, obrigatoria boolean, selected boolean)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
 SELECT td.id,cm.disciplina_id,cm.id,cm.obrigatoria IS DISTINCT FROM false,
   CASE WHEN cm.obrigatoria IS DISTINCT FROM false OR NOT internal.matricula_curricular_enabled_v1() THEN true
        WHEN NOT EXISTS(SELECT 1 FROM internal.matricula_curricular_opcoes x WHERE x.matricula_id=m.id) THEN true
        ELSE coalesce(o.selected,false) END
 FROM public.matriculas m
 JOIN public.turma_disciplinas td ON td.escola_id=m.escola_id AND td.turma_id=m.turma_id
 JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=td.escola_id
 LEFT JOIN internal.matricula_curricular_opcoes o ON o.matricula_id=m.id AND o.turma_disciplina_id=td.id
 AND o.escola_id=m.escola_id AND o.turma_id=m.turma_id AND o.session_id=m.session_id AND o.curso_matriz_id=cm.id
 WHERE m.id=p_enrollment AND m.escola_id=p_school
$function$;
REVOKE ALL ON FUNCTION internal.matricula_curricular_offers_v1(uuid, uuid) FROM PUBLIC,anon,authenticated,service_role;


CREATE OR REPLACE FUNCTION klasse_private.backfill_student_structure(p_import_id uuid, p_escola_id uuid, p_revision uuid, p_apply boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE m public.import_migrations%ROWTYPE; r record; c_id uuid; y_id uuid; cl_id uuid; curriculum_id uuid;
 n int; t_count int; created_turmas int:=0; invalid_count int; courses jsonb:='[]'; turmas jsonb:='[]'; blocked jsonb:='[]'; missing_courses text[]:='{}'; reason text;
BEGIN
 m:=klasse_private.lock_student_import(p_import_id,p_escola_id,p_revision,true);
 IF p_apply IS NULL THEN RAISE EXCEPTION 'INVALID_INPUT' USING ERRCODE='22023'; END IF;
 -- Only structural identifiers are returned; no student PII or 1000-row cap.
 SELECT count(*) INTO invalid_count FROM public.staging_alunos s
 WHERE s.import_id=p_import_id AND s.escola_id=p_escola_id AND
 (s.turma_codigo IS NULL OR s.turma_codigo !~ '^[A-Z0-9]{2,8}-(1[0-3]|[1-9])-(M|T|N)-[A-Z0-9]{1,3}$' OR s.ano_letivo IS NULL);
 FOR r IN SELECT DISTINCT s.ano_letivo AS ano,s.turma_codigo AS code,split_part(s.turma_codigo,'-',1) AS course
 FROM public.staging_alunos s WHERE s.import_id=p_import_id AND s.escola_id=p_escola_id
 AND s.turma_codigo ~ '^[A-Z0-9]{2,8}-(1[0-3]|[1-9])-(M|T|N)-[A-Z0-9]{1,3}$' AND s.ano_letivo IS NOT NULL ORDER BY 1,2
 LOOP
  reason:=NULL; c_id:=NULL; cl_id:=NULL; curriculum_id:=NULL;
  SELECT count(*),(array_agg(a.id))[1] INTO n,y_id FROM public.anos_letivos a WHERE a.escola_id=p_escola_id AND a.ano=r.ano;
  IF n<>1 THEN RAISE EXCEPTION 'ACADEMIC_YEAR_AMBIGUOUS' USING ERRCODE='23514'; END IF;
  SELECT count(*),(array_agg(c.id))[1] INTO n,c_id FROM public.cursos c WHERE c.escola_id=p_escola_id AND (c.course_code=r.course OR c.codigo=r.course);
  IF n>1 THEN RAISE EXCEPTION 'COURSE_AMBIGUOUS' USING ERRCODE='23514'; END IF;
  IF n=0 THEN
   IF NOT r.course=ANY(missing_courses) THEN
    courses:=courses||jsonb_build_array(jsonb_build_object('codigo',r.course,'nome','Curso por configurar: '||r.course));
    missing_courses:=array_append(missing_courses,r.course);
   END IF;
   reason:='COURSE_NOT_CONFIGURED';
  ELSIF NOT EXISTS(SELECT 1 FROM public.cursos c WHERE c.id=c_id AND c.status_aprovacao='aprovado') THEN
   reason:='COURSE_NOT_APPROVED';
  ELSE
   SELECT count(*),(array_agg(c.id))[1] INTO n,cl_id FROM public.classes c WHERE c.escola_id=p_escola_id AND c.curso_id=c_id AND c.numero=split_part(r.code,'-',2)::int;
   IF n<>1 THEN reason:='CLASS_NOT_CONFIGURED';
   ELSE
    SELECT cc.id INTO curriculum_id FROM public.curso_curriculos cc WHERE cc.escola_id=p_escola_id AND cc.curso_id=c_id AND cc.ano_letivo_id=y_id AND cc.status='published'
    AND (cc.classe_id IS NULL OR cc.classe_id=cl_id) ORDER BY cc.created_at DESC LIMIT 1;
    IF curriculum_id IS NULL OR NOT EXISTS(SELECT 1 FROM public.curso_matriz cm WHERE cm.escola_id=p_escola_id AND cm.curso_curriculo_id=curriculum_id AND cm.classe_id=cl_id)
    THEN reason:='CURRICULUM_NOT_PUBLISHED'; END IF;
   END IF;
  END IF;
  SELECT count(*) INTO t_count FROM public.turmas t WHERE t.escola_id=p_escola_id AND t.ano_letivo=r.ano AND (t.turma_codigo=r.code OR t.turma_code=r.code);
  IF t_count>1 THEN RAISE EXCEPTION 'TURMA_CONFLICT' USING ERRCODE='23514'; END IF;
  IF t_count=1 AND NOT EXISTS(SELECT 1 FROM public.turmas t WHERE t.escola_id=p_escola_id AND t.ano_letivo=r.ano AND t.turma_codigo=r.code
   AND t.curso_id=c_id AND t.classe_id=cl_id AND t.ano_letivo_id=y_id AND t.session_id=y_id AND t.classe_num=split_part(r.code,'-',2)::int AND t.turno=split_part(r.code,'-',3) AND t.letra=split_part(r.code,'-',4))
  THEN reason:='TURMA_CONTEXT_REVIEW_REQUIRED'; END IF;
  IF reason IS NOT NULL THEN
   blocked:=blocked||jsonb_build_array(jsonb_build_object('turma_codigo',r.code,'ano_letivo',r.ano,'reason',reason));
   CONTINUE;
  END IF;
  IF t_count=0 THEN
   turmas:=turmas||jsonb_build_array(jsonb_build_object('nome',r.code,'turma_codigo',r.code,'ano_letivo',r.ano));
   IF p_apply THEN
    INSERT INTO public.turmas(escola_id,nome,ano_letivo,ano_letivo_id,session_id,turno,curso_id,classe_id,turma_codigo,turma_code,classe_num,letra,status_validacao,import_id,capacidade_maxima)
    VALUES(p_escola_id,r.code,r.ano,y_id,y_id,split_part(r.code,'-',3),c_id,cl_id,r.code,r.code,split_part(r.code,'-',2)::int,split_part(r.code,'-',4),'rascunho',p_import_id,70)
    ON CONFLICT DO NOTHING;
    IF FOUND THEN created_turmas:=created_turmas+1;
    ELSE
     IF NOT EXISTS(SELECT 1 FROM public.turmas t WHERE t.escola_id=p_escola_id AND t.ano_letivo=r.ano AND t.turma_codigo=r.code AND t.curso_id=c_id AND t.classe_id=cl_id AND t.ano_letivo_id=y_id AND t.session_id=y_id)
     THEN RAISE EXCEPTION 'TURMA_CONFLICT' USING ERRCODE='40001'; END IF;
    END IF;
   END IF;
  END IF;
 END LOOP;
 RETURN jsonb_build_object('ok',true,'preview',jsonb_build_object('cursos',courses,'turmas',turmas,'blocked',blocked,'ignored_count',invalid_count),
 'created',jsonb_build_object('cursos',0,'turmas',created_turmas,'ignored_rows',invalid_count));
END; $function$;
REVOKE ALL ON FUNCTION klasse_private.backfill_student_structure(uuid, uuid, uuid, boolean) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION klasse_private.backfill_student_structure(uuid, uuid, uuid, boolean) TO authenticated;

CREATE OR REPLACE FUNCTION klasse_private.execute_student_staging(p_import_id uuid, p_escola_id uuid, p_expected_revision uuid, p_modo text, p_data_inicio_financeiro date)
 RETURNS TABLE(ok boolean, imported integer, turmas_created integer, matriculas_pendentes integer, errors integer)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE m public.import_migrations%ROWTYPE; r record; v_plan text; v_max integer;
BEGIN
 IF auth.uid() IS NULL OR NOT coalesce(public.user_has_role_in_school(p_escola_id,ARRAY['secretaria','secretaria_financeiro','admin_financeiro','admin','admin_escola','staff_admin']::text[]),false)
 THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE='42501'; END IF;
 SELECT * INTO m FROM public.import_migrations WHERE id=p_import_id AND escola_id=p_escola_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE='42501'; END IF;
 IF m.crm_source_upload_id IS NOT NULL OR m.status IS DISTINCT FROM 'validado' OR m.processed_at IS NOT NULL OR m.staging_revision IS NULL OR m.staging_revision IS DISTINCT FROM p_expected_revision
 OR p_modo IS NULL OR p_modo NOT IN ('migracao','onboarding')
 THEN RAISE EXCEPTION 'STAGING_CONFLICT' USING ERRCODE='40001'; END IF;
 IF m.total_rows IS NULL OR m.total_rows<1 OR m.total_rows<>(SELECT count(*) FROM public.staging_alunos WHERE import_id=p_import_id AND escola_id=p_escola_id)
 THEN RAISE EXCEPTION 'STAGING_CONFLICT' USING ERRCODE='40001'; END IF;
 -- The HTTP preflight is not a security boundary; serialize plan verification
 -- with the existing canonical identity writers (same lock order as v4).
 PERFORM internal.archived_identity_fence(p_escola_id);
 SELECT plano_atual::text INTO v_plan FROM public.escolas WHERE id=p_escola_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE='42501'; END IF;
 SELECT max_alunos INTO v_max FROM public.app_plan_limits WHERE plan::text=v_plan;
 IF NOT FOUND THEN RAISE EXCEPTION 'PLAN_NOT_CONFIRMED' USING ERRCODE='23514'; END IF;
 IF v_max IS NOT NULL AND (SELECT count(*) FROM public.alunos WHERE escola_id=p_escola_id AND deleted_at IS NULL)+m.total_rows>v_max
 THEN RAISE EXCEPTION 'PLAN_LIMIT' USING ERRCODE='23514'; END IF;
 IF p_modo='migracao' AND EXISTS(
 SELECT 1 FROM public.staging_alunos sa WHERE sa.import_id=p_import_id AND sa.escola_id=p_escola_id AND NOT EXISTS(
 SELECT 1 FROM public.turmas t JOIN public.cursos c ON c.id=t.curso_id AND c.escola_id=t.escola_id
 JOIN public.classes cl ON cl.id=t.classe_id AND cl.escola_id=t.escola_id AND cl.curso_id=c.id
 JOIN public.anos_letivos y ON y.id=t.session_id AND y.escola_id=t.escola_id AND y.ano=t.ano_letivo
 WHERE t.escola_id=p_escola_id AND t.ano_letivo=sa.ano_letivo AND t.turma_codigo=sa.turma_codigo AND t.ano_letivo_id=y.id
 AND c.status_aprovacao='aprovado' AND c.course_code=sa.curso_codigo AND cl.numero=sa.classe_numero AND t.turno=sa.turno_codigo AND t.letra=sa.turma_letra
 AND EXISTS(SELECT 1 FROM public.curso_curriculos cc JOIN public.curso_matriz cm ON cm.curso_curriculo_id=cc.id AND cm.escola_id=cc.escola_id AND cm.classe_id=cl.id
 WHERE cc.escola_id=p_escola_id AND cc.curso_id=c.id AND cc.ano_letivo_id=y.id AND cc.status='published' AND (cc.classe_id IS NULL OR cc.classe_id=cl.id))
 )) THEN RAISE EXCEPTION 'ACADEMIC_STRUCTURE_REVIEW_REQUIRED' USING ERRCODE='23514'; END IF;
 SELECT * INTO STRICT r FROM public.importar_alunos_v4(p_import_id,p_escola_id,p_modo,p_data_inicio_financeiro);
 UPDATE public.import_migrations SET status=CASE WHEN r.ok AND r.errors=0 THEN 'imported' ELSE 'error' END,
 imported_rows=r.imported,error_rows=r.errors,processed_at=now() WHERE id=p_import_id AND escola_id=p_escola_id;
 RETURN QUERY SELECT r.ok,r.imported,r.turmas_created,r.matriculas_pendentes,r.errors;
END; $function$;
REVOKE ALL ON FUNCTION klasse_private.execute_student_staging(uuid, uuid, uuid, text, date) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION klasse_private.execute_student_staging(uuid, uuid, uuid, text, date) TO authenticated;

CREATE OR REPLACE FUNCTION klasse_private.matricula_curricular_set_v1(p_escola_id uuid, p_matricula_id uuid, p_revision uuid, p_selected uuid[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE m public.matriculas%ROWTYPE; t public.turmas%ROWTYPE; rev uuid; old_rev uuid; n int;
 opt uuid[]; before_ids uuid[];
BEGIN
 IF NOT internal.student_private_access_v1(p_escola_id) THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE='42501'; END IF;
 IF NOT internal.matricula_curricular_enabled_v1() THEN RAISE EXCEPTION 'CURRICULAR_SELECTION_NOT_ENABLED' USING ERRCODE='55000'; END IF;
 IF p_selected IS NULL OR cardinality(p_selected)>100 OR array_position(p_selected,NULL) IS NOT NULL OR
    cardinality(p_selected)<>(SELECT count(DISTINCT x) FROM unnest(p_selected) x)
 THEN RAISE EXCEPTION 'INVALID_SELECTION' USING ERRCODE='22023'; END IF;
 SELECT * INTO m FROM public.matriculas WHERE id=p_matricula_id AND escola_id=p_escola_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'ENROLLMENT_NOT_EDITABLE' USING ERRCODE='23514'; END IF;
 SELECT * INTO t FROM public.turmas WHERE id=m.turma_id AND escola_id=m.escola_id FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'CURRICULAR_CONTEXT_NOT_EDITABLE' USING ERRCODE='23514'; END IF;
 SELECT * INTO m FROM public.matriculas WHERE id=p_matricula_id AND escola_id=p_escola_id AND turma_id=t.id FOR UPDATE;
 IF NOT FOUND OR NOT coalesce(m.ativo,false) OR coalesce(m.status,'') NOT IN ('ativo','ativa','matriculado','active') OR m.session_id IS NULL
 THEN RAISE EXCEPTION 'ENROLLMENT_NOT_EDITABLE' USING ERRCODE='23514'; END IF;
 IF t.session_id IS DISTINCT FROM m.session_id OR t.ano_letivo_id IS DISTINCT FROM m.session_id
 OR t.status_validacao IS DISTINCT FROM 'ativo' OR lower(coalesce(t.status_fecho,'')) NOT IN ('aberto','open')
 OR NOT EXISTS(SELECT 1 FROM public.anos_letivos y WHERE y.id=m.session_id AND y.escola_id=m.escola_id AND y.ativo)
 THEN RAISE EXCEPTION 'CURRICULAR_CONTEXT_NOT_EDITABLE' USING ERRCODE='23514'; END IF;
 SELECT count(DISTINCT o.revision),(array_agg(o.revision))[1],coalesce(array_agg(o.turma_disciplina_id ORDER BY o.turma_disciplina_id) FILTER(WHERE o.selected),'{}')
 INTO n,old_rev,before_ids FROM internal.matricula_curricular_opcoes o WHERE o.matricula_id=m.id;
 IF n>1 OR old_rev IS DISTINCT FROM p_revision THEN RAISE EXCEPTION 'CURRICULAR_SELECTION_CONFLICT' USING ERRCODE='40001'; END IF;
 -- Lock exact existing offerings/matrix/curriculum before validating choices.
 PERFORM 1 FROM public.turma_disciplinas td JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=td.escola_id
 JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=cm.escola_id
 WHERE td.escola_id=m.escola_id AND td.turma_id=m.turma_id ORDER BY td.id FOR SHARE OF td,cm,cc;
 SELECT coalesce(array_agg(td.id ORDER BY td.id),'{}') INTO opt FROM public.turma_disciplinas td
 JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=td.escola_id
 JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=cm.escola_id
 WHERE td.escola_id=m.escola_id AND td.turma_id=m.turma_id AND cm.obrigatoria=false AND cm.ativo
 AND cm.classe_id=t.classe_id AND cm.curso_id=t.curso_id AND cc.ano_letivo_id=m.session_id AND cc.status='published';
 IF cardinality(opt)=0 OR NOT p_selected<@opt OR EXISTS(
   SELECT 1 FROM internal.matricula_curricular_offers_v1(m.escola_id,m.id) f
   WHERE NOT f.obrigatoria AND NOT f.offering_id=ANY(opt)
 ) THEN RAISE EXCEPTION 'INVALID_CURRICULAR_OFFER' USING ERRCODE='23514'; END IF;
 IF old_rev IS NOT NULL AND before_ids @> p_selected AND before_ids <@ p_selected
 AND (SELECT count(*) FROM internal.matricula_curricular_opcoes o WHERE o.matricula_id=m.id)=cardinality(opt)
 THEN RETURN klasse_private.matricula_curricular_get_v1(p_escola_id,p_matricula_id); END IF;
 -- Conservative: evidence anywhere in the enrollment or official publication
 -- in its class/period prevents a changed selection. Publication concurrency
 -- and all writers must be homologated before the gate is enabled.
 IF EXISTS(SELECT 1 FROM public.notas x WHERE x.matricula_id=m.id)
 OR EXISTS(SELECT 1 FROM public.lancamentos x WHERE x.matricula_id=m.id)
 OR EXISTS(SELECT 1 FROM public.notas_avaliacoes x WHERE x.matricula_id=m.id)
 OR EXISTS(SELECT 1 FROM public.frequencias x WHERE x.matricula_id=m.id)
 OR EXISTS(SELECT 1 FROM public.frequencia_status_periodo x WHERE x.matricula_id=m.id)
 OR EXISTS(SELECT 1 FROM public.exame_resultados x WHERE x.matricula_id=m.id)
 OR EXISTS(SELECT 1 FROM public.historico_anos x WHERE x.matricula_id=m.id)
 OR EXISTS(SELECT 1 FROM public.dependencias_academicas_transicao x WHERE x.matricula_destino_id=m.id OR x.matricula_origem_id=m.id)
 OR EXISTS(SELECT 1 FROM public.pauta_conclusoes x JOIN public.turma_disciplinas td ON td.id=x.turma_disciplina_id AND td.escola_id=x.escola_id
 JOIN public.periodos_letivos pl ON pl.id=x.periodo_letivo_id AND pl.escola_id=x.escola_id
 WHERE x.escola_id=m.escola_id AND td.turma_id=m.turma_id AND pl.ano_letivo_id=m.session_id)
 OR EXISTS(SELECT 1 FROM public.pautas_oficiais x JOIN public.periodos_letivos pl ON pl.id=x.periodo_letivo_id AND pl.escola_id=x.escola_id
 WHERE x.escola_id=m.escola_id AND x.turma_id=m.turma_id AND pl.ano_letivo_id=m.session_id AND x.status IN ('PROCESSING','SUCCESS'))
 THEN RAISE EXCEPTION 'CURRICULAR_EVIDENCE_EXISTS' USING ERRCODE='23514'; END IF;
 rev:=gen_random_uuid();
 DELETE FROM internal.matricula_curricular_opcoes WHERE matricula_id=m.id;
 INSERT INTO internal.matricula_curricular_opcoes(matricula_id,turma_disciplina_id,escola_id,turma_id,session_id,curso_matriz_id,revision,selected)
 SELECT m.id,td.id,m.escola_id,m.turma_id,m.session_id,td.curso_matriz_id,rev,td.id=ANY(p_selected)
 FROM public.turma_disciplinas td WHERE td.id=ANY(opt);
 INSERT INTO public.audit_logs(escola_id,user_id,actor_id,portal,acao,tabela,registro_id,action,entity,entity_id,before,after)
 VALUES(m.escola_id,auth.uid(),auth.uid(),'secretaria','MATRICULA_CURRICULAR_SELECTION','matriculas',m.id::text,
 'MATRICULA_CURRICULAR_SELECTION','matriculas',m.id::text,jsonb_build_object('revision',old_rev,'selected',before_ids),jsonb_build_object('revision',rev,'selected',p_selected));
 RETURN klasse_private.matricula_curricular_get_v1(p_escola_id,p_matricula_id);
END $function$;
REVOKE ALL ON FUNCTION klasse_private.matricula_curricular_set_v1(uuid, uuid, uuid, uuid[]) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION klasse_private.matricula_curricular_set_v1(uuid, uuid, uuid, uuid[]) TO authenticated;

CREATE OR REPLACE FUNCTION public.admissao_finalizar_matricula(p_escola_id uuid, p_candidatura_id uuid, p_turma_id uuid, p_pagamento jsonb DEFAULT '{}'::jsonb, p_idempotency_key text DEFAULT NULL::text, p_observacao text DEFAULT NULL::text, p_override_capacidade boolean DEFAULT false, p_override_motivo text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_tenant uuid := public.current_tenant_escola_id();
  v_cand public.candidaturas%ROWTYPE;
  v_turma record;
  v_active_ano integer;
  v_admission_ano integer;
  v_preco_id uuid;
  v_origem_preco text;
  v_valor_matricula numeric(12,2);
  v_valor_mensalidade numeric(12,2);
  v_dia_vencimento integer;
  v_payment jsonb := coalesce(p_pagamento, '{}'::jsonb);
  v_payment_base jsonb := '{}'::jsonb;
  v_payment_metadata jsonb := '{}'::jsonb;
  v_dados jsonb := '{}'::jsonb;
  v_amount numeric(12,2);
  v_amount_raw text;
  v_metodo text;
  v_referencia text;
  v_comprovativo_url text;
  v_is_parcial boolean := false;
  v_status text;
  v_matricula_id uuid;
  v_aluno_id uuid;
  v_numero_matricula text;
  v_idempotency_key text := nullif(trim(coalesce(p_idempotency_key, '')), '');
  v_existing jsonb;
  v_result jsonb;
  v_matriculados_ativos integer := 0;
  v_override_motivo text := nullif(trim(coalesce(p_override_motivo, '')), '');
  v_override_autorizado boolean := false;
  v_capacidade_excedida boolean := false;
  v_capacity_metadata jsonb := '{}'::jsonb;
BEGIN
  IF p_escola_id IS NULL OR p_escola_id <> v_tenant THEN
    RAISE EXCEPTION 'Acesso negado: escola inválida.';
  END IF;

  IF p_candidatura_id IS NULL THEN
    RAISE EXCEPTION 'Candidatura obrigatória.';
  END IF;

  IF p_turma_id IS NULL THEN
    RAISE EXCEPTION 'Selecione a turma antes de finalizar a matrícula.';
  END IF;

  IF NOT public.user_has_role_in_school(
    p_escola_id,
    array['secretaria','admin','admin_escola','staff_admin','financeiro','diretor']
  ) THEN
    RAISE EXCEPTION 'Acesso negado: permissões insuficientes.';
  END IF;

  IF v_idempotency_key IS NOT NULL THEN
    SELECT ik.result
    INTO v_existing
    FROM public.idempotency_keys ik
    WHERE ik.escola_id = p_escola_id
      AND ik.scope = 'admissao_finalizar_matricula'
      AND ik.key = v_idempotency_key;

    IF v_existing IS NOT NULL THEN
      RETURN v_existing;
    END IF;
  END IF;

  SELECT *
  INTO v_cand
  FROM public.candidaturas c
  WHERE c.id = p_candidatura_id
    AND c.escola_id = v_tenant
  FOR UPDATE;

  IF v_cand.id IS NULL THEN
    RAISE EXCEPTION 'Candidatura não encontrada ou acesso negado.';
  END IF;

  v_status := lower(coalesce(v_cand.status, ''));

  IF v_status IN ('matriculado', 'convertida', 'convertido') THEN
    IF v_cand.matricula_id IS NULL THEN
      RAISE EXCEPTION 'Candidatura já convertida, mas sem matrícula vinculada.';
    END IF;

    SELECT m.numero_matricula::text
    INTO v_numero_matricula
    FROM public.matriculas m
    WHERE m.id = v_cand.matricula_id
      AND m.escola_id = p_escola_id;

    v_result := jsonb_build_object(
      'ok', true,
      'already_processed', true,
      'candidatura_id', p_candidatura_id,
      'matricula_id', v_cand.matricula_id,
      'numero_matricula', v_numero_matricula,
      'status', 'matriculado'
    );

    IF v_idempotency_key IS NOT NULL THEN
      INSERT INTO public.idempotency_keys(escola_id, scope, key, result)
      VALUES (p_escola_id, 'admissao_finalizar_matricula', v_idempotency_key, v_result)
      ON CONFLICT (escola_id, scope, key) DO UPDATE
      SET result = EXCLUDED.result;
    END IF;

    RETURN v_result;
  END IF;

  IF v_status NOT IN (
    'rascunho',
    'submetida',
    'em_analise',
    'pendente',
    'lista_espera',
    'aprovada',
    'aguardando_pagamento',
    'aguardando_compensacao'
  ) THEN
    RAISE EXCEPTION 'Transição inválida: status atual = %', coalesce(v_cand.status, 'NULL');
  END IF;

  SELECT
    t.id,
    t.escola_id,
    t.curso_id,
    t.classe_id,
    t.ano_letivo,
    t.turno,
    t.capacidade_maxima
  INTO v_turma
  FROM public.turmas t
  WHERE t.id = p_turma_id
    AND t.escola_id = p_escola_id
  FOR UPDATE;

  IF v_turma.id IS NULL THEN
    RAISE EXCEPTION 'Turma não pertence à escola.';
  END IF;

  IF v_turma.curso_id IS NULL OR v_turma.ano_letivo IS NULL THEN
    RAISE EXCEPTION 'Turma incompleta: curso ou ano letivo não configurado.';
  END IF;

  SELECT count(*)::integer
  INTO v_matriculados_ativos
  FROM public.matriculas m
  WHERE m.escola_id = p_escola_id
    AND m.turma_id = p_turma_id
    AND lower(coalesce(m.status, '')) IN ('ativa', 'ativo', 'active');

  v_capacidade_excedida :=
    v_turma.capacidade_maxima IS NOT NULL
    AND v_matriculados_ativos + 1 > v_turma.capacidade_maxima;

  IF p_override_capacidade THEN
    v_override_autorizado :=
      public.check_super_admin_role()
      OR public.user_has_role_in_school(
        p_escola_id,
        array['admin','admin_escola','diretor','staff_admin']
      );

    IF NOT v_override_autorizado THEN
      RAISE EXCEPTION 'Override de capacidade não autorizado para este usuário.';
    END IF;

    IF v_override_motivo IS NULL OR length(v_override_motivo) < 10 THEN
      RAISE EXCEPTION 'Motivo obrigatório para override de capacidade.';
    END IF;
  END IF;

  IF v_capacidade_excedida AND NOT p_override_capacidade THEN
    RAISE EXCEPTION 'TURMA_LOTADA_CAPACIDADE: Turma lotada. Use override com motivo obrigatório para efetivar matrícula acima da capacidade.';
  END IF;

  v_capacity_metadata := jsonb_strip_nulls(jsonb_build_object(
    'turma_id', p_turma_id,
    'capacidade_maxima', v_turma.capacidade_maxima,
    'matriculados_antes', v_matriculados_ativos,
    'matriculados_depois_estimado', v_matriculados_ativos + 1,
    'override_capacidade', p_override_capacidade,
    'override_motivo', v_override_motivo,
    'capacidade_excedida', v_capacidade_excedida,
    'source', 'admissao_finalizar_matricula'
  ));

  SELECT al.ano
  INTO v_active_ano
  FROM public.anos_letivos al
  WHERE al.escola_id = p_escola_id
    AND al.ativo = true
  ORDER BY al.ano DESC
  LIMIT 1;

  SELECT
    CASE
      WHEN coalesce(e.config_portal_admissao->>'ano_letivo_admissoes', '') ~ '^[0-9]{4}$'
        THEN (e.config_portal_admissao->>'ano_letivo_admissoes')::integer
      ELSE NULL
    END
  INTO v_admission_ano
  FROM public.escolas e
  WHERE e.id = p_escola_id;

  IF v_active_ano IS NOT NULL
    AND v_turma.ano_letivo IS DISTINCT FROM v_active_ano
    AND (v_admission_ano IS NULL OR v_turma.ano_letivo IS DISTINCT FROM v_admission_ano)
  THEN
    RAISE EXCEPTION
      'Turma selecionada pertence ao ano letivo %, mas o ano operacional ativo é % e o ano de admissões é %.',
      v_turma.ano_letivo,
      v_active_ano,
      coalesce(v_admission_ano::text, 'não configurado');
  END IF;

  WITH regras AS (
    SELECT ft.id, ft.valor_matricula, ft.valor_mensalidade, ft.dia_vencimento, ft.updated_at, ft.created_at, 'especifica'::text AS origem, 1 AS prioridade
    FROM public.financeiro_tabelas ft
    WHERE ft.escola_id = p_escola_id
      AND ft.ano_letivo = v_turma.ano_letivo
      AND v_turma.classe_id IS NOT NULL
      AND ft.curso_id = v_turma.curso_id
      AND ft.classe_id = v_turma.classe_id
    UNION ALL
    SELECT ft.id, ft.valor_matricula, ft.valor_mensalidade, ft.dia_vencimento, ft.updated_at, ft.created_at, 'curso'::text AS origem, 2 AS prioridade
    FROM public.financeiro_tabelas ft
    WHERE ft.escola_id = p_escola_id
      AND ft.ano_letivo = v_turma.ano_letivo
      AND ft.curso_id = v_turma.curso_id
      AND ft.classe_id IS NULL
    UNION ALL
    SELECT ft.id, ft.valor_matricula, ft.valor_mensalidade, ft.dia_vencimento, ft.updated_at, ft.created_at, 'classe'::text AS origem, 3 AS prioridade
    FROM public.financeiro_tabelas ft
    WHERE ft.escola_id = p_escola_id
      AND ft.ano_letivo = v_turma.ano_letivo
      AND v_turma.classe_id IS NOT NULL
      AND ft.curso_id IS NULL
      AND ft.classe_id = v_turma.classe_id
    UNION ALL
    SELECT ft.id, ft.valor_matricula, ft.valor_mensalidade, ft.dia_vencimento, ft.updated_at, ft.created_at, 'geral'::text AS origem, 4 AS prioridade
    FROM public.financeiro_tabelas ft
    WHERE ft.escola_id = p_escola_id
      AND ft.ano_letivo = v_turma.ano_letivo
      AND ft.curso_id IS NULL
      AND ft.classe_id IS NULL
  )
  SELECT r.id, r.origem, r.valor_matricula, r.valor_mensalidade, r.dia_vencimento
  INTO v_preco_id, v_origem_preco, v_valor_matricula, v_valor_mensalidade, v_dia_vencimento
  FROM regras r
  ORDER BY r.prioridade, r.updated_at DESC NULLS LAST, r.created_at DESC NULLS LAST
  LIMIT 1;

  IF v_preco_id IS NULL OR coalesce(v_valor_matricula, 0) <= 0 THEN
    RAISE EXCEPTION
      'Tabela de preço da matrícula não configurada para a turma/ano letivo selecionado.';
  END IF;

  v_metodo := upper(nullif(trim(coalesce(v_payment->>'metodo_pagamento', v_payment->>'metodo', 'CASH')), ''));
  IF v_metodo IS NULL THEN
    v_metodo := 'CASH';
  END IF;

  IF v_metodo NOT IN ('TPA', 'CASH', 'TRANSFERENCIA') THEN
    RAISE EXCEPTION 'Método de pagamento inválido: %', v_metodo;
  END IF;

  v_is_parcial := lower(coalesce(v_payment->>'parcial', 'false')) IN ('true', '1', 'yes', 'sim');
  v_amount_raw := nullif(trim(coalesce(v_payment->>'amount', v_payment->>'valor_pago', '')), '');

  IF v_amount_raw IS NOT NULL THEN
    BEGIN
      v_amount := v_amount_raw::numeric;
    EXCEPTION WHEN invalid_text_representation THEN
      RAISE EXCEPTION 'Valor pago inválido.';
    END;
  END IF;

  IF v_is_parcial THEN
    IF v_amount IS NULL OR v_amount <= 0 THEN
      RAISE EXCEPTION 'Informe o valor pago.';
    END IF;

    IF v_amount >= v_valor_matricula THEN
      RAISE EXCEPTION 'Pagamento parcial deve ser menor que o valor total da matrícula.';
    END IF;
  ELSE
    v_amount := v_valor_matricula;
  END IF;

  IF v_amount <= 0 THEN
    RAISE EXCEPTION 'Valor da matrícula inválido.';
  END IF;

  v_referencia := nullif(trim(coalesce(v_payment->>'referencia', '')), '');
  v_comprovativo_url := nullif(trim(coalesce(v_payment->>'comprovativo_url', '')), '');

  IF jsonb_typeof(coalesce(v_cand.dados_candidato, '{}'::jsonb)) = 'object' THEN
    v_dados := coalesce(v_cand.dados_candidato, '{}'::jsonb);
  ELSE
    v_dados := '{}'::jsonb;
  END IF;

  v_payment_base :=
    CASE
      WHEN jsonb_typeof(v_dados->'pagamento') = 'object' THEN v_dados->'pagamento'
      ELSE '{}'::jsonb
    END;

  v_payment_metadata := jsonb_strip_nulls(jsonb_build_object(
    'metodo', v_metodo,
    'amount', v_amount,
    'parcial', v_is_parcial,
    'valor_matricula', v_valor_matricula,
    'financeiro_tabela_id', v_preco_id,
    'origem_preco', v_origem_preco,
    'referencia', v_referencia,
    'comprovativo_url', v_comprovativo_url
  ));

  v_dados :=
    v_dados ||
    jsonb_build_object(
      'curso_id', v_turma.curso_id,
      'classe_id', v_turma.classe_id,
      'turma_preferencial_id', v_turma.id,
      'ano_letivo', v_turma.ano_letivo,
      'turno', v_turma.turno,
      'pagamento', v_payment_base || v_payment_metadata,
      'capacidade', v_capacity_metadata
    );

  UPDATE public.candidaturas
  SET
    curso_id = v_turma.curso_id,
    classe_id = v_turma.classe_id,
    turma_preferencial_id = v_turma.id,
    ano_letivo = v_turma.ano_letivo,
    turno = v_turma.turno,
    dados_candidato = v_dados,
    updated_at = now()
  WHERE id = p_candidatura_id
    AND escola_id = p_escola_id;

  IF v_status = 'rascunho' THEN
    INSERT INTO public.candidaturas_status_log (
      escola_id, candidatura_id, from_status, to_status, motivo, metadata
    ) VALUES (
      p_escola_id, p_candidatura_id, v_cand.status, 'submetida',
      coalesce(p_observacao, 'Finalização de matrícula via RPC oficial'),
      v_capacity_metadata
    );

    PERFORM set_config('app.rpc_internal', 'on', true);

    UPDATE public.candidaturas
    SET status = 'submetida',
        source = coalesce(nullif(source, ''), 'walkin'),
        updated_at = now()
    WHERE id = p_candidatura_id
      AND escola_id = p_escola_id;

    v_status := 'submetida';
  END IF;

  IF v_status IN ('submetida', 'em_analise', 'pendente', 'lista_espera') THEN
    INSERT INTO public.candidaturas_status_log (
      escola_id, candidatura_id, from_status, to_status, motivo, metadata
    ) VALUES (
      p_escola_id, p_candidatura_id, v_status, 'aprovada',
      coalesce(p_observacao, 'Aprovação automática na finalização de matrícula'),
      v_capacity_metadata
    );

    PERFORM set_config('app.rpc_internal', 'on', true);

    UPDATE public.candidaturas
    SET status = 'aprovada',
        dados_candidato = coalesce(dados_candidato, '{}'::jsonb) ||
          jsonb_build_object(
            'aprovacao_obs', p_observacao,
            'aprovada_at', now(),
            'capacidade', v_capacity_metadata
          ),
        updated_at = now()
    WHERE id = p_candidatura_id
      AND escola_id = p_escola_id;

    v_status := 'aprovada';
  END IF;

  SELECT public.admissao_convert_to_matricula(
    p_escola_id,
    p_candidatura_id,
    jsonb_build_object(
      'turma_id', p_turma_id,
      'metodo_pagamento', v_metodo,
      'amount', v_amount,
      'parcial', v_is_parcial,
      'referencia', v_referencia,
      'comprovativo_url', v_comprovativo_url,
      'valor_matricula', v_valor_matricula,
      'financeiro_tabela_id', v_preco_id,
      'origem_preco', v_origem_preco,
      'idempotency_key', v_idempotency_key,
      'capacidade', v_capacity_metadata,
      'source', 'admissao_finalizar_matricula'
    )
  )
  INTO v_matricula_id;

  SELECT m.numero_matricula::text, m.aluno_id
  INTO v_numero_matricula, v_aluno_id
  FROM public.matriculas m
  WHERE m.id = v_matricula_id
    AND m.escola_id = p_escola_id;

  IF p_override_capacidade THEN
    INSERT INTO public.candidaturas_status_log (
      escola_id, candidatura_id, from_status, to_status, motivo, actor_user_id, metadata
    ) VALUES (
      p_escola_id, p_candidatura_id, 'aprovada', 'matriculado',
      v_override_motivo, auth.uid(),
      v_capacity_metadata || jsonb_build_object('matricula_id', v_matricula_id)
    );

    PERFORM public.create_audit_event(
      p_escola_id,
      'ADMISSAO_CAPACIDADE_OVERRIDE',
      'matriculas',
      v_matricula_id::text,
      NULL,
      NULL,
      'secretaria',
      v_capacity_metadata || jsonb_build_object(
        'candidatura_id', p_candidatura_id,
        'matricula_id', v_matricula_id
      )
    );
  END IF;

  v_result := jsonb_build_object(
    'ok', true,
    'candidatura_id', p_candidatura_id,
    'matricula_id', v_matricula_id,
    'aluno_id', v_aluno_id,
    'numero_matricula', v_numero_matricula,
    'turma_id', p_turma_id,
    'curso_id', v_turma.curso_id,
    'classe_id', v_turma.classe_id,
    'ano_letivo', v_turma.ano_letivo,
    'valor_matricula', v_valor_matricula,
    'valor_pago', v_amount,
    'pagamento_parcial', v_is_parcial,
    'origem_preco', v_origem_preco,
    'override_capacidade', p_override_capacidade,
    'override_motivo', v_override_motivo,
    'capacidade_maxima', v_turma.capacidade_maxima,
    'matriculados_antes', v_matriculados_ativos,
    'status', 'matriculado'
  );

  IF v_idempotency_key IS NOT NULL THEN
    INSERT INTO public.idempotency_keys(escola_id, scope, key, result)
    VALUES (p_escola_id, 'admissao_finalizar_matricula', v_idempotency_key, v_result)
    ON CONFLICT (escola_id, scope, key) DO UPDATE
    SET result = EXCLUDED.result;
  END IF;

  RETURN v_result;
END;
$function$;
REVOKE ALL ON FUNCTION public.admissao_finalizar_matricula(uuid, uuid, uuid, jsonb, text, text, boolean, text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.admissao_finalizar_matricula(uuid, uuid, uuid, jsonb, text, text, boolean, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admissao_finalizar_matricula(uuid, uuid, uuid, jsonb, text, text, boolean, text) TO service_role;

CREATE OR REPLACE FUNCTION public.aprovar_turmas(p_escola_id uuid, p_turma_ids uuid[])
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  is_admin bool;
  r record;

  v_turma_codigo text;
  v_curso_codigo text;
  v_curso_id uuid;
begin
  -- Segurança
  select public.is_escola_admin(p_escola_id, auth.uid()) into is_admin;
  if not is_admin then
    raise exception 'Apenas administradores podem aprovar turmas.';
  end if;

  -- Loop determinístico pelas turmas aprovadas
  for r in
    select
      t.id,
      t.escola_id,
      coalesce(t.turma_code, t.turma_codigo) as turma_codigo
    from public.turmas t
    where t.escola_id = p_escola_id
      and t.id = any(p_turma_ids)
    for update
  loop
    v_turma_codigo := r.turma_codigo;

    if v_turma_codigo is null or btrim(v_turma_codigo) = '' then
      raise exception 'Turma % sem codigo/turma_codigo. Não é possível inferir curso.', r.id;
    end if;

    -- Inferir curso_codigo do TURMA_CODIGO: CURSO-CLASSE-TURNO-LETRA
    v_curso_codigo := split_part(v_turma_codigo, '-', 1);

    if v_curso_codigo is null or btrim(v_curso_codigo) = '' then
      raise exception 'Turma % com código inválido (%).', r.id, v_turma_codigo;
    end if;

    -- 1) Upsert do curso (cria se não existe, senão aprova)
    insert into public.cursos (escola_id, course_code, nome, status_aprovacao, created_at, updated_at)
    values (p_escola_id, v_curso_codigo, 'Curso ' || v_curso_codigo, 'aprovado', now(), now())
    on conflict (escola_id, course_code)
    do update set
      status_aprovacao = 'aprovado',
      updated_at = now()
    returning id into v_curso_id;

    -- 2) Garantir que a turma aponta para o curso inferido
    update public.turmas
    set
      curso_id = v_curso_id,
      status_validacao = 'aprovado',
      updated_at = now()
    where id = r.id
      and escola_id = p_escola_id;

    -- 3) Ativar matrículas pendentes dessa turma
    update public.matriculas m
    set
      status = 'ativa',
      ativo = true,
      updated_at = now()
    where m.escola_id = p_escola_id
      and m.turma_id = r.id
      and m.status is distinct from 'ativa';
  end loop;
end;
$function$;
REVOKE ALL ON FUNCTION public.aprovar_turmas(uuid, uuid[]) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.aprovar_turmas(uuid, uuid[]) TO authenticated;
GRANT EXECUTE ON FUNCTION public.aprovar_turmas(uuid, uuid[]) TO service_role;

CREATE OR REPLACE FUNCTION public.aprovar_turmas(p_turma_ids uuid[], p_escola_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  is_admin bool;
BEGIN
  -- Verificação de segurança crucial: Garante que apenas um administrador da escola
  -- pode executar esta operação. A função is_escola_admin já existe no projeto.
  SELECT public.is_escola_admin(p_escola_id, auth.uid()) INTO is_admin;

  IF NOT is_admin THEN
    RAISE EXCEPTION 'Apenas administradores podem aprovar turmas.';
  END IF;

  -- Atualiza o status das turmas fornecidas para 'aprovado'
  UPDATE public.turmas
  SET
    status_validacao = 'aprovado',
    updated_at = now()
  WHERE
    id = ANY(p_turma_ids) AND escola_id = p_escola_id;

END;
$function$;
REVOKE ALL ON FUNCTION public.aprovar_turmas(uuid[], uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.aprovar_turmas(uuid[], uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.aprovar_turmas(uuid[], uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.curriculo_install_orchestrated(p_escola_id uuid, p_preset_key text, p_ano_letivo_id uuid, p_auto_publish boolean DEFAULT false, p_generate_turmas boolean DEFAULT true, p_custom_data jsonb DEFAULT NULL::jsonb, p_advanced_config jsonb DEFAULT NULL::jsonb, p_idempotency_key text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_escola_id uuid := public.current_tenant_escola_id();
  v_actor_id uuid := auth.uid();
  v_has_permission boolean := false;

  v_ano_letivo integer;
  v_course_code text;
  v_course_name text;
  v_label text;
  v_curso_id uuid;

  v_published_exists boolean := false;
  v_new_version integer;
  v_new_curriculo_id uuid;

  v_subject_name text;
  v_disciplina_id uuid;

  v_apply_rows integer := 0;
  v_backfill_inserted integer := 0;
  v_turmas_existing integer := 0;

  v_publish record;
  v_publish_payload jsonb := NULL;
  v_matriz_payload jsonb := NULL;
  v_turmas_payload jsonb := NULL;

  v_turnos jsonb := '["M"]'::jsonb;
  v_classes_payload jsonb := '[]'::jsonb;
  v_generation_params jsonb;

  v_step_apply jsonb := jsonb_build_object('stage', 'apply', 'status', 'pending');
  v_step_publish jsonb := jsonb_build_object('stage', 'publish', 'status', 'skipped');
  v_step_backfill jsonb := jsonb_build_object('stage', 'backfill_matriz', 'status', 'pending');
  v_step_generate jsonb := jsonb_build_object('stage', 'generate_turmas', 'status', 'skipped');
BEGIN
  IF v_escola_id IS NULL OR p_escola_id IS DISTINCT FROM v_escola_id THEN
    RAISE EXCEPTION 'AUTH: escola_id inválido.';
  END IF;

  SELECT public.user_has_role_in_school(v_escola_id, ARRAY['admin_escola', 'secretaria', 'admin'])
    INTO v_has_permission;
  IF NOT v_has_permission THEN
    RAISE EXCEPTION 'AUTH: Permissão negada.';
  END IF;

  PERFORM public.lock_curriculo_install(v_escola_id, p_preset_key, p_ano_letivo_id);

  SELECT al.ano
    INTO v_ano_letivo
    FROM public.anos_letivos al
   WHERE al.escola_id = v_escola_id
     AND al.id = p_ano_letivo_id
   LIMIT 1;

  IF v_ano_letivo IS NULL THEN
    RAISE EXCEPTION 'DATA: Ano letivo não encontrado para a escola.';
  END IF;

  SELECT trim(upper(coalesce(cp.course_code, ''))), cp.name
    INTO v_course_code, v_course_name
    FROM public.curriculum_presets cp
   WHERE cp.id = p_preset_key
   LIMIT 1;

  IF coalesce(v_course_code, '') = '' THEN
    RAISE EXCEPTION 'DATA: Preset inválido (course_code ausente).';
  END IF;

  v_label := coalesce(nullif(trim(p_custom_data->>'label'), ''), nullif(trim(v_course_name), ''), v_course_code);

  INSERT INTO public.cursos (
    escola_id,
    nome,
    tipo,
    codigo,
    course_code,
    curriculum_key,
    status_aprovacao,
    is_custom,
    created_at,
    updated_at
  ) VALUES (
    v_escola_id,
    v_label,
    'geral',
    v_course_code,
    v_course_code,
    p_preset_key,
    'aprovado',
    COALESCE((p_custom_data IS NOT NULL), false),
    now(),
    now()
  )
  ON CONFLICT (escola_id, codigo)
  DO UPDATE SET
    nome = EXCLUDED.nome,
    course_code = EXCLUDED.course_code,
    curriculum_key = EXCLUDED.curriculum_key,
    updated_at = now()
  RETURNING id INTO v_curso_id;

  SELECT EXISTS (
    SELECT 1
      FROM public.curso_curriculos cc
     WHERE cc.escola_id = v_escola_id
       AND cc.curso_id = v_curso_id
       AND cc.ano_letivo_id = p_ano_letivo_id
       AND cc.status = 'published'
  )
  INTO v_published_exists;

  IF v_published_exists THEN
    RETURN jsonb_build_object(
      'ok', false,
      'step', 'already_published',
      'code', 'CURRICULO_JA_PUBLICADO',
      'error', 'Ja existe curriculo publicado para este curso/ano letivo. Nenhuma alteracao foi aplicada.',
      'message', 'Ja existe curriculo publicado para este curso/ano letivo. Nenhuma alteracao foi aplicada.',
      'partial_failed', false,
      'applied', jsonb_build_object(
        'skipped', true,
        'reason', 'already_published',
        'reason_code', 'CURRICULO_JA_PUBLICADO'
      ),
      'operation_status', jsonb_build_object(
        'apply', jsonb_build_object('stage', 'apply', 'status', 'skipped'),
        'publish', jsonb_build_object('stage', 'publish', 'status', 'skipped'),
        'backfill_matriz', jsonb_build_object('stage', 'backfill_matriz', 'status', 'skipped'),
        'generate_turmas', jsonb_build_object('stage', 'generate_turmas', 'status', 'skipped')
      )
    );
  END IF;

  CREATE TEMP TABLE tmp_selected_subjects (
    preset_subject_id uuid,
    grade_level text,
    subject_name text,
    weekly_hours numeric,
    conta_para_media_med boolean
  ) ON COMMIT DROP;

  INSERT INTO tmp_selected_subjects (preset_subject_id, grade_level, subject_name, weekly_hours, conta_para_media_med)
  WITH base AS (
    SELECT
      cps.id AS preset_subject_id,
      trim(cps.grade_level) AS grade_level,
      trim(coalesce(nullif(ss.custom_name, ''), cps.name)) AS subject_name,
      coalesce(ss.custom_weekly_hours, cps.weekly_hours, 0) AS weekly_hours,
      coalesce(ss.conta_para_media_med, cps.conta_para_media_med, true) AS conta_para_media_med,
      coalesce(ss.is_active, cps.is_active, true) AS is_active
    FROM public.curriculum_preset_subjects cps
    LEFT JOIN public.school_subjects ss
      ON ss.escola_id = v_escola_id
     AND ss.preset_subject_id = cps.id
    WHERE cps.preset_id = p_preset_key
  )
  SELECT
    b.preset_subject_id,
    b.grade_level,
    b.subject_name,
    b.weekly_hours,
    b.conta_para_media_med
  FROM base b
  WHERE b.is_active = true
    AND (
      p_advanced_config IS NULL
      OR NOT (p_advanced_config ? 'classes')
      OR b.grade_level IN (
        SELECT jsonb_array_elements_text(p_advanced_config->'classes')
      )
    )
    AND (
      p_advanced_config IS NULL
      OR NOT (p_advanced_config ? 'subjects')
      OR b.subject_name IN (
        SELECT jsonb_array_elements_text(p_advanced_config->'subjects')
      )
    )
    AND (
      p_advanced_config IS NULL
      OR NOT (p_advanced_config ? 'matrix')
      OR coalesce((p_advanced_config->'matrix'->>(b.subject_name || '::' || b.grade_level || '::M'))::boolean, false)
      OR coalesce((p_advanced_config->'matrix'->>(b.subject_name || '::' || b.grade_level || '::T'))::boolean, false)
      OR coalesce((p_advanced_config->'matrix'->>(b.subject_name || '::' || b.grade_level || '::N'))::boolean, false)
    );

  IF NOT EXISTS (SELECT 1 FROM tmp_selected_subjects) THEN
    RAISE EXCEPTION 'DATA: Nenhuma disciplina/classe ativa para aplicar.';
  END IF;

  INSERT INTO public.classes (escola_id, curso_id, nome)
  SELECT DISTINCT
    v_escola_id,
    v_curso_id,
    t.grade_level
  FROM tmp_selected_subjects t
  ON CONFLICT (escola_id, curso_id, nome) DO NOTHING;

  SELECT coalesce(max(cc.version), 0) + 1
    INTO v_new_version
    FROM public.curso_curriculos cc
   WHERE cc.escola_id = v_escola_id
     AND cc.curso_id = v_curso_id
     AND cc.ano_letivo_id = p_ano_letivo_id;

  CREATE TEMP TABLE tmp_curriculos (
    classe_id uuid PRIMARY KEY,
    curriculo_id uuid NOT NULL
  ) ON COMMIT DROP;

  WITH inserted_curriculos AS (
    INSERT INTO public.curso_curriculos (
      escola_id,
      curso_id,
      ano_letivo_id,
      status,
      version,
      classe_id,
      created_by
    )
    SELECT
      v_escola_id,
      v_curso_id,
      p_ano_letivo_id,
      'draft',
      v_new_version,
      c.id,
      v_actor_id
    FROM public.classes c
    JOIN (
      SELECT DISTINCT grade_level FROM tmp_selected_subjects
    ) g ON g.grade_level = c.nome
    WHERE c.escola_id = v_escola_id
      AND c.curso_id = v_curso_id
    RETURNING classe_id, id
  )
  INSERT INTO tmp_curriculos (classe_id, curriculo_id)
  SELECT classe_id, id
  FROM inserted_curriculos;

  SELECT tc.curriculo_id
    INTO v_new_curriculo_id
    FROM tmp_curriculos tc
   LIMIT 1;

  IF v_new_curriculo_id IS NULL THEN
    RAISE EXCEPTION 'DATA: Falha ao criar rascunho de currículo.';
  END IF;

  CREATE TEMP TABLE tmp_disciplinas (
    nome text PRIMARY KEY,
    disciplina_id uuid NOT NULL
  ) ON COMMIT DROP;

  FOR v_subject_name IN
    SELECT DISTINCT subject_name
      FROM tmp_selected_subjects
  LOOP
    SELECT dc.id
      INTO v_disciplina_id
      FROM public.disciplinas_catalogo dc
     WHERE dc.escola_id = v_escola_id
       AND lower(trim(dc.nome)) = lower(trim(v_subject_name))
     LIMIT 1;

    IF v_disciplina_id IS NULL THEN
      INSERT INTO public.disciplinas_catalogo (escola_id, nome)
      VALUES (v_escola_id, v_subject_name)
      RETURNING id INTO v_disciplina_id;
    END IF;

    INSERT INTO tmp_disciplinas (nome, disciplina_id)
    VALUES (v_subject_name, v_disciplina_id)
    ON CONFLICT (nome) DO UPDATE SET disciplina_id = EXCLUDED.disciplina_id;
  END LOOP;

  INSERT INTO public.curso_matriz (
    escola_id,
    curso_id,
    classe_id,
    disciplina_id,
    curso_curriculo_id,
    preset_subject_id,
    carga_horaria,
    carga_horaria_semanal,
    obrigatoria,
    classificacao,
    ordem,
    ativo,
    periodos_ativos,
    entra_no_horario,
    avaliacao_mode,
    status_completude,
    conta_para_media_med
  )
  SELECT
    v_escola_id,
    v_curso_id,
    c.id,
    d.disciplina_id,
    tc.curriculo_id,
    t.preset_subject_id,
    NULL,
    t.weekly_hours,
    true,
    'core',
    row_number() OVER (PARTITION BY c.id ORDER BY t.subject_name),
    true,
    ARRAY[1,2,3],
    true,
    'inherit_school',
    'incompleto',
    coalesce(t.conta_para_media_med, true)
  FROM tmp_selected_subjects t
  JOIN public.classes c
    ON c.escola_id = v_escola_id
   AND c.curso_id = v_curso_id
   AND c.nome = t.grade_level
  JOIN tmp_curriculos tc
    ON tc.classe_id = c.id
  JOIN tmp_disciplinas d
    ON d.nome = t.subject_name
  ON CONFLICT (escola_id, curso_id, classe_id, disciplina_id, curso_curriculo_id)
  DO UPDATE SET
    carga_horaria_semanal = EXCLUDED.carga_horaria_semanal,
    preset_subject_id = EXCLUDED.preset_subject_id,
    conta_para_media_med = EXCLUDED.conta_para_media_med,
    ativo = true,
    entra_no_horario = true,
    periodos_ativos = EXCLUDED.periodos_ativos,
    avaliacao_mode = EXCLUDED.avaliacao_mode,
    status_completude = EXCLUDED.status_completude;

  GET DIAGNOSTICS v_apply_rows = ROW_COUNT;
  IF v_apply_rows = 0 THEN
    RAISE EXCEPTION 'DATA: Falha ao aplicar matriz do currículo.';
  END IF;

  v_step_apply := jsonb_build_object('stage', 'apply', 'status', 'success');

  IF p_auto_publish THEN
    SELECT *
      INTO v_publish
      FROM public.curriculo_publish(
        v_escola_id,
        v_curso_id,
        p_ano_letivo_id,
        v_new_version,
        false,
        NULL
      )
     LIMIT 1;

    IF coalesce(v_publish.ok, false) IS DISTINCT FROM true THEN
      RAISE EXCEPTION 'PUBLISH: %', coalesce(v_publish.message, 'Falha ao publicar currículo.');
    END IF;

    v_publish_payload := jsonb_build_object(
      'ok', v_publish.ok,
      'message', v_publish.message,
      'published_curriculo_id', v_publish.published_curriculo_id,
      'previous_published_curriculo_id', v_publish.previous_published_curriculo_id,
      'pendencias', v_publish.pendencias,
      'pendencias_count', v_publish.pendencias_count
    );
    v_step_publish := jsonb_build_object('stage', 'publish', 'status', 'success');
  ELSE
    v_step_publish := jsonb_build_object('stage', 'publish', 'status', 'skipped');
  END IF;

  SELECT count(*)
    INTO v_apply_rows
    FROM public.curso_matriz cm
   WHERE cm.escola_id = v_escola_id
     AND cm.curso_id = v_curso_id;

  IF v_apply_rows = 0 THEN
    v_backfill_inserted := public.curriculo_backfill_matriz_from_preset(v_escola_id, v_curso_id);
    IF coalesce(v_backfill_inserted, 0) <= 0 THEN
      RAISE EXCEPTION 'BACKFILL: Nenhuma disciplina gerada para o currículo.';
    END IF;
    v_matriz_payload := jsonb_build_object('ok', true, 'inserted', v_backfill_inserted);
    v_step_backfill := jsonb_build_object('stage', 'backfill_matriz', 'status', 'success');
  ELSE
    v_matriz_payload := NULL;
    v_step_backfill := jsonb_build_object('stage', 'backfill_matriz', 'status', 'skipped');
  END IF;

  IF p_generate_turmas THEN
    IF NOT p_auto_publish THEN
      v_turmas_payload := jsonb_build_object(
        'ok', true,
        'skipped', true,
        'message', 'Geração de turmas depende de currículo publicado (autoPublish=false).'
      );
      v_step_generate := jsonb_build_object('stage', 'generate_turmas', 'status', 'skipped');
    ELSE
      SELECT count(*)
        INTO v_turmas_existing
        FROM public.turmas t
       WHERE t.escola_id = v_escola_id
         AND t.curso_id = v_curso_id
         AND t.ano_letivo = v_ano_letivo;

      IF v_turmas_existing > 0 THEN
        v_turmas_payload := jsonb_build_object(
          'ok', true,
          'skipped', true,
          'message', 'Turmas já existentes.'
        );
        v_step_generate := jsonb_build_object('stage', 'generate_turmas', 'status', 'skipped');
      ELSE
        IF p_advanced_config IS NOT NULL AND (p_advanced_config ? 'turnos') THEN
          SELECT coalesce(jsonb_agg(x.turno), '["M"]'::jsonb)
            INTO v_turnos
            FROM (
              SELECT 'M'::text AS turno WHERE coalesce((p_advanced_config->'turnos'->>'manha')::boolean, false)
              UNION ALL
              SELECT 'T'::text AS turno WHERE coalesce((p_advanced_config->'turnos'->>'tarde')::boolean, false)
              UNION ALL
              SELECT 'N'::text AS turno WHERE coalesce((p_advanced_config->'turnos'->>'noite')::boolean, false)
            ) x;
          IF jsonb_array_length(v_turnos) = 0 THEN
            v_turnos := '["M"]'::jsonb;
          END IF;
        END IF;

        SELECT coalesce(
          jsonb_agg(
            jsonb_build_object(
              'classeId', c.id,
              'nome', c.nome,
              'quantidade', 1
            )
          ),
          '[]'::jsonb
        )
          INTO v_classes_payload
          FROM public.classes c
          JOIN (
            SELECT DISTINCT grade_level FROM tmp_selected_subjects
          ) g ON g.grade_level = c.nome
         WHERE c.escola_id = v_escola_id
           AND c.curso_id = v_curso_id;

        IF jsonb_array_length(v_classes_payload) = 0 THEN
          RAISE EXCEPTION 'GENERATE_TURMAS: Sem classes elegíveis para geração.';
        END IF;

        v_generation_params := jsonb_build_object(
          'cursoId', v_curso_id,
          'anoLetivo', v_ano_letivo,
          'classes', v_classes_payload,
          'turnos', v_turnos
        );

        v_turmas_payload := public.gerar_turmas_from_curriculo(
          v_escola_id,
          v_curso_id,
          v_ano_letivo,
          v_generation_params,
          coalesce(nullif(p_idempotency_key, ''), gen_random_uuid()::text)
        );

        IF coalesce((v_turmas_payload->>'ok')::boolean, false) IS DISTINCT FROM true THEN
          RAISE EXCEPTION 'GENERATE_TURMAS: %', coalesce(v_turmas_payload->>'message', 'Falha ao gerar turmas.');
        END IF;

        v_step_generate := jsonb_build_object('stage', 'generate_turmas', 'status', 'success');
      END IF;
    END IF;
  ELSE
    v_step_generate := jsonb_build_object('stage', 'generate_turmas', 'status', 'skipped');
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'status', 'success',
    'partial_failed', false,
    'presetKey', p_preset_key,
    'ano_letivo_id', p_ano_letivo_id,
    'applied', jsonb_build_object(
      'curso_id', v_curso_id,
      'curso_curriculo_id', v_new_curriculo_id,
      'version', v_new_version,
      'status', 'draft'
    ),
    'publish', v_publish_payload,
    'turmas', v_turmas_payload,
    'matriz', v_matriz_payload,
    'operation_status', jsonb_build_object(
      'apply', v_step_apply,
      'publish', v_step_publish,
      'backfill_matriz', v_step_backfill,
      'generate_turmas', v_step_generate
    ),
    'message', 'Instalação concluída com sucesso.'
  );
EXCEPTION
  WHEN OTHERS THEN
    RAISE EXCEPTION 'CURRICULO_INSTALL: %', SQLERRM;
END;
$function$;
REVOKE ALL ON FUNCTION public.curriculo_install_orchestrated(uuid, text, uuid, boolean, boolean, jsonb, jsonb, text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.curriculo_install_orchestrated(uuid, text, uuid, boolean, boolean, jsonb, jsonb, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.curriculo_install_orchestrated(uuid, text, uuid, boolean, boolean, jsonb, jsonb, text) TO service_role;

CREATE OR REPLACE FUNCTION public.curriculo_sync_published_offerings(p_escola_id uuid, p_curso_id uuid, p_ano_letivo_id uuid, p_classe_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
DECLARE v_school uuid:=public.current_tenant_escola_id(); v_default_modelo uuid;
  v_updated integer:=0; v_inserted integer:=0; v_obsolete integer:=0; v_class record;
BEGIN
  IF v_school IS NULL OR p_escola_id IS DISTINCT FROM v_school OR NOT coalesce(
    public.user_has_role_in_school(v_school,ARRAY['admin_escola','admin','admin_financeiro','admin_secretaria','diretor','super_admin','global_admin']),false)
  THEN RAISE EXCEPTION 'ACADEMIC_CONTEXT_FORBIDDEN' USING ERRCODE='42501'; END IF;
  IF NOT EXISTS(SELECT 1 FROM public.anos_letivos y WHERE y.escola_id=v_school AND y.id=p_ano_letivo_id AND y.ativo)
  THEN RAISE EXCEPTION 'CURRICULUM_YEAR_NOT_ACTIVE' USING ERRCODE='23514'; END IF;
  IF current_setting('transaction_isolation')<>'read committed' THEN
    RAISE EXCEPTION 'ACADEMIC_CONTEXT_RETRY' USING ERRCODE='40001'; END IF;
  -- Match the legacy and class-level publication locks. The teacher lock is
  -- acquired with try-lock to avoid inversion against assignment RPCs.
  PERFORM pg_advisory_xact_lock(hashtextextended(v_school::text||':'||p_curso_id::text||':'||p_ano_letivo_id::text,0));
  FOR v_class IN SELECT DISTINCT t.classe_id FROM public.turmas t WHERE t.escola_id=v_school
    AND t.curso_id=p_curso_id AND t.ano_letivo_id=p_ano_letivo_id
    AND (p_classe_id IS NULL OR t.classe_id=p_classe_id) AND t.classe_id IS NOT NULL ORDER BY t.classe_id
  LOOP
    PERFORM pg_advisory_xact_lock(hashtextextended(v_school::text||':'||p_curso_id::text||':'||p_ano_letivo_id::text||':'||v_class.classe_id::text,0));
  END LOOP;
  IF NOT pg_try_advisory_xact_lock(hashtextextended('klasse:teacher-assign:'||v_school::text,0))
  THEN RAISE EXCEPTION 'ACADEMIC_CONTEXT_RETRY' USING ERRCODE='40001'; END IF;

  -- Lock the operational class identities before selecting their offerings.
  PERFORM 1 FROM public.turmas t WHERE t.escola_id=v_school AND t.curso_id=p_curso_id
    AND t.ano_letivo_id=p_ano_letivo_id AND (p_classe_id IS NULL OR t.classe_id=p_classe_id)
    ORDER BY t.id FOR UPDATE;
  IF EXISTS(SELECT 1 FROM public.turmas t WHERE t.escola_id=v_school AND t.curso_id=p_curso_id
      AND t.ano_letivo_id=p_ano_letivo_id AND (p_classe_id IS NULL OR t.classe_id=p_classe_id)
      AND (t.session_id IS DISTINCT FROM p_ano_letivo_id OR t.classe_id IS NULL))
  THEN RAISE EXCEPTION 'CURRICULUM_CLASS_CONTEXT_INVALID' USING ERRCODE='23514'; END IF;

  PERFORM 1 FROM public.curso_curriculos cc WHERE cc.escola_id=v_school AND cc.curso_id=p_curso_id
    AND cc.ano_letivo_id=p_ano_letivo_id AND (p_classe_id IS NULL OR cc.classe_id IS NULL OR cc.classe_id=p_classe_id)
    ORDER BY cc.id FOR SHARE;
  PERFORM 1 FROM public.curso_matriz cm JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=cm.escola_id
    WHERE cc.escola_id=v_school AND cc.curso_id=p_curso_id AND cc.ano_letivo_id=p_ano_letivo_id
      AND (p_classe_id IS NULL OR cm.classe_id=p_classe_id) ORDER BY cm.id FOR SHARE OF cm;
  PERFORM 1 FROM public.turma_disciplinas td JOIN public.turmas t ON t.id=td.turma_id AND t.escola_id=td.escola_id
    WHERE td.escola_id=v_school AND t.curso_id=p_curso_id AND t.ano_letivo_id=p_ano_letivo_id
      AND (p_classe_id IS NULL OR t.classe_id=p_classe_id) ORDER BY td.id FOR UPDATE OF td;

  -- A single official matrix per class/subject is required. Never use latest
  -- arbitrary or prefer a draft. Historic rows remain in place.
  IF EXISTS(
    SELECT cm.classe_id,cm.disciplina_id FROM public.curso_matriz cm
    JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=cm.escola_id AND cc.status='published'
      AND cc.ano_letivo_id=p_ano_letivo_id AND cc.curso_id=p_curso_id
      AND (cc.classe_id IS NULL OR cc.classe_id=cm.classe_id)
    WHERE cm.escola_id=v_school AND cm.curso_id=p_curso_id AND cm.ativo
      AND (p_classe_id IS NULL OR cm.classe_id=p_classe_id)
    GROUP BY cm.classe_id,cm.disciplina_id HAVING count(*)>1
  ) THEN RAISE EXCEPTION 'CURRICULUM_MATRIX_AMBIGUOUS' USING ERRCODE='23514'; END IF;

  -- Refuse a second identity for the same operational subject when there are
  -- multiple old rows or changed semantics. A review must resolve those
  -- explicitly; never silently reattach grades or alter a teacher's load.
  IF EXISTS(
    WITH desired AS (
      SELECT t.id turma_id,cm.id matriz_id,cm.disciplina_id
      FROM public.turmas t JOIN public.curso_matriz cm ON cm.escola_id=t.escola_id AND cm.curso_id=t.curso_id
        AND cm.classe_id=t.classe_id AND cm.ativo
      JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=cm.escola_id AND cc.status='published'
        AND cc.ano_letivo_id=t.ano_letivo_id AND cc.curso_id=t.curso_id AND (cc.classe_id IS NULL OR cc.classe_id=t.classe_id)
      WHERE t.escola_id=v_school AND t.curso_id=p_curso_id AND t.ano_letivo_id=p_ano_letivo_id
        AND (p_classe_id IS NULL OR t.classe_id=p_classe_id)
    )
    SELECT 1 FROM desired d JOIN public.turma_disciplinas td ON td.escola_id=v_school AND td.turma_id=d.turma_id
    JOIN public.curso_matriz oldm ON oldm.id=td.curso_matriz_id AND oldm.escola_id=td.escola_id AND oldm.disciplina_id=d.disciplina_id
    JOIN public.curso_matriz newm ON newm.id=d.matriz_id AND newm.escola_id=v_school
    WHERE NOT EXISTS(SELECT 1 FROM public.turma_disciplinas current_td
      WHERE current_td.escola_id=v_school AND current_td.turma_id=d.turma_id AND current_td.curso_matriz_id=d.matriz_id)
    GROUP BY d.turma_id,d.matriz_id
    HAVING count(*)<>1 OR bool_or((to_jsonb(oldm)-ARRAY['id','curso_curriculo_id','created_at','ordem'])
      IS DISTINCT FROM (to_jsonb(newm)-ARRAY['id','curso_curriculo_id','created_at','ordem']))
  ) THEN RAISE EXCEPTION 'CURRICULUM_OFFERING_REVIEW_REQUIRED' USING ERRCODE='23514'; END IF;

  -- Existing official offering wins only if unique; we don't delete or merge
  -- archived rows. For exact equivalents preserve every field except matrix ID.
  WITH desired AS (
    SELECT t.id turma_id,cm.id matriz_id,cm.disciplina_id
    FROM public.turmas t JOIN public.curso_matriz cm ON cm.escola_id=t.escola_id AND cm.curso_id=t.curso_id
      AND cm.classe_id=t.classe_id AND cm.ativo
    JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=cm.escola_id AND cc.status='published'
      AND cc.ano_letivo_id=t.ano_letivo_id AND cc.curso_id=t.curso_id AND (cc.classe_id IS NULL OR cc.classe_id=t.classe_id)
    WHERE t.escola_id=v_school AND t.curso_id=p_curso_id AND t.ano_letivo_id=p_ano_letivo_id
      AND (p_classe_id IS NULL OR t.classe_id=p_classe_id)
  ), candidates AS (
    SELECT td.id,d.matriz_id FROM desired d JOIN public.turma_disciplinas td ON td.escola_id=v_school AND td.turma_id=d.turma_id
    JOIN public.curso_matriz om ON om.id=td.curso_matriz_id AND om.escola_id=td.escola_id AND om.disciplina_id=d.disciplina_id
    WHERE td.curso_matriz_id<>d.matriz_id AND NOT EXISTS(SELECT 1 FROM public.turma_disciplinas x
      WHERE x.escola_id=v_school AND x.turma_id=d.turma_id AND x.curso_matriz_id=d.matriz_id)
  )
  UPDATE public.turma_disciplinas td SET curso_matriz_id=c.matriz_id FROM candidates c
    WHERE td.id=c.id AND td.escola_id=v_school;
  GET DIAGNOSTICS v_updated=ROW_COUNT;

  SELECT id INTO v_default_modelo FROM public.modelos_avaliacao
    WHERE escola_id=v_school AND tipo='trimestral' AND is_default=true AND (curso_id=p_curso_id OR curso_id IS NULL) ORDER BY (curso_id IS NOT NULL) DESC,updated_at DESC,id LIMIT 1;
  INSERT INTO public.turma_disciplinas(escola_id,turma_id,curso_matriz_id,professor_id,carga_horaria_semanal,
    classificacao,entra_no_horario,periodos_ativos,avaliacao_mode,avaliacao_disciplina_id,modelo_avaliacao_id,conta_para_media_med)
  SELECT v_school,t.id,cm.id,NULL,cm.carga_horaria_semanal,cm.classificacao,cm.entra_no_horario,cm.periodos_ativos,
    coalesce(cm.avaliacao_mode,'inherit_school'),coalesce(cm.avaliacao_disciplina_id,cm.disciplina_id),
    coalesce(cm.avaliacao_modelo_id,v_default_modelo),cm.conta_para_media_med
  FROM public.turmas t JOIN public.curso_matriz cm ON cm.escola_id=t.escola_id AND cm.curso_id=t.curso_id
    AND cm.classe_id=t.classe_id AND cm.ativo
  JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=cm.escola_id AND cc.status='published'
    AND cc.ano_letivo_id=t.ano_letivo_id AND cc.curso_id=t.curso_id AND (cc.classe_id IS NULL OR cc.classe_id=t.classe_id)
  WHERE t.escola_id=v_school AND t.curso_id=p_curso_id AND t.ano_letivo_id=p_ano_letivo_id
    AND (p_classe_id IS NULL OR t.classe_id=p_classe_id)
  ON CONFLICT(escola_id,turma_id,curso_matriz_id) DO NOTHING;
  GET DIAGNOSTICS v_inserted=ROW_COUNT;
  SELECT count(*)::integer INTO v_obsolete FROM public.turma_disciplinas td
    JOIN public.turmas t ON t.id=td.turma_id AND t.escola_id=td.escola_id
    JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=td.escola_id
    JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=cm.escola_id
    WHERE td.escola_id=v_school AND t.curso_id=p_curso_id AND t.ano_letivo_id=p_ano_letivo_id
      AND (p_classe_id IS NULL OR t.classe_id=p_classe_id) AND (cc.status<>'published' OR NOT cm.ativo);
  RETURN jsonb_build_object('updated',v_updated,'inserted',v_inserted,'archived_retained',v_obsolete);
END $function$;
REVOKE ALL ON FUNCTION public.curriculo_sync_published_offerings(uuid, uuid, uuid, uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.curriculo_sync_published_offerings(uuid, uuid, uuid, uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.gerar_turmas_from_curriculo(p_escola_id uuid, p_curso_id uuid, p_ano_letivo integer, p_generation_params jsonb)
 RETURNS TABLE(turma_id uuid, turma_nome text, disciplinas_criadas integer)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_ano_letivo_id uuid;
  v_published_curriculo_id uuid;
  v_turma_data jsonb;
  v_turma_id uuid;
  v_new_turmas_count integer := 0;
  v_new_turma_disciplinas_count integer := 0;
  v_actor_id uuid := auth.uid();
  v_generated_turmas jsonb[] := '{}';
  v_turno text;
  v_escola_id uuid := public.current_tenant_escola_id();
  v_has_permission boolean;
  letters text[] := ARRAY['A','B','C','D','E','F','G','H','I','J','K','L','M','N','O','P','Q','R','S','T','U','V','W','X','Y','Z'];
  v_turma_letter text;
  v_turma_nome_final text;
  v_quantidade int;
  v_capacidade_maxima int := (p_generation_params->>'capacidadeMaxima')::int;
  v_curso_matriz_item record;
BEGIN
  IF v_escola_id IS NULL OR p_escola_id IS DISTINCT FROM v_escola_id THEN
    RAISE EXCEPTION 'AUTH: escola_id inválido.';
  END IF;
  SELECT public.user_has_role_in_school(v_escola_id, ARRAY['admin', 'admin_escola'])
  INTO v_has_permission;
  IF NOT v_has_permission THEN
    RAISE EXCEPTION 'AUTH: Permissão negada.';
  END IF;

  SELECT id INTO v_ano_letivo_id
  FROM public.anos_letivos
  WHERE escola_id = v_escola_id AND ano = p_ano_letivo
  LIMIT 1;

  IF v_ano_letivo_id IS NULL THEN
    RAISE EXCEPTION 'Ano letivo % não encontrado para a escola %.', p_ano_letivo, p_escola_id;
  END IF;

  SELECT id INTO v_published_curriculo_id
  FROM public.curso_curriculos
  WHERE escola_id = v_escola_id
    AND curso_id = p_curso_id
    AND ano_letivo_id = v_ano_letivo_id
    AND status = 'published'
  LIMIT 1;

  IF v_published_curriculo_id IS NULL THEN
    RAISE EXCEPTION 'Nenhum currículo publicado encontrado para o Curso % no Ano Letivo %.', p_curso_id, p_ano_letivo;
  END IF;

  IF p_generation_params->'turmas' IS NOT NULL AND jsonb_array_length(p_generation_params->'turmas') > 0 THEN
    FOR v_turma_data IN SELECT jsonb_array_elements(p_generation_params->'turmas') LOOP
      v_quantidade := COALESCE((v_turma_data->>'quantidade')::int, 1);
      FOR i IN 1..v_quantidade LOOP
        v_turma_letter := letters[i];
        v_turma_nome_final := (v_turma_data->>'nome')::text || ' ' || v_turma_letter;

        INSERT INTO public.turmas (
          escola_id,
          curso_id,
          classe_id,
          ano_letivo,
          ano_letivo_id,
          nome,
          turno,
          capacidade_maxima,
          status_validacao
        )
        VALUES (
          v_escola_id,
          p_curso_id,
          (v_turma_data->>'classeId')::uuid,
          p_ano_letivo,
          v_ano_letivo_id,
          v_turma_nome_final,
          (v_turma_data->>'turno')::text,
          COALESCE(v_capacidade_maxima, 70),
          'ativo'
        )
        ON CONFLICT (escola_id, curso_id, classe_id, ano_letivo, nome, turno) DO NOTHING
        RETURNING id, nome INTO v_turma_id, turma_nome;

        IF v_turma_id IS NOT NULL THEN
          v_new_turmas_count := v_new_turmas_count + 1;
          FOR v_curso_matriz_item IN
            SELECT cm.disciplina_id, cm.classe_id, cm.carga_horaria_semanal, cm.modelo_avaliacao
            FROM public.curso_matriz cm
            WHERE cm.escola_id = v_escola_id
              AND cm.curso_curriculo_id = v_published_curriculo_id
              AND cm.classe_id = (v_turma_data->>'classeId')::uuid
          LOOP
            INSERT INTO public.turma_disciplinas (
              escola_id,
              turma_id,
              disciplina_id,
              classe_id,
              ano_letivo_id,
              carga_horaria_semanal,
              modelo_avaliacao
            )
            VALUES (
              v_escola_id,
              v_turma_id,
              v_curso_matriz_item.disciplina_id,
              v_curso_matriz_item.classe_id,
              v_ano_letivo_id,
              v_curso_matriz_item.carga_horaria_semanal,
              v_curso_matriz_item.modelo_avaliacao
            )
            ON CONFLICT (turma_id, disciplina_id) DO NOTHING;
            v_new_turma_disciplinas_count := v_new_turma_disciplinas_count + 1;
          END LOOP;
          v_generated_turmas := array_append(v_generated_turmas, jsonb_build_object('id', v_turma_id, 'nome', turma_nome, 'disciplinas_count', v_new_turma_disciplinas_count));
        END IF;
      END LOOP;
    END LOOP;
  ELSE
    IF p_generation_params->'classes' IS NOT NULL AND jsonb_array_length(p_generation_params->'classes') > 0 AND
       p_generation_params->'turnos' IS NOT NULL AND jsonb_array_length(p_generation_params->'turnos') > 0 THEN
      FOR v_turma_data IN SELECT jsonb_array_elements(p_generation_params->'classes') LOOP
        FOR v_turno IN SELECT jsonb_array_elements_text(p_generation_params->'turnos') LOOP
          v_quantidade := COALESCE((v_turma_data->>'quantidade')::int, 1);
          FOR i IN 1..v_quantidade LOOP
            v_turma_letter := letters[i];
            v_turma_nome_final := (v_turma_data->>'nome')::text || ' ' || v_turno || ' - ' || v_turma_letter;

            INSERT INTO public.turmas (
              escola_id,
              curso_id,
              classe_id,
              ano_letivo,
              ano_letivo_id,
              nome,
              turno,
              capacidade_maxima,
              status_validacao
            )
            VALUES (
              v_escola_id,
              p_curso_id,
              (v_turma_data->>'classeId')::uuid,
              p_ano_letivo,
              v_ano_letivo_id,
              v_turma_nome_final,
              v_turno::text,
              COALESCE(v_capacidade_maxima, 70),
              'ativo'
            )
            ON CONFLICT (escola_id, curso_id, classe_id, ano_letivo, nome, turno) DO NOTHING
            RETURNING id, nome INTO v_turma_id, turma_nome;

            IF v_turma_id IS NOT NULL THEN
              v_new_turmas_count := v_new_turmas_count + 1;
              FOR v_curso_matriz_item IN
                SELECT cm.disciplina_id, cm.classe_id, cm.carga_horaria_semanal, cm.modelo_avaliacao
                FROM public.curso_matriz cm
                WHERE cm.escola_id = v_escola_id
                  AND cm.curso_curriculo_id = v_published_curriculo_id
                  AND cm.classe_id = (v_turma_data->>'classeId')::uuid
              LOOP
                INSERT INTO public.turma_disciplinas (
                  escola_id,
                  turma_id,
                  disciplina_id,
                  classe_id,
                  ano_letivo_id,
                  carga_horaria_semanal,
                  modelo_avaliacao
                )
                VALUES (
                  v_escola_id,
                  v_turma_id,
                  v_curso_matriz_item.disciplina_id,
                  v_curso_matriz_item.classe_id,
                  v_ano_letivo_id,
                  v_curso_matriz_item.carga_horaria_semanal,
                  v_curso_matriz_item.modelo_avaliacao
                )
                ON CONFLICT (turma_id, disciplina_id) DO NOTHING;
                v_new_turma_disciplinas_count := v_new_turma_disciplinas_count + 1;
              END LOOP;
              v_generated_turmas := array_append(v_generated_turmas, jsonb_build_object('id', v_turma_id, 'nome', turma_nome, 'disciplinas_count', v_new_turma_disciplinas_count));
            END IF;
          END LOOP;
        END LOOP;
      END LOOP;
    END IF;
  END IF;

  IF v_new_turmas_count = 0 THEN
    RAISE EXCEPTION 'Nenhuma turma foi gerada. Verifique os parâmetros de entrada.';
  END IF;

  INSERT INTO public.audit_logs (escola_id, actor_id, action, entity, entity_id, before, after, portal, details)
  VALUES (
    v_escola_id,
    v_actor_id,
    'TURMAS_GERADAS_FROM_CURRICULO',
    'turmas',
    null,
    null,
    jsonb_build_object('turmas_geradas', v_generated_turmas),
    'admin',
    jsonb_build_object(
      'curso_id', p_curso_id,
      'ano_letivo', p_ano_letivo,
      'turmas_count', v_new_turmas_count,
      'turma_disciplinas_count', v_new_turma_disciplinas_count,
      'generation_params', p_generation_params
    )
  );

  RETURN QUERY SELECT * FROM (
    SELECT 
      (elem->>'id')::uuid as turma_id, 
      (elem->>'nome')::text as turma_nome, 
      (elem->>'disciplinas_count')::integer as disciplinas_criadas
    FROM jsonb_array_elements(jsonb_build_array(v_generated_turmas)) AS elem
  ) AS subquery;
END;
$function$;
REVOKE ALL ON FUNCTION public.gerar_turmas_from_curriculo(uuid, uuid, integer, jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.gerar_turmas_from_curriculo(uuid, uuid, integer, jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gerar_turmas_from_curriculo(uuid, uuid, integer, jsonb) TO service_role;

CREATE OR REPLACE FUNCTION public.gerar_turmas_from_curriculo(p_escola_id uuid, p_curso_id uuid, p_ano_letivo integer, p_generation_params jsonb, p_idempotency_key text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_ano_letivo_id uuid;
  v_published_curriculo_id uuid;
  v_turma_data jsonb;
  v_turma_id uuid;
  v_new_turmas_count integer := 0;
  v_new_turma_disciplinas_count integer := 0;
  v_actor_id uuid := auth.uid();
  v_turno text;
  v_turma_letter text;
  v_turma_nome_final text;
  v_quantidade int;
  v_capacidade_maxima int := (p_generation_params->>'capacidadeMaxima')::int;
  v_curso_matriz_item record;
  v_modelo_avaliacao_id uuid;
  v_existing_audit bigint;
  v_existing_details jsonb;
  v_missing_classes text[];
  v_course_code text;
  v_class_name text;
  v_class_number text;
  letters text[] := ARRAY['A','B','C','D','E','F','G','H','I','J','K','L','M','N','O','P','Q','R','S','T','U','V','W','X','Y','Z'];
BEGIN
  IF p_escola_id IS DISTINCT FROM public.current_tenant_escola_id() THEN
    RAISE EXCEPTION 'forbidden';
  END IF;

  IF NOT public.user_has_role_in_school(p_escola_id, ARRAY['admin_escola', 'secretaria', 'admin']) THEN
    RAISE EXCEPTION 'forbidden';
  END IF;

  SELECT id, details
    INTO v_existing_audit, v_existing_details
    FROM public.audit_logs
   WHERE escola_id = p_escola_id
     AND action = 'TURMAS_GERADAS_FROM_CURRICULO'
     AND details->>'idempotency_key' = p_idempotency_key
   ORDER BY created_at DESC
   LIMIT 1;

  IF v_existing_audit IS NOT NULL THEN
    RETURN jsonb_build_object(
      'ok', true,
      'turmas_criadas', COALESCE((v_existing_details->>'turmas_count')::int, 0),
      'turma_disciplinas_criadas', COALESCE((v_existing_details->>'turma_disciplinas_count')::int, 0),
      'audit_log_id', v_existing_audit
    );
  END IF;

  SELECT id
    INTO v_ano_letivo_id
    FROM public.anos_letivos
   WHERE escola_id = p_escola_id
     AND ano = p_ano_letivo
   LIMIT 1;

  IF v_ano_letivo_id IS NULL THEN
    RAISE EXCEPTION 'Ano letivo % não encontrado para a escola %.', p_ano_letivo, p_escola_id;
  END IF;

  SELECT
      regexp_replace(upper(coalesce(course_code, codigo, left(nome, 3))), '[^A-Z0-9]', '', 'g')
    INTO v_course_code
    FROM public.cursos
   WHERE escola_id = p_escola_id
     AND id = p_curso_id
   LIMIT 1;

  IF v_course_code IS NULL OR length(trim(v_course_code)) = 0 THEN
    v_course_code := 'CUR';
  END IF;

  WITH requested_classes AS (
    SELECT DISTINCT (value->>'classeId')::uuid AS classe_id
    FROM jsonb_array_elements(COALESCE(p_generation_params->'turmas', '[]'::jsonb))
    UNION
    SELECT DISTINCT (value->>'classeId')::uuid AS classe_id
    FROM jsonb_array_elements(COALESCE(p_generation_params->'classes', '[]'::jsonb))
  ),
  missing AS (
    SELECT rc.classe_id
    FROM requested_classes rc
    LEFT JOIN public.curso_curriculos cc
      ON cc.escola_id = p_escola_id
     AND cc.curso_id = p_curso_id
     AND cc.ano_letivo_id = v_ano_letivo_id
     AND cc.classe_id = rc.classe_id
     AND cc.status = 'published'
    WHERE rc.classe_id IS NOT NULL AND cc.id IS NULL
  )
  SELECT array_agg(cl.nome)
    INTO v_missing_classes
    FROM missing m
    JOIN public.classes cl ON cl.id = m.classe_id;

  IF v_missing_classes IS NOT NULL THEN
    RAISE EXCEPTION 'Currículo publicado não encontrado para: %', array_to_string(v_missing_classes, ', ');
  END IF;

  IF p_generation_params->'turmas' IS NOT NULL AND jsonb_array_length(p_generation_params->'turmas') > 0 THEN
    FOR v_turma_data IN SELECT jsonb_array_elements(p_generation_params->'turmas') LOOP
      v_quantidade := COALESCE((v_turma_data->>'quantidade')::int, 1);
      SELECT id
        INTO v_published_curriculo_id
        FROM public.curso_curriculos
       WHERE escola_id = p_escola_id
         AND curso_id = p_curso_id
         AND ano_letivo_id = v_ano_letivo_id
         AND status = 'published'
         AND classe_id = (v_turma_data->>'classeId')::uuid
       LIMIT 1;

    IF v_published_curriculo_id IS NULL THEN
      RAISE EXCEPTION 'Nenhum currículo publicado encontrado para a classe.';
    END IF;

      FOR i IN 1..v_quantidade LOOP
        v_turma_letter := letters[i];
        v_turno := (v_turma_data->>'turno')::text;

        SELECT nome
          INTO v_class_name
          FROM public.classes
         WHERE escola_id = p_escola_id
           AND id = (v_turma_data->>'classeId')::uuid
         LIMIT 1;

        v_class_number := regexp_replace(coalesce(v_class_name, ''), '\\D', '', 'g');
        IF v_class_number IS NULL OR length(trim(v_class_number)) = 0 THEN
          v_class_number := regexp_replace(upper(coalesce(v_class_name, '')), '\\s+', '', 'g');
        END IF;

        v_turma_nome_final := v_course_code || '-' || v_class_number || '-' || upper(v_turno) || '-' || v_turma_letter;

        INSERT INTO public.turmas (
          escola_id,
          curso_id,
          classe_id,
          ano_letivo,
          ano_letivo_id,
          nome,
          turno,
          capacidade_maxima,
          status_validacao
        )
        VALUES (
          p_escola_id,
          p_curso_id,
          (v_turma_data->>'classeId')::uuid,
          p_ano_letivo,
          v_ano_letivo_id,
          v_turma_nome_final,
          v_turno,
          COALESCE(v_capacidade_maxima, 70),
          'ativo'
        )
        ON CONFLICT (escola_id, curso_id, classe_id, ano_letivo, nome, turno) DO NOTHING
        RETURNING id, nome INTO v_turma_id, v_turma_nome_final;

        IF v_turma_id IS NOT NULL THEN
          v_new_turmas_count := v_new_turmas_count + 1;
          FOR v_curso_matriz_item IN
            SELECT cm.id, cm.disciplina_id, cm.classe_id, cm.conta_para_media_med, dc.aplica_modelo_avaliacao_id
            FROM public.curso_matriz cm
            JOIN public.disciplinas_catalogo dc
              ON dc.id = cm.disciplina_id
            WHERE cm.escola_id = p_escola_id
              AND cm.curso_curriculo_id = v_published_curriculo_id
              AND cm.classe_id = (v_turma_data->>'classeId')::uuid
          LOOP
            INSERT INTO public.turma_disciplinas (
              escola_id,
              turma_id,
              curso_matriz_id,
              professor_id,
              modelo_avaliacao_id,
              conta_para_media_med
            )
            VALUES (
              p_escola_id,
              v_turma_id,
              v_curso_matriz_item.id,
              null,
              v_curso_matriz_item.aplica_modelo_avaliacao_id,
              COALESCE(v_curso_matriz_item.conta_para_media_med, true)
            )
            ON CONFLICT (escola_id, turma_id, curso_matriz_id) DO NOTHING;
            v_new_turma_disciplinas_count := v_new_turma_disciplinas_count + 1;
          END LOOP;
        END IF;
      END LOOP;
    END LOOP;
  ELSE
    IF p_generation_params->'classes' IS NOT NULL AND jsonb_array_length(p_generation_params->'classes') > 0 AND
       p_generation_params->'turnos' IS NOT NULL AND jsonb_array_length(p_generation_params->'turnos') > 0 THEN
      FOR v_turma_data IN SELECT jsonb_array_elements(p_generation_params->'classes') LOOP
        FOR v_turno IN SELECT jsonb_array_elements_text(p_generation_params->'turnos') LOOP
          v_quantidade := COALESCE((v_turma_data->>'quantidade')::int, 1);
          SELECT id
            INTO v_published_curriculo_id
            FROM public.curso_curriculos
           WHERE escola_id = p_escola_id
             AND curso_id = p_curso_id
             AND ano_letivo_id = v_ano_letivo_id
             AND status = 'published'
             AND classe_id = (v_turma_data->>'classeId')::uuid
           LIMIT 1;

          IF v_published_curriculo_id IS NULL THEN
            RAISE EXCEPTION 'Nenhum currículo publicado encontrado para a classe.';
          END IF;

          FOR i IN 1..v_quantidade LOOP
          v_turma_letter := letters[i];
          SELECT nome
            INTO v_class_name
            FROM public.classes
           WHERE escola_id = p_escola_id
             AND id = (v_turma_data->>'classeId')::uuid
           LIMIT 1;

          v_class_number := regexp_replace(coalesce(v_class_name, ''), '\\D', '', 'g');
          IF v_class_number IS NULL OR length(trim(v_class_number)) = 0 THEN
            v_class_number := regexp_replace(upper(coalesce(v_class_name, '')), '\\s+', '', 'g');
          END IF;

          v_turma_nome_final := v_course_code || '-' || v_class_number || '-' || upper(v_turno) || '-' || v_turma_letter;

            INSERT INTO public.turmas (
              escola_id,
              curso_id,
              classe_id,
              ano_letivo,
              ano_letivo_id,
              nome,
              turno,
              capacidade_maxima,
              status_validacao
            )
            VALUES (
              p_escola_id,
              p_curso_id,
              (v_turma_data->>'classeId')::uuid,
              p_ano_letivo,
              v_ano_letivo_id,
              v_turma_nome_final,
              v_turno::text,
              COALESCE(v_capacidade_maxima, 70),
              'ativo'
            )
            ON CONFLICT (escola_id, curso_id, classe_id, ano_letivo, nome, turno) DO NOTHING
            RETURNING id INTO v_turma_id;

            IF v_turma_id IS NOT NULL THEN
              v_new_turmas_count := v_new_turmas_count + 1;
              FOR v_curso_matriz_item IN
                SELECT cm.id, cm.disciplina_id, cm.classe_id, cm.conta_para_media_med, dc.aplica_modelo_avaliacao_id
                FROM public.curso_matriz cm
                JOIN public.disciplinas_catalogo dc
                  ON dc.id = cm.disciplina_id
                WHERE cm.escola_id = p_escola_id
                  AND cm.curso_curriculo_id = v_published_curriculo_id
                  AND cm.classe_id = (v_turma_data->>'classeId')::uuid
              LOOP
                INSERT INTO public.turma_disciplinas (
                  escola_id,
                  turma_id,
                  curso_matriz_id,
                  professor_id,
                  modelo_avaliacao_id,
                  conta_para_media_med
                )
                VALUES (
                  p_escola_id,
                  v_turma_id,
                  v_curso_matriz_item.id,
                  null,
                  v_curso_matriz_item.aplica_modelo_avaliacao_id,
                  COALESCE(v_curso_matriz_item.conta_para_media_med, true)
                )
                ON CONFLICT (escola_id, turma_id, curso_matriz_id) DO NOTHING;
                v_new_turma_disciplinas_count := v_new_turma_disciplinas_count + 1;
              END LOOP;
            END IF;
          END LOOP;
        END LOOP;
      END LOOP;
    END IF;
  END IF;

  IF v_new_turmas_count = 0 THEN
    RAISE EXCEPTION 'Nenhuma turma foi gerada. Verifique os parâmetros de entrada.';
  END IF;

  PERFORM public.curriculo_create_avaliacoes_for_turmas(
    p_escola_id,
    p_curso_id,
    v_ano_letivo_id,
    NULL
  );

  INSERT INTO public.audit_logs (
    escola_id,
    actor_id,
    action,
    entity,
    portal,
    details
  ) VALUES (
    p_escola_id,
    v_actor_id,
    'TURMAS_GERADAS_FROM_CURRICULO',
    'turmas',
    'admin',
    jsonb_build_object(
      'curso_id', p_curso_id,
      'ano_letivo', p_ano_letivo,
      'turmas_count', v_new_turmas_count,
      'turma_disciplinas_count', v_new_turma_disciplinas_count,
      'generation_params', p_generation_params,
      'idempotency_key', p_idempotency_key
    )
  ) RETURNING id INTO v_existing_audit;

  RETURN jsonb_build_object(
    'ok', true,
    'turmas_criadas', v_new_turmas_count,
    'turma_disciplinas_criadas', v_new_turma_disciplinas_count,
    'audit_log_id', v_existing_audit
  );
END;
$function$;
REVOKE ALL ON FUNCTION public.gerar_turmas_from_curriculo(uuid, uuid, integer, jsonb, text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.gerar_turmas_from_curriculo(uuid, uuid, integer, jsonb, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gerar_turmas_from_curriculo(uuid, uuid, integer, jsonb, text) TO service_role;

CREATE OR REPLACE FUNCTION public.importar_alunos_v4(p_import_id uuid, p_escola_id uuid, p_modo text DEFAULT 'migracao'::text, p_data_inicio_financeiro date DEFAULT NULL::date)
 RETURNS TABLE(ok boolean, imported integer, turmas_created integer, matriculas_pendentes integer, errors integer)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  r record;
  v_aluno_id uuid;
  v_turma_id uuid;
  v_turma_status text;
  v_turma_curso_id uuid;
  v_turma_classe_id uuid;
  v_curso_id uuid;
  v_classe_id uuid;
  v_imported int := 0;
  v_matriculas_pendentes int := 0;
  v_erros int := 0;
  v_turmas_created int := 0;
  v_code text;
  v_course_code text;
  v_class_num int;
  v_shift text;
  v_section text;
  v_ano_letivo int;
  v_rowcount int;
  v_curriculo_publicado boolean := false;
  v_matricula_status text := 'pendente';
  v_matricula_ativo boolean := false;
  v_existing_turmas_count int := 0;
  v_existing_classes_count int := 0;
begin
  IF auth.uid() IS NULL OR p_escola_id IS NULL OR NOT coalesce(public.user_has_role_in_school(p_escola_id,ARRAY['secretaria','secretaria_financeiro','admin_financeiro','admin','admin_escola','staff_admin']::text[]),false) THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE='42501'; END IF;
  PERFORM 1 FROM public.import_migrations i WHERE i.id=p_import_id AND i.escola_id=p_escola_id FOR UPDATE;
  IF NOT FOUND OR EXISTS(SELECT 1 FROM public.staging_alunos sa WHERE sa.import_id=p_import_id AND sa.escola_id IS DISTINCT FROM p_escola_id) THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE='42501'; END IF;
  PERFORM internal.archived_identity_fence(p_escola_id);
  for r in
    select
      sa.*,
      sa.encarregado_nome as nome_encarregado,
      sa.encarregado_telefone as telefone_encarregado,
      sa.encarregado_email as email_encarregado
    from public.staging_alunos sa
    where sa.import_id = p_import_id AND sa.escola_id = p_escola_id
    order by sa.id
  loop
    begin
      v_aluno_id := internal.resolve_student_identity(p_escola_id,
        coalesce(nullif(btrim(r.nome),''),nullif(btrim(r.raw_data->>'NOME_COMPLETO'),'')),
        coalesce(r.data_nascimento::date,(r.raw_data->>'DATA_NASCIMENTO')::date),
        coalesce(nullif(btrim(r.bi_numero),''),nullif(btrim(r.raw_data->>'BI_NUMERO'),'')),NULL,NULL);
      IF EXISTS(SELECT 1 FROM public.alunos a WHERE a.escola_id=p_escola_id
        AND a.numero_processo_legado=coalesce(nullif(btrim(r.numero_processo),''),nullif(btrim(r.raw_data->>'NUMERO_PROCESSO'),''))
        AND a.id IS DISTINCT FROM v_aluno_id) THEN RAISE EXCEPTION 'STUDENT_IDENTITY_CONFLICT' USING ERRCODE='P0001'; END IF;

      if v_aluno_id is null then
        insert into public.alunos (
          escola_id, nome, nome_completo, data_nascimento,
          bi_numero, nif, sexo, telefone,
          encarregado_nome, encarregado_telefone, encarregado_email,
          numero_processo_legado,
          naturalidade, provincia, pai_nome, mae_nome, encarregado_relacao, email, campos_extras,
          status, import_id
        ) values (
          p_escola_id,
          coalesce(nullif(btrim(r.nome), ''), nullif(btrim(r.raw_data->>'NOME_COMPLETO'), '')),
          coalesce(nullif(btrim(r.nome), ''), nullif(btrim(r.raw_data->>'NOME_COMPLETO'), '')),
          coalesce(r.data_nascimento::date, (r.raw_data->>'DATA_NASCIMENTO')::date),
          coalesce(nullif(btrim(r.bi_numero), ''), nullif(btrim(r.raw_data->>'BI_NUMERO'), '')),
          coalesce(nullif(btrim(r.nif), ''), nullif(btrim(r.raw_data->>'NIF'), '')),
          coalesce(nullif(upper(btrim(r.sexo)), ''), nullif(upper(btrim(r.raw_data->>'GENERO')), '')),
          coalesce(nullif(btrim(r.telefone), ''), nullif(btrim(r.raw_data->>'TELEFONE'), '')),
          coalesce(nullif(btrim(r.nome_encarregado), ''), nullif(btrim(r.raw_data->>'NOME_ENCARREGADO'), '')),
          coalesce(nullif(btrim(r.telefone_encarregado), ''), nullif(btrim(r.raw_data->>'TELEFONE_ENCARREGADO'), '')),
          lower(coalesce(nullif(btrim(r.email_encarregado), ''), nullif(btrim(r.raw_data->>'EMAIL_ENCARREGADO'), ''))),
          coalesce(nullif(btrim(r.numero_processo), ''), nullif(btrim(r.raw_data->>'NUMERO_PROCESSO'), '')),
          nullif(btrim(r.raw_data->>'naturalidade'),''),
          nullif(btrim(r.raw_data->>'provincia'),''),
          nullif(btrim(r.raw_data->>'pai_nome'),''),
          nullif(btrim(r.raw_data->>'mae_nome'),''),
          nullif(btrim(r.raw_data->>'encarregado_relacao'),''),
          lower(nullif(btrim(r.email),'')),
          internal.student_record_apply('{}'::jsonb,coalesce(r.raw_data->'student_record_v1','{}'::jsonb)),
          'ativo',
          p_import_id
        )
        returning id into v_aluno_id;
      else
        update public.alunos a
        set
          nome = a.nome,
          nome_completo = a.nome_completo,
          data_nascimento = a.data_nascimento,
          bi_numero = a.bi_numero,
          nif = coalesce(nullif(btrim(r.nif), ''), nullif(btrim(r.raw_data->>'NIF'), ''), a.nif),
          sexo = coalesce(nullif(upper(btrim(r.sexo)), ''), nullif(upper(btrim(r.raw_data->>'GENERO')), ''), a.sexo),
          telefone = coalesce(nullif(btrim(r.telefone), ''), nullif(btrim(r.raw_data->>'TELEFONE'), ''), a.telefone),
          encarregado_nome = coalesce(nullif(btrim(a.encarregado_nome),''), nullif(btrim(r.nome_encarregado), ''), nullif(btrim(r.raw_data->>'NOME_ENCARREGADO'), '')),
          encarregado_telefone = coalesce(nullif(btrim(a.encarregado_telefone),''), nullif(btrim(r.telefone_encarregado), ''), nullif(btrim(r.raw_data->>'TELEFONE_ENCARREGADO'), '')),
          encarregado_email = coalesce(nullif(btrim(a.encarregado_email),''), lower(nullif(btrim(r.email_encarregado), '')), lower(nullif(btrim(r.raw_data->>'EMAIL_ENCARREGADO'), ''))),
          numero_processo_legado = coalesce(a.numero_processo_legado, nullif(btrim(r.numero_processo), ''), nullif(btrim(r.raw_data->>'NUMERO_PROCESSO'), '')),
          updated_at = now(),
          import_id = p_import_id
        where a.id = v_aluno_id AND a.escola_id=p_escola_id;
      end if;

      -- Validate source declarations within the same row transaction.
      PERFORM internal.student_intake_context_merge('{}',coalesce(r.raw_data->'intake_context_v1','{}'::jsonb));

      if p_modo = 'migracao' and (
        nullif(btrim(r.turma_codigo), '') is not null
        or r.classe_numero is not null
        or nullif(btrim(r.turno_codigo), '') is not null
        or nullif(btrim(r.turma_letra), '') is not null
      ) then
        v_turma_id := null;
        v_turma_status := null;
        v_turma_curso_id := null;
        v_turma_classe_id := null;
        v_curso_id := null;
        v_classe_id := null;
        v_existing_turmas_count := 0;
        v_existing_classes_count := 0;
        v_ano_letivo := coalesce(r.ano_letivo, extract(year from now())::int);

        v_code := nullif(upper(regexp_replace(trim(coalesce(r.turma_codigo, '')), '\s+', '', 'g')), '');
        v_course_code := nullif(upper(regexp_replace(coalesce(r.curso_codigo, ''), '[^A-Za-z0-9]', '', 'g')), '');
        v_class_num := r.classe_numero;
        v_shift := case
          when upper(coalesce(r.turno_codigo, '')) in ('M', 'MANHA', 'MANHÃ', 'MATUTINO') then 'M'
          when upper(coalesce(r.turno_codigo, '')) in ('T', 'TARDE', 'VESPERTINO') then 'T'
          when upper(coalesce(r.turno_codigo, '')) in ('N', 'NOITE', 'NOTURNO') then 'N'
          when left(upper(coalesce(r.turno_codigo, '')), 1) in ('M', 'T', 'N') then left(upper(coalesce(r.turno_codigo, '')), 1)
          else null
        end;
        v_section := nullif(upper(regexp_replace(coalesce(r.turma_letra, ''), '[^A-Za-z0-9]', '', 'g')), '');

        if v_code is not null and v_code ~ '^[A-Z0-9]{2,8}-\d{1,2}-(M|T|N)-[A-Z0-9]{1,3}$' then
          v_course_code := coalesce(v_course_code, split_part(v_code, '-', 1));
          v_class_num := coalesce(v_class_num, split_part(v_code, '-', 2)::int);
          v_shift := coalesce(v_shift, split_part(v_code, '-', 3));
          v_section := coalesce(v_section, split_part(v_code, '-', 4));
        elsif v_course_code is not null and v_class_num is not null and v_shift is not null and v_section is not null then
          v_code := format('%s-%s-%s-%s', v_course_code, v_class_num, v_shift, v_section);
        else
          v_code := null;
        end if;

        if v_code is null and v_class_num is not null and v_shift is not null and v_section is not null then
          select
            count(*),
            (array_agg(t.id ORDER BY t.id))[1],
            max(t.status_validacao),
            (array_agg(t.curso_id ORDER BY t.curso_id))[1],
            (array_agg(t.classe_id ORDER BY t.classe_id))[1],
            max(t.turma_codigo)
          into
            v_existing_turmas_count,
            v_turma_id,
            v_turma_status,
            v_turma_curso_id,
            v_turma_classe_id,
            v_code
          from public.turmas t
          where t.escola_id = p_escola_id
            and t.ano_letivo = v_ano_letivo
            and t.classe_num = v_class_num
            and upper(coalesce(t.turno, '')) = v_shift
            and upper(coalesce(t.letra, '')) = v_section;

          if v_existing_turmas_count > 1 then
            raise exception 'Turma ambígua para %ª classe % turno turma % no ano %. Informe CURSO_CODIGO ou TURMA_CODIGO.',
              v_class_num, v_shift, v_section, v_ano_letivo;
          end if;

          if v_existing_turmas_count = 1 then
            v_curso_id := v_turma_curso_id;
            v_classe_id := v_turma_classe_id;
          end if;
        end if;

        if v_code is null and v_course_code is null and v_class_num is not null then
          select
            count(*),
            (array_agg(cl.id ORDER BY cl.id))[1],
            (array_agg(cl.curso_id ORDER BY cl.curso_id))[1],
            max(coalesce(nullif(c.course_code, ''), nullif(c.codigo, '')))
          into
            v_existing_classes_count,
            v_classe_id,
            v_curso_id,
            v_course_code
          from public.classes cl
          join public.cursos c on c.id = cl.curso_id
          where cl.escola_id = p_escola_id
            and cl.numero = v_class_num;

          if v_existing_classes_count > 1 then
            raise exception 'Classe % encontrada em múltiplos cursos. Informe CURSO_CODIGO ou TURMA_CODIGO para concluir a importação.', v_class_num;
          end if;

          if v_existing_classes_count = 1 and v_shift is not null and v_section is not null and v_course_code is not null then
            v_course_code := upper(regexp_replace(v_course_code, '[^A-Za-z0-9]', '', 'g'));
            v_code := format('%s-%s-%s-%s', v_course_code, v_class_num, v_shift, v_section);
          end if;
        end if;

        if v_code is null then
          raise exception 'Dados de turma insuficientes para %s. Informe TURMA_CODIGO ou mapeie CURSO_CODIGO + CLASSE_NUMERO + TURNO_CODIGO + TURMA_LETRA.',
            coalesce(r.nome, 'aluno sem nome');
        end if;

        if v_course_code is null then
          v_course_code := split_part(v_code, '-', 1);
        end if;
        if v_class_num is null then
          v_class_num := split_part(v_code, '-', 2)::int;
        end if;
        if v_shift is null then
          v_shift := split_part(v_code, '-', 3);
        end if;
        if v_section is null then
          v_section := split_part(v_code, '-', 4);
        end if;

        if v_curso_id is null then
          select c.id into v_curso_id
          from public.cursos c
          where c.escola_id = p_escola_id
            and upper(regexp_replace(coalesce(nullif(c.course_code, ''), nullif(c.codigo, '')), '[^A-Za-z0-9]', '', 'g')) = v_course_code
          limit 1;
        end if;

        select t.id, t.status_validacao, t.curso_id, t.classe_id
        into v_turma_id, v_turma_status, v_turma_curso_id, v_turma_classe_id
        from public.turmas t
        where t.escola_id = p_escola_id
          and t.ano_letivo = v_ano_letivo
          and t.turma_codigo = v_code
        limit 1;

        if v_turma_id is not null and v_turma_curso_id is not null then
          v_curso_id := v_turma_curso_id;
        end if;

        if v_turma_id is not null and v_turma_classe_id is not null then
          v_classe_id := v_turma_classe_id;
        end if;

        if v_curso_id is null then
          raise exception 'Curso não encontrado para sigla % na turma %.', v_course_code, v_code;
        end if;

        if v_classe_id is null then
          select cl.id into v_classe_id
          from public.classes cl
          where cl.escola_id = p_escola_id
            and cl.curso_id = v_curso_id
            and cl.numero = v_class_num
          limit 1;
        end if;

        if v_classe_id is null then
          raise exception 'Classe % não encontrada para o curso % na turma %.', v_class_num, v_course_code, v_code;
        end if;

        v_curriculo_publicado := false;
        if v_curso_id is not null then
          select exists (
            select 1
            from public.curso_curriculos cc
            join public.anos_letivos al on al.id = cc.ano_letivo_id
            where cc.escola_id = p_escola_id
              and cc.curso_id = v_curso_id
              and al.ano = v_ano_letivo
              and cc.status = 'published'
          ) into v_curriculo_publicado;
        end if;

        if v_turma_id is null then
          insert into public.turmas (
            escola_id, ano_letivo, turma_code, curso_id, classe_id, classe_num, turno, letra,
            turma_codigo, nome, status_validacao, import_id
          )
          values (
            p_escola_id, v_ano_letivo, v_code, v_curso_id, v_classe_id, v_class_num, v_shift, v_section,
            v_code, v_code || ' (Auto)',
            case when v_curriculo_publicado then 'ativo' else 'rascunho' end,
            p_import_id
          )
          on conflict (escola_id, ano_letivo, turma_codigo)
          do update set
            curso_id = excluded.curso_id,
            classe_id = coalesce(public.turmas.classe_id, excluded.classe_id),
            classe_num = excluded.classe_num,
            turno = excluded.turno,
            letra = excluded.letra
          returning id, status_validacao into v_turma_id, v_turma_status;

          v_turmas_created := v_turmas_created + 1;
        end if;

        if v_turma_id is not null then
          v_matricula_status := 'pendente';
          v_matricula_ativo := false;
          if v_turma_status = 'ativo' and v_curriculo_publicado then
            v_matricula_status := 'ativo';
            v_matricula_ativo := true;
          end if;

          insert into public.matriculas (
            escola_id, aluno_id, turma_id, ano_letivo,
            session_id,
            status, ativo, data_matricula,
            numero_matricula,
            data_inicio_financeiro,
            import_id
          ) values (
            p_escola_id, v_aluno_id, v_turma_id, v_ano_letivo,
            (select al.id from public.anos_letivos al where al.escola_id = p_escola_id and al.ano = v_ano_letivo limit 1),
            v_matricula_status, v_matricula_ativo, current_date,
            null,
            p_data_inicio_financeiro,
            p_import_id
          )
          on conflict (escola_id, aluno_id, ano_letivo) do nothing;

          get diagnostics v_rowcount = row_count;
          if v_rowcount > 0 and v_matricula_status = 'pendente' then
            v_matriculas_pendentes := v_matriculas_pendentes + 1;
          end if;
        end if;
      end if;
      -- Link the existing source row only after successful registration/enrollment.
      IF coalesce(r.raw_data->'intake_context_v1','{}'::jsonb)<>'{}'::jsonb THEN
        UPDATE public.staging_alunos
        SET resolved_aluno_id=v_aluno_id
        WHERE id=r.id AND escola_id=p_escola_id AND import_id=p_import_id
          AND (resolved_aluno_id IS NULL OR resolved_aluno_id=v_aluno_id);
        IF NOT FOUND THEN RAISE EXCEPTION 'STUDENT_IDENTITY_CONFLICT' USING ERRCODE='P0001'; END IF;
      END IF;
      v_imported := v_imported + 1;

    exception when others then
      IF SQLERRM IN ('STUDENT_IDENTITY_CONFLICT','ARCHIVED_STUDENT_IDENTITY_CONFLICT') THEN RAISE; END IF;
      v_erros := v_erros + 1;
      insert into public.import_errors(import_id, message, raw_value)
      values (p_import_id, sqlerrm, coalesce(r.nome, ''));
    end;
  end loop;

  return query select true, v_imported, v_turmas_created, v_matriculas_pendentes, v_erros;
end;
$function$;
REVOKE ALL ON FUNCTION public.importar_alunos_v4(uuid, uuid, text, date) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.importar_alunos_v4(uuid, uuid, text, date) TO service_role;

CREATE OR REPLACE FUNCTION public.klasse_guard_matricula_turma_context_v1()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE v_turma record; v_ano record;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.alunos a
                 WHERE a.id=NEW.aluno_id AND a.escola_id=NEW.escola_id) THEN
    RAISE EXCEPTION 'ENROLLMENT_STUDENT_TENANT_MISMATCH'
      USING ERRCODE='23514';
  END IF;

  IF NEW.turma_id IS NULL THEN
    IF NEW.status IN ('ativo','ativa','active','concluido','transferido') THEN
      RAISE EXCEPTION 'ENROLLMENT_CLASS_REQUIRED: active/closed enrollment requires a class'
        USING ERRCODE='23514';
    END IF;
    IF NEW.session_id IS NOT NULL THEN
      SELECT id,ano,escola_id INTO v_ano FROM public.anos_letivos WHERE id=NEW.session_id;
      IF NOT FOUND OR v_ano.escola_id IS DISTINCT FROM NEW.escola_id
         OR (NEW.ano_letivo IS NOT NULL AND NEW.ano_letivo<>v_ano.ano) THEN
        RAISE EXCEPTION 'ENROLLMENT_YEAR_TENANT_MISMATCH'
          USING ERRCODE='23514';
      END IF;
      NEW.ano_letivo:=v_ano.ano;
    END IF;
    RETURN NEW;
  END IF;

  SELECT t.id,t.escola_id,t.curso_id,t.classe_id,t.ano_letivo,t.session_id,
         c.escola_id AS classe_escola_id,c.curso_id AS classe_curso_id,
         al.id AS ano_id,al.escola_id AS ano_escola_id,al.ano AS ano_numero
  INTO v_turma
  FROM public.turmas t
  LEFT JOIN public.classes c ON c.id=t.classe_id
  LEFT JOIN public.anos_letivos al ON al.id=t.session_id
  WHERE t.id=NEW.turma_id;

  IF NOT FOUND OR v_turma.escola_id IS DISTINCT FROM NEW.escola_id
     OR v_turma.classe_id IS NULL OR v_turma.curso_id IS NULL
     OR v_turma.classe_escola_id IS DISTINCT FROM NEW.escola_id
     OR v_turma.classe_curso_id IS DISTINCT FROM v_turma.curso_id THEN
    RAISE EXCEPTION 'ENROLLMENT_TURMA_CLASS_COURSE_MISMATCH'
      USING ERRCODE='23514';
  END IF;

  IF v_turma.ano_id IS NULL OR v_turma.ano_escola_id IS DISTINCT FROM NEW.escola_id
     OR v_turma.ano_letivo IS DISTINCT FROM v_turma.ano_numero THEN
    RAISE EXCEPTION 'ENROLLMENT_TURMA_YEAR_MISMATCH'
      USING ERRCODE='23514';
  END IF;

  IF NEW.session_id IS NOT NULL AND NEW.session_id IS DISTINCT FROM v_turma.session_id THEN
    RAISE EXCEPTION 'ENROLLMENT_SESSION_MISMATCH'
      USING ERRCODE='23514';
  END IF;
  IF NEW.ano_letivo IS NOT NULL AND NEW.ano_letivo IS DISTINCT FROM v_turma.ano_letivo THEN
    RAISE EXCEPTION 'ENROLLMENT_ACADEMIC_YEAR_MISMATCH'
      USING ERRCODE='23514';
  END IF;

  -- A turma is the SSOT; never accept a client-supplied year over it.
  NEW.session_id:=v_turma.session_id;
  NEW.ano_letivo:=v_turma.ano_letivo;
  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public.klasse_guard_matricula_turma_context_v1() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.klasse_guard_matricula_turma_context_v1() TO service_role;

CREATE OR REPLACE FUNCTION public.prepare_curricula_for_academic_year(p_escola_id uuid, p_from_session_id uuid, p_to_session_id uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_actor_id uuid := auth.uid();
  v_source record;
  v_target_id uuid;
  v_next_version integer;
  v_count integer := 0;
BEGIN
  IF public.current_tenant_escola_id() IS DISTINCT FROM p_escola_id THEN
    RAISE EXCEPTION 'AUTH: escola_id invalido';
  END IF;
  IF NOT public.user_has_role_in_school(p_escola_id, ARRAY['admin','admin_escola','staff_admin','admin_financeiro','admin_secretaria','diretor']) THEN
    RAISE EXCEPTION 'AUTH: permissao negada';
  END IF;

  FOR v_source IN
    SELECT cc.* FROM public.curso_curriculos cc
    WHERE cc.escola_id = p_escola_id AND cc.ano_letivo_id = p_from_session_id AND cc.status = 'published'
  LOOP
    SELECT cc.id INTO v_target_id
    FROM public.curso_curriculos cc
    WHERE cc.escola_id = p_escola_id
      AND cc.curso_id = v_source.curso_id
      AND cc.ano_letivo_id = p_to_session_id
      AND cc.classe_id IS NOT DISTINCT FROM v_source.classe_id
    ORDER BY (cc.status = 'published') DESC, cc.created_at DESC
    LIMIT 1;

    IF v_target_id IS NULL THEN
      SELECT COALESCE(MAX(cc.version), 0) + 1 INTO v_next_version
      FROM public.curso_curriculos cc
      WHERE cc.escola_id = p_escola_id
        AND cc.curso_id = v_source.curso_id
        AND cc.ano_letivo_id = p_to_session_id
        AND cc.classe_id IS NOT DISTINCT FROM v_source.classe_id;

      INSERT INTO public.curso_curriculos (escola_id, curso_id, ano_letivo_id, version, status, classe_id, created_by)
      VALUES (p_escola_id, v_source.curso_id, p_to_session_id, v_next_version, 'published', v_source.classe_id, v_actor_id)
      RETURNING id INTO v_target_id;
      v_count := v_count + 1;
    ELSE
      UPDATE public.curso_curriculos
      SET status = 'published', created_by = COALESCE(created_by, v_actor_id)
      WHERE id = v_target_id AND status <> 'published';
    END IF;

    INSERT INTO public.curso_matriz (escola_id, curso_id, classe_id, disciplina_id, carga_horaria, obrigatoria, ordem, ativo, curso_curriculo_id)
    SELECT cm.escola_id, cm.curso_id, cm.classe_id, cm.disciplina_id, cm.carga_horaria, cm.obrigatoria, cm.ordem, cm.ativo, v_target_id
    FROM public.curso_matriz cm
    WHERE cm.curso_curriculo_id = v_source.id
      AND NOT EXISTS (
        SELECT 1 FROM public.curso_matriz existing
        WHERE existing.curso_curriculo_id = v_target_id
          AND existing.disciplina_id = cm.disciplina_id
          AND existing.classe_id = cm.classe_id
      );
  END LOOP;

  RETURN v_count;
END;
$function$;
REVOKE ALL ON FUNCTION public.prepare_curricula_for_academic_year(uuid, uuid, uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.prepare_curricula_for_academic_year(uuid, uuid, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.prepare_curricula_for_academic_year(uuid, uuid, uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.curriculo_create_avaliacoes_for_turmas(p_escola_id uuid, p_curso_id uuid, p_ano_letivo_id uuid, p_classe_id uuid DEFAULT NULL::uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public', 'extensions'
AS $function$
DECLARE v_school uuid:=public.current_tenant_escola_id(); v_rows integer;
BEGIN
  IF v_school IS NULL OR p_escola_id IS DISTINCT FROM v_school OR NOT coalesce(
    public.user_has_role_in_school(v_school,ARRAY['admin_escola','admin','admin_financeiro','admin_secretaria','diretor','super_admin','global_admin']),false)
  THEN RAISE EXCEPTION 'ACADEMIC_CONTEXT_FORBIDDEN' USING ERRCODE='42501'; END IF;
  IF NOT EXISTS(SELECT 1 FROM public.anos_letivos y WHERE y.id=p_ano_letivo_id AND y.escola_id=v_school)
  THEN RAISE EXCEPTION 'ASSESSMENT_ACADEMIC_CONTEXT_INVALID' USING ERRCODE='23514'; END IF;
  IF EXISTS(
    SELECT 1 FROM public.turma_disciplinas td
    JOIN public.turmas t ON t.id=td.turma_id AND t.escola_id=td.escola_id
    JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=td.escola_id AND cm.ativo
    JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=cm.escola_id AND cc.status='published'
      AND cc.ano_letivo_id=p_ano_letivo_id
    WHERE t.escola_id=v_school AND t.curso_id=p_curso_id AND t.ano_letivo_id=p_ano_letivo_id
      AND (p_classe_id IS NULL OR t.classe_id=p_classe_id)
    GROUP BY td.turma_id,cm.disciplina_id HAVING count(*)>1
  ) THEN RAISE EXCEPTION 'ASSESSMENT_OFFERING_AMBIGUOUS' USING ERRCODE='23514'; END IF;
  WITH base AS (
    SELECT td.id AS turma_disciplina_id,y.ano,unnest(coalesce(td.periodos_ativos,ARRAY[1,2,3])) AS trimestre
    FROM public.turma_disciplinas td
    JOIN public.turmas t ON t.id=td.turma_id AND t.escola_id=td.escola_id AND t.session_id=t.ano_letivo_id
    JOIN public.anos_letivos y ON y.id=t.ano_letivo_id AND y.escola_id=t.escola_id AND y.ano=t.ano_letivo
    JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=td.escola_id
      AND cm.curso_id=t.curso_id AND cm.classe_id=t.classe_id AND cm.ativo
    JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=td.escola_id AND cc.curso_id=t.curso_id
      AND (cc.classe_id IS NULL OR cc.classe_id=t.classe_id) AND cc.ano_letivo_id=y.id AND cc.status='published'
    WHERE td.escola_id=v_school AND t.curso_id=p_curso_id AND y.id=p_ano_letivo_id
      AND (p_classe_id IS NULL OR t.classe_id=p_classe_id)
      AND CASE WHEN td.avaliacao_modelo_snapshot IS NOT NULL THEN td.avaliacao_modelo_snapshot->>'tipo'='trimestral'
        ELSE internal.raa_offering_assessment_type_v1(v_school,cm.id)='trimestral' END
  ), periodos AS (
    SELECT id,numero FROM public.periodos_letivos WHERE escola_id=v_school AND ano_letivo_id=p_ano_letivo_id AND tipo='TRIMESTRE'
  ), tipos AS (SELECT unnest(ARRAY['MAC','NPP','NPT']) tipo)
  INSERT INTO public.avaliacoes(escola_id,turma_disciplina_id,periodo_letivo_id,ano_letivo,trimestre,nome,tipo,peso,nota_max)
  SELECT v_school,base.turma_disciplina_id,p.id,base.ano,base.trimestre,k.tipo,k.tipo,1,20
  FROM base JOIN periodos p ON p.numero=base.trimestre CROSS JOIN tipos k
  ON CONFLICT(escola_id,turma_disciplina_id,ano_letivo,trimestre,tipo) DO NOTHING;
  GET DIAGNOSTICS v_rows=ROW_COUNT;
  RETURN v_rows;
END $function$;
REVOKE ALL ON FUNCTION public.curriculo_create_avaliacoes_for_turmas(uuid, uuid, uuid, uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.curriculo_create_avaliacoes_for_turmas(uuid, uuid, uuid, uuid) TO PUBLIC;
GRANT EXECUTE ON FUNCTION public.curriculo_create_avaliacoes_for_turmas(uuid, uuid, uuid, uuid) TO anon;
GRANT EXECUTE ON FUNCTION public.curriculo_create_avaliacoes_for_turmas(uuid, uuid, uuid, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.curriculo_create_avaliacoes_for_turmas(uuid, uuid, uuid, uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.super_admin_install_onboarding_curriculum(p_request_id uuid, p_escola_id uuid, p_ano_letivo_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
DECLARE v_request record; v_claims text; v_result jsonb; v_preset text;
BEGIN
 IF auth.uid() IS NULL OR NOT coalesce(public.check_super_admin_role(),false) THEN
   RAISE EXCEPTION 'ONBOARDING_FORBIDDEN' USING ERRCODE='42501'; END IF;
 -- The global actor must pass the actual provisioned request and explicit
 -- school; the preset and calendar are derived from that request.
 SELECT r.escola_id,r.status,r.ano_letivo,r.curriculum_preset,r.financeiro INTO v_request
 FROM public.onboarding_requests r WHERE r.id=p_request_id FOR UPDATE;
 IF NOT FOUND OR v_request.status<>'activo' OR v_request.escola_id IS DISTINCT FROM p_escola_id OR p_escola_id IS NULL THEN
   RAISE EXCEPTION 'ONBOARDING_SCHOOL_MISMATCH' USING ERRCODE='42501'; END IF;
 v_preset:=coalesce(nullif(trim(v_request.curriculum_preset),''),nullif(trim(v_request.financeiro->>'curriculum_preset'),''));
 v_claims:=current_setting('request.jwt.claims',true);
 BEGIN
   PERFORM set_config('request.jwt.claims',jsonb_set(coalesce(nullif(v_claims,'')::jsonb,'{}'::jsonb),'{escola_id}',to_jsonb(p_escola_id),true)::text,true);
   IF public.current_tenant_escola_id() IS DISTINCT FROM p_escola_id OR NOT EXISTS(
     SELECT 1 FROM public.anos_letivos y WHERE y.escola_id=p_escola_id AND y.id=p_ano_letivo_id
       AND y.ano::text=v_request.ano_letivo AND y.ativo
   ) THEN RAISE EXCEPTION 'ONBOARDING_YEAR_MISMATCH' USING ERRCODE='23514'; END IF;
   IF v_preset IS NULL THEN
     PERFORM set_config('request.jwt.claims',coalesce(v_claims,''),true);
     RETURN jsonb_build_object('ok',true,'status','not_requested');
   END IF;
   -- Do not re-run a successful installation: the existing orchestrator
   -- upserts the course before its already-published check.
   IF EXISTS (
     SELECT 1 FROM public.cursos cr JOIN public.curso_curriculos cc
       ON cc.escola_id=cr.escola_id AND cc.curso_id=cr.id
       AND cc.ano_letivo_id=p_ano_letivo_id AND cc.status='published'
     WHERE cr.escola_id=p_escola_id AND cr.curriculum_key=v_preset
   ) THEN
     -- A previously published curriculum may have been customized. Preserve
     -- it rather than claiming that the original preset was reapplied.
     PERFORM set_config('request.jwt.claims',coalesce(v_claims,''),true);
     RETURN jsonb_build_object('ok',true,'status','already_published');
   END IF;
   v_result:=public.curriculo_install_orchestrated(p_escola_id,v_preset,p_ano_letivo_id,true,false,NULL,NULL,'onboarding:'||p_request_id::text);
   IF coalesce((v_result->>'ok')::boolean,false) IS NOT TRUE THEN
     -- Roll back any partial writes on a logical failure, including a course
     -- upsert performed before the installer's already-published check.
     RAISE EXCEPTION USING ERRCODE='P0C02',MESSAGE=coalesce(v_result->>'code','ONBOARDING_CURRICULUM_PENDING');
   END IF;
   IF v_result->'operation_status'->'publish'->>'status' IS DISTINCT FROM 'success' THEN
     RAISE EXCEPTION 'ONBOARDING_PUBLICATION_NOT_CONFIRMED' USING ERRCODE='23514'; END IF;
   PERFORM set_config('request.jwt.claims',coalesce(v_claims,''),true);
   RETURN jsonb_build_object('ok',true,'status','published','result',v_result);
 EXCEPTION WHEN SQLSTATE 'P0C02' THEN
   -- The subtransaction restores claims and all writes automatically.
   RETURN jsonb_build_object('ok',false,'status','pending','message',SQLERRM);
 END;
END $function$;
REVOKE ALL ON FUNCTION public.super_admin_install_onboarding_curriculum(uuid, uuid, uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.super_admin_install_onboarding_curriculum(uuid, uuid, uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.tg_fill_turma_disciplinas()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_curriculo_id uuid;
BEGIN
  -- Preserve the previous behavior for incomplete class placeholders.
  IF NEW.escola_id IS NULL OR NEW.curso_id IS NULL
     OR NEW.classe_id IS NULL OR NEW.ano_letivo_id IS NULL THEN
    RETURN NEW;
  END IF;

  -- The curriculum must match the specific tenant, academic year,
  -- course and class. Never select a curriculum merely by class/course.
  SELECT cc.id
    INTO v_curriculo_id
  FROM public.curso_curriculos AS cc
  WHERE cc.escola_id = NEW.escola_id
    AND cc.curso_id = NEW.curso_id
    AND cc.classe_id = NEW.classe_id
    AND cc.ano_letivo_id = NEW.ano_letivo_id
    AND cc.status = 'published'
  ORDER BY cc.version DESC, cc.created_at DESC, cc.id DESC
  LIMIT 1;

  IF v_curriculo_id IS NULL THEN
    RAISE EXCEPTION
      'Não existe currículo publicado para a escola, curso, classe e ano letivo da turma.'
      USING ERRCODE = '23514';
  END IF;

  INSERT INTO public.turma_disciplinas (
    escola_id,
    turma_id,
    curso_matriz_id,
    professor_id,
    created_at
  )
  SELECT
    NEW.escola_id,
    NEW.id,
    cm.id,
    NULL,
    now()
  FROM public.curso_matriz AS cm
  WHERE cm.curso_curriculo_id = v_curriculo_id
    AND cm.escola_id = NEW.escola_id
    AND cm.curso_id = NEW.curso_id
    AND cm.classe_id = NEW.classe_id
    AND cm.ativo IS TRUE
  ON CONFLICT (escola_id, turma_id, curso_matriz_id) DO NOTHING;

  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public.tg_fill_turma_disciplinas() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.tg_fill_turma_disciplinas() TO service_role;

CREATE OR REPLACE FUNCTION public.update_import_configuration(p_import_id uuid, p_cursos_data jsonb, p_turmas_data jsonb)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_user_role text;
  curso_rec record;
  turma_rec record;
  v_cursos_updated int := 0;
  v_turmas_updated int := 0;
BEGIN
  -- 1. Obter a role do usuário para validação de permissões
  SELECT current_setting('request.jwt.claims', true)::jsonb ->> 'role' INTO v_user_role;

  -- 2. Atualizar Cursos Pendentes
  IF p_cursos_data IS NOT NULL AND jsonb_array_length(p_cursos_data) > 0 THEN
    FOR curso_rec IN SELECT * FROM jsonb_to_recordset(p_cursos_data) AS x(id uuid, nome text, status_aprovacao text) LOOP
      
      -- Apenas admins podem aprovar um curso
      IF curso_rec.status_aprovacao = 'aprovado' AND (v_user_role <> 'admin' AND v_user_role <> 'super_admin') THEN
        -- Não faz nada ou pode-se lançar um erro. Por segurança, vamos ignorar a alteração de status.
        UPDATE public.cursos
        SET nome = curso_rec.nome
        WHERE id = curso_rec.id AND import_id = p_import_id;
      ELSE
        -- Admin pode aprovar e qualquer um pode atualizar o nome
        UPDATE public.cursos
        SET
          nome = COALESCE(curso_rec.nome, nome),
          status_aprovacao = COALESCE(curso_rec.status_aprovacao, status_aprovacao)
        WHERE id = curso_rec.id AND import_id = p_import_id;
      END IF;

      v_cursos_updated := v_cursos_updated + 1;
    END LOOP;
  END IF;

  -- 3. Atualizar Turmas em Rascunho
  IF p_turmas_data IS NOT NULL AND jsonb_array_length(p_turmas_data) > 0 THEN
    FOR turma_rec IN SELECT * FROM jsonb_to_recordset(p_turmas_data) AS x(id uuid, nome text, curso_id uuid, classe_id uuid, turno text, status_validacao text) LOOP
      
      UPDATE public.turmas
      SET
        nome = COALESCE(turma_rec.nome, nome),
        curso_id = COALESCE(turma_rec.curso_id, curso_id),
        classe_id = COALESCE(turma_rec.classe_id, classe_id),
        turno = COALESCE(turma_rec.turno, turno),
        status_validacao = COALESCE(turma_rec.status_validacao, status_validacao) -- ex: 'ativo'
      WHERE id = turma_rec.id AND import_id = p_import_id;

      v_turmas_updated := v_turmas_updated + 1;
    END LOOP;
  END IF;

  -- 4. Retornar o resultado
  RETURN json_build_object(
    'success', true,
    'cursos_updated', v_cursos_updated,
    'turmas_updated', v_turmas_updated
  );
END;
$function$;
REVOKE ALL ON FUNCTION public.update_import_configuration(uuid, jsonb, jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.update_import_configuration(uuid, jsonb, jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.update_import_configuration(uuid, jsonb, jsonb) TO service_role;
REVOKE ALL ON FUNCTION internal.curricular_cohort_matrix_ids_v1(uuid,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.curriculo_set_turma_cohort_choice(uuid,uuid,uuid,jsonb) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION internal.guard_turma_cohort_choice_write_v1() FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.duplicar_turmas_selectivas_v1(uuid,uuid,jsonb) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.curriculo_ensure_editable_class(uuid,uuid,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION internal.guard_curricular_cohort_draft_edit() FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.curriculo_assign_cohort_group(uuid,uuid,uuid,uuid,uuid,text,uuid[]) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION internal.guard_turma_editor_identity_v1() FROM PUBLIC,anon,authenticated,service_role;
DO $verify$
BEGIN
 IF md5(pg_get_functiondef('internal.assert_published_curriculum_materialized()'::regprocedure)) IS DISTINCT FROM '86126cc7c9eaae25da70c5a9a7abbde5' THEN RAISE EXCEPTION 'ROLLBACK_DEFINITION_MISMATCH: internal.assert_published_curriculum_materialized()'; END IF;
 IF md5(pg_get_functiondef('internal.guard_curriculum_matrix_materialized()'::regprocedure)) IS DISTINCT FROM '5f4ed81f6ee75a34ce8b8fff44fed050' THEN RAISE EXCEPTION 'ROLLBACK_DEFINITION_MISMATCH: internal.guard_curriculum_matrix_materialized()'; END IF;
 IF md5(pg_get_functiondef('internal.matricula_curricular_eligible_v1(uuid, uuid, uuid)'::regprocedure)) IS DISTINCT FROM 'a97bfef2f2d0931ab0f405106dd91e59' THEN RAISE EXCEPTION 'ROLLBACK_DEFINITION_MISMATCH: internal.matricula_curricular_eligible_v1(uuid, uuid, uuid)'; END IF;
 IF md5(pg_get_functiondef('internal.matricula_curricular_move_guard_v1()'::regprocedure)) IS DISTINCT FROM '9774eb7dff307048d56bd761d0916ff1' THEN RAISE EXCEPTION 'ROLLBACK_DEFINITION_MISMATCH: internal.matricula_curricular_move_guard_v1()'; END IF;
 IF md5(pg_get_functiondef('internal.matricula_curricular_offers_v1(uuid, uuid)'::regprocedure)) IS DISTINCT FROM '1aa89158179c28ad8d9bfe41b3e50187' THEN RAISE EXCEPTION 'ROLLBACK_DEFINITION_MISMATCH: internal.matricula_curricular_offers_v1(uuid, uuid)'; END IF;
 IF md5(pg_get_functiondef('klasse_private.backfill_student_structure(uuid, uuid, uuid, boolean)'::regprocedure)) IS DISTINCT FROM 'de2cf8d94d744cf213ee145e5c676ed7' THEN RAISE EXCEPTION 'ROLLBACK_DEFINITION_MISMATCH: klasse_private.backfill_student_structure(uuid, uuid, uuid, boolean)'; END IF;
 IF md5(pg_get_functiondef('klasse_private.execute_student_staging(uuid, uuid, uuid, text, date)'::regprocedure)) IS DISTINCT FROM 'f8de81a2f9444211485ee8740b03777a' THEN RAISE EXCEPTION 'ROLLBACK_DEFINITION_MISMATCH: klasse_private.execute_student_staging(uuid, uuid, uuid, text, date)'; END IF;
 IF md5(pg_get_functiondef('klasse_private.matricula_curricular_set_v1(uuid, uuid, uuid, uuid[])'::regprocedure)) IS DISTINCT FROM 'b4eab4d0c0d3e9075a7c6aede7601b76' THEN RAISE EXCEPTION 'ROLLBACK_DEFINITION_MISMATCH: klasse_private.matricula_curricular_set_v1(uuid, uuid, uuid, uuid[])'; END IF;
 IF md5(pg_get_functiondef('public.admissao_finalizar_matricula(uuid, uuid, uuid, jsonb, text, text, boolean, text)'::regprocedure)) IS DISTINCT FROM '6848d07dba06edfae368590ecf6ae5da' THEN RAISE EXCEPTION 'ROLLBACK_DEFINITION_MISMATCH: public.admissao_finalizar_matricula(uuid, uuid, uuid, jsonb, text, text, boolean, text)'; END IF;
 IF md5(pg_get_functiondef('public.aprovar_turmas(uuid, uuid[])'::regprocedure)) IS DISTINCT FROM 'e86ce690216825d1e4a7edb19006654a' THEN RAISE EXCEPTION 'ROLLBACK_DEFINITION_MISMATCH: public.aprovar_turmas(uuid, uuid[])'; END IF;
 IF md5(pg_get_functiondef('public.aprovar_turmas(uuid[], uuid)'::regprocedure)) IS DISTINCT FROM 'dedb4a48dfda732b19a2f476581497d1' THEN RAISE EXCEPTION 'ROLLBACK_DEFINITION_MISMATCH: public.aprovar_turmas(uuid[], uuid)'; END IF;
 IF md5(pg_get_functiondef('public.curriculo_install_orchestrated(uuid, text, uuid, boolean, boolean, jsonb, jsonb, text)'::regprocedure)) IS DISTINCT FROM '16c271f557dde2ab9bd9d03207865cbc' THEN RAISE EXCEPTION 'ROLLBACK_DEFINITION_MISMATCH: public.curriculo_install_orchestrated(uuid, text, uuid, boolean, boolean, jsonb, jsonb, text)'; END IF;
 IF md5(pg_get_functiondef('public.curriculo_sync_published_offerings(uuid, uuid, uuid, uuid)'::regprocedure)) IS DISTINCT FROM 'd72f3842dfa1a2fffa20407e3437f3e4' THEN RAISE EXCEPTION 'ROLLBACK_DEFINITION_MISMATCH: public.curriculo_sync_published_offerings(uuid, uuid, uuid, uuid)'; END IF;
 IF md5(pg_get_functiondef('public.gerar_turmas_from_curriculo(uuid, uuid, integer, jsonb)'::regprocedure)) IS DISTINCT FROM '172d9fd340db393917b62f51ee16c184' THEN RAISE EXCEPTION 'ROLLBACK_DEFINITION_MISMATCH: public.gerar_turmas_from_curriculo(uuid, uuid, integer, jsonb)'; END IF;
 IF md5(pg_get_functiondef('public.gerar_turmas_from_curriculo(uuid, uuid, integer, jsonb, text)'::regprocedure)) IS DISTINCT FROM '915f9d34fc7101404fb8c5f82050a3f9' THEN RAISE EXCEPTION 'ROLLBACK_DEFINITION_MISMATCH: public.gerar_turmas_from_curriculo(uuid, uuid, integer, jsonb, text)'; END IF;
 IF md5(pg_get_functiondef('public.importar_alunos_v4(uuid, uuid, text, date)'::regprocedure)) IS DISTINCT FROM '507723f8eb54365bd3c4fae9237e41ab' THEN RAISE EXCEPTION 'ROLLBACK_DEFINITION_MISMATCH: public.importar_alunos_v4(uuid, uuid, text, date)'; END IF;
 IF md5(pg_get_functiondef('public.klasse_guard_matricula_turma_context_v1()'::regprocedure)) IS DISTINCT FROM '4ef08c66b05f30f1ab88d4927226f0b2' THEN RAISE EXCEPTION 'ROLLBACK_DEFINITION_MISMATCH: public.klasse_guard_matricula_turma_context_v1()'; END IF;
 IF md5(pg_get_functiondef('public.prepare_curricula_for_academic_year(uuid, uuid, uuid)'::regprocedure)) IS DISTINCT FROM 'e7c18560ecaae0f2d840bf8086e41232' THEN RAISE EXCEPTION 'ROLLBACK_DEFINITION_MISMATCH: public.prepare_curricula_for_academic_year(uuid, uuid, uuid)'; END IF;
 IF md5(pg_get_functiondef('public.curriculo_create_avaliacoes_for_turmas(uuid, uuid, uuid, uuid)'::regprocedure)) IS DISTINCT FROM '514e65e171c55d2f60061b2ce9b26c36' THEN RAISE EXCEPTION 'ROLLBACK_DEFINITION_MISMATCH: public.curriculo_create_avaliacoes_for_turmas(uuid, uuid, uuid, uuid)'; END IF;
 IF md5(pg_get_functiondef('public.super_admin_install_onboarding_curriculum(uuid, uuid, uuid)'::regprocedure)) IS DISTINCT FROM 'ce740e37773279a3c21086f753f168a4' THEN RAISE EXCEPTION 'ROLLBACK_DEFINITION_MISMATCH: public.super_admin_install_onboarding_curriculum(uuid, uuid, uuid)'; END IF;
 IF md5(pg_get_functiondef('public.tg_fill_turma_disciplinas()'::regprocedure)) IS DISTINCT FROM '52c81ae826991af8543293ae2019a647' THEN RAISE EXCEPTION 'ROLLBACK_DEFINITION_MISMATCH: public.tg_fill_turma_disciplinas()'; END IF;
 IF md5(pg_get_functiondef('public.update_import_configuration(uuid, jsonb, jsonb)'::regprocedure)) IS DISTINCT FROM '9dc3d372807074cbde953aa080dc4dbc' THEN RAISE EXCEPTION 'ROLLBACK_DEFINITION_MISMATCH: public.update_import_configuration(uuid, jsonb, jsonb)'; END IF;
END $verify$;
COMMIT;
