-- Draft candidate: one-pass academic report v4 on exact current production core; run only on separately reconciled homologation first. No historical replay.
BEGIN;
DO $guard$
DECLARE r record;
BEGIN
 FOR r IN SELECT * FROM (VALUES
   ('klasse_private.school_grade_progress_core_v1(uuid,uuid,uuid,text,text,integer,uuid,boolean)','5a5d859d403fc1ed44bd0436182e8768'),
   ('public.grade_deadline_job_snapshot_v1(uuid)','6e16b2cefcc84d30c1400faec3dc6c6c'),
   ('public.concluir_pauta_trimestral(uuid,uuid,uuid)','73ccad71a3e23cc4436c249026db4d8d'),
   ('klasse_private.pauta_components_v2(uuid,uuid,jsonb,integer)','69ba9ecf0a57b68dea3625361b9a4ee6'),
   ('internal.matricula_curricular_enabled_v1()','54e8a284fbc2158f1623eef63c7ce2bf'),
   ('internal.matricula_curricular_eligible_v1(uuid,uuid,uuid)','0817a715039b5f430cd6e06854a10f50'),
   ('internal.raa_general_period_components_v1(jsonb,integer)','19d592b6ceb375e9208ee41608189ca8'),
   ('klasse_private.school_grade_required_components(uuid,uuid)','6d0992831603788717ad2df272d05f8d'),
   ('klasse_private.school_grade_pauta_read_v1(uuid,uuid,uuid,uuid,uuid,integer,boolean)','8cb91ea16833422f4681cb3863b3f48b'),
   ('klasse_private.school_grade_progress_v1(uuid,uuid,uuid,text,text,integer,uuid)','ea181e195e3e5f25bf8b3a5a815cf3db')
 ) f(sig,hash) LOOP
  IF (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=to_regprocedure(r.sig)) IS DISTINCT FROM r.hash THEN
   RAISE EXCEPTION 'GRADE_DEADLINE_ACADEMIC_REPORT_V4_BASELINE_CHANGED: %',r.sig;
  END IF;
 END LOOP;
 IF to_regprocedure('klasse_private.school_grade_progress_impl_v2(uuid,uuid,uuid,text,text,integer,uuid,boolean,integer)') IS NOT NULL OR to_regprocedure('public.grade_deadline_email_recipient_allowed_v1(uuid,uuid,uuid,text,text)') IS NOT NULL THEN RAISE EXCEPTION 'GRADE_DEADLINE_ACADEMIC_REPORT_V4_ALREADY_EXISTS'; END IF;
 IF EXISTS (SELECT 1 FROM pg_proc WHERE oid IN (to_regprocedure('klasse_private.school_grade_progress_core_v1(uuid,uuid,uuid,text,text,integer,uuid,boolean)'),to_regprocedure('public.grade_deadline_job_snapshot_v1(uuid)')) AND (proowner IS DISTINCT FROM 'postgres'::regrole OR NOT prosecdef OR provolatile <> 's' OR proconfig IS DISTINCT FROM ARRAY['search_path=""'])) THEN RAISE EXCEPTION 'GRADE_DEADLINE_ACADEMIC_REPORT_V4_CONTRACT_CHANGED'; END IF;
 IF has_function_privilege('anon','klasse_private.school_grade_progress_core_v1(uuid,uuid,uuid,text,text,integer,uuid,boolean)','EXECUTE') OR has_function_privilege('authenticated','klasse_private.school_grade_progress_core_v1(uuid,uuid,uuid,text,text,integer,uuid,boolean)','EXECUTE') OR has_function_privilege('service_role','klasse_private.school_grade_progress_core_v1(uuid,uuid,uuid,text,text,integer,uuid,boolean)','EXECUTE')
 OR has_function_privilege('anon','public.grade_deadline_job_snapshot_v1(uuid)','EXECUTE') OR has_function_privilege('authenticated','public.grade_deadline_job_snapshot_v1(uuid)','EXECUTE') OR NOT has_function_privilege('service_role','public.grade_deadline_job_snapshot_v1(uuid)','EXECUTE') THEN RAISE EXCEPTION 'GRADE_DEADLINE_ACADEMIC_REPORT_V4_ACL_CHANGED'; END IF;
