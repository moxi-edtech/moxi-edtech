-- Reversão de pedagogical_pauta_revalidation_v2.sql.
-- Restaura as definições anteriores (lidas de produção antes da instalação)
-- e remove as funções v2. Só executar se o candidato estiver instalado
-- exactamente como guardado abaixo; caso contrário falha sem alterar nada.
BEGIN;
SET LOCAL lock_timeout='2s';
DO $baseline$
DECLARE f record;
BEGIN
 FOR f IN SELECT * FROM (VALUES
 ('public.concluir_pauta_trimestral(uuid,uuid,uuid)','37bd16ffe70d2e6f244621985117685e'),
 ('klasse_private.school_grade_progress_core_v1(uuid,uuid,uuid,text,text,integer,uuid,boolean)','5b03c18df3558483ccb71ad99a477116'),
 ('public.klasse_pedagogical_document_classes_v1(uuid,uuid,integer)','2f9e7ce0cad5ceac4e07924eec76253b'),
 ('public.klasse_pedagogical_document_pending_v1(uuid,uuid,uuid,integer)','b68c637b5ddf79cf64d26d629da0d333')
 ) AS b(signature,digest) LOOP
  IF (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=to_regprocedure(f.signature)) IS DISTINCT FROM f.digest
  THEN RAISE EXCEPTION 'PAUTA_REVERT_BASELINE_CHANGED %',f.signature; END IF;
 END LOOP;
