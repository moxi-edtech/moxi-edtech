-- Dedicated synthetic dependency tables for exact curricular writer and
-- production reader definitions in the disposable phase-2 database.
ALTER TABLE public.matriculas ADD COLUMN ativo boolean NOT NULL DEFAULT true;
ALTER TABLE public.turmas ADD COLUMN classe_id uuid,ADD COLUMN curso_id uuid;
ALTER TABLE public.turma_disciplinas ADD COLUMN curso_matriz_id uuid;
ALTER TABLE internal.matricula_curricular_opcoes ADD COLUMN turma_disciplina_id uuid,ADD COLUMN escola_id uuid,
 ADD COLUMN turma_id uuid,ADD COLUMN session_id uuid,ADD COLUMN curso_matriz_id uuid,ADD COLUMN revision uuid,ADD COLUMN selected boolean;
CREATE TABLE public.curso_curriculos(id uuid PRIMARY KEY,escola_id uuid,ano_letivo_id uuid,status text);
CREATE TABLE public.curso_matriz(id uuid PRIMARY KEY,escola_id uuid,curso_curriculo_id uuid,disciplina_id uuid,
 obrigatoria boolean,grupo_opcao_turma text,ativo boolean,classe_id uuid,curso_id uuid);
CREATE TABLE public.disciplinas_catalogo(id uuid PRIMARY KEY,escola_id uuid,nome text);
CREATE TABLE internal.boletim_refresh_state(singleton boolean,refreshed_version int,dirty_version int);
CREATE TABLE public.notas(matricula_id uuid);
CREATE TABLE public.lancamentos(matricula_id uuid);
CREATE TABLE public.notas_avaliacoes(matricula_id uuid);
CREATE TABLE public.exame_resultados(matricula_id uuid);
CREATE TABLE public.historico_anos(matricula_id uuid);
CREATE TABLE public.dependencias_academicas_transicao(matricula_destino_id uuid,matricula_origem_id uuid);
CREATE TABLE public.pauta_conclusoes(escola_id uuid,turma_disciplina_id uuid,periodo_letivo_id uuid);
CREATE TABLE public.pautas_oficiais(escola_id uuid,turma_id uuid,periodo_letivo_id uuid,status text);
ALTER TABLE public.audit_logs ADD COLUMN user_id uuid,ADD COLUMN acao text,ADD COLUMN tabela text,
 ADD COLUMN registro_id text,ADD COLUMN before jsonb,ADD COLUMN after jsonb;
CREATE FUNCTION internal.student_private_access_v1(s uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT internal.klasse_grade_staff(s) $$;
-- Replace the reduced synthetic eligibility double with the exact installed signature.
DROP FUNCTION internal.matricula_curricular_eligible_v1(uuid,uuid,uuid);
SET check_function_bodies=false;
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
       AND o.curso_matriz_id=cm.id AND cm.obrigatoria=false AND cm.grupo_opcao_turma IS NULL))
 OR EXISTS(SELECT 1 FROM internal.matricula_curricular_offers_v1(p_school,p_enrollment) f
   WHERE NOT f.obrigatoria AND NOT EXISTS(SELECT 1 FROM internal.matricula_curricular_opcoes o
     WHERE o.matricula_id=p_enrollment AND o.turma_disciplina_id=f.offering_id))
 THEN RAISE EXCEPTION 'CURRICULAR_SELECTION_CONTEXT_CHANGED' USING ERRCODE='40001'; END IF;
 RETURN EXISTS(SELECT 1 FROM internal.matricula_curricular_offers_v1(p_school,p_enrollment) f
   WHERE f.offering_id=p_offering AND f.selected);
