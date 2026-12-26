-- DRAFT rollback. Stop new structured enqueue with approval, drain/cancel only structured queued events safely, verify queue empty, then restore SQL and revert web if required. Apply only after explicit authorization and exact guards. Never replay historical migrations.
BEGIN;
DO $guard$
DECLARE r record;
BEGIN
 FOR r IN SELECT * FROM (VALUES ('klasse_private.school_grade_progress_core_v1(uuid,uuid,uuid,text,text,integer,uuid,boolean)','e24d94d9fb8b706dd8a83a3cd3373a08'), ('public.grade_deadline_job_snapshot_v1(uuid)','8e51eab9fc91338dca87238aa306df6c'), ('klasse_private.school_grade_progress_impl_v2(uuid,uuid,uuid,text,text,integer,uuid,boolean,integer)','d6cb467432803877b355928896ec4c2b'), ('public.grade_deadline_email_recipient_allowed_v1(uuid,uuid,uuid,text,text)','d8419ea4d09de9ce4fac2355c36f3335')) f(sig,hash) LOOP
  IF (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=to_regprocedure(r.sig)) IS DISTINCT FROM r.hash THEN RAISE EXCEPTION 'GRADE_DEADLINE_ACADEMIC_REPORT_V4_ROLLBACK_CHANGED: %',r.sig; END IF;
 END LOOP;
END $guard$;
CREATE OR REPLACE FUNCTION klasse_private.school_grade_progress_core_v1(p_school uuid, p_year uuid, p_period uuid, p_q text, p_state text, p_offset integer, p_teacher uuid, p_all_visible boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE term integer; year_number integer; result jsonb; v_all_visible boolean; v_curricular_enabled boolean;
BEGIN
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
 ), alunos_sem_notas AS (
  SELECT o.id,count(DISTINCT r.aluno_id) FILTER (WHERE rec.matricula_id IS NULL)::bigint AS alunos_sem_notas
  FROM offerings o CROSS JOIN LATERAL unnest(o.required) required(tipo)
  JOIN roster r ON r.id=o.id
  LEFT JOIN recorded rec ON rec.matricula_id=r.matricula_id AND rec.offering_id=o.id
   AND rec.tipo_norm=CASE WHEN required.tipo IN ('NPT','PT') THEN 'NPT' ELSE required.tipo END
  GROUP BY o.id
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
END $function$
;
CREATE OR REPLACE FUNCTION public.grade_deadline_job_snapshot_v1(p_escola_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
 v_year uuid; v_ano integer; v_period uuid; v_term integer; v_prazo timestamptz;
 v_first jsonb; v_total integer; v_items jsonb := '[]'::jsonb; v_page jsonb; v_offset integer := 0;
 v_snapshot jsonb; v_directores jsonb; v_professores jsonb; v_pendencias jsonb;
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
          ELSE ((p.data_fim+1)::timestamp AT TIME ZONE 'Africa/Luanda') END)
 INTO v_period,v_term,v_prazo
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

 v_first := klasse_private.school_grade_progress_core_v1(
   p_escola_id,v_year,v_period,'','todos',0,NULL,true);
 v_total := (v_first->>'total')::integer;

 IF v_total <= 2000 THEN
  LOOP
   v_page := CASE WHEN v_offset=0 THEN v_first ELSE
     klasse_private.school_grade_progress_core_v1(
       p_escola_id,v_year,v_period,'','todos',v_offset,NULL,true) END;
   IF (v_page->>'total')::integer IS DISTINCT FROM v_total
      OR v_page->'summary' IS DISTINCT FROM v_first->'summary' THEN
    RAISE EXCEPTION 'GRADE_DEADLINE_JOB_INCONSISTENT' USING ERRCODE='55000';
   END IF;
   v_items := v_items || coalesce(v_page->'items','[]'::jsonb);
   v_offset := v_offset + 50;
   EXIT WHEN v_offset >= v_total;
  END LOOP;
  IF jsonb_array_length(v_items) <> v_total THEN
   RAISE EXCEPTION 'GRADE_DEADLINE_JOB_INCONSISTENT' USING ERRCODE='55000';
  END IF;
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
   'professores_terminaram',CASE WHEN v_total>2000
     OR (v_first->'summary'->>'por_concluir')::integer
      + (v_first->'summary'->>'notas_pendentes')::integer = 0 THEN NULL
     ELSE (SELECT count(*) FROM por_professor WHERE pendentes=0 AND accionaveis>0) END,
   'professores_faltam',CASE WHEN v_total>2000 THEN NULL
     WHEN (v_first->'summary'->>'por_concluir')::integer
        + (v_first->'summary'->>'notas_pendentes')::integer = 0 THEN 0
     ELSE (SELECT count(*) FROM por_professor WHERE pendentes>0) END,
   'sem_professor',CASE WHEN v_total>2000
     OR (v_first->'summary'->>'por_concluir')::integer
      + (v_first->'summary'->>'notas_pendentes')::integer = 0 THEN NULL
     ELSE (SELECT CASE WHEN EXISTS (SELECT 1 FROM rows WHERE professor_id IS NULL) THEN 1 ELSE 0 END) END),
  coalesce((SELECT jsonb_agg(jsonb_build_object(
      'professor_id',r.professor_id,'professor_nome',r.professor_nome,
      'turma_nome',r.turma_nome,'turma_classe_num',r.turma_classe_num,
      'turma_curso_nome',r.turma_curso_nome,'turma_turno',r.turma_turno,
      'turma_letra',r.turma_letra,
      'disciplina_nome',r.disciplina_nome,'alunos_sem_notas',r.alunos_sem_notas,
      'alunos_total',r.alunos_total,'notas_em_falta',r.missing,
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
  FROM jsonb_array_elements(v_pendencias) pend
  JOIN public.professores prof ON prof.id=(pend->>'professor_id')::uuid
    AND prof.escola_id=p_escola_id
  LEFT JOIN auth.users u ON u.id=prof.profile_id AND u.deleted_at IS NULL
 ) s;

 RETURN jsonb_build_object('snapshot',v_snapshot,'directores',v_directores,
   'professores',v_professores,'pendencias',v_pendencias);
END $function$
;
REVOKE ALL ON FUNCTION klasse_private.school_grade_progress_core_v1(uuid,uuid,uuid,text,text,integer,uuid,boolean) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.grade_deadline_job_snapshot_v1(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.grade_deadline_job_snapshot_v1(uuid) TO service_role;
DROP FUNCTION public.grade_deadline_email_recipient_allowed_v1(uuid,uuid,uuid,text,text);
DROP FUNCTION klasse_private.school_grade_progress_impl_v2(uuid,uuid,uuid,text,text,integer,uuid,boolean,integer);
COMMIT;
