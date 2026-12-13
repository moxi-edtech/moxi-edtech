-- Incremental read-only projection. No new writer, no change to existing RLS.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $guard$
BEGIN
 IF to_regprocedure('public.school_daily_execution_v1(uuid,uuid,date,boolean)') IS NOT NULL
 OR to_regprocedure('klasse_private.pedagogical_operation_turma_scope(uuid,text,uuid,uuid)') IS NULL
 OR to_regprocedure('cc_security.allowed_turma(uuid,uuid,integer)') IS NULL
 OR to_regprocedure('public.klasse_auth_session_live()') IS NULL
 OR NOT EXISTS(SELECT 1 FROM pg_class WHERE oid=to_regclass('public.vw_escola_estado_hoje') AND 'security_invoker=true'=ANY(reloptions))
 OR EXISTS(SELECT 1 FROM unnest(ARRAY['turmas','turma_disciplinas','horario_versoes','quadro_horarios','horario_slots','aulas','frequencias','planos_aula']) r(name)
   WHERE NOT EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relname=r.name AND c.relrowsecurity))
 THEN RAISE EXCEPTION 'DAILY_EXECUTION_BASELINE_CHANGED'; END IF;
END $guard$;

CREATE FUNCTION public.school_daily_execution_v1(p_school uuid,p_year uuid,p_day date,p_summary_only boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path='' AS $read$
DECLARE
 authority jsonb;
 role_name text;
 today date:=(statement_timestamp() AT TIME ZONE 'Africa/Luanda')::date;
 plan_available boolean;
 result jsonb;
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
  FROM actual a JOIN public.frequencias f ON f.aula_id=a.id AND f.escola_id=p_school AND f.data=p_day GROUP BY f.aula_id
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
   coalesce(l.professor_id,l.planned_professor_id) AS professor_id,l.inicio AS inicio_previsto,l.fim AS fim_previsto,l.inicio_real,l.fim_real,
   CASE WHEN l.aula_id IS NOT NULL THEN l.status WHEN l.td_id IS NULL THEN 'contexto_inconsistente'
     WHEN l.fim <= (statement_timestamp() AT TIME ZONE 'Africa/Luanda')::time THEN 'sem_registo' ELSE 'agendada' END AS status,
   CASE WHEN l.aula_id IS NULL THEN 'sem_ocorrencia' WHEN coalesce(m.total,0)=0 THEN 'sem_registo' ELSE 'registos_existentes' END AS attendance_state,
   (l.aula_id IS NOT NULL AND coalesce(m.total,0)=0 AND l.status NOT IN ('cancelada','nao_realizada')
     AND (l.status='finalizada' OR p_day<today OR (p_day=today AND l.fim IS NOT NULL AND l.fim<=(statement_timestamp() AT TIME ZONE 'Africa/Luanda')::time))) AS attendance_attention,
   jsonb_build_object('total',coalesce(m.total,0),'presentes',coalesce(m.presentes,0),'faltas',coalesce(m.faltas,0),'atrasos',coalesce(m.atrasos,0)) AS presencas,
   CASE WHEN p.id IS NOT NULL THEN jsonb_build_object('status',p.status,'tema',p.tema) ELSE NULL END AS plano_aula
  FROM linked l JOIN scoped t ON t.id=l.turma_id
  LEFT JOIN public.classes c ON c.id=t.classe_id AND c.escola_id=p_school
  LEFT JOIN public.disciplinas_catalogo d ON d.id=l.disciplina_id AND d.escola_id=p_school
  LEFT JOIN public.professores pr ON pr.id=coalesce(l.professor_id,l.planned_professor_id) AND pr.escola_id=p_school
  LEFT JOIN marks m ON m.aula_id=l.aula_id
  LEFT JOIN LATERAL (SELECT p.id,p.status,p.tema FROM public.planos_aula p WHERE NOT p_summary_only AND p.escola_id=p_school AND p.aula_id=l.aula_id ORDER BY p.updated_at DESC,p.id LIMIT 1) p ON true
 )
 SELECT jsonb_build_object('ok',true,'data',p_day,'schedule_available',plan_available,
 'items',CASE WHEN p_summary_only THEN '[]'::jsonb ELSE coalesce((SELECT jsonb_agg(to_jsonb(r) ORDER BY r.inicio_previsto NULLS LAST,r.turma_nome,r.id) FROM rows r),'[]'::jsonb) END,
 'summary',jsonb_build_object('previstas', (SELECT count(*) FROM rows WHERE planned),
 'registadas',(SELECT count(*) FROM rows WHERE aula_id IS NOT NULL),
 'sem_registo',(SELECT count(*) FROM rows WHERE status='sem_registo'),
 'contexto_inconsistente',(SELECT count(*) FROM rows WHERE status='contexto_inconsistente'),
 'agendada',(SELECT count(*) FROM rows WHERE status='agendada'),
 'aguardando_confirmacao',(SELECT count(*) FROM rows WHERE status='aguardando_confirmacao'),
 'em_andamento',(SELECT count(*) FROM rows WHERE status='em_andamento'),
 'finalizada',(SELECT count(*) FROM rows WHERE status='finalizada'),
 'nao_realizada',(SELECT count(*) FROM rows WHERE status='nao_realizada'),
 'cancelada',(SELECT count(*) FROM rows WHERE status='cancelada'),
 'chamadas_sem_registo',(SELECT count(*) FROM rows WHERE attendance_attention)))
 INTO result;
 RETURN result;
END $read$;
REVOKE ALL ON FUNCTION public.school_daily_execution_v1(uuid,uuid,date,boolean) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.school_daily_execution_v1(uuid,uuid,date,boolean) TO authenticated;
COMMIT;