END $guard$;
CREATE FUNCTION klasse_private.school_grade_progress_impl_v2(p_school uuid, p_year uuid, p_period uuid, p_q text, p_state text, p_offset integer, p_teacher uuid, p_all_visible boolean, p_limit integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE term integer; year_number integer; result jsonb; v_all_visible boolean; v_curricular_enabled boolean;
BEGIN
 IF p_limit IS DISTINCT FROM 50 AND (p_limit IS NOT NULL OR p_offset IS DISTINCT FROM 0 OR p_teacher IS NOT NULL OR p_all_visible IS DISTINCT FROM true OR p_q IS DISTINCT FROM '' OR p_state IS DISTINCT FROM 'todos' OR current_setting('role',true) IS DISTINCT FROM 'service_role') THEN RAISE EXCEPTION 'SCHOOL_GRADE_PROGRESS_LIMIT_DENIED' USING ERRCODE='42501'; END IF;
 IF p_offset IS NULL OR p_offset NOT BETWEEN 0 AND 100000 OR p_q IS NULL OR length(p_q)>100
 OR p_state IS NULL OR p_state NOT IN ('todos','concluida','por_concluir','notas_pendentes','sem_alunos','indisponivel')
 THEN RAISE EXCEPTION 'SCHOOL_GRADE_PROGRESS_INVALID' USING ERRCODE='22023'; END IF;
 IF (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=to_regprocedure('public.concluir_pauta_trimestral(uuid,uuid,uuid)')) IS DISTINCT FROM '73ccad71a3e23cc4436c249026db4d8d'
 THEN RAISE EXCEPTION 'SCHOOL_GRADE_PROGRESS_CONTRACT_CHANGED' USING ERRCODE='55000'; END IF;
 SELECT y.ano,p.numero INTO year_number,term
 FROM public.anos_letivos y JOIN public.periodos_letivos p ON p.ano_letivo_id=y.id AND p.escola_id=y.escola_id
 WHERE y.id=p_year AND y.escola_id=p_school AND y.ativo AND y.arquivado_em IS NULL
 AND p.id=p_period AND p.tipo::text='TRIMESTRE' AND p.offering_id IS NULL AND p.numero BETWEEN 1 AND 3;
 IF NOT FOUND OR (SELECT count(*) FROM public.periodos_letivos p WHERE p.escola_id=p_school AND p.ano_letivo_id=p_year AND p.tipo::text='TRIMESTRE' AND p.offering_id IS NULL AND p.numero=term)<>1
 THEN RAISE EXCEPTION 'SCHOOL_GRADE_PERIOD_DENIED' USING ERRCODE='42501'; END IF;
 v_all_visible := p_all_visible;
 v_curricular_enabled := internal.matricula_curricular_enabled_v1();
 WITH offerings_raw AS MATERIALIZED (
  SELECT td.id,td.turma_id,t.nome AS turma_nome,t.turno,t.classe_num AS turma_classe_num,t.letra AS turma_letra,cu.nome AS turma_curso_nome,cm.disciplina_id,dc.nome AS disciplina_nome,td.professor_id,pf.nome AS professor_nome,
   pc.id AS conclusao_id,pc.concluido_em,pc.total_alunos AS alunos_concluidos,pc.total_componentes AS componentes_concluidos,
   t.curso_id,t.classe_id,cm.avaliacao_mode,cm.avaliacao_modelo_id,cm.avaliacao_disciplina_id,td.avaliacao_modelo_snapshot,
   (t.status_validacao='ativo' AND t.status_fecho='ABERTO' AND NOT EXISTS(
    SELECT 1 FROM public.pautas_oficiais po WHERE po.escola_id=p_school AND po.turma_id=t.id AND po.periodo_letivo_id=p_period AND po.status='SUCCESS')) AS open_class,
   NOT EXISTS(SELECT 1 FROM public.turma_disciplinas other JOIN public.curso_matriz om ON om.id=other.curso_matriz_id AND om.escola_id=other.escola_id
     JOIN public.curso_curriculos oc ON oc.id=om.curso_curriculo_id AND oc.escola_id=om.escola_id
     WHERE other.escola_id=p_school AND other.turma_id=t.id AND other.id<>td.id AND om.disciplina_id=cm.disciplina_id AND om.ativo
       AND oc.ano_letivo_id=p_year AND oc.status='published') AS unique_offering
  FROM public.turma_disciplinas td
  JOIN public.turmas t ON t.id=td.turma_id AND t.escola_id=td.escola_id AND t.session_id=p_year AND t.ano_letivo_id=p_year AND t.ano_letivo=year_number
  LEFT JOIN public.cursos cu ON cu.id=t.curso_id AND cu.escola_id=p_school
  JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=td.escola_id AND cm.curso_id=t.curso_id AND cm.classe_id=t.classe_id
  JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=cm.escola_id AND cc.ano_letivo_id=p_year
  LEFT JOIN public.disciplinas_catalogo dc ON dc.id=cm.disciplina_id AND dc.escola_id=p_school
  LEFT JOIN public.professores pr ON pr.id=td.professor_id AND pr.escola_id=p_school
  LEFT JOIN public.profiles pf ON pf.user_id=pr.profile_id AND pf.deleted_at IS NULL
  LEFT JOIN public.pauta_conclusoes pc ON pc.escola_id=p_school AND pc.turma_disciplina_id=td.id AND pc.periodo_letivo_id=p_period
  WHERE td.escola_id=p_school AND (p_teacher IS NULL OR td.professor_id=p_teacher)
    AND (v_all_visible OR cc_security.allowed_turma(p_school,t.id,year_number))
    AND (pc.id IS NOT NULL OR (cm.ativo AND cc.status='published'))
    AND (pc.id IS NOT NULL OR coalesce(array_length(td.periodos_ativos,1),0)=0 OR term=ANY(td.periodos_ativos))
    AND (p_q='' OR strpos(lower(concat_ws(' ',t.nome,t.turno,dc.nome,pf.nome)),lower(p_q))>0)
 ), model_keys AS MATERIALIZED (
  SELECT curso_id,classe_id,avaliacao_mode,avaliacao_modelo_id,avaliacao_disciplina_id,avaliacao_modelo_snapshot,
   klasse_private.pauta_components_v2(p_school,(array_agg(id ORDER BY id))[1],avaliacao_modelo_snapshot,term) AS required
  FROM offerings_raw WHERE open_class
  GROUP BY curso_id,classe_id,avaliacao_mode,avaliacao_modelo_id,avaliacao_disciplina_id,avaliacao_modelo_snapshot
 ), offerings AS MATERIALIZED (
  SELECT o.*, k.required
  FROM offerings_raw o
  LEFT JOIN model_keys k ON o.open_class
   AND k.curso_id=o.curso_id AND k.classe_id=o.classe_id
   AND k.avaliacao_mode IS NOT DISTINCT FROM o.avaliacao_mode
   AND k.avaliacao_modelo_id IS NOT DISTINCT FROM o.avaliacao_modelo_id
   AND k.avaliacao_disciplina_id IS NOT DISTINCT FROM o.avaliacao_disciplina_id
   AND k.avaliacao_modelo_snapshot IS NOT DISTINCT FROM o.avaliacao_modelo_snapshot
 ), opcao_matriculas AS MATERIALIZED (
  SELECT DISTINCT op.matricula_id FROM internal.matricula_curricular_opcoes op
  JOIN public.matriculas m ON m.id=op.matricula_id AND m.escola_id=p_school AND m.session_id=p_year
  WHERE v_curricular_enabled
 ), roster AS MATERIALIZED (
  SELECT o.id,m.id AS matricula_id,m.aluno_id
  FROM offerings o JOIN public.matriculas m ON m.escola_id=p_school AND m.turma_id=o.turma_id AND m.session_id=p_year
  LEFT JOIN opcao_matriculas op ON op.matricula_id=m.id
  WHERE o.open_class AND o.unique_offering AND m.ativo IS TRUE
    AND (op.matricula_id IS NULL OR internal.matricula_curricular_eligible_v1(p_school,m.id,o.id))
 ), aluno_visible AS MATERIALIZED (
  SELECT DISTINCT aluno_id,cc_security.allowed_aluno(p_school,aluno_id) AS visible
  FROM roster WHERE NOT v_all_visible
 ), roster_counts AS (
  SELECT r.id,count(*) AS total,count(DISTINCT r.aluno_id) AS students,
   (v_all_visible OR bool_and(v.visible IS TRUE)) AS all_visible
  FROM roster r LEFT JOIN aluno_visible v ON v.aluno_id=r.aluno_id GROUP BY r.id
 ), recorded AS MATERIALIZED (
  SELECT DISTINCT n.matricula_id,av.turma_disciplina_id AS offering_id,
   CASE WHEN upper(trim(av.tipo)) IN ('NPT','PT') THEN 'NPT' ELSE upper(trim(av.tipo)) END AS tipo_norm
  FROM public.notas n
  JOIN public.avaliacoes av ON av.id=n.avaliacao_id AND av.escola_id=n.escola_id
  JOIN offerings o ON o.id=av.turma_disciplina_id AND o.open_class
  WHERE n.escola_id=p_school AND av.periodo_letivo_id=p_period AND av.trimestre=term
    AND (n.valor IS NOT NULL OR n.is_isento)
 ), component_counts AS (
  SELECT o.id,required.tipo,count(r.matricula_id) AS total,
   count(r.matricula_id) FILTER(WHERE rec.matricula_id IS NOT NULL) AS recorded
  FROM offerings o CROSS JOIN LATERAL unnest(o.required) required(tipo)
  JOIN roster r ON r.id=o.id
  LEFT JOIN recorded rec ON rec.matricula_id=r.matricula_id AND rec.offering_id=o.id
   AND rec.tipo_norm=CASE WHEN required.tipo IN ('NPT','PT') THEN 'NPT' ELSE required.tipo END
  GROUP BY o.id,required.tipo
 ), missing_student_rows AS MATERIALIZED (
  -- One row per offering and identified pupil with at least one missing
  -- required component. Same roster, component-model and recorded-note
  -- contract as the canonical progress counts. No pupil IDs leave SQL.
  SELECT DISTINCT o.id,r.aluno_id
  FROM offerings o CROSS JOIN LATERAL unnest(o.required) required(tipo)
  JOIN roster r ON r.id=o.id
  LEFT JOIN recorded rec ON rec.matricula_id=r.matricula_id AND rec.offering_id=o.id
   AND rec.tipo_norm=CASE WHEN required.tipo IN ('NPT','PT') THEN 'NPT' ELSE required.tipo END
  WHERE rec.matricula_id IS NULL AND r.aluno_id IS NOT NULL
 ), alunos_sem_notas AS (
  SELECT id,count(*)::bigint AS alunos_sem_notas
  FROM missing_student_rows GROUP BY id
 ), totals AS (
  SELECT id,sum(total-recorded)::bigint AS missing,sum(total)::bigint AS expected,
   jsonb_agg(jsonb_build_object('tipo',tipo,'total',total,'registadas',recorded,'pendentes',total-recorded) ORDER BY tipo) AS components
  FROM component_counts GROUP BY id
 ), rows AS MATERIALIZED (
  SELECT o.id,o.turma_id,o.turma_nome,o.turno,o.turma_classe_num,o.turma_letra,o.turma_curso_nome,o.disciplina_id,o.disciplina_nome,o.professor_id,o.professor_nome,
   CASE WHEN o.open_class IS NOT TRUE OR (o.unique_offering AND r.all_visible AND r.total=r.students AND x.missing=0) THEN o.concluido_em END AS concluido_em,
   CASE WHEN o.conclusao_id IS NOT NULL AND o.open_class IS NOT TRUE THEN 'concluida'
    WHEN o.open_class IS DISTINCT FROM true OR NOT o.unique_offering OR o.required IS NULL OR cardinality(o.required)=0 OR (r.total IS NOT NULL AND (r.total<>r.students OR NOT r.all_visible)) THEN 'indisponivel'
    WHEN coalesce(r.total,0)=0 THEN 'sem_alunos' WHEN x.missing=0 AND o.conclusao_id IS NOT NULL THEN 'concluida' WHEN x.missing=0 THEN 'por_concluir' ELSE 'notas_pendentes' END AS estado,
   CASE WHEN o.conclusao_id IS NOT NULL AND o.open_class IS NOT TRUE THEN NULL
    WHEN o.open_class IS DISTINCT FROM true THEN 'Registo encerrado, turma inactiva ou pauta oficial emitida; sem recálculo.'
    WHEN NOT o.unique_offering THEN 'Oferta curricular ambígua.'
    WHEN o.required IS NULL OR cardinality(o.required)=0 THEN 'Modelo trimestral por configurar.'
    WHEN r.total IS NOT NULL AND (r.total<>r.students OR NOT r.all_visible) THEN 'Lista curricular por reconciliar ou fora do escopo.'
    ELSE NULL END AS motivo,
   CASE WHEN o.conclusao_id IS NOT NULL AND o.open_class IS NOT TRUE THEN o.alunos_concluidos::bigint WHEN r.all_visible AND r.total=r.students THEN r.total END AS alunos,
   CASE WHEN o.conclusao_id IS NOT NULL AND o.open_class IS NOT TRUE THEN o.alunos_concluidos::bigint*o.componentes_concluidos WHEN o.open_class AND r.all_visible AND r.total=r.students THEN x.expected END AS expected,
   CASE WHEN o.conclusao_id IS NOT NULL AND o.open_class IS NOT TRUE THEN NULL WHEN o.open_class AND r.all_visible AND r.total=r.students THEN x.missing END AS missing,
   CASE WHEN o.open_class AND r.all_visible AND r.total=r.students THEN x.components END AS componentes,
   CASE WHEN o.conclusao_id IS NOT NULL AND o.open_class IS NOT TRUE THEN 0::bigint
    WHEN o.open_class AND r.all_visible AND r.total=r.students THEN coalesce(sn.alunos_sem_notas,0) END AS alunos_sem_notas
  FROM offerings o LEFT JOIN roster_counts r ON r.id=o.id LEFT JOIN totals x ON x.id=o.id
  LEFT JOIN alunos_sem_notas sn ON sn.id=o.id
 ), valid_missing_students AS MATERIALIZED (
  -- Evaluável only; do not infer missing pupils from unavailable pautas.
  -- Full mode only. The paginated reader retains exactly its old keys.
  SELECT m.aluno_id,r.professor_id
  FROM missing_student_rows m JOIN rows r ON r.id=m.id
  WHERE p_limit IS NULL AND r.estado='notas_pendentes'
 ), missing_by_professor AS (
  SELECT professor_id,count(DISTINCT aluno_id)::bigint AS n
  FROM valid_missing_students WHERE professor_id IS NOT NULL GROUP BY professor_id
 ), actionable_professors AS (
  SELECT DISTINCT professor_id FROM rows
  WHERE p_limit IS NULL AND professor_id IS NOT NULL
    AND estado IN ('concluida','por_concluir','notas_pendentes')
 ), scope_rows AS MATERIALIZED (
  -- School scope and each assigned teacher scope share the same canonical
  -- rows. Full mode only; the reader never asks for these aggregates.
  SELECT ''::text AS scope_key,r.id,r.turma_id,r.turma_nome,r.turma_classe_num,r.turma_curso_nome,r.turno,r.turma_letra,r.estado FROM rows r WHERE p_limit IS NULL
  UNION ALL
  SELECT r.professor_id::text AS scope_key,r.id,r.turma_id,r.turma_nome,r.turma_classe_num,r.turma_curso_nome,r.turno,r.turma_letra,r.estado FROM rows r
  WHERE p_limit IS NULL AND r.professor_id IS NOT NULL
 ), scope_classes AS MATERIALIZED (
  SELECT scope_key,turma_id,min(turma_nome) turma_nome,min(turma_classe_num) turma_classe_num,
   min(turma_curso_nome) turma_curso_nome,min(turno::text) turma_turno,min(turma_letra) turma_letra,
   count(*) pautas_total,count(*) FILTER(WHERE estado='concluida') pautas_concluidas,
   count(*) FILTER(WHERE estado IN ('por_concluir','notas_pendentes')) pautas_pendentes,
   count(*) FILTER(WHERE estado='indisponivel') pautas_indisponiveis,
   count(*) FILTER(WHERE estado='sem_alunos') pautas_sem_alunos
  FROM scope_rows GROUP BY scope_key,turma_id
 ), scope_enrolled AS MATERIALIZED (
  SELECT DISTINCT s.scope_key,s.turma_id,r.aluno_id
  FROM scope_rows s JOIN roster r ON r.id=s.id
  WHERE s.estado IN ('concluida','por_concluir','notas_pendentes') AND r.aluno_id IS NOT NULL
 ), scope_missing AS MATERIALIZED (
  SELECT DISTINCT s.scope_key,s.turma_id,m.aluno_id
  FROM scope_rows s JOIN missing_student_rows m ON m.id=s.id
  WHERE s.estado='notas_pendentes'
 ), scope_pupil_class AS MATERIALIZED (
  SELECT e.scope_key,e.turma_id,e.aluno_id,(m.aluno_id IS NOT NULL) affected,
   (c.pautas_indisponiveis>0) unavailable
  FROM scope_enrolled e JOIN scope_classes c USING(scope_key,turma_id)
  LEFT JOIN scope_missing m USING(scope_key,turma_id,aluno_id)
 ), school_enrollment_by_class AS MATERIALIZED (
  -- Read active memberships once, only when there is an unavailable class.
  -- Group before joining teacher scopes to avoid repeated class roster scans.
  SELECT m.turma_id,array_agg(DISTINCT m.aluno_id) alunos
  FROM public.matriculas m
  WHERE p_limit IS NULL AND m.escola_id=p_school AND m.session_id=p_year
   AND m.ativo IS TRUE AND m.aluno_id IS NOT NULL
   AND EXISTS(SELECT 1 FROM scope_classes WHERE pautas_indisponiveis>0)
  GROUP BY m.turma_id
 ), scope_unknown_members AS (
  -- Do not include an unevaluable pupil in known denominators. If an
  -- identified pupil also belongs to any unavailable class in this scope,
  -- however, block a global "complete" claim without guessing eligibility.
  SELECT DISTINCT c.scope_key,u.aluno_id
  FROM scope_classes c JOIN school_enrollment_by_class e USING(turma_id)
  CROSS JOIN LATERAL unnest(e.alunos) u(aluno_id)
  WHERE c.pautas_indisponiveis>0
 ), scope_pupil AS MATERIALIZED (
  SELECT p.scope_key,p.aluno_id,bool_or(p.affected) affected,
   bool_or(p.unavailable OR u.aluno_id IS NOT NULL) unavailable
  FROM scope_pupil_class p LEFT JOIN scope_unknown_members u USING(scope_key,aluno_id)
  GROUP BY p.scope_key,p.aluno_id
 ), scope_class_pupils AS (
  SELECT scope_key,turma_id,count(*) alunos_total,
   count(*) FILTER(WHERE NOT affected AND NOT unavailable) alunos_com_avaliacao_completa,
   count(*) FILTER(WHERE affected) alunos_afectados,
   count(*) FILTER(WHERE NOT affected AND unavailable) alunos_indisponiveis
  FROM scope_pupil_class GROUP BY scope_key,turma_id
 ), scope_pupils AS (
  SELECT scope_key,count(*) total,
   count(*) FILTER(WHERE NOT affected AND NOT unavailable) com_avaliacao_completa,
   count(*) FILTER(WHERE affected) afectados,
   count(*) FILTER(WHERE NOT affected AND unavailable) indisponiveis
  FROM scope_pupil GROUP BY scope_key
 ), scope_class_agg AS (
  SELECT c.scope_key,
   count(*) FILTER(WHERE c.pautas_sem_alunos<c.pautas_total) n,
   count(*) FILTER(WHERE c.pautas_concluidas>0 AND c.pautas_pendentes=0 AND c.pautas_indisponiveis=0) finished,
   count(*) FILTER(WHERE c.pautas_indisponiveis>0) unavailable,
   count(*) FILTER(WHERE c.pautas_sem_alunos=c.pautas_total) empty,
   sum(c.pautas_total) pautas_total,sum(c.pautas_concluidas) pautas_concluidas,
   sum(c.pautas_pendentes) pautas_pendentes,sum(c.pautas_indisponiveis) pautas_indisponiveis,
   sum(c.pautas_sem_alunos) pautas_sem_alunos,
   jsonb_agg(jsonb_build_object(
    'turma_id',c.turma_id,'turma_nome',c.turma_nome,'turma_classe_num',c.turma_classe_num,
    'turma_curso_nome',c.turma_curso_nome,'turma_turno',c.turma_turno,'turma_letra',c.turma_letra,
    'alunos_total',CASE WHEN c.pautas_sem_alunos=c.pautas_total THEN 0 ELSE p.alunos_total END,
    'alunos_com_avaliacao_completa',CASE WHEN c.pautas_sem_alunos=c.pautas_total THEN 0 ELSE p.alunos_com_avaliacao_completa END,
    'alunos_afectados',CASE WHEN c.pautas_sem_alunos=c.pautas_total THEN 0 ELSE p.alunos_afectados END,
    'alunos_indisponiveis',CASE WHEN c.pautas_sem_alunos=c.pautas_total THEN 0 ELSE p.alunos_indisponiveis END,
    'pautas_total',c.pautas_total,'pautas_concluidas',c.pautas_concluidas,
    'pautas_pendentes',c.pautas_pendentes,'pautas_indisponiveis',c.pautas_indisponiveis,
    'pautas_sem_alunos',c.pautas_sem_alunos
   ) ORDER BY c.turma_nome NULLS LAST,c.turma_id) turmas
  FROM scope_classes c LEFT JOIN scope_class_pupils p USING(scope_key,turma_id)
  GROUP BY c.scope_key
 ), scope_keys AS (
  SELECT ''::text scope_key WHERE p_limit IS NULL
  UNION SELECT scope_key FROM scope_classes
 ), scope_report AS MATERIALIZED (
  SELECT k.scope_key,jsonb_build_object(
   'turmas_resumo',jsonb_build_object('total',coalesce(c.n,0),'concluidas',coalesce(c.finished,0),
                                      'indisponiveis',coalesce(c.unavailable,0),'sem_alunos',coalesce(c.empty,0)),
   'pautas_resumo',jsonb_build_object('total',coalesce(c.pautas_total,0),'concluidas',coalesce(c.pautas_concluidas,0),
                                      'pendentes',coalesce(c.pautas_pendentes,0),'indisponiveis',coalesce(c.pautas_indisponiveis,0),
                                      'sem_alunos',coalesce(c.pautas_sem_alunos,0)),
   'alunos_resumo',jsonb_build_object(
    'total',CASE WHEN coalesce(c.n,0)=0 THEN 0 ELSE p.total END,
    'com_avaliacao_completa',CASE WHEN coalesce(c.n,0)=0 THEN 0 ELSE p.com_avaliacao_completa END,
    'afectados',CASE WHEN coalesce(c.n,0)=0 THEN 0 ELSE p.afectados END,
    'indisponiveis',CASE WHEN coalesce(c.n,0)=0 THEN 0 ELSE p.indisponiveis END),
   'turmas',coalesce(c.turmas,'[]'::jsonb)) report
  FROM scope_keys k LEFT JOIN scope_class_agg c USING(scope_key)
  LEFT JOIN scope_pupils p USING(scope_key)
 ), filtered AS MATERIALIZED (
  SELECT * FROM rows WHERE p_state='todos' OR estado=p_state
 ), page AS (
  SELECT * FROM filtered ORDER BY turma_nome NULLS LAST,disciplina_nome NULLS LAST,id LIMIT p_limit OFFSET p_offset
 )
 SELECT jsonb_build_object('ok',true,'trimestre',term,'ano',year_number,'total',(SELECT count(*) FROM filtered),
   'summary',(SELECT jsonb_build_object('concluida',count(*) FILTER(WHERE estado='concluida'),'por_concluir',count(*) FILTER(WHERE estado='por_concluir'),
     'notas_pendentes',count(*) FILTER(WHERE estado='notas_pendentes'),'sem_alunos',count(*) FILTER(WHERE estado='sem_alunos'),'indisponivel',count(*) FILTER(WHERE estado='indisponivel')) FROM rows),
   'items',coalesce((SELECT jsonb_agg(to_jsonb(p) ORDER BY turma_nome NULLS LAST,disciplina_nome NULLS LAST,id) FROM page p),'[]'::jsonb))
 || CASE WHEN p_limit IS NULL THEN jsonb_build_object('student_counts',jsonb_build_object(
   'alunos_unicos_sem_notas',(SELECT count(DISTINCT aluno_id) FROM valid_missing_students),
   'alunos_unicos_sem_notas_por_professor',coalesce((
     SELECT jsonb_object_agg(a.professor_id::text,coalesce(m.n,0))
     FROM actionable_professors a LEFT JOIN missing_by_professor m USING (professor_id)
   ),'{}'::jsonb)),
   'class_report',coalesce((SELECT report FROM scope_report WHERE scope_key=''),'{}'::jsonb),
   'class_report_by_professor',coalesce((SELECT jsonb_object_agg(scope_key,report) FROM scope_report WHERE scope_key<>''),'{}'::jsonb))
 ELSE '{}'::jsonb END
 INTO result;
 RETURN result;
END $function$
;
CREATE OR REPLACE FUNCTION klasse_private.school_grade_progress_core_v1(p_school uuid, p_year uuid, p_period uuid, p_q text, p_state text, p_offset integer, p_teacher uuid, p_all_visible boolean)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
SELECT klasse_private.school_grade_progress_impl_v2(p_school,p_year,p_period,p_q,p_state,p_offset,p_teacher,p_all_visible,50)
$function$;
CREATE OR REPLACE FUNCTION public.grade_deadline_job_snapshot_v1(p_escola_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
 v_year uuid; v_ano integer; v_period uuid; v_term integer; v_prazo timestamptz;
 v_first jsonb; v_total integer; v_items jsonb := '[]'::jsonb; 
 v_snapshot jsonb; v_directores jsonb; v_professores jsonb; v_pendencias jsonb;
 v_escola_nome text; v_data_fim date; v_trava timestamptz;
 v_pautas jsonb; v_prazo_oferta boolean;
BEGIN
 IF current_setting('role',true) IS DISTINCT FROM 'service_role' THEN
  RAISE EXCEPTION 'GRADE_DEADLINE_JOB_DENIED' USING ERRCODE='42501';
 END IF;
 IF NOT EXISTS (SELECT 1 FROM public.grade_deadline_digest_gates g
                WHERE g.escola_id=p_escola_id AND g.enabled) THEN
  RETURN NULL;
 END IF;

 SELECT y.id,y.ano INTO v_year,v_ano FROM public.anos_letivos y
 WHERE y.escola_id=p_escola_id AND y.ativo AND y.arquivado_em IS NULL;
 IF NOT FOUND OR (SELECT count(*) FROM public.anos_letivos y
   WHERE y.escola_id=p_escola_id AND y.ativo AND y.arquivado_em IS NULL) <> 1 THEN
  RETURN jsonb_build_object('snapshot',NULL,'directores','[]'::jsonb,'professores','[]'::jsonb,'pendencias','[]'::jsonb);
 END IF;

 -- Mesmo trimestre corrente do snapshot do Assist: último com
 -- data_inicio <= hoje (Luanda), senão o primeiro.
 SELECT p.id,p.numero,
   coalesce(p.trava_notas_em,
     CASE WHEN p.data_fim IS NULL THEN NULL
          ELSE ((p.data_fim+1)::timestamp AT TIME ZONE 'Africa/Luanda') END),
   p.data_fim,p.trava_notas_em
 INTO v_period,v_term,v_prazo,v_data_fim,v_trava
 FROM public.periodos_letivos p
 WHERE p.escola_id=p_escola_id AND p.ano_letivo_id=v_year
   AND p.tipo::text='TRIMESTRE' AND p.offering_id IS NULL AND p.numero BETWEEN 1 AND 3
 ORDER BY (p.data_inicio IS NOT NULL AND p.data_inicio <= (now() AT TIME ZONE 'Africa/Luanda')::date) DESC,
          CASE WHEN p.data_inicio IS NOT NULL AND p.data_inicio <= (now() AT TIME ZONE 'Africa/Luanda')::date
               THEN p.numero END DESC,
          p.numero ASC
 LIMIT 1;
 IF NOT FOUND OR (SELECT count(*) FROM public.periodos_letivos p
   WHERE p.escola_id=p_escola_id AND p.ano_letivo_id=v_year
     AND p.tipo::text='TRIMESTRE' AND p.offering_id IS NULL AND p.numero=v_term) <> 1 THEN
  RETURN jsonb_build_object('snapshot',NULL,'directores','[]'::jsonb,'professores','[]'::jsonb,'pendencias','[]'::jsonb);
 END IF;

 v_first := klasse_private.school_grade_progress_impl_v2(p_escola_id,v_year,v_period,'','todos',0,NULL,true,NULL);
 v_total := (v_first->>'total')::integer;
 v_items := coalesce(v_first->'items','[]'::jsonb);
 IF jsonb_array_length(v_items) <> v_total THEN
  RAISE EXCEPTION 'GRADE_DEADLINE_JOB_INCONSISTENT' USING ERRCODE='55000';
 END IF;

 WITH rows AS (
  SELECT (item->>'professor_id')::uuid AS professor_id, item->>'estado' AS estado,
         item->>'professor_nome' AS professor_nome,
         item->>'turma_nome' AS turma_nome, item->>'disciplina_nome' AS disciplina_nome,
         (item->>'turma_classe_num')::integer AS turma_classe_num,
         item->>'turma_curso_nome' AS turma_curso_nome,
         item->>'turno' AS turma_turno, item->>'turma_letra' AS turma_letra,
         (item->>'alunos_sem_notas')::bigint AS alunos_sem_notas,
         (item->>'alunos')::bigint AS alunos_total,
         (item->>'expected')::bigint AS expected,
         (item->>'missing')::bigint AS missing_raw,
         coalesce((item->>'missing')::bigint,0) AS missing
  FROM jsonb_array_elements(v_items) item
 ), por_professor AS (
  SELECT professor_id,
    count(*) FILTER (WHERE estado IN ('concluida','por_concluir','notas_pendentes')) AS accionaveis,
    count(*) FILTER (WHERE estado IN ('por_concluir','notas_pendentes')) AS pendentes
  FROM rows WHERE professor_id IS NOT NULL GROUP BY professor_id
 )
 SELECT
  jsonb_build_object(
   'periodo_id',v_period,'trimestre',v_term,'ano',v_ano,
   'prazo_efectivo_em',CASE WHEN v_prazo IS NULL THEN NULL
     ELSE to_char(v_prazo AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') END,
   'total',v_total,
   'concluidas',(v_first->'summary'->>'concluida')::integer,
   'por_concluir',(v_first->'summary'->>'por_concluir')::integer,
   'notas_pendentes',(v_first->'summary'->>'notas_pendentes')::integer,
   'sem_alunos',(v_first->'summary'->>'sem_alunos')::integer,
   'indisponivel',(v_first->'summary'->>'indisponivel')::integer,
   'professores_terminaram',CASE WHEN (v_first->'summary'->>'por_concluir')::integer
      + (v_first->'summary'->>'notas_pendentes')::integer = 0 THEN NULL
     ELSE (SELECT count(*) FROM por_professor WHERE pendentes=0 AND accionaveis>0) END,
   'professores_faltam',CASE WHEN (v_first->'summary'->>'por_concluir')::integer
        + (v_first->'summary'->>'notas_pendentes')::integer = 0 THEN 0
     ELSE (SELECT count(*) FROM por_professor WHERE pendentes>0) END,
   'sem_professor',CASE WHEN (v_first->'summary'->>'por_concluir')::integer
      + (v_first->'summary'->>'notas_pendentes')::integer = 0 THEN NULL
     ELSE (SELECT CASE WHEN EXISTS (SELECT 1 FROM rows WHERE professor_id IS NULL) THEN 1 ELSE 0 END) END),
  coalesce((SELECT jsonb_agg(jsonb_build_object(
      'professor_id',r.professor_id,'professor_nome',r.professor_nome,
      'turma_nome',r.turma_nome,'turma_classe_num',r.turma_classe_num,
      'turma_curso_nome',r.turma_curso_nome,'turma_turno',r.turma_turno,
      'turma_letra',r.turma_letra,
      'disciplina_nome',r.disciplina_nome,'alunos_sem_notas',r.alunos_sem_notas,
      'alunos_total',r.alunos_total,'notas_em_falta',r.missing,
      'estado',r.estado,
      'componentes_previstos',r.expected,
      'componentes_preenchidos',CASE WHEN r.expected IS NULL OR r.missing_raw IS NULL
        THEN NULL ELSE r.expected-r.missing_raw END,
      'lancar_url',NULL) ORDER BY r.turma_nome,r.disciplina_nome)
    FROM rows r WHERE r.professor_id IS NOT NULL
      AND r.estado IN ('por_concluir','notas_pendentes')),'[]'::jsonb)
 INTO v_snapshot,v_pendencias;

 SELECT coalesce(jsonb_agg(d ORDER BY d->>'user_id'),'[]'::jsonb) INTO v_directores FROM (
  SELECT DISTINCT ON (p.user_id) jsonb_build_object('user_id',p.user_id,'email',u.email) AS d
  FROM public.profiles p
  JOIN public.escola_users eu ON eu.user_id=p.user_id AND eu.escola_id=p_escola_id
    AND eu.tenant_type='k12' AND eu.papel::text=p.role::text
  JOIN public.escolas e ON e.id=p_escola_id AND e.tenant_type='k12' AND e.status='ativa'
  LEFT JOIN auth.users u ON u.id=p.user_id AND u.deleted_at IS NULL
  WHERE p.escola_id=p_escola_id AND p.role::text IN ('diretor','admin_financeiro','diretor_pedagogico')
    AND p.deleted_at IS NULL
    AND NOT EXISTS (SELECT 1 FROM klasse_presence_private.school_staff_suspensions s
                    WHERE s.school_id=p_escola_id AND s.user_id=p.user_id)
  ORDER BY p.user_id
 ) s;

 SELECT coalesce(jsonb_agg(pr ORDER BY pr->>'professor_id'),'[]'::jsonb) INTO v_professores FROM (
  SELECT DISTINCT jsonb_build_object(
    'professor_id',prof.id,'user_id',prof.profile_id,'email',u.email) AS pr
  FROM (SELECT DISTINCT (item->>'professor_id')::uuid AS professor_id
        FROM jsonb_array_elements(v_items) item
        WHERE item->>'professor_id' IS NOT NULL
          AND item->>'estado' IN ('concluida','por_concluir','notas_pendentes')) pend
  JOIN public.professores prof ON prof.id=pend.professor_id
    AND prof.escola_id=p_escola_id
  JOIN public.profiles p ON p.user_id=prof.profile_id AND p.escola_id=p_escola_id AND p.role::text='professor' AND p.deleted_at IS NULL
  JOIN public.escola_users eu ON eu.user_id=p.user_id AND eu.escola_id=p_escola_id AND eu.tenant_type='k12' AND eu.papel::text='professor'
  JOIN auth.users u ON u.id=prof.profile_id AND u.deleted_at IS NULL
  WHERE NOT EXISTS (SELECT 1 FROM klasse_presence_private.school_staff_suspensions s WHERE s.school_id=p_escola_id AND s.user_id=prof.profile_id)
 ) s;

 SELECT e.nome INTO v_escola_nome FROM public.escolas e WHERE e.id=p_escola_id;
 SELECT EXISTS (SELECT 1 FROM public.periodos_letivos p
   WHERE p.escola_id=p_escola_id AND p.ano_letivo_id=v_year
     AND p.tipo::text='TRIMESTRE' AND p.offering_id IS NOT NULL
     AND p.numero=v_term AND p.trava_notas_em IS NOT NULL
     AND p.trava_notas_em IS DISTINCT FROM v_trava)
 INTO v_prazo_oferta;
 SELECT coalesce(jsonb_agg(jsonb_build_object(
     'professor_id',r.professor_id,'professor_nome',r.professor_nome,
     'turma_nome',r.turma_nome,'turma_classe_num',r.turma_classe_num,
     'turma_curso_nome',r.turma_curso_nome,'turma_turno',r.turma_turno,
     'turma_letra',r.turma_letra,'disciplina_nome',r.disciplina_nome,
     'estado',r.estado,
     'componentes_previstos',r.expected,
     'componentes_preenchidos',CASE WHEN r.expected IS NULL OR r.missing_raw IS NULL
       THEN NULL ELSE r.expected-r.missing_raw END,
     'notas_em_falta',r.missing_raw,
     'alunos_sem_notas',r.alunos_sem_notas,'alunos_total',r.alunos_total,
     'lancar_url',NULL) ORDER BY r.turma_nome,r.disciplina_nome),'[]'::jsonb)
 INTO v_pautas
 FROM (SELECT (item->>'professor_id')::uuid AS professor_id, item->>'estado' AS estado,
         item->>'professor_nome' AS professor_nome,
         item->>'turma_nome' AS turma_nome, item->>'disciplina_nome' AS disciplina_nome,
         (item->>'turma_classe_num')::integer AS turma_classe_num,
         item->>'turma_curso_nome' AS turma_curso_nome,
         item->>'turno' AS turma_turno, item->>'turma_letra' AS turma_letra,
         (item->>'alunos_sem_notas')::bigint AS alunos_sem_notas,
         (item->>'alunos')::bigint AS alunos_total,
         (item->>'expected')::bigint AS expected,
         (item->>'missing')::bigint AS missing_raw
       FROM jsonb_array_elements(v_items) item) r;

 RETURN jsonb_build_object('snapshot',v_snapshot,'directores',v_directores,
   'professores',v_professores,'pendencias',v_pendencias,
   'escola_nome',v_escola_nome,'ano_letivo_id',v_year,
   'data_snapshot',to_char(now() AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
   'prazo_original_em',CASE WHEN v_data_fim IS NULL THEN NULL
     ELSE to_char(((v_data_fim+1)::timestamp AT TIME ZONE 'Africa/Luanda')
       AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') END,
   'prorrogado',v_trava IS NOT NULL AND v_data_fim IS NOT NULL
     AND v_trava > ((v_data_fim+1)::timestamp AT TIME ZONE 'Africa/Luanda'),
   'prazo_oferta_especifica',coalesce(v_prazo_oferta,false),
   'alunos_unicos_sem_notas',v_first->'student_counts'->'alunos_unicos_sem_notas',
   'alunos_unicos_sem_notas_por_professor',v_first->'student_counts'->'alunos_unicos_sem_notas_por_professor',
   'turmas_resumo',v_first->'class_report'->'turmas_resumo',
   'alunos_resumo',v_first->'class_report'->'alunos_resumo',
   'pautas_resumo',v_first->'class_report'->'pautas_resumo',
   'turmas',v_first->'class_report'->'turmas',
   'resumo_por_professor',v_first->'class_report_by_professor',
   'pautas',v_pautas);
END $function$;
;
CREATE FUNCTION public.grade_deadline_email_recipient_allowed_v1(p_escola_id uuid,p_user_id uuid,p_professor_id uuid,p_audience text,p_email text)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
 IF current_setting('role',true) IS DISTINCT FROM 'service_role' THEN
  RAISE EXCEPTION 'GRADE_DEADLINE_JOB_DENIED' USING ERRCODE='42501';
 END IF;
 IF p_escola_id IS NULL OR p_user_id IS NULL OR nullif(btrim(p_email),'') IS NULL
  OR p_audience IS NULL OR p_audience NOT IN ('direccao','professor')
  OR (p_audience='direccao' AND p_professor_id IS NOT NULL)
  OR (p_audience='professor' AND p_professor_id IS NULL) THEN RETURN FALSE; END IF;
 RETURN EXISTS (
  SELECT 1 FROM public.grade_deadline_digest_gates g
  JOIN public.escolas e ON e.id=g.escola_id AND e.tenant_type='k12' AND e.status='ativa'
  JOIN public.notificacao_email_preferencias pref ON pref.escola_id=g.escola_id AND pref.user_id=p_user_id AND pref.enabled IS TRUE
  JOIN public.profiles p ON p.user_id=p_user_id AND p.escola_id=g.escola_id AND p.deleted_at IS NULL
  JOIN public.escola_users eu ON eu.user_id=p.user_id AND eu.escola_id=g.escola_id
    AND eu.tenant_type='k12' AND eu.papel::text=p.role::text
  JOIN auth.users u ON u.id=p.user_id AND u.deleted_at IS NULL AND lower(btrim(u.email))=lower(btrim(p_email))
  WHERE g.escola_id=p_escola_id AND g.enabled IS TRUE
   AND NOT EXISTS (SELECT 1 FROM klasse_presence_private.school_staff_suspensions s WHERE s.school_id=p_escola_id AND s.user_id=p_user_id)
   AND ((p_audience='direccao' AND p.role::text IN ('diretor','admin_financeiro','diretor_pedagogico'))
    OR (p_audience='professor' AND p.role::text='professor' AND EXISTS (
         SELECT 1 FROM public.professores prof WHERE prof.id=p_professor_id
           AND prof.escola_id=p_escola_id AND prof.profile_id=p_user_id)))
 );
END $function$;
REVOKE ALL ON FUNCTION klasse_private.school_grade_progress_impl_v2(uuid,uuid,uuid,text,text,integer,uuid,boolean,integer) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION klasse_private.school_grade_progress_core_v1(uuid,uuid,uuid,text,text,integer,uuid,boolean) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.grade_deadline_job_snapshot_v1(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.grade_deadline_job_snapshot_v1(uuid) TO service_role;
REVOKE ALL ON FUNCTION public.grade_deadline_email_recipient_allowed_v1(uuid,uuid,uuid,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.grade_deadline_email_recipient_allowed_v1(uuid,uuid,uuid,text,text) TO service_role;
DO $verify$
BEGIN
 IF has_function_privilege('anon','klasse_private.school_grade_progress_impl_v2(uuid,uuid,uuid,text,text,integer,uuid,boolean,integer)','EXECUTE') OR has_function_privilege('authenticated','klasse_private.school_grade_progress_impl_v2(uuid,uuid,uuid,text,text,integer,uuid,boolean,integer)','EXECUTE') OR has_function_privilege('service_role','klasse_private.school_grade_progress_impl_v2(uuid,uuid,uuid,text,text,integer,uuid,boolean,integer)','EXECUTE')
 OR has_function_privilege('anon','klasse_private.school_grade_progress_core_v1(uuid,uuid,uuid,text,text,integer,uuid,boolean)','EXECUTE') OR has_function_privilege('authenticated','klasse_private.school_grade_progress_core_v1(uuid,uuid,uuid,text,text,integer,uuid,boolean)','EXECUTE') OR has_function_privilege('service_role','klasse_private.school_grade_progress_core_v1(uuid,uuid,uuid,text,text,integer,uuid,boolean)','EXECUTE')
 OR has_function_privilege('anon','public.grade_deadline_job_snapshot_v1(uuid)','EXECUTE') OR has_function_privilege('authenticated','public.grade_deadline_job_snapshot_v1(uuid)','EXECUTE') OR NOT has_function_privilege('service_role','public.grade_deadline_job_snapshot_v1(uuid)','EXECUTE')
 OR has_function_privilege('anon','public.grade_deadline_email_recipient_allowed_v1(uuid,uuid,uuid,text,text)','EXECUTE') OR has_function_privilege('authenticated','public.grade_deadline_email_recipient_allowed_v1(uuid,uuid,uuid,text,text)','EXECUTE') OR NOT has_function_privilege('service_role','public.grade_deadline_email_recipient_allowed_v1(uuid,uuid,uuid,text,text)','EXECUTE') THEN RAISE EXCEPTION 'GRADE_DEADLINE_ACADEMIC_REPORT_V4_ACL_FAILED'; END IF;
END $verify$;
COMMIT;