END $baseline$;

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
 IF (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=to_regprocedure('public.concluir_pauta_trimestral(uuid,uuid,uuid)')) IS DISTINCT FROM 'faec644fca446ffb7cd52edc49165304'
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
   coalesce(internal.raa_general_period_components_v1(avaliacao_modelo_snapshot,term),klasse_private.school_grade_required_components(p_school,(array_agg(id ORDER BY id))[1])) AS required
  FROM offerings_raw WHERE conclusao_id IS NULL
  GROUP BY curso_id,classe_id,avaliacao_mode,avaliacao_modelo_id,avaliacao_disciplina_id,avaliacao_modelo_snapshot
 ), offerings AS MATERIALIZED (
  SELECT o.*, CASE WHEN o.conclusao_id IS NULL THEN k.required END AS required
  FROM offerings_raw o
  LEFT JOIN model_keys k ON o.conclusao_id IS NULL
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
  WHERE o.conclusao_id IS NULL AND o.open_class AND o.unique_offering AND m.ativo IS TRUE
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
  JOIN offerings o ON o.id=av.turma_disciplina_id AND o.conclusao_id IS NULL
  WHERE n.escola_id=p_school AND av.periodo_letivo_id=p_period AND av.trimestre=term
    AND n.valor IS NOT NULL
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
  SELECT o.id,o.turma_id,o.turma_nome,o.turno,o.turma_classe_num,o.turma_letra,o.turma_curso_nome,o.disciplina_id,o.disciplina_nome,o.professor_id,o.professor_nome,o.concluido_em,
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
   CASE WHEN o.open_class AND r.all_visible AND r.total=r.students THEN x.components END AS componentes,
   CASE WHEN o.conclusao_id IS NOT NULL THEN 0::bigint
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
END $function$;

CREATE OR REPLACE FUNCTION public.concluir_pauta_trimestral(p_escola_id uuid, p_turma_disciplina_id uuid, p_periodo_letivo_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_ctx record;
  v_cfg jsonb;
  v_cfg_model text;
  v_comp jsonb := '[]'::jsonb;
  v_formula jsonb;
  v_model_components jsonb;
  v_model_type text;
  v_model_id uuid;
  v_override_id uuid;
  v_required text[];
  v_ano_id uuid;
  v_trimestre integer;
  v_total integer;
  v_missing integer;
  v_new_id uuid;
  v_assigned boolean;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'Sessão não autenticada.';
  END IF;

  SELECT td.turma_id, td.periodos_ativos, t.nome AS turma_nome,
         t.curso_id, t.classe_id, coalesce(t.ano_letivo_id,t.session_id) AS ano_id,
         cm.disciplina_id, cm.avaliacao_mode, cm.avaliacao_modelo_id,
         cm.avaliacao_disciplina_id
  INTO v_ctx
  FROM public.turma_disciplinas td
  JOIN public.turmas t ON t.id = td.turma_id AND t.escola_id = p_escola_id
  JOIN public.curso_matriz cm ON cm.id = td.curso_matriz_id AND cm.escola_id = p_escola_id
  WHERE td.id = p_turma_disciplina_id AND td.escola_id = p_escola_id;

  IF NOT FOUND OR v_ctx.ano_id IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Disciplina/turma/ano não encontrados nesta escola.';
  END IF;
  v_ano_id := v_ctx.ano_id;

  SELECT pl.numero INTO v_trimestre
  FROM public.periodos_letivos pl
  WHERE pl.id = p_periodo_letivo_id AND pl.escola_id = p_escola_id
    AND pl.ano_letivo_id = v_ano_id
    AND pl.tipo::text = 'TRIMESTRE'
    AND pl.offering_id IS NULL;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Trimestre não corresponde à turma e ao ano letivo.';
  END IF;

  IF coalesce(array_length(v_ctx.periodos_ativos,1),0) > 0
     AND NOT v_trimestre = ANY(v_ctx.periodos_ativos) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Esta disciplina não é oferecida neste trimestre.';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.professores pr
    JOIN public.turma_disciplinas td ON td.id = p_turma_disciplina_id
      AND td.escola_id = p_escola_id AND td.turma_id = v_ctx.turma_id
    WHERE pr.profile_id = v_uid AND pr.escola_id = p_escola_id
      AND (
        td.professor_id = pr.id
        OR EXISTS (
          SELECT 1 FROM public.turma_disciplinas_professores tdp
          WHERE tdp.professor_id = pr.id AND tdp.escola_id = p_escola_id
            AND tdp.turma_id = v_ctx.turma_id
            AND tdp.disciplina_id = v_ctx.disciplina_id
        )
      )
  ) OR EXISTS (
    SELECT 1 FROM public.escola_users eu
    WHERE eu.escola_id = p_escola_id AND eu.user_id = v_uid
      AND eu.papel = ANY(ARRAY['secretaria','admin_secretaria','admin_secretario',
                               'admin','admin_escola','staff_admin','diretor'])
  ) INTO v_assigned;
  IF NOT v_assigned THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'Sem permissão para concluir esta pauta.';
  END IF;

  -- One transaction wins a completion. Repeated clicks cannot publish twice.
  PERFORM pg_advisory_xact_lock(hashtextextended(
    p_escola_id::text || ':' || p_turma_disciplina_id::text || ':' || p_periodo_letivo_id::text,0
  ));
  IF EXISTS (
    SELECT 1 FROM public.pauta_conclusoes pc
    WHERE pc.escola_id = p_escola_id AND pc.turma_disciplina_id = p_turma_disciplina_id
      AND pc.periodo_letivo_id = p_periodo_letivo_id
  ) THEN
    RETURN jsonb_build_object('ok',true,'already_completed',true);
  END IF;

  SELECT c.avaliacao_config, c.modelo_avaliacao
  INTO v_cfg, v_cfg_model
  FROM public.configuracoes_escola c WHERE c.escola_id = p_escola_id;

  v_comp := coalesce(v_cfg,'[]'::jsonb);
  IF jsonb_typeof(v_comp) = 'object' THEN v_comp := v_comp->'componentes'; END IF;
  IF jsonb_typeof(v_comp) IS DISTINCT FROM 'array' THEN v_comp := '[]'::jsonb; END IF;

  IF jsonb_array_length(v_comp) = 0 THEN
    SELECT m.id INTO v_model_id
      FROM public.modelos_avaliacao m
      WHERE m.escola_id = p_escola_id AND m.curso_id = v_ctx.curso_id AND m.tipo = 'trimestral' AND m.is_default
      ORDER BY m.updated_at DESC LIMIT 1;
    IF v_model_id IS NULL AND v_cfg_model IS NOT NULL THEN
      SELECT m.id INTO v_model_id
      FROM public.modelos_avaliacao m
      WHERE m.escola_id = p_escola_id
        AND m.curso_id IS NULL AND m.tipo = 'trimestral' AND (m.id::text = v_cfg_model OR m.nome = v_cfg_model)
      ORDER BY m.updated_at DESC LIMIT 1;
    END IF;
    IF v_model_id IS NULL THEN
      SELECT m.id INTO v_model_id
      FROM public.modelos_avaliacao m
      WHERE m.escola_id = p_escola_id AND m.curso_id IS NULL AND m.tipo = 'trimestral' AND m.is_default
      ORDER BY m.updated_at DESC LIMIT 1;
    END IF;
  END IF;

  IF v_ctx.avaliacao_mode = 'custom' AND v_ctx.avaliacao_modelo_id IS NOT NULL THEN
    SELECT m.id INTO v_override_id FROM public.modelos_avaliacao m
      WHERE m.id = v_ctx.avaliacao_modelo_id AND m.escola_id = p_escola_id;
  ELSIF v_ctx.avaliacao_mode = 'inherit_disciplina'
        AND v_ctx.avaliacao_disciplina_id IS NOT NULL THEN
    SELECT cm.avaliacao_modelo_id INTO v_override_id
    FROM public.curso_matriz cm
    WHERE cm.escola_id = p_escola_id AND cm.curso_id = v_ctx.curso_id
      AND cm.classe_id = v_ctx.classe_id
      AND cm.disciplina_id = v_ctx.avaliacao_disciplina_id AND cm.ativo
    LIMIT 1;
    IF NOT EXISTS (
      SELECT 1 FROM public.modelos_avaliacao m
      WHERE m.id = v_override_id AND m.escola_id = p_escola_id
    ) THEN v_override_id := NULL; END IF;
  END IF;

  IF v_override_id IS NOT NULL THEN v_model_id := v_override_id; END IF;

  IF v_model_id IS NOT NULL THEN
    SELECT m.componentes, m.formula, m.tipo INTO v_model_components,v_formula,v_model_type
    FROM public.modelos_avaliacao m WHERE m.id = v_model_id AND m.escola_id = p_escola_id;
    IF v_model_type <> 'trimestral' THEN
      RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='O modelo académico não é trimestral.';
    END IF;
    v_comp := CASE
      WHEN jsonb_typeof(v_formula->'componentes') = 'array' THEN v_formula->'componentes'
      WHEN jsonb_typeof(v_formula->'components') = 'array' THEN v_formula->'components'
      WHEN jsonb_typeof(v_model_components) = 'array' THEN v_model_components
      WHEN jsonb_typeof(v_model_components->'componentes') = 'array' THEN v_model_components->'componentes'
      ELSE '[]'::jsonb
    END;
  END IF;

  SELECT array_agg(DISTINCT upper(trim(e->>'code')))
  INTO v_required
  FROM jsonb_array_elements(v_comp) e
  WHERE nullif(trim(e->>'code'),'') IS NOT NULL
    AND coalesce(e->>'ativo','true') <> 'false';

  -- Explicit offering period takes precedence over mutable school defaults.
  SELECT coalesce(internal.raa_general_period_components_v1(td.avaliacao_modelo_snapshot,v_trimestre),v_required)
    INTO v_required FROM public.turma_disciplinas td
    WHERE td.id=p_turma_disciplina_id AND td.escola_id=p_escola_id;
  IF coalesce(array_length(v_required,1),0) = 0 THEN
    RAISE EXCEPTION USING ERRCODE='P0001',
      MESSAGE='Configure os componentes da avaliação antes de concluir a pauta.';
  END IF;

  -- Acquire the publication fence before reading the eligible roster,
  -- not only when writing the completion row.
  IF internal.matricula_curricular_enabled_v1() THEN
    PERFORM 1 FROM public.turmas t WHERE t.id=v_ctx.turma_id AND t.escola_id=p_escola_id FOR UPDATE NOWAIT;
  END IF;
  SELECT count(*)::integer INTO v_total
  FROM public.matriculas m
  WHERE m.escola_id = p_escola_id AND m.turma_id = v_ctx.turma_id
    AND m.session_id = v_ano_id AND m.ativo IS TRUE
    AND internal.matricula_curricular_eligible_v1(p_escola_id,m.id,p_turma_disciplina_id);
  IF v_total = 0 THEN
    RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='A turma não possui matrículas ativas.';
  END IF;

  SELECT count(*)::integer INTO v_missing
  FROM public.matriculas m
  CROSS JOIN unnest(v_required) required(tipo)
  WHERE m.escola_id = p_escola_id AND m.turma_id = v_ctx.turma_id
    AND m.session_id = v_ano_id AND m.ativo IS TRUE
    AND internal.matricula_curricular_eligible_v1(p_escola_id,m.id,p_turma_disciplina_id)
    AND NOT EXISTS (
      SELECT 1 FROM public.notas n
      JOIN public.avaliacoes a ON a.id = n.avaliacao_id AND a.escola_id = p_escola_id
      WHERE n.escola_id = p_escola_id AND n.matricula_id = m.id
        AND a.turma_disciplina_id = p_turma_disciplina_id
        AND a.periodo_letivo_id = p_periodo_letivo_id
        AND a.trimestre = v_trimestre
        AND (upper(trim(a.tipo)) = required.tipo
          OR (required.tipo IN ('NPT','PT') AND upper(trim(a.tipo)) IN ('NPT','PT')))
        AND n.valor IS NOT NULL
    );
  IF v_missing > 0 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = format('Ainda faltam %s notas/componentes nesta pauta. Guarde-as antes de concluir.',v_missing);
  END IF;

  INSERT INTO public.pauta_conclusoes(
    escola_id,turma_disciplina_id,periodo_letivo_id,total_alunos,total_componentes,concluido_por
  ) VALUES (
    p_escola_id,p_turma_disciplina_id,p_periodo_letivo_id,v_total,array_length(v_required,1),v_uid
  )
  ON CONFLICT (escola_id,turma_disciplina_id,periodo_letivo_id) DO NOTHING
  RETURNING id INTO v_new_id;
  RETURN jsonb_build_object(
    'ok',true,'already_completed',v_new_id IS NULL,
    'total_alunos',v_total,'total_componentes',array_length(v_required,1)
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.klasse_pedagogical_document_classes_v1(p_school uuid, p_year uuid, p_offset integer DEFAULT 0)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE result jsonb; more boolean; a jsonb; y public.anos_letivos%ROWTYPE;
BEGIN
 a:=public.klasse_institutional_membership_authority(p_school);
 SELECT * INTO y FROM public.anos_letivos WHERE id=p_year AND escola_id=p_school;
 IF NOT FOUND OR p_school IS DISTINCT FROM public.current_tenant_escola_id()
 OR a->>'membership_role' IS DISTINCT FROM 'diretor_pedagogico'
 OR a->>'school_id' IS DISTINCT FROM p_school::text OR a->>'user_id' IS DISTINCT FROM auth.uid()::text
 OR NOT coalesce(a->'capabilities' ? 'documents.academic.read',false)
 THEN RAISE EXCEPTION 'PEDAGOGICAL_DOCUMENT_FORBIDDEN' USING ERRCODE='42501'; END IF;
 IF p_offset IS NULL OR p_offset<0 OR p_offset>100000 THEN
 RAISE EXCEPTION 'PEDAGOGICAL_DOCUMENT_PAGE_INVALID' USING ERRCODE='22023'; END IF;
 WITH page AS (
 SELECT t.* FROM public.turmas t WHERE t.escola_id=p_school AND t.session_id=p_year
 AND klasse_private.pedagogical_document_turma_scope(p_school,p_year,t.id,'documents.academic.read',false)
 ORDER BY t.nome,t.id LIMIT 51 OFFSET p_offset
 ), numbered AS (SELECT *,row_number() OVER(ORDER BY nome,id) rn FROM page),
 rows AS (
 SELECT t.rn,jsonb_build_object('id',t.id,'nome',coalesce(t.nome,'Turma'),
 'turma_codigo',coalesce(t.turma_codigo,t.turma_code),'curso',coalesce(c.nome,'—'),
 'turno',coalesce(t.turno,'—'),'ano_letivo',t.ano_letivo,'classe',coalesce(cl.nome,'—'),
 'status_validacao',t.status_validacao,'status_fecho',coalesce(t.status_fecho,'ABERTO'),
 'alunos',(SELECT count(*) FROM public.matriculas m WHERE m.escola_id=p_school AND m.turma_id=t.id
  AND m.ano_letivo=y.ano AND m.session_id=p_year
  AND lower(btrim(coalesce(m.status,'')))=ANY(CASE WHEN y.ativo AND y.arquivado_em IS NULL
   THEN ARRAY['ativo','ativa','active'] ELSE ARRAY['ativo','ativa','active','concluido','concluida','transferido','transferida','trancado','trancada','desistente'] END)),
 'pendencias',CASE WHEN y.ativo AND y.arquivado_em IS NULL THEN
  (SELECT count(*) FROM public.vw_professor_pendencias p WHERE p.escola_id=p_school AND p.turma_id=t.id
   AND p.total_alunos>0 AND (p.avaliacao_id IS NULL OR p.pendentes>0)) ELSE 0 END) item
 FROM numbered t LEFT JOIN public.cursos c ON c.id=t.curso_id AND c.escola_id=p_school
 LEFT JOIN public.classes cl ON cl.id=t.classe_id AND cl.escola_id=p_school WHERE rn<=50
 )
 SELECT coalesce((SELECT jsonb_agg(item ORDER BY rn) FROM rows),'[]'::jsonb),
 EXISTS(SELECT 1 FROM numbered WHERE rn>50) INTO result,more;
 RETURN jsonb_build_object('items',result,'nextOffset',CASE WHEN more THEN p_offset+50 END,'year_id',p_year);
END $function$;

CREATE OR REPLACE FUNCTION public.klasse_pedagogical_document_pending_v1(p_school uuid, p_year uuid, p_turma uuid, p_offset integer DEFAULT 0)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE result jsonb; more boolean;
BEGIN
 IF NOT klasse_private.pedagogical_document_turma_scope(p_school,p_year,p_turma,'documents.academic.read',false) THEN
 RAISE EXCEPTION 'PEDAGOGICAL_DOCUMENT_FORBIDDEN' USING ERRCODE='42501'; END IF;
 IF p_offset IS NULL OR p_offset<0 OR p_offset>100000 THEN RAISE EXCEPTION 'PEDAGOGICAL_DOCUMENT_PAGE_INVALID' USING ERRCODE='22023'; END IF;
 WITH page AS (
 SELECT turma_disciplina_id,disciplina_id,coalesce(disciplina_nome,'—') disciplina_nome,coalesce(tipo,'—') tipo,
 trimestre,avaliacao_id,coalesce(total_alunos,0) total_alunos,coalesce(notas_lancadas,0) notas_lancadas,coalesce(pendentes,0) pendentes,
 CASE WHEN avaliacao_id IS NULL THEN 'SEM_AVALIACAO' ELSE 'NOTAS_PENDENTES' END status,true has_pending
 FROM public.vw_professor_pendencias WHERE escola_id=p_school AND turma_id=p_turma
 AND total_alunos>0 AND (avaliacao_id IS NULL OR pendentes>0)
 ORDER BY disciplina_nome,trimestre,turma_disciplina_id,tipo,avaliacao_id LIMIT 51 OFFSET p_offset
 ), n AS(SELECT *,row_number() OVER(ORDER BY disciplina_nome,trimestre,turma_disciplina_id,tipo,avaliacao_id) rn FROM page)
 SELECT coalesce(jsonb_agg(to_jsonb(n)-'rn' ORDER BY rn) FILTER(WHERE rn<=50),'[]'::jsonb),count(*)>50 INTO result,more FROM n;
 RETURN jsonb_build_object('items',result,'nextOffset',CASE WHEN more THEN p_offset+50 END,'year_id',p_year);
END $function$;

DROP FUNCTION IF EXISTS public.document_gaps_v2(uuid,uuid,uuid[],boolean,int);
DROP FUNCTION IF EXISTS klasse_private.document_gaps_v2(uuid,uuid,uuid[],boolean,int);
DROP FUNCTION IF EXISTS public.teacher_completion_v2(uuid,uuid,uuid);
DROP FUNCTION IF EXISTS klasse_private.teacher_completion_v2(uuid,uuid,uuid);
DROP FUNCTION IF EXISTS public.klasse_pedagogical_document_classes_v2(uuid,uuid,integer,integer);
DROP FUNCTION IF EXISTS public.klasse_pedagogical_document_pending_v2(uuid,uuid,uuid,integer,integer);
DROP FUNCTION IF EXISTS klasse_private.pauta_cells_v2(uuid,uuid,uuid[],uuid,uuid);
DROP FUNCTION IF EXISTS klasse_private.pauta_components_v2(uuid,uuid,jsonb,int);
NOTIFY pgrst,'reload schema';

COMMIT;