END $function$;
REVOKE ALL ON FUNCTION internal.matricula_curricular_eligible_v1(uuid,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;


CREATE OR REPLACE FUNCTION internal.matricula_curricular_enabled_v1()
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$ SELECT true $function$;
REVOKE ALL ON FUNCTION internal.matricula_curricular_enabled_v1() FROM PUBLIC,anon,authenticated,service_role;


CREATE OR REPLACE FUNCTION internal.matricula_curricular_offers_v1(p_school uuid, p_enrollment uuid)
 RETURNS TABLE(offering_id uuid, disciplina_id uuid, matrix_id uuid, obrigatoria boolean, selected boolean)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
 SELECT td.id,cm.disciplina_id,cm.id,(cm.obrigatoria IS DISTINCT FROM false OR cm.grupo_opcao_turma IS NOT NULL),
   CASE WHEN (cm.obrigatoria IS DISTINCT FROM false OR cm.grupo_opcao_turma IS NOT NULL) OR NOT internal.matricula_curricular_enabled_v1() THEN true
        WHEN NOT EXISTS(SELECT 1 FROM internal.matricula_curricular_opcoes x WHERE x.matricula_id=m.id) THEN true
        ELSE coalesce(o.selected,false) END
 FROM public.matriculas m
 JOIN public.turma_disciplinas td ON td.escola_id=m.escola_id AND td.turma_id=m.turma_id
 JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=td.escola_id
 LEFT JOIN internal.matricula_curricular_opcoes o ON o.matricula_id=m.id AND o.turma_disciplina_id=td.id
 AND o.escola_id=m.escola_id AND o.turma_id=m.turma_id AND o.session_id=m.session_id AND o.curso_matriz_id=cm.id
 WHERE m.id=p_enrollment AND m.escola_id=p_school
$function$;
REVOKE ALL ON FUNCTION internal.matricula_curricular_offers_v1(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;


CREATE OR REPLACE FUNCTION klasse_private.matricula_curricular_get_v1(p_escola_id uuid, p_matricula_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE m public.matriculas%ROWTYPE; items jsonb; rev uuid; n int;
BEGIN
 IF auth.uid() IS NULL OR NOT (internal.student_private_access_v1(p_escola_id)
    OR internal.klasse_grade_portal_owner(p_escola_id,p_matricula_id))
 THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE='42501'; END IF;
 SELECT * INTO m FROM public.matriculas WHERE id=p_matricula_id AND escola_id=p_escola_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE='42501'; END IF;
 SELECT count(DISTINCT o.revision),(array_agg(o.revision))[1] INTO n,rev
 FROM internal.matricula_curricular_opcoes o WHERE o.matricula_id=m.id;
 IF n>1 THEN RAISE EXCEPTION 'CURRICULAR_SELECTION_CONFLICT' USING ERRCODE='40001'; END IF;
 IF n=1 AND internal.matricula_curricular_enabled_v1() AND (EXISTS(
   SELECT 1 FROM internal.matricula_curricular_opcoes o WHERE o.matricula_id=m.id
   AND NOT EXISTS(SELECT 1 FROM internal.matricula_curricular_offers_v1(m.escola_id,m.id) f
    WHERE f.offering_id=o.turma_disciplina_id AND f.matrix_id=o.curso_matriz_id AND NOT f.obrigatoria
      AND o.escola_id=m.escola_id AND o.turma_id=m.turma_id AND o.session_id=m.session_id)
 ) OR EXISTS(SELECT 1 FROM internal.matricula_curricular_offers_v1(m.escola_id,m.id) f WHERE NOT f.obrigatoria AND NOT EXISTS(SELECT 1 FROM internal.matricula_curricular_opcoes o WHERE o.matricula_id=m.id AND o.turma_disciplina_id=f.offering_id))) THEN RAISE EXCEPTION 'CURRICULAR_SELECTION_CONTEXT_CHANGED' USING ERRCODE='40001'; END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object('offering_id',f.offering_id,'disciplina_id',f.disciplina_id,
   'nome',d.nome,'obrigatoria',f.obrigatoria,'selected',f.selected) ORDER BY d.nome,f.offering_id),'[]'::jsonb)
 INTO items FROM internal.matricula_curricular_offers_v1(m.escola_id,m.id) f
 JOIN public.disciplinas_catalogo d ON d.id=f.disciplina_id AND d.escola_id=m.escola_id;
 RETURN jsonb_build_object('enabled',internal.matricula_curricular_enabled_v1(),'revision',rev,'items',items)
 || CASE WHEN internal.student_private_access_v1(p_escola_id)
 THEN jsonb_build_object('boletim_ready',CASE WHEN n=0 THEN true ELSE coalesce((SELECT refreshed_version=dirty_version FROM internal.boletim_refresh_state WHERE singleton),false) END)
 ELSE '{}'::jsonb END;
END $function$;
REVOKE ALL ON FUNCTION klasse_private.matricula_curricular_get_v1(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION klasse_private.matricula_curricular_get_v1(uuid,uuid) TO authenticated;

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
 WHERE td.escola_id=m.escola_id AND td.turma_id=m.turma_id AND cm.obrigatoria=false AND cm.grupo_opcao_turma IS NULL AND cm.ativo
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
REVOKE ALL ON FUNCTION klasse_private.matricula_curricular_set_v1(uuid,uuid,uuid,uuid[]) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION klasse_private.matricula_curricular_set_v1(uuid,uuid,uuid,uuid[]) TO authenticated;

CREATE OR REPLACE FUNCTION public.matricula_curricular_get_v1(p_escola_id uuid, p_matricula_id uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
 SELECT klasse_private.matricula_curricular_get_v1(p_escola_id,p_matricula_id)
$function$;
REVOKE ALL ON FUNCTION public.matricula_curricular_get_v1(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.matricula_curricular_get_v1(uuid,uuid) TO service_role,authenticated;

CREATE OR REPLACE FUNCTION public.matricula_curricular_set_v1(p_escola_id uuid, p_matricula_id uuid, p_revision uuid, p_selected uuid[])
 RETURNS jsonb
 LANGUAGE sql
 SET search_path TO ''
AS $function$
 SELECT klasse_private.matricula_curricular_set_v1(p_escola_id,p_matricula_id,p_revision,p_selected)
$function$;
REVOKE ALL ON FUNCTION public.matricula_curricular_set_v1(uuid,uuid,uuid,uuid[]) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.matricula_curricular_set_v1(uuid,uuid,uuid,uuid[]) TO service_role,authenticated;

CREATE OR REPLACE FUNCTION klasse_private.school_attendance_coverage_v1(p_school uuid, p_year uuid, p_day date, p_detail_aula uuid DEFAULT NULL::uuid, p_teacher uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE a jsonb; role_name text; result jsonb; can_names boolean:=false;
BEGIN
 IF auth.uid() IS NULL OR public.klasse_auth_session_live() IS DISTINCT FROM true
 OR p_school IS DISTINCT FROM public.current_tenant_escola_id() OR p_year IS NULL OR p_day IS NULL
 THEN RAISE EXCEPTION 'ATTENDANCE_COVERAGE_DENIED' USING ERRCODE='42501'; END IF;
 a:=public.klasse_institutional_membership_authority(p_school);
 role_name:=a->>'membership_role';
 IF a->>'user_id' IS DISTINCT FROM auth.uid()::text OR a->>'school_id' IS DISTINCT FROM p_school::text
 OR NOT coalesce(CASE WHEN role_name='diretor_pedagogico' THEN a->'capabilities' ? 'attendance.read'
 ELSE role_name IN ('secretaria','admin_secretaria','admin_secretario','admin_financeiro','admin_escola','admin','staff_admin','diretor') END,false)
 THEN RAISE EXCEPTION 'ATTENDANCE_COVERAGE_DENIED' USING ERRCODE='42501'; END IF;
 -- Without a dated roster snapshot we cannot reconstruct historical membership.
 IF p_day IS DISTINCT FROM (statement_timestamp() AT TIME ZONE 'Africa/Luanda')::date
 OR NOT EXISTS(SELECT 1 FROM public.anos_letivos y WHERE y.escola_id=p_school AND y.id=p_year AND y.ativo AND y.arquivado_em IS NULL AND p_day BETWEEN y.data_inicio AND y.data_fim)
 THEN RETURN jsonb_build_object('available',false,'coverage','{}'::jsonb,'detail',NULL); END IF;
 IF p_detail_aula IS NOT NULL THEN
  IF role_name='diretor_pedagogico' THEN
   PERFORM klasse_private.assert_pedagogical_student_projection(p_school);
   can_names:=true;
  ELSE can_names:=internal.student_private_access_v1(p_school);
  END IF;
  IF NOT coalesce(can_names,false) THEN RAISE EXCEPTION 'ATTENDANCE_NAMES_DENIED' USING ERRCODE='42501'; END IF;
 END IF;
 WITH scoped_offerings AS MATERIALIZED (
  SELECT td.id,td.turma_id
  FROM public.turma_disciplinas td
  JOIN public.turmas t ON t.id=td.turma_id AND t.escola_id=td.escola_id
  JOIN public.anos_letivos y ON y.id=t.session_id AND y.id=t.ano_letivo_id AND y.escola_id=t.escola_id AND y.ano=t.ano_letivo
  JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=td.escola_id AND cm.curso_id=t.curso_id AND cm.classe_id=t.classe_id
  JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=cm.escola_id AND cc.ano_letivo_id=y.id
  WHERE td.escola_id=p_school AND y.id=p_year AND t.status_validacao='ativo' AND t.status_fecho='ABERTO'
   AND cm.ativo AND cc.status='published' AND cc_security.allowed_turma(p_school,t.id,y.ano)
   AND (role_name<>'diretor_pedagogico' OR klasse_private.pedagogical_operation_turma_scope(p_school,'attendance.read',t.id,y.id))
   AND NOT EXISTS(SELECT 1 FROM public.turma_disciplinas x JOIN public.curso_matriz xm ON xm.id=x.curso_matriz_id AND xm.escola_id=x.escola_id
      JOIN public.curso_curriculos xc ON xc.id=xm.curso_curriculo_id AND xc.escola_id=xm.escola_id
      WHERE x.escola_id=p_school AND x.turma_id=t.id AND x.id<>td.id AND xm.disciplina_id=cm.disciplina_id
       AND xm.curso_id=t.curso_id AND xm.classe_id=t.classe_id AND xm.ativo AND xc.ano_letivo_id=y.id AND xc.status='published')
 ), occurrences AS MATERIALIZED (
  SELECT l.id,l.turma_disciplina_id,o.turma_id FROM public.aulas l
  JOIN scoped_offerings o ON o.id=l.turma_disciplina_id
  WHERE l.escola_id=p_school AND l.data=p_day AND (p_teacher IS NULL OR l.professor_id=p_teacher) AND l.status NOT IN ('cancelada','nao_realizada')
   AND (p_detail_aula IS NULL OR l.id=p_detail_aula)
 ), roster AS MATERIALIZED (
  SELECT o.turma_disciplina_id,m.id AS matricula_id,m.aluno_id
  FROM (SELECT DISTINCT turma_disciplina_id,turma_id FROM occurrences) o
  JOIN public.matriculas m ON m.escola_id=p_school AND m.turma_id=o.turma_id AND m.session_id=p_year
  WHERE m.ativo AND m.status IN ('ativo','ativa','active')
   AND internal.matricula_curricular_eligible_v1(p_school,m.id,o.turma_disciplina_id)
 ), expected AS (
  SELECT turma_disciplina_id,count(*) AS total,count(DISTINCT aluno_id) AS students FROM roster GROUP BY turma_disciplina_id
 ), registered AS MATERIALIZED (
  SELECT DISTINCT l.id AS aula_id,r.matricula_id FROM occurrences l
  JOIN public.frequencias f ON f.escola_id=p_school AND f.aula_id=l.id AND f.data=p_day
  JOIN roster r ON r.turma_disciplina_id=l.turma_disciplina_id AND r.matricula_id=f.matricula_id
  WHERE f.status IN ('presente','falta','atraso')
 ), coverage AS (
  SELECT l.id,coalesce(e.total,0) AS expected,count(reg.matricula_id) AS marked,
   coalesce(e.total,0)-count(reg.matricula_id) AS missing,
   CASE WHEN coalesce(e.total,0)=0 OR e.total<>e.students THEN 'indisponivel'
     WHEN count(reg.matricula_id)=e.total THEN 'completa'
     WHEN count(reg.matricula_id)=0 THEN 'sem_registo' ELSE 'parcial' END AS state
  FROM occurrences l LEFT JOIN expected e ON e.turma_disciplina_id=l.turma_disciplina_id
  LEFT JOIN registered reg ON reg.aula_id=l.id GROUP BY l.id,e.total,e.students
 ), missing_students AS (
  SELECT r.matricula_id,coalesce(nullif(st.nome_completo,''),st.nome) AS nome
  FROM occurrences l JOIN coverage c ON c.id=l.id AND c.state<>'indisponivel'
  JOIN roster r ON r.turma_disciplina_id=l.turma_disciplina_id
  JOIN public.alunos st ON st.id=r.aluno_id AND st.escola_id=p_school AND st.deleted_at IS NULL
  WHERE p_detail_aula IS NOT NULL AND l.id=p_detail_aula AND can_names
   AND cc_security.allowed_aluno(p_school,st.id)
   AND NOT EXISTS(SELECT 1 FROM registered reg WHERE reg.aula_id=l.id AND reg.matricula_id=r.matricula_id)
 )
 SELECT jsonb_build_object('available',true,'coverage',coalesce((SELECT jsonb_object_agg(c.id,to_jsonb(c)-'id') FROM coverage c),'{}'::jsonb),
  'detail',(SELECT jsonb_build_object('aula_id',c.id,'expected',c.expected,'marked',c.marked,'missing',c.missing,'state',c.state,
    'students',coalesce((SELECT jsonb_agg(to_jsonb(st) ORDER BY st.nome,st.matricula_id) FROM missing_students st),'[]'::jsonb),
    'names_complete',(c.state<>'indisponivel' AND (SELECT count(*)=c.missing FROM missing_students))) FROM coverage c WHERE c.id=p_detail_aula))
 INTO result;
 RETURN result;
END $function$;
REVOKE ALL ON FUNCTION klasse_private.school_attendance_coverage_v1(uuid,uuid,date,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION klasse_private.school_attendance_coverage_v1(uuid,uuid,date,uuid,uuid) TO authenticated;

CREATE OR REPLACE FUNCTION internal.shared_attendance_member_v1(p_escola_id uuid, p_turma_id uuid, p_disciplina_id uuid, p_data date, p_presencas jsonb, p_occurrence uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
 v_actor uuid:=auth.uid();
 v_school uuid:=public.current_tenant_escola_id();
 v_slot uuid;
 v_td uuid; v_professor uuid; v_year uuid; v_period uuid; v_aula uuid;
 v_portal boolean:=jsonb_typeof(p_presencas)='object';
 v_rows jsonb; v_normalized jsonb; v_key text; v_hash text; v_receipt jsonb; v_result jsonb;
 v_expected integer; v_distinct integer; v_roster integer; v_matched integer; v_inserted integer; v_updated integer;
 v_eligible uuid[]; v_new_matriculas uuid[];
 v_mode text:=coalesce(p_presencas->>'mode','write');
 v_base text; v_day_key text; v_day_revision text; v_official jsonb; v_closed boolean;
 v_scope constant text:='professor_attendance_atomic_v1';
BEGIN
 IF v_actor IS NULL OR public.klasse_auth_session_live() IS DISTINCT FROM true
 OR v_school IS NULL OR p_escola_id IS DISTINCT FROM v_school
 OR public.user_has_role_in_school(v_school,ARRAY['professor','admin','admin_escola']) IS DISTINCT FROM true
 THEN RAISE EXCEPTION 'ATTENDANCE_SCOPE_DENIED' USING ERRCODE='42501'; END IF;
 IF p_turma_id IS NULL OR p_disciplina_id IS NULL OR p_data IS NULL THEN
 RAISE EXCEPTION 'ATTENDANCE_CONTEXT_INVALID' USING ERRCODE='22023'; END IF;
 IF v_mode NOT IN ('write','snapshot','receipt') OR (v_mode<>'write' AND NOT v_portal) THEN
  RAISE EXCEPTION 'ATTENDANCE_MODE_INVALID' USING ERRCODE='22023'; END IF;
 IF v_portal AND (p_presencas->>'actor_id')::uuid IS DISTINCT FROM v_actor THEN
  RAISE EXCEPTION 'ATTENDANCE_SCOPE_DENIED' USING ERRCODE='42501'; END IF;
 IF v_mode<>'snapshot' THEN
 v_rows:=CASE WHEN v_portal THEN p_presencas->'presencas' ELSE p_presencas END;
 IF jsonb_typeof(v_rows) IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'ATTENDANCE_PAYLOAD_INVALID' USING ERRCODE='22023'; END IF;
 IF jsonb_array_length(v_rows) NOT BETWEEN (CASE WHEN p_occurrence IS NULL THEN 1 ELSE 0 END) AND 1000 THEN RAISE EXCEPTION 'ATTENDANCE_PAYLOAD_INVALID' USING ERRCODE='22023'; END IF;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(v_rows) e
   WHERE jsonb_typeof(e) IS DISTINCT FROM 'object' OR e->>'aluno_id' IS NULL OR e->>'status' IS NULL
   OR e->>'status' NOT IN ('presente','falta','atraso')) THEN
 RAISE EXCEPTION 'ATTENDANCE_MARK_REQUIRED' USING ERRCODE='22023'; END IF;
 SELECT count(*),count(DISTINCT r.aluno_id),coalesce(jsonb_agg(jsonb_build_object('aluno_id',r.aluno_id,'status',r.status) ORDER BY r.aluno_id),'[]'::jsonb)
 INTO v_expected,v_distinct,v_normalized FROM jsonb_to_recordset(v_rows) r(aluno_id uuid,status text);
 IF v_expected<>v_distinct THEN RAISE EXCEPTION 'ATTENDANCE_DUPLICATE_STUDENT' USING ERRCODE='22023'; END IF;
 IF v_portal THEN
  IF length(coalesce(p_presencas->>'mutation_id','')) NOT BETWEEN 1 AND 200
  OR coalesce(p_presencas->>'base_version','') !~ '^[a-f0-9]{64}$'
  THEN RAISE EXCEPTION 'ATTENDANCE_BASE_REQUIRED' USING ERRCODE='22023'; END IF;
  v_key:='mutation:'||v_actor::text||':'||(p_presencas->>'mutation_id');
  -- Bind the original request, not the current academic state. A receipt is
  -- readable by its live actor even after closure, but never grants a new write.
  v_hash:=encode(sha256(convert_to(jsonb_build_array(v_school,v_actor,p_presencas->>'professor_id',p_presencas->>'ano_letivo_id',p_turma_id,coalesce(p_presencas->>'requested_disciplina_id',p_disciplina_id::text),p_data,p_presencas->>'base_version',v_normalized)::text,'UTF8')),'hex');
  IF p_occurrence IS NOT NULL THEN
   v_hash:=encode(sha256(convert_to(jsonb_build_array(v_hash,p_occurrence)::text,'UTF8')),'hex');
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(v_scope||':'||v_school::text||':'||v_key,0));
  SELECT result INTO v_receipt FROM public.idempotency_keys WHERE escola_id=v_school AND scope=v_scope AND key=v_key;
  IF FOUND THEN
   IF v_receipt->>'hash' IS DISTINCT FROM v_hash OR v_receipt->'response' IS NULL
   THEN RAISE EXCEPTION 'ATTENDANCE_MUTATION_CONFLICT' USING ERRCODE='PT409'; END IF;
   RETURN (v_receipt->'response')||jsonb_build_object('replayed',true);
  END IF;
  IF v_mode='receipt' THEN RETURN jsonb_build_object('found',false); END IF;
 END IF;
 END IF;


 -- Scope the exact canonical published offering; reject ambiguous offerings.
 BEGIN
  SELECT td.id,td.professor_id,y.id INTO STRICT v_td,v_professor,v_year
  FROM public.turma_disciplinas td JOIN public.turmas t ON t.id=td.turma_id AND t.escola_id=td.escola_id
  JOIN public.anos_letivos y ON y.id=t.session_id AND y.id=t.ano_letivo_id AND y.escola_id=t.escola_id
  JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=td.escola_id AND cm.curso_id=t.curso_id AND cm.classe_id=t.classe_id
  JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=cm.escola_id AND cc.ano_letivo_id=y.id
  WHERE td.escola_id=v_school AND td.turma_id=p_turma_id AND cm.disciplina_id=p_disciplina_id
    AND cm.ativo AND cc.status='published' AND y.ativo AND y.arquivado_em IS NULL
    AND t.status_fecho='ABERTO' AND t.status_validacao='ativo'
    AND cc_security.allowed_turma(v_school,t.id,t.ano_letivo)
  FOR SHARE OF td,t,y,cm,cc;
 EXCEPTION WHEN no_data_found THEN RAISE EXCEPTION 'ATTENDANCE_OFFERING_DENIED' USING ERRCODE='42501';
 WHEN too_many_rows THEN RAISE EXCEPTION 'ATTENDANCE_OFFERING_AMBIGUOUS' USING ERRCODE='PT409'; END;
 IF v_portal OR public.user_has_role_in_school(v_school,ARRAY['admin','admin_escola']) IS DISTINCT FROM true THEN
  IF public.user_has_role_in_school(v_school,ARRAY['professor']) IS DISTINCT FROM true
  OR NOT EXISTS(SELECT 1 FROM public.professores pr WHERE pr.id=v_professor AND pr.escola_id=v_school AND pr.profile_id=v_actor)
  THEN RAISE EXCEPTION 'ATTENDANCE_TEACHER_DENIED' USING ERRCODE='42501'; END IF;
 END IF;
 IF v_portal THEN
  IF (p_presencas->>'professor_id')::uuid IS DISTINCT FROM v_professor
  OR (p_presencas->>'ano_letivo_id')::uuid IS DISTINCT FROM v_year
  OR (p_presencas->>'turma_disciplina_id')::uuid IS DISTINCT FROM v_td
  THEN RAISE EXCEPTION 'ATTENDANCE_CONTEXT_CHANGED' USING ERRCODE='42501'; END IF;
 END IF;

 IF p_occurrence IS NOT NULL THEN
  SELECT m.slot_id INTO v_slot
  FROM internal.shared_attendance_occurrence_members m
  JOIN internal.shared_attendance_occurrences o ON o.id=m.occurrence_id
  WHERE o.id=p_occurrence AND o.school_id=v_school AND o.year_id=v_year
    AND o.attendance_day=p_data AND o.subject_id=p_disciplina_id
    AND o.professor_id=v_professor AND o.begins_at<=statement_timestamp()
    AND m.turma_id=p_turma_id AND m.turma_disciplina_id=v_td;
  IF NOT FOUND THEN RAISE EXCEPTION 'SHARED_ATTENDANCE_MEMBER_DENIED' USING ERRCODE='42501'; END IF;
 END IF;

 BEGIN
  SELECT p.id INTO STRICT v_period FROM public.periodos_letivos p
  JOIN public.anos_letivos y ON y.id=p.ano_letivo_id AND y.escola_id=p.escola_id
  WHERE p.escola_id=v_school AND p.ano_letivo_id=v_year AND p.tipo::text='TRIMESTRE' AND p.offering_id IS NULL
    AND p_data BETWEEN p.data_inicio AND p.data_fim
    AND (y.ano<2026 OR EXISTS(
      SELECT 1 FROM public.calendario_templates ct JOIN public.calendario_template_items ci ON ci.template_id=ct.id
      JOIN public.calendarios_oficiais_anos c ON c.ano_base=y.ano
      WHERE ct.id=p.source_template_id AND ci.id=p.source_item_id AND ct.ano_base=y.ano AND ct.calendario_canonico_ano=y.ano
        AND ct.is_oficial AND ct.estado='PUBLICADO' AND c.estado='PUBLICADO'
        AND p.source_version=c.versao_documento AND ct.versao_documento=c.versao_documento
        AND ci.tipo::text='PERIODO_LETIVO' AND ci.numero=p.numero AND ci.data_inicio=p.data_inicio
        AND ci.data_fim=p.data_fim AND ci.peso IS NOT DISTINCT FROM p.peso
        AND ct.data_inicio=c.data_inicio AND ct.data_fim=c.data_fim AND y.data_inicio=c.data_inicio AND y.data_fim=c.data_fim
    )) FOR SHARE OF p;
 EXCEPTION WHEN no_data_found OR too_many_rows THEN RAISE EXCEPTION 'ATTENDANCE_PERIOD_INVALID' USING ERRCODE='PT409'; END;
 IF p_occurrence IS NULL AND v_portal AND (p_presencas->>'periodo_letivo_id')::uuid IS DISTINCT FROM v_period
 THEN RAISE EXCEPTION 'ATTENDANCE_PERIOD_CHANGED' USING ERRCODE='PT409'; END IF;
 -- Serialize this canonical writer for a daily occurrence.
 PERFORM pg_advisory_xact_lock(hashtextextended('attendance-day:'||v_school::text||':'||v_td::text||':'||p_data::text,0));
 PERFORM pg_advisory_xact_lock_shared(hashtextextended('attendance-period:'||v_school::text||':'||p_turma_id::text||':'||v_period::text,0));
 v_closed:=EXISTS(SELECT 1 FROM public.frequencia_status_periodo f WHERE f.escola_id=v_school AND f.turma_id=p_turma_id AND f.periodo_letivo_id=v_period);
 IF v_closed AND v_mode<>'snapshot' THEN RAISE EXCEPTION 'ATTENDANCE_PERIOD_CLOSED' USING ERRCODE='PT409'; END IF;
 SELECT array_agg(m.id ORDER BY m.id),count(*) INTO v_eligible,v_roster
 FROM public.matriculas m
 WHERE m.escola_id=v_school AND m.turma_id=p_turma_id AND m.session_id=v_year
 AND m.ativo AND m.status IN ('ativo','ativa','active')
 AND internal.matricula_curricular_eligible_v1(v_school,m.id,v_td);
 BEGIN
  SELECT a.id INTO STRICT v_aula FROM public.aulas a
  WHERE a.escola_id=v_school AND a.turma_disciplina_id=v_td AND a.data=p_data
  AND a.shared_attendance_occurrence_id IS NOT DISTINCT FROM p_occurrence
  AND (p_occurrence IS NULL OR a.slot_id=v_slot)
  FOR UPDATE;
 EXCEPTION WHEN no_data_found THEN v_aula:=NULL;
 WHEN too_many_rows THEN RAISE EXCEPTION 'ATTENDANCE_LESSON_AMBIGUOUS' USING ERRCODE='PT409'; END;

 v_day_key:='day:'||v_td::text||':'||p_data::text;
 IF p_occurrence IS NOT NULL THEN v_day_key:=v_day_key||':shared:'||p_occurrence::text; END IF;
 SELECT result->>'revision' INTO v_day_revision FROM public.idempotency_keys WHERE escola_id=v_school AND scope=v_scope AND key=v_day_key;
 SELECT coalesce(jsonb_agg(jsonb_build_object('matricula_id',f.matricula_id,'status',f.status) ORDER BY f.matricula_id),'[]'::jsonb)
 INTO v_official FROM public.frequencias f WHERE f.escola_id=v_school AND f.aula_id=v_aula AND f.data=p_data;
 v_base:=encode(sha256(convert_to(jsonb_build_array(v_td,v_period,v_aula,v_eligible,v_official,v_day_revision)::text,'UTF8')),'hex');
 IF p_occurrence IS NOT NULL THEN
  v_base:=encode(sha256(convert_to(jsonb_build_array(v_base,p_occurrence)::text,'UTF8')),'hex');
 END IF;
 IF v_mode='snapshot' THEN
  RETURN (CASE WHEN p_occurrence IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('turmaNome',
    (SELECT t.nome FROM public.turmas t WHERE t.id=p_turma_id AND t.escola_id=v_school),
    'cursoNome',(SELECT c.nome FROM public.turmas t JOIN public.cursos c ON c.id=t.curso_id AND c.escola_id=t.escola_id
      WHERE t.id=p_turma_id AND t.escola_id=v_school),
    'students',coalesce((SELECT jsonb_agg(jsonb_build_object('alunoId',m.aluno_id,'matriculaId',m.id,'nome',a.nome) ORDER BY a.nome,m.id)
      FROM public.matriculas m JOIN public.alunos a ON a.id=m.aluno_id AND a.escola_id=m.escola_id
      WHERE m.escola_id=v_school AND m.id=ANY(v_eligible)),'[]'::jsonb)) END)||
    jsonb_build_object('ok',true,'base_version',v_base,'closed',v_closed,'marks',
    coalesce((SELECT jsonb_object_agg(m.aluno_id,f.status) FROM public.frequencias f JOIN public.matriculas m ON m.id=f.matricula_id
    WHERE f.escola_id=v_school AND f.aula_id=v_aula AND f.data=p_data AND m.id=ANY(v_eligible)),'{}'::jsonb));
 END IF;
 IF v_portal AND p_presencas->>'base_version' IS DISTINCT FROM v_base THEN
  RAISE EXCEPTION 'ATTENDANCE_VERSION_CONFLICT' USING ERRCODE='PT409'; END IF;
 SELECT count(*) INTO v_matched FROM public.matriculas m JOIN jsonb_to_recordset(v_normalized) r(aluno_id uuid,status text) ON r.aluno_id=m.aluno_id
 WHERE m.id=ANY(v_eligible);
 IF v_matched<>v_expected OR (v_portal AND v_roster<>v_expected)
 OR EXISTS(SELECT 1 FROM public.matriculas m WHERE m.id=ANY(v_eligible) GROUP BY m.aluno_id HAVING count(*)>1)
 THEN RAISE EXCEPTION 'ATTENDANCE_ROSTER_CHANGED' USING ERRCODE='PT409'; END IF;


 IF v_aula IS NULL THEN
  IF p_occurrence IS NOT NULL AND EXISTS(SELECT 1 FROM public.aulas a WHERE a.escola_id=v_school
     AND a.turma_disciplina_id=v_td AND a.data=p_data AND a.slot_id=v_slot
     AND a.shared_attendance_occurrence_id IS DISTINCT FROM p_occurrence)
  THEN RAISE EXCEPTION 'SHARED_ATTENDANCE_EXISTING_SLOT' USING ERRCODE='PT409'; END IF;
  INSERT INTO public.aulas(escola_id,turma_disciplina_id,data,created_by,professor_id,slot_id,shared_attendance_occurrence_id)
  VALUES(v_school,v_td,p_data,v_actor,v_professor,v_slot,p_occurrence) RETURNING id INTO v_aula;
 END IF;

 -- Partitioned attendance parents cannot return system columns (xmax).
 -- The unique key arbitrates inserts; the canonical attendance-day lock
 -- serializes both legacy and grouped writers for the same offering/day.
 -- Update only the exact submitted existing rows, preserving their UUIDs.
 WITH written AS (
  INSERT INTO public.frequencias(escola_id,matricula_id,data,aula_id,status,periodo_letivo_id)
  SELECT v_school,m.id,p_data,v_aula,r.status,v_period FROM public.matriculas m
  JOIN jsonb_to_recordset(v_normalized) r(aluno_id uuid,status text) ON r.aluno_id=m.aluno_id WHERE m.id=ANY(v_eligible)
  ON CONFLICT(escola_id,matricula_id,data,aula_id) DO NOTHING
  RETURNING matricula_id
 )
 SELECT count(*),coalesce(array_agg(matricula_id),'{}'::uuid[]) INTO v_inserted,v_new_matriculas FROM written;
 UPDATE public.frequencias f SET status=r.status
 FROM public.matriculas m JOIN jsonb_to_recordset(v_normalized) r(aluno_id uuid,status text) ON r.aluno_id=m.aluno_id
 WHERE f.escola_id=v_school AND f.matricula_id=m.id AND f.data=p_data AND f.aula_id=v_aula
 AND f.periodo_letivo_id=v_period AND m.escola_id=v_school AND m.turma_id=p_turma_id
 AND m.id=ANY(v_eligible) AND NOT (m.id=ANY(v_new_matriculas));
 GET DIAGNOSTICS v_updated=ROW_COUNT;
 IF v_inserted+v_updated<>v_expected THEN RAISE EXCEPTION 'ATTENDANCE_WRITE_INCOMPLETE' USING ERRCODE='PT409'; END IF;
 INSERT INTO public.audit_logs(escola_id,actor_id,action,entity,portal,details)
 VALUES(v_school,v_actor,'FREQUENCIA_UPSERT_BATCH','frequencias','professor',
 jsonb_build_object('aula_id',v_aula,'turma_id',p_turma_id,'disciplina_id',p_disciplina_id,'data',p_data,'inserted_count',v_inserted,'updated_count',v_updated));
 -- Each canonical write changes the version, including legacy partial writes.
 INSERT INTO public.idempotency_keys(escola_id,scope,key,result)
 VALUES(v_school,v_scope,v_day_key,jsonb_build_object('revision',gen_random_uuid()))
 ON CONFLICT(escola_id,scope,key) DO UPDATE SET result=EXCLUDED.result;
 v_result:=jsonb_build_object('ok',true,'inserted',v_inserted,'updated',v_updated,'replayed',false);
 IF v_portal THEN
  INSERT INTO public.idempotency_keys(escola_id,scope,key,result)
  VALUES(v_school,v_scope,v_key,jsonb_build_object('hash',v_hash,'response',v_result));
 END IF;
 RETURN v_result;
END $function$;
REVOKE ALL ON FUNCTION internal.shared_attendance_member_v1(uuid,uuid,uuid,date,jsonb,uuid) FROM PUBLIC,anon,authenticated,service_role;

SET check_function_bodies=true;
-- Synthetic one tracked and one untracked enrollment, no pre-existing marks.
DO $seed$
DECLARE s uuid:='00000000-0000-4000-8000-000000000001'; y uuid:='00000000-0000-4000-8000-000000000002'; c uuid:='00000000-0000-4000-8000-000000000081';
 m uuid:='00000000-0000-4000-8000-000000000090'; student uuid:='00000000-0000-4000-8000-000000000091';
 f uuid:='00000000-0000-4000-8000-000000000092'; opt uuid:='00000000-0000-4000-8000-000000000093';
 fm uuid:='00000000-0000-4000-8000-000000000094'; om uuid:='00000000-0000-4000-8000-000000000095';
 fd uuid:='00000000-0000-4000-8000-000000000096'; od uuid:='00000000-0000-4000-8000-000000000097';
 curriculum uuid:='00000000-0000-4000-8000-000000000098'; cl uuid:='00000000-0000-4000-8000-000000000099'; course uuid:='00000000-0000-4000-8000-000000000100';
 u uuid:='00000000-0000-4000-8000-000000000009'; earlier timestamptz:=clock_timestamp()-interval '1 minute';
 day date:=(earlier AT TIME ZONE 'Africa/Luanda')::date;
BEGIN
 UPDATE public.turmas SET classe_id=cl,curso_id=course WHERE id=c;
 INSERT INTO public.curso_curriculos VALUES(curriculum,s,y,'published');
 INSERT INTO public.disciplinas_catalogo VALUES(fd,s,'Obrigatória'),(od,s,'Opcional');
 INSERT INTO public.curso_matriz VALUES(fm,s,curriculum,fd,true,NULL,true,cl,course),(om,s,curriculum,od,false,NULL,true,cl,course);
 INSERT INTO public.turma_disciplinas(id,escola_id,turma_id,curso_matriz_id) VALUES(f,s,c,fm),(opt,s,c,om);
 INSERT INTO public.matriculas(id,escola_id,aluno_id,turma_id,session_id,ano_letivo)
 VALUES(m,s,student,c,y,extract(year from day)),('00000000-0000-4000-8000-000000000101',s,'00000000-0000-4000-8000-000000000102',c,y,extract(year from day));
 INSERT INTO internal.academic_class_membership_events_v1(school_id,enrollment_id,student_id,academic_year_id,seq,target_class_id,effective_at,effective_local_date,event_kind,actor_id,tx)
 VALUES(s,m,student,y,1,c,earlier,day,'observed',u,104);
END $seed$;
