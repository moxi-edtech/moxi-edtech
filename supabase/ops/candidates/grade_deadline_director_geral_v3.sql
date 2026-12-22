-- Digest directores v3: Director Geral real recebe.
-- David 22/12: DG precisa da visão para cobrar o DP. Auditoria: nenhuma
-- escola activa tem vínculo 'diretor'; hoje o perfil Director Geral é
-- admin_financeiro (David 22/12). Snapshot passa a endereçar
-- diretor+admin_financeiro+diretor_pedagogico, dedupe por user_id.
-- financeiro (sem admin_) e admin_escola ficam fora.
-- (quem acumula papéis recebe uma vez). Opt-in continua obrigatório no
-- job (fail-closed): sem preferência registada ninguém novo recebe.
-- DGs reais sem opt-in não recebem até registo (fail-closed).
-- Predecessor snapshot: def1d321 (produção, pré-v2), d0d5f318
-- (homologação, pós-v2) ou 157e7ca0 (homologação, v3 admin_escola
-- substituída). Corpo = v2 + destinatários; ordem produção:
-- merge frontend -> v2 -> v3, por ordem do David. Não reaplicar.
BEGIN;
DO $guard$
BEGIN
 IF (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=to_regprocedure('public.grade_deadline_job_snapshot_v1(uuid)'))
      NOT IN ('def1d321777fbb6354f65dd89c0931fb','d0d5f31803d3fc173edff6b51479335e','157e7ca0e681f82318cc7cb56b5aa8a2')
 THEN RAISE EXCEPTION 'GRADE_DEADLINE_DG_V3_BASELINE_CHANGED'; END IF;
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
END $function$;

REVOKE ALL ON FUNCTION public.grade_deadline_job_snapshot_v1(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.grade_deadline_job_snapshot_v1(uuid) TO service_role;
COMMIT;
