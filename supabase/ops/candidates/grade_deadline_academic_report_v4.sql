-- Relatório académico por e-mail v4 — candidato DRAFT, NÃO aplicado.
-- David 24/12: snapshot consistente escola/ano/período/data/prazo com
-- todas as pautas (componentes previstos/preenchidos/em falta, alunos
-- sem notas/total, estado incl. preenchida por concluir e sem
-- responsável), para o relatório ser agregado uma vez no job.
-- Aditivo: campos novos; consumidores antigos ignoram. Sem nomes de
-- alunos. Sem tecto de 2000 pautas no detalhe (o núcleo continua a ser
-- chamado por página de 50 — custo declarado no relatório da PR;
-- agregado dentro do núcleo é contrato Core futuro).
-- Predecessores exactos (read-back produção=homologação 22/12):
--   core     b6cb28a8688b9498f2cc7bbd075ad527
--   snapshot 6e16b2cefcc84d30c1400faec3dc6c6c
-- Verificar os md5 instalados imediatamente antes de aplicar; qualquer
-- divergência aborta. Não reaplicar. Ordem: frontend -> SQL, por ordem
-- do David. Rollback: reaplicar o corpo v3 (grade_deadline_director_geral_v3.sql)
-- com o guard invertido; campos aditivos não partem consumidores.
BEGIN;
DO $guard$
BEGIN
 IF (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=to_regprocedure('klasse_private.school_grade_progress_core_v1(uuid,uuid,uuid,text,text,integer,uuid,boolean)'))
      IS DISTINCT FROM 'b6cb28a8688b9498f2cc7bbd075ad527'
 OR (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=to_regprocedure('public.grade_deadline_job_snapshot_v1(uuid)'))
      IS DISTINCT FROM '6e16b2cefcc84d30c1400faec3dc6c6c'
 THEN RAISE EXCEPTION 'GRADE_DEADLINE_ACADEMIC_REPORT_V4_BASELINE_CHANGED'; END IF;
END $guard$;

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

 v_first := klasse_private.school_grade_progress_core_v1(
   p_escola_id,v_year,v_period,'','todos',0,NULL,true);
 v_total := (v_first->>'total')::integer;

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
  LEFT JOIN auth.users u ON u.id=prof.profile_id AND u.deleted_at IS NULL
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
   'pautas',v_pautas);
END $function$;

REVOKE ALL ON FUNCTION public.grade_deadline_job_snapshot_v1(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.grade_deadline_job_snapshot_v1(uuid) TO service_role;
COMMIT;
