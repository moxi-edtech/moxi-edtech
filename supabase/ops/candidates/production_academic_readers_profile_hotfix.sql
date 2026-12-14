-- Forward-only hotfix for deployed PR #676. No historical replay.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $guard$ BEGIN
 IF (SELECT md5(pg_get_functiondef(oid)) FROM pg_proc WHERE oid=to_regprocedure('public.school_daily_execution_v1(uuid,uuid,date,boolean,uuid,uuid)')) IS DISTINCT FROM '3e73e9d7ca133824f6cc3520e525949b' THEN
  RAISE EXCEPTION 'PRODUCTION_READER_BASELINE_CHANGED: public.school_daily_execution_v1'; END IF;
 IF (SELECT md5(pg_get_functiondef(oid)) FROM pg_proc WHERE oid=to_regprocedure('klasse_private.school_grade_progress_v1(uuid,uuid,uuid,text,text,integer,uuid)')) IS DISTINCT FROM 'ed7e9fee7802c7f86f73d3e9d18e941f' THEN
  RAISE EXCEPTION 'PRODUCTION_READER_BASELINE_CHANGED: klasse_private.school_grade_progress_v1'; END IF;
END $guard$;
CREATE OR REPLACE FUNCTION public.school_daily_execution_v1(p_school uuid,p_year uuid,p_day date,p_summary_only boolean DEFAULT false,p_detail_aula uuid DEFAULT NULL,p_teacher uuid DEFAULT NULL)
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
   t.nome AS turma_nome,c.nome AS classe_nome,d.nome AS disciplina_nome,pf.nome AS professor_nome,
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
  LEFT JOIN public.profiles pf ON pf.user_id=pr.profile_id AND pf.deleted_at IS NULL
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
CREATE OR REPLACE FUNCTION klasse_private.school_grade_progress_v1(p_school uuid,p_year uuid,p_period uuid,p_q text,p_state text,p_offset integer,p_teacher uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $read$
DECLARE a jsonb; role_name text; term integer; year_number integer; result jsonb;
BEGIN
 IF auth.uid() IS NULL OR public.klasse_auth_session_live() IS DISTINCT FROM true
 OR p_school IS DISTINCT FROM public.current_tenant_escola_id()
 THEN RAISE EXCEPTION 'SCHOOL_GRADE_PROGRESS_DENIED' USING ERRCODE='42501'; END IF;
 a:=public.klasse_institutional_membership_authority(p_school); role_name:=a->>'membership_role';
 IF a->>'user_id' IS DISTINCT FROM auth.uid()::text OR a->>'school_id' IS DISTINCT FROM p_school::text
 OR NOT coalesce(CASE WHEN role_name='diretor_pedagogico' THEN a->'capabilities' ? 'grades.read' AND klasse_private.pedagogical_grade_allowed(p_school,'grades.read')
 ELSE role_name IN ('admin_financeiro','admin','admin_escola','diretor','secretaria','admin_secretaria','admin_secretario','staff_admin') END,false)
 THEN RAISE EXCEPTION 'SCHOOL_GRADE_PROGRESS_DENIED' USING ERRCODE='42501'; END IF;
 IF p_offset IS NULL OR p_offset NOT BETWEEN 0 AND 100000 OR p_q IS NULL OR length(p_q)>100
 OR p_state IS NULL OR p_state NOT IN ('todos','concluida','por_concluir','notas_pendentes','sem_alunos','indisponivel')
 THEN RAISE EXCEPTION 'SCHOOL_GRADE_PROGRESS_INVALID' USING ERRCODE='22023'; END IF;
 IF (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=to_regprocedure('public.concluir_pauta_trimestral(uuid,uuid,uuid)')) IS DISTINCT FROM 'ad7b3c46843a1bd7cbebfbdf39a3ee4c'
 THEN RAISE EXCEPTION 'SCHOOL_GRADE_PROGRESS_CONTRACT_CHANGED' USING ERRCODE='55000'; END IF;
 SELECT y.ano,p.numero INTO year_number,term
 FROM public.anos_letivos y JOIN public.periodos_letivos p ON p.ano_letivo_id=y.id AND p.escola_id=y.escola_id
 WHERE y.id=p_year AND y.escola_id=p_school AND y.ativo AND y.arquivado_em IS NULL
 AND p.id=p_period AND p.tipo::text='TRIMESTRE' AND p.offering_id IS NULL AND p.numero BETWEEN 1 AND 3;
 IF NOT FOUND OR (SELECT count(*) FROM public.periodos_letivos p WHERE p.escola_id=p_school AND p.ano_letivo_id=p_year AND p.tipo::text='TRIMESTRE' AND p.offering_id IS NULL AND p.numero=term)<>1
 THEN RAISE EXCEPTION 'SCHOOL_GRADE_PERIOD_DENIED' USING ERRCODE='42501'; END IF;
 WITH offerings AS MATERIALIZED (
  SELECT td.id,td.turma_id,t.nome AS turma_nome,t.turno,cm.disciplina_id,dc.nome AS disciplina_nome,td.professor_id,pf.nome AS professor_nome,
   pc.id AS conclusao_id,pc.concluido_em,pc.total_alunos AS alunos_concluidos,pc.total_componentes AS componentes_concluidos,
   CASE WHEN pc.id IS NULL THEN klasse_private.school_grade_required_components(p_school,td.id) END AS required,
   (t.status_validacao='ativo' AND t.status_fecho='ABERTO' AND NOT EXISTS(
    SELECT 1 FROM public.pautas_oficiais po WHERE po.escola_id=p_school AND po.turma_id=t.id AND po.periodo_letivo_id=p_period AND po.status='SUCCESS')) AS open_class,
   NOT EXISTS(SELECT 1 FROM public.turma_disciplinas other JOIN public.curso_matriz om ON om.id=other.curso_matriz_id AND om.escola_id=other.escola_id
     JOIN public.curso_curriculos oc ON oc.id=om.curso_curriculo_id AND oc.escola_id=om.escola_id
     WHERE other.escola_id=p_school AND other.turma_id=t.id AND other.id<>td.id AND om.disciplina_id=cm.disciplina_id AND om.ativo
       AND oc.ano_letivo_id=p_year AND oc.status='published') AS unique_offering
  FROM public.turma_disciplinas td
  JOIN public.turmas t ON t.id=td.turma_id AND t.escola_id=td.escola_id AND t.session_id=p_year AND t.ano_letivo_id=p_year AND t.ano_letivo=year_number
  JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=td.escola_id AND cm.curso_id=t.curso_id AND cm.classe_id=t.classe_id
  JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=cm.escola_id AND cc.ano_letivo_id=p_year
  LEFT JOIN public.disciplinas_catalogo dc ON dc.id=cm.disciplina_id AND dc.escola_id=p_school
  LEFT JOIN public.professores pr ON pr.id=td.professor_id AND pr.escola_id=p_school
  LEFT JOIN public.profiles pf ON pf.user_id=pr.profile_id AND pf.deleted_at IS NULL
  LEFT JOIN public.pauta_conclusoes pc ON pc.escola_id=p_school AND pc.turma_disciplina_id=td.id AND pc.periodo_letivo_id=p_period
  WHERE td.escola_id=p_school AND (p_teacher IS NULL OR td.professor_id=p_teacher) AND cc_security.allowed_turma(p_school,t.id,year_number)
    AND (pc.id IS NOT NULL OR (cm.ativo AND cc.status='published'))
    AND (pc.id IS NOT NULL OR coalesce(array_length(td.periodos_ativos,1),0)=0 OR term=ANY(td.periodos_ativos))
    AND (p_q='' OR strpos(lower(concat_ws(' ',t.nome,t.turno,dc.nome,pf.nome)),lower(p_q))>0)
 ), roster AS MATERIALIZED (
  SELECT o.id,m.id AS matricula_id,m.aluno_id,cc_security.allowed_aluno(p_school,m.aluno_id) AS visible
  FROM offerings o JOIN public.matriculas m ON m.escola_id=p_school AND m.turma_id=o.turma_id AND m.session_id=p_year
  WHERE o.conclusao_id IS NULL AND o.open_class AND o.unique_offering AND m.ativo IS TRUE
    AND internal.matricula_curricular_eligible_v1(p_school,m.id,o.id)
 ), roster_counts AS (
  SELECT id,count(*) AS total,count(DISTINCT aluno_id) AS students,bool_and(visible IS TRUE) AS all_visible FROM roster GROUP BY id
 ), component_counts AS (
  SELECT o.id,required.tipo,count(r.matricula_id) AS total,
   count(r.matricula_id) FILTER(WHERE EXISTS(SELECT 1 FROM public.notas n
     JOIN public.avaliacoes av ON av.id=n.avaliacao_id AND av.escola_id=n.escola_id
     WHERE n.escola_id=p_school AND n.matricula_id=r.matricula_id AND av.turma_disciplina_id=o.id
      AND av.periodo_letivo_id=p_period AND av.trimestre=term
      AND (upper(trim(av.tipo))=required.tipo OR (required.tipo IN ('NPT','PT') AND upper(trim(av.tipo)) IN ('NPT','PT')))
      AND n.valor IS NOT NULL)) AS recorded
  FROM offerings o CROSS JOIN LATERAL unnest(o.required) required(tipo)
  JOIN roster r ON r.id=o.id
  GROUP BY o.id,required.tipo
 ), totals AS (
  SELECT id,sum(total-recorded)::bigint AS missing,sum(total)::bigint AS expected,
   jsonb_agg(jsonb_build_object('tipo',tipo,'total',total,'registadas',recorded,'pendentes',total-recorded) ORDER BY tipo) AS components
  FROM component_counts GROUP BY id
 ), rows AS MATERIALIZED (
  SELECT o.id,o.turma_id,o.turma_nome,o.turno,o.disciplina_id,o.disciplina_nome,o.professor_id,o.professor_nome,o.concluido_em,
   CASE WHEN o.conclusao_id IS NOT NULL THEN 'concluida'
    WHEN o.open_class IS DISTINCT FROM true OR NOT o.unique_offering OR o.required IS NULL OR cardinality(o.required)=0 OR (r.total IS NOT NULL AND (r.total<>r.students OR NOT r.all_visible)) THEN 'indisponivel'
    WHEN coalesce(r.total,0)=0 THEN 'sem_alunos' WHEN x.missing=0 THEN 'por_concluir' ELSE 'notas_pendentes' END AS estado,
   CASE WHEN o.conclusao_id IS NOT NULL THEN NULL
    WHEN o.open_class IS DISTINCT FROM true THEN 'Registo encerrado, turma inactiva ou pauta oficial emitida; sem recálculo.'
    WHEN NOT o.unique_offering THEN 'Oferta curricular ambígua.'
    WHEN o.required IS NULL OR cardinality(o.required)=0 THEN 'Modelo trimestral por configurar.'
    WHEN r.total IS NOT NULL AND (r.total<>r.students OR NOT r.all_visible) THEN 'Lista curricular por reconciliar ou fora do escopo.'
    ELSE NULL END AS motivo,
   CASE WHEN o.conclusao_id IS NOT NULL THEN o.alunos_concluidos::bigint WHEN r.all_visible AND r.total=r.students THEN r.total END AS alunos,
   CASE WHEN o.conclusao_id IS NOT NULL THEN o.alunos_concluidos::bigint*o.componentes_concluidos WHEN o.open_class AND r.all_visible AND r.total=r.students THEN x.expected END AS expected,
   CASE WHEN o.conclusao_id IS NOT NULL THEN NULL WHEN o.open_class AND r.all_visible AND r.total=r.students THEN x.missing END AS missing,
   CASE WHEN o.open_class AND r.all_visible AND r.total=r.students THEN x.components END AS componentes
  FROM offerings o LEFT JOIN roster_counts r ON r.id=o.id LEFT JOIN totals x ON x.id=o.id
 ), filtered AS MATERIALIZED (
  SELECT * FROM rows WHERE p_state='todos' OR estado=p_state
 ), page AS (
  SELECT * FROM filtered ORDER BY turma_nome NULLS LAST,disciplina_nome NULLS LAST,id LIMIT 50 OFFSET p_offset
 )
 SELECT jsonb_build_object('ok',true,'trimestre',term,'ano',year_number,'total',(SELECT count(*) FROM filtered),
   'summary',(SELECT jsonb_build_object('concluida',count(*) FILTER(WHERE estado='concluida'),'por_concluir',count(*) FILTER(WHERE estado='por_concluir'),
     'notas_pendentes',count(*) FILTER(WHERE estado='notas_pendentes'),'sem_alunos',count(*) FILTER(WHERE estado='sem_alunos'),'indisponivel',count(*) FILTER(WHERE estado='indisponivel')) FROM rows),
   'items',coalesce((SELECT jsonb_agg(to_jsonb(p) ORDER BY turma_nome NULLS LAST,disciplina_nome NULLS LAST,id) FROM page p),'[]'::jsonb))
 INTO result;
 RETURN result;
END $read$;
NOTIFY pgrst,'reload schema';
COMMIT;
