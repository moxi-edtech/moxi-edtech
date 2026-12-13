-- Incremental read-only projection. No new writer, no change to existing RLS.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $guard$
BEGIN
 IF to_regprocedure('public.school_daily_execution_v1(uuid,uuid,date,boolean,uuid,uuid)') IS NOT NULL
 OR to_regprocedure('public.school_daily_execution_v1(uuid,uuid,date,boolean,uuid)') IS NOT NULL
 OR to_regprocedure('klasse_private.school_attendance_coverage_v1(uuid,uuid,date,uuid)') IS NOT NULL
 OR to_regprocedure('public.school_daily_execution_v1(uuid,uuid,date,boolean)') IS NOT NULL
 OR to_regprocedure('klasse_private.school_attendance_coverage_v1(uuid,uuid,date,uuid,uuid)') IS NOT NULL
 OR to_regprocedure('internal.matricula_curricular_eligible_v1(uuid,uuid,uuid)') IS NULL
 OR to_regprocedure('internal.student_private_access_v1(uuid)') IS NULL
 OR to_regprocedure('klasse_private.assert_pedagogical_student_projection(uuid)') IS NULL
 OR to_regprocedure('cc_security.allowed_aluno(uuid,uuid)') IS NULL
 OR to_regprocedure('klasse_private.pedagogical_operation_turma_scope(uuid,text,uuid,uuid)') IS NULL
 OR to_regprocedure('cc_security.allowed_turma(uuid,uuid,integer)') IS NULL
 OR to_regprocedure('public.klasse_auth_session_live()') IS NULL
 OR NOT EXISTS(SELECT 1 FROM pg_class WHERE oid=to_regclass('public.vw_escola_estado_hoje') AND 'security_invoker=true'=ANY(reloptions))
 OR EXISTS(SELECT 1 FROM unnest(ARRAY['turmas','turma_disciplinas','horario_versoes','quadro_horarios','horario_slots','aulas','frequencias','planos_aula','matriculas','alunos']) r(name)
   WHERE NOT EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relname=r.name AND c.relrowsecurity))
 THEN RAISE EXCEPTION 'DAILY_EXECUTION_BASELINE_CHANGED'; END IF;
END $guard$;

-- Narrow private academic projection: the raw matriculas/alunos fences remain
-- intact. Reuses canonical eligibility, institutional authority and student
-- projection guard; no write access and no generic identity/roster endpoint.
CREATE FUNCTION klasse_private.school_attendance_coverage_v1(p_school uuid,p_year uuid,p_day date,p_detail_aula uuid DEFAULT NULL,p_teacher uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $coverage$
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
END $coverage$;
REVOKE ALL ON FUNCTION klasse_private.school_attendance_coverage_v1(uuid,uuid,date,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION klasse_private.school_attendance_coverage_v1(uuid,uuid,date,uuid,uuid) TO authenticated;

CREATE FUNCTION public.school_daily_execution_v1(p_school uuid,p_year uuid,p_day date,p_summary_only boolean DEFAULT false,p_detail_aula uuid DEFAULT NULL,p_teacher uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path='' AS $read$
DECLARE
 authority jsonb;
 role_name text;
 today date:=(statement_timestamp() AT TIME ZONE 'Africa/Luanda')::date;
 plan_available boolean;
 result jsonb;
 coverage_result jsonb;
BEGIN
 IF auth.uid() IS NULL OR public.klasse_auth_session_live() IS DISTINCT FROM true
 OR p_school IS DISTINCT FROM public.current_tenant_escola_id() OR p_year IS NULL OR p_day IS NULL
 THEN RAISE EXCEPTION 'DAILY_EXECUTION_DENIED' USING ERRCODE='42501'; END IF;
 authority:=public.klasse_institutional_membership_authority(p_school);
 role_name:=authority->>'membership_role';
 IF authority->>'user_id' IS DISTINCT FROM auth.uid()::text OR authority->>'school_id' IS DISTINCT FROM p_school::text
 OR NOT coalesce(CASE WHEN role_name='diretor_pedagogico' THEN (authority->'capabilities') ? 'attendance.read'
 WHEN role_name IN ('secretaria','admin_secretaria','admin_secretario','admin_financeiro','admin_escola','admin','staff_admin','diretor') THEN true ELSE false END,false)
 THEN RAISE EXCEPTION 'DAILY_EXECUTION_DENIED' USING ERRCODE='42501'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.anos_letivos y WHERE y.id=p_year AND y.escola_id=p_school)
 THEN RAISE EXCEPTION 'DAILY_EXECUTION_YEAR_DENIED' USING ERRCODE='42501'; END IF;
 coverage_result:=klasse_private.school_attendance_coverage_v1(p_school,p_year,p_day,p_detail_aula,p_teacher);
 IF p_detail_aula IS NOT NULL THEN
  IF coverage_result->'detail' IS NULL OR coverage_result->'detail'='null'::jsonb THEN
   RAISE EXCEPTION 'ATTENDANCE_DETAIL_UNAVAILABLE' USING ERRCODE='42501'; END IF;
  RETURN jsonb_build_object('ok',true,'detail',coverage_result->'detail');
 END IF;
 -- The current weekly publication is not a historical timetable snapshot.
 plan_available:=p_day=today AND p_day=CURRENT_DATE
  AND (role_name<>'diretor_pedagogico' OR (authority->'capabilities') ?& ARRAY['calendar.read','schedules.read'])
  AND EXISTS(SELECT 1 FROM public.anos_letivos y WHERE y.id=p_year AND y.escola_id=p_school AND y.ativo AND y.arquivado_em IS NULL AND p_day BETWEEN y.data_inicio AND y.data_fim)
  AND (SELECT count(*)=1 AND bool_and(hoje_bloqueado_pedagogico IS FALSE AND fase_operacional='REGULAR')
       FROM public.vw_escola_estado_hoje WHERE escola_id=p_school AND session_id=p_year);
 -- Only periods with an authoritative regular-day signal are compared.
 -- The date equality also avoids a UTC/Luanda midnight mismatch.
 plan_available:=coalesce(plan_available,false);
 WITH scoped AS MATERIALIZED (
  SELECT t.id,t.nome,t.classe_id,t.turno,t.curso_id,t.status_validacao,t.status_fecho
  FROM public.turmas t JOIN public.anos_letivos y ON y.id=t.session_id AND y.escola_id=t.escola_id AND t.ano_letivo_id=y.id
  WHERE t.escola_id=p_school AND y.id=p_year AND cc_security.allowed_turma(p_school,t.id,t.ano_letivo)
   AND (role_name<>'diretor_pedagogico' OR klasse_private.pedagogical_operation_turma_scope(p_school,'attendance.read',t.id,y.id))
 ), offerings AS MATERIALIZED (
  SELECT td.id,td.turma_id,td.professor_id,cm.disciplina_id,
   (cm.ativo AND cc.status='published' AND cc.ano_letivo_id=p_year AND cm.curso_id=t.curso_id AND cm.classe_id=t.classe_id) AS canonical
  FROM scoped t JOIN public.turma_disciplinas td ON td.turma_id=t.id AND td.escola_id=p_school
  JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=td.escola_id
  JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=cm.escola_id
 ), scheduled AS MATERIALIZED (
  SELECT q.id AS schedule_id,q.turma_id,q.disciplina_id,q.professor_id,q.slot_id,s.inicio,s.fim,
   (SELECT CASE WHEN count(*)=1 AND bool_and(o.professor_id=q.professor_id) THEN (array_agg(o.id))[1] ELSE NULL END FROM offerings o
     WHERE o.turma_id=q.turma_id AND o.disciplina_id=q.disciplina_id AND o.canonical) AS td_id
  FROM scoped t JOIN public.horario_versoes v ON v.turma_id=t.id AND v.escola_id=p_school AND v.status='publicada'
  JOIN public.quadro_horarios q ON q.versao_id=v.id AND q.turma_id=t.id AND q.escola_id=v.escola_id
  JOIN public.horario_slots s ON s.id=q.slot_id AND s.escola_id=q.escola_id
  WHERE plan_available AND t.status_validacao='ativo' AND t.status_fecho='ABERTO' AND s.dia_semana=extract(isodow FROM p_day) AND NOT coalesce(s.is_intervalo,false)
 ), actual AS MATERIALIZED (
  SELECT a.id,a.turma_disciplina_id,a.professor_id,a.slot_id,a.status,a.inicio_previsto,a.fim_previsto,a.inicio_real,a.fim_real,
    o.turma_id,o.disciplina_id
  FROM offerings o JOIN public.aulas a ON a.turma_disciplina_id=o.id AND a.escola_id=p_school AND a.data=p_day
 ), marks AS MATERIALIZED (
  SELECT f.aula_id,count(DISTINCT f.matricula_id) FILTER(WHERE f.status IN ('presente','falta','atraso')) AS total,
   count(DISTINCT f.matricula_id) FILTER(WHERE f.status='presente') AS presentes,
   count(DISTINCT f.matricula_id) FILTER(WHERE f.status='falta') AS faltas,
   count(DISTINCT f.matricula_id) FILTER(WHERE f.status='atraso') AS atrasos
  FROM actual a JOIN public.frequencias f ON f.aula_id=a.id AND f.escola_id=p_school AND f.data=p_day WHERE p_teacher IS NULL OR a.professor_id=p_teacher GROUP BY f.aula_id
 ), linked AS (
  -- Only an exact offering/slot matches. Daily slotless marks are NOT spread
  -- over multiple lessons, and a mismatched assignment stays visible separately.
  SELECT 'schedule:'||s.schedule_id AS row_id,s.schedule_id,s.turma_id,s.disciplina_id,s.professor_id AS planned_professor_id,s.slot_id,
   s.inicio,s.fim,a.id AS aula_id,a.professor_id,a.status,a.inicio_real,a.fim_real,s.td_id,true AS planned
  FROM scheduled s LEFT JOIN actual a ON a.turma_disciplina_id=s.td_id AND a.slot_id=s.slot_id
  UNION ALL
  SELECT 'actual:'||a.id,NULL::uuid,a.turma_id,a.disciplina_id,NULL::uuid,a.slot_id,a.inicio_previsto,a.fim_previsto,
   a.id,a.professor_id,a.status,a.inicio_real,a.fim_real,a.turma_disciplina_id,false
  FROM actual a WHERE NOT EXISTS(SELECT 1 FROM scheduled s WHERE s.td_id=a.turma_disciplina_id AND s.slot_id=a.slot_id)
 ), rows AS MATERIALIZED (
  SELECT l.row_id AS id,l.aula_id,l.planned,l.turma_id,l.disciplina_id,l.slot_id,t.classe_id,t.turno,
   t.nome AS turma_nome,c.nome AS classe_nome,d.nome AS disciplina_nome,pr.nome AS professor_nome,
   l.planned_professor_id, l.professor_id AS actual_professor_id, coalesce(l.professor_id,l.planned_professor_id) AS professor_id,l.inicio AS inicio_previsto,l.fim AS fim_previsto,l.inicio_real,l.fim_real,
   CASE WHEN l.aula_id IS NOT NULL THEN l.status WHEN l.td_id IS NULL THEN 'contexto_inconsistente'
     WHEN l.fim <= (statement_timestamp() AT TIME ZONE 'Africa/Luanda')::time THEN 'sem_registo' ELSE 'agendada' END AS status,
   CASE WHEN l.aula_id IS NULL THEN 'sem_ocorrencia' ELSE coalesce(coverage_result->'coverage'->l.aula_id::text->>'state','indisponivel') END AS attendance_state,
   coverage_result->'coverage'->l.aula_id::text AS attendance_coverage,
   (l.aula_id IS NOT NULL AND coverage_result->'coverage'->l.aula_id::text->>'state' IN ('sem_registo','parcial') AND l.status NOT IN ('cancelada','nao_realizada')
     AND (l.status='finalizada' OR p_day<today OR (p_day=today AND l.fim IS NOT NULL AND l.fim<=(statement_timestamp() AT TIME ZONE 'Africa/Luanda')::time))) AS attendance_attention,
   jsonb_build_object('total',coalesce(m.total,0),'presentes',coalesce(m.presentes,0),'faltas',coalesce(m.faltas,0),'atrasos',coalesce(m.atrasos,0)) AS presencas,
   CASE WHEN p.id IS NOT NULL THEN jsonb_build_object('status',p.status,'tema',p.tema) ELSE NULL END AS plano_aula
  FROM linked l JOIN scoped t ON t.id=l.turma_id
  LEFT JOIN public.classes c ON c.id=t.classe_id AND c.escola_id=p_school
  LEFT JOIN public.disciplinas_catalogo d ON d.id=l.disciplina_id AND d.escola_id=p_school
  LEFT JOIN public.professores pr ON pr.id=coalesce(l.professor_id,l.planned_professor_id) AND pr.escola_id=p_school
  LEFT JOIN marks m ON m.aula_id=l.aula_id
  LEFT JOIN LATERAL (SELECT p.id,p.status,p.tema FROM public.planos_aula p WHERE NOT p_summary_only AND (role_name<>'diretor_pedagogico' OR (authority->'capabilities') ? 'lessons.review') AND p.escola_id=p_school AND p.aula_id=l.aula_id ORDER BY p.updated_at DESC,p.id LIMIT 1) p ON true
  WHERE p_teacher IS NULL OR l.professor_id=p_teacher OR l.planned_professor_id=p_teacher
 )
 SELECT jsonb_build_object('ok',true,'data',p_day,'schedule_available',plan_available,
 'coverage_available',coverage_result->'available',
 'items',CASE WHEN p_summary_only THEN '[]'::jsonb ELSE coalesce((SELECT jsonb_agg(to_jsonb(r) ORDER BY r.inicio_previsto NULLS LAST,r.turma_nome,r.id) FROM rows r),'[]'::jsonb) END,
 'summary',jsonb_build_object('previstas', (SELECT count(*) FROM rows WHERE planned AND (p_teacher IS NULL OR planned_professor_id=p_teacher)),
 'registadas',(SELECT count(*) FROM rows WHERE (p_teacher IS NULL OR actual_professor_id=p_teacher) AND aula_id IS NOT NULL),
 'sem_registo',(SELECT count(*) FROM rows WHERE status='sem_registo' AND (p_teacher IS NULL OR professor_id=p_teacher)),
 'contexto_inconsistente',(SELECT count(*) FROM rows WHERE status='contexto_inconsistente' AND (p_teacher IS NULL OR professor_id=p_teacher)),
 'agendada',(SELECT count(*) FROM rows WHERE status='agendada' AND (p_teacher IS NULL OR professor_id=p_teacher)),
 'aguardando_confirmacao',(SELECT count(*) FROM rows WHERE (p_teacher IS NULL OR actual_professor_id=p_teacher) AND status='aguardando_confirmacao'),
 'em_andamento',(SELECT count(*) FROM rows WHERE (p_teacher IS NULL OR actual_professor_id=p_teacher) AND status='em_andamento'),
 'finalizada',(SELECT count(*) FROM rows WHERE (p_teacher IS NULL OR actual_professor_id=p_teacher) AND status='finalizada'),
 'nao_realizada',(SELECT count(*) FROM rows WHERE (p_teacher IS NULL OR actual_professor_id=p_teacher) AND status='nao_realizada'),
 'cancelada',(SELECT count(*) FROM rows WHERE (p_teacher IS NULL OR actual_professor_id=p_teacher) AND status='cancelada'),
 'chamadas_sem_registo',CASE WHEN (coverage_result->>'available')::boolean THEN (SELECT count(*) FROM rows WHERE (p_teacher IS NULL OR actual_professor_id=p_teacher) AND attendance_attention AND attendance_state='sem_registo') END,
 'chamadas_parciais',CASE WHEN (coverage_result->>'available')::boolean THEN (SELECT count(*) FROM rows WHERE (p_teacher IS NULL OR actual_professor_id=p_teacher) AND attendance_attention AND attendance_state='parcial') END,
 'chamadas_completas',CASE WHEN (coverage_result->>'available')::boolean THEN (SELECT count(*) FROM rows WHERE (p_teacher IS NULL OR actual_professor_id=p_teacher) AND attendance_state='completa') END,
 'chamadas_indisponiveis',(SELECT count(*) FROM rows WHERE (p_teacher IS NULL OR actual_professor_id=p_teacher) AND aula_id IS NOT NULL AND status NOT IN ('cancelada','nao_realizada') AND attendance_state='indisponivel')))
 INTO result;
 RETURN result;
END $read$;
REVOKE ALL ON FUNCTION public.school_daily_execution_v1(uuid,uuid,date,boolean,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.school_daily_execution_v1(uuid,uuid,date,boolean,uuid,uuid) TO authenticated;
COMMIT;
