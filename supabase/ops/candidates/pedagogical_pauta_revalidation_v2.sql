-- Incremental. Run as owner after school_grade_progress_core_v1 + pedagogical_document_readers.
-- Preserve signatures, ACLs, historical completion and inbox event identity.
BEGIN;
SET LOCAL lock_timeout='2s';
DO $baseline$
DECLARE f record;
BEGIN
 FOR f IN SELECT * FROM (VALUES
 ('public.concluir_pauta_trimestral(uuid,uuid,uuid)','faec644fca446ffb7cd52edc49165304'),
 ('klasse_private.school_grade_progress_core_v1(uuid,uuid,uuid,text,text,integer,uuid,boolean)','b6cb28a8688b9498f2cc7bbd075ad527'),
 ('public.klasse_pedagogical_document_classes_v1(uuid,uuid,integer)','9678893a33322474a13aa420004be478'),
 ('public.klasse_pedagogical_document_pending_v1(uuid,uuid,uuid,integer)','e908cf8f1747d34f5822191953fecc57'),
 ('klasse_private.school_grade_required_components(uuid,uuid)','6d0992831603788717ad2df272d05f8d')
 ) AS b(signature,digest) LOOP
  IF (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=to_regprocedure(f.signature)) IS DISTINCT FROM f.digest
  THEN RAISE EXCEPTION 'PAUTA_BASELINE_CHANGED %',f.signature; END IF;
 END LOOP;
END $baseline$;

CREATE FUNCTION klasse_private.pauta_components_v2(s uuid, td uuid, snap jsonb, term int)
RETURNS text[] LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path='' AS $body$
DECLARE codes text[]; items jsonb;
BEGIN
 IF term IS NULL OR term NOT BETWEEN 1 AND 3 OR coalesce(snap->>'tipo','trimestral') <> 'trimestral'
 OR snap->>'estado'='pendente_modelo' THEN RETURN NULL; END IF;
 codes:=internal.raa_general_period_components_v1(snap,term);
 IF codes IS NOT NULL THEN RETURN codes; END IF;
 IF snap->>'estado'='resolvido' THEN
   items:=snap->'componentes';
   IF jsonb_typeof(items)='object' THEN items:=items->'componentes'; END IF;
   IF jsonb_typeof(items) IS DISTINCT FROM 'array' THEN RETURN NULL; END IF;
   SELECT array_agg(upper(btrim(e->>'code'))) INTO codes FROM jsonb_array_elements(items) e
    WHERE coalesce(e->>'ativo','true')<>'false';
 ELSE
   codes:=klasse_private.school_grade_required_components(s,td);
 END IF;
 IF EXISTS(SELECT FROM unnest(codes) c WHERE nullif(btrim(c),'') IS NULL) THEN RETURN NULL; END IF;
 RETURN ARRAY(SELECT DISTINCT CASE WHEN c='PT' THEN 'NPT' ELSE c END FROM unnest(codes) c ORDER BY 1);
END $body$;
REVOKE ALL ON FUNCTION klasse_private.pauta_components_v2(uuid,uuid,jsonb,int) FROM PUBLIC,anon,authenticated,service_role;

-- Only called inside already scoped readers. Aggregate per offering / enrollment / component.
CREATE FUNCTION klasse_private.pauta_cells_v2(s uuid,y uuid,classes uuid[],only_td uuid DEFAULT NULL,only_period uuid DEFAULT NULL)
RETURNS TABLE(turma_id uuid,turma_disciplina_id uuid,disciplina_id uuid,disciplina_nome text,tipo text,trimestre int,
 avaliacao_id uuid,total_alunos bigint,notas_lancadas bigint,pendentes bigint)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $body$
 WITH offers AS MATERIALIZED (
 SELECT td.turma_id,td.id tdid,cm.disciplina_id did,d.nome::text label,p.id pid,p.numero::int term,
 klasse_private.pauta_components_v2(s,td.id,td.avaliacao_modelo_snapshot,p.numero) codes
 FROM public.turmas t JOIN public.turma_disciplinas td ON td.turma_id=t.id AND td.escola_id=s
 JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=s AND cm.ativo
 JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=s AND cc.ano_letivo_id=y AND cc.status='published'
 LEFT JOIN public.disciplinas_catalogo d ON d.id=cm.disciplina_id AND d.escola_id=s
 JOIN public.periodos_letivos p ON p.escola_id=s AND p.ano_letivo_id=y AND p.tipo::text='TRIMESTRE'
  AND p.offering_id IS NULL AND p.numero BETWEEN 1 AND 3
 WHERE t.escola_id=s AND t.id=ANY(classes) AND t.session_id=y AND t.ano_letivo_id=y
 AND t.status_validacao='ativo' AND t.status_fecho='ABERTO'
 AND NOT EXISTS(SELECT 1 FROM public.pautas_oficiais po WHERE po.escola_id=s AND po.turma_id=t.id AND po.periodo_letivo_id=p.id AND po.status='SUCCESS')
 AND (only_td IS NULL OR td.id=only_td) AND (only_period IS NULL OR p.id=only_period)
 AND (coalesce(cardinality(td.periodos_ativos),0)=0 OR p.numero=ANY(td.periodos_ativos))
 AND coalesce(td.avaliacao_modelo_snapshot->>'tipo','trimestral')='trimestral'
 ), roster AS MATERIALIZED (
 SELECT o.tdid,m.id mid FROM (SELECT DISTINCT tdid,turma_id FROM offers) o
 JOIN public.matriculas m ON m.escola_id=s AND m.session_id=y AND m.turma_id=o.turma_id AND m.ativo
 WHERE NOT (SELECT internal.matricula_curricular_enabled_v1()) OR internal.matricula_curricular_eligible_v1(s,m.id,o.tdid)
 ), expected AS (
 SELECT tdid,count(*) n FROM roster GROUP BY tdid
 ), recorded AS (
 SELECT o.tdid,o.pid,CASE WHEN upper(btrim(a.tipo))='PT' THEN 'NPT' ELSE upper(btrim(a.tipo)) END code,
 min(a.id::text)::uuid aid,count(DISTINCT r.mid) done
 FROM offers o JOIN public.avaliacoes a ON a.escola_id=s AND a.turma_disciplina_id=o.tdid AND a.periodo_letivo_id=o.pid AND a.trimestre=o.term
 LEFT JOIN public.notas n ON n.avaliacao_id=a.id AND n.escola_id=s AND (n.valor IS NOT NULL OR n.is_isento)
 LEFT JOIN roster r ON r.tdid=o.tdid AND r.mid=n.matricula_id
 GROUP BY 1,2,3
 )
 SELECT o.turma_id,o.tdid,o.did,o.label,coalesce(k.code,'MODELO_PENDENTE'),o.term,r.aid,e.n,coalesce(r.done,0),e.n-coalesce(r.done,0)
 FROM offers o JOIN expected e ON e.tdid=o.tdid LEFT JOIN LATERAL unnest(o.codes) k(code) ON true
 LEFT JOIN recorded r ON r.tdid=o.tdid AND r.pid=o.pid AND r.code=k.code
$body$;
REVOKE ALL ON FUNCTION klasse_private.pauta_cells_v2(uuid,uuid,uuid[],uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;


CREATE OR REPLACE FUNCTION public.concluir_pauta_trimestral(p_escola_id uuid, p_turma_disciplina_id uuid, p_periodo_letivo_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_ctx record;
  v_required text[];
  v_ano_id uuid;
  v_trimestre integer;
  v_total integer;
  v_missing integer;
  v_new_id uuid;
  v_assigned boolean;
BEGIN
  IF v_uid IS NULL OR public.klasse_auth_session_live() IS NOT TRUE
    OR p_escola_id IS DISTINCT FROM public.current_tenant_escola_id() THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'Sessão ou escola não autorizada.';
  END IF;

  SELECT td.turma_id, td.periodos_ativos, t.nome AS turma_nome,
         t.curso_id, t.classe_id, t.ano_letivo_id AS ano_id, t.ano_letivo AS ano_numero,
         t.status_validacao, t.status_fecho,
         cm.disciplina_id, cm.avaliacao_mode, cm.avaliacao_modelo_id,
         cm.avaliacao_disciplina_id
  INTO v_ctx
  FROM public.turma_disciplinas td
  JOIN public.turmas t ON t.id = td.turma_id AND t.escola_id = p_escola_id
    AND t.session_id=t.ano_letivo_id
  JOIN public.anos_letivos y ON y.id=t.session_id AND y.escola_id=p_escola_id
    AND y.ano=t.ano_letivo AND y.ativo AND y.arquivado_em IS NULL
  JOIN public.curso_matriz cm ON cm.id = td.curso_matriz_id AND cm.escola_id = p_escola_id
    AND cm.curso_id=t.curso_id AND cm.classe_id=t.classe_id AND cm.ativo
  JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=p_escola_id
    AND cc.ano_letivo_id=y.id AND cc.status='published'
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
      AND EXISTS (SELECT 1 FROM public.escola_users eu WHERE eu.escola_id=p_escola_id AND eu.user_id=v_uid AND eu.papel='professor')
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
                               'admin','admin_escola','staff_admin','diretor','diretor_pedagogico'])
  ) INTO v_assigned;
  IF NOT v_assigned OR NOT coalesce(cc_security.allowed_turma(p_escola_id,v_ctx.turma_id,v_ctx.ano_numero),false) THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'Sem permissão para concluir esta pauta.';
  END IF;
  IF v_ctx.status_validacao IS DISTINCT FROM 'ativo' OR v_ctx.status_fecho IS DISTINCT FROM 'ABERTO'
    OR EXISTS (SELECT 1 FROM public.pautas_oficiais po WHERE po.escola_id=p_escola_id AND po.turma_id=v_ctx.turma_id
       AND po.periodo_letivo_id=p_periodo_letivo_id AND po.status='SUCCESS') THEN
    RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='A pauta está encerrada ou já foi emitida oficialmente.';
  END IF;

  -- One transaction wins a completion. Repeated clicks cannot publish twice.
  PERFORM pg_advisory_xact_lock(hashtextextended(
    p_escola_id::text || ':' || p_turma_disciplina_id::text || ':' || p_periodo_letivo_id::text,0
  ));
  -- Never use a historic receipt as proof of current completeness.
  SELECT klasse_private.pauta_components_v2(p_escola_id,td.id,td.avaliacao_modelo_snapshot,v_trimestre)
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
        AND (n.valor IS NOT NULL OR n.is_isento)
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
$function$
;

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
 gaps AS MATERIALIZED (
 SELECT turma_id,count(*) n FROM klasse_private.pauta_cells_v2(p_school,p_year,
  ARRAY(SELECT id FROM numbered WHERE rn<=50 AND y.ativo AND y.arquivado_em IS NULL))
 WHERE pendentes>0 GROUP BY turma_id
 ), rows AS (
 SELECT t.rn,jsonb_build_object('id',t.id,'nome',coalesce(t.nome,'Turma'),
 'turma_codigo',coalesce(t.turma_codigo,t.turma_code),'curso',coalesce(c.nome,'—'),
 'turno',coalesce(t.turno,'—'),'ano_letivo',t.ano_letivo,'classe',coalesce(cl.nome,'—'),
 'status_validacao',t.status_validacao,'status_fecho',coalesce(t.status_fecho,'ABERTO'),
 'alunos',(SELECT count(*) FROM public.matriculas m WHERE m.escola_id=p_school AND m.turma_id=t.id
  AND m.ano_letivo=y.ano AND m.session_id=p_year
  AND lower(btrim(coalesce(m.status,'')))=ANY(CASE WHEN y.ativo AND y.arquivado_em IS NULL
   THEN ARRAY['ativo','ativa','active'] ELSE ARRAY['ativo','ativa','active','concluido','concluida','transferido','transferida','trancado','trancada','desistente'] END)),
 'pendencias',CASE WHEN y.ativo AND y.arquivado_em IS NULL THEN
  coalesce((SELECT n FROM gaps WHERE turma_id=t.id),0) ELSE 0 END) item
 FROM numbered t LEFT JOIN public.cursos c ON c.id=t.curso_id AND c.escola_id=p_school
 LEFT JOIN public.classes cl ON cl.id=t.classe_id AND cl.escola_id=p_school WHERE rn<=50
 )
 SELECT coalesce((SELECT jsonb_agg(item ORDER BY rn) FROM rows),'[]'::jsonb),
 EXISTS(SELECT 1 FROM numbered WHERE rn>50) INTO result,more;
 RETURN jsonb_build_object('items',result,'nextOffset',CASE WHEN more THEN p_offset+50 END,'year_id',p_year);
END $function$
;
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
 CASE WHEN tipo='MODELO_PENDENTE' THEN 'MODELO_PENDENTE' WHEN avaliacao_id IS NULL THEN 'SEM_AVALIACAO' ELSE 'NOTAS_PENDENTES' END status,true has_pending
 FROM klasse_private.pauta_cells_v2(p_school,p_year,ARRAY[p_turma]) WHERE true
 AND total_alunos>0 AND (avaliacao_id IS NULL OR pendentes>0)
 ORDER BY disciplina_nome,trimestre,turma_disciplina_id,tipo,avaliacao_id LIMIT 51 OFFSET p_offset
 ), n AS(SELECT *,row_number() OVER(ORDER BY disciplina_nome,trimestre,turma_disciplina_id,tipo,avaliacao_id) rn FROM page)
 SELECT coalesce(jsonb_agg(to_jsonb(n)-'rn' ORDER BY rn) FILTER(WHERE rn<=50),'[]'::jsonb),count(*)>50 INTO result,more FROM n;
 RETURN jsonb_build_object('items',result,'nextOffset',CASE WHEN more THEN p_offset+50 END,'year_id',p_year);
END $function$
;

-- Term-scoped variants for the selected-trimester document flow. The v1
-- readers stay for existing consumers; v2 never lets future-trimester
-- gaps block issuing the selected trimester.
CREATE OR REPLACE FUNCTION public.klasse_pedagogical_document_classes_v2(p_school uuid, p_year uuid, p_term integer DEFAULT NULL, p_offset integer DEFAULT 0)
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
 IF p_offset IS NULL OR p_offset<0 OR p_offset>100000 OR (p_term IS NOT NULL AND p_term NOT BETWEEN 1 AND 3) THEN
 RAISE EXCEPTION 'PEDAGOGICAL_DOCUMENT_PAGE_INVALID' USING ERRCODE='22023'; END IF;
 WITH page AS (
 SELECT t.* FROM public.turmas t WHERE t.escola_id=p_school AND t.session_id=p_year
 AND klasse_private.pedagogical_document_turma_scope(p_school,p_year,t.id,'documents.academic.read',false)
 ORDER BY t.nome,t.id LIMIT 51 OFFSET p_offset
 ), numbered AS (SELECT *,row_number() OVER(ORDER BY nome,id) rn FROM page),
 gaps AS MATERIALIZED (
 SELECT turma_id,count(*) n FROM klasse_private.pauta_cells_v2(p_school,p_year,
  ARRAY(SELECT id FROM numbered WHERE rn<=50 AND y.ativo AND y.arquivado_em IS NULL))
 WHERE pendentes>0 AND (p_term IS NULL OR trimestre=p_term) GROUP BY turma_id
 ), rows AS (
 SELECT t.rn,jsonb_build_object('id',t.id,'nome',coalesce(t.nome,'Turma'),
 'turma_codigo',coalesce(t.turma_codigo,t.turma_code),'curso',coalesce(c.nome,'—'),
 'turno',coalesce(t.turno,'—'),'ano_letivo',t.ano_letivo,'classe',coalesce(cl.nome,'—'),
 'status_validacao',t.status_validacao,'status_fecho',coalesce(t.status_fecho,'ABERTO'),
 'alunos',(SELECT count(*) FROM public.matriculas m WHERE m.escola_id=p_school AND m.turma_id=t.id
  AND m.ano_letivo=y.ano AND m.session_id=p_year
  AND lower(btrim(coalesce(m.status,'')))=ANY(CASE WHEN y.ativo AND y.arquivado_em IS NULL
   THEN ARRAY['ativo','ativa','active'] ELSE ARRAY['ativo','ativa','active','concluido','concluida','transferido','transferida','trancado','trancada','desistente'] END)),
 'pendencias',CASE WHEN y.ativo AND y.arquivado_em IS NULL THEN
  coalesce((SELECT n FROM gaps WHERE turma_id=t.id),0) ELSE 0 END) item
 FROM numbered t LEFT JOIN public.cursos c ON c.id=t.curso_id AND c.escola_id=p_school
 LEFT JOIN public.classes cl ON cl.id=t.classe_id AND cl.escola_id=p_school WHERE rn<=50
 )
 SELECT coalesce((SELECT jsonb_agg(item ORDER BY rn) FROM rows),'[]'::jsonb),
 EXISTS(SELECT 1 FROM numbered WHERE rn>50) INTO result,more;
 RETURN jsonb_build_object('items',result,'nextOffset',CASE WHEN more THEN p_offset+50 END,'year_id',p_year);
END $function$
;
CREATE OR REPLACE FUNCTION public.klasse_pedagogical_document_pending_v2(p_school uuid, p_year uuid, p_turma uuid, p_term integer DEFAULT NULL, p_offset integer DEFAULT 0)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE result jsonb; more boolean;
BEGIN
 IF NOT klasse_private.pedagogical_document_turma_scope(p_school,p_year,p_turma,'documents.academic.read',false) THEN
 RAISE EXCEPTION 'PEDAGOGICAL_DOCUMENT_FORBIDDEN' USING ERRCODE='42501'; END IF;
 IF p_offset IS NULL OR p_offset<0 OR p_offset>100000 OR (p_term IS NOT NULL AND p_term NOT BETWEEN 1 AND 3) THEN RAISE EXCEPTION 'PEDAGOGICAL_DOCUMENT_PAGE_INVALID' USING ERRCODE='22023'; END IF;
 WITH page AS (
 SELECT turma_disciplina_id,disciplina_id,coalesce(disciplina_nome,'—') disciplina_nome,coalesce(tipo,'—') tipo,
 trimestre,avaliacao_id,coalesce(total_alunos,0) total_alunos,coalesce(notas_lancadas,0) notas_lancadas,coalesce(pendentes,0) pendentes,
 CASE WHEN tipo='MODELO_PENDENTE' THEN 'MODELO_PENDENTE' WHEN avaliacao_id IS NULL THEN 'SEM_AVALIACAO' ELSE 'NOTAS_PENDENTES' END status,true has_pending
 FROM klasse_private.pauta_cells_v2(p_school,p_year,ARRAY[p_turma]) WHERE true
 AND total_alunos>0 AND (avaliacao_id IS NULL OR pendentes>0) AND (p_term IS NULL OR trimestre=p_term)
 ORDER BY disciplina_nome,trimestre,turma_disciplina_id,tipo,avaliacao_id LIMIT 51 OFFSET p_offset
 ), n AS(SELECT *,row_number() OVER(ORDER BY disciplina_nome,trimestre,turma_disciplina_id,tipo,avaliacao_id) rn FROM page)
 SELECT coalesce(jsonb_agg(to_jsonb(n)-'rn' ORDER BY rn) FILTER(WHERE rn<=50),'[]'::jsonb),count(*)>50 INTO result,more FROM n;
 RETURN jsonb_build_object('items',result,'nextOffset',CASE WHEN more THEN p_offset+50 END,'year_id',p_year);
END $function$
;
REVOKE ALL ON FUNCTION public.klasse_pedagogical_document_classes_v2(uuid,uuid,integer,integer),
 public.klasse_pedagogical_document_pending_v2(uuid,uuid,uuid,integer,integer) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.klasse_pedagogical_document_classes_v2(uuid,uuid,integer,integer),
 public.klasse_pedagogical_document_pending_v2(uuid,uuid,uuid,integer,integer) TO authenticated;

-- HTTP adapters share the same live cells. Never trust scope supplied by the caller.
CREATE FUNCTION klasse_private.document_gaps_v2(s uuid,y uuid,classes uuid[],detail boolean,term int DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $body$
DECLARE a jsonb; result jsonb;
BEGIN
 IF auth.uid() IS NULL OR public.klasse_auth_session_live() IS NOT TRUE OR s IS DISTINCT FROM public.current_tenant_escola_id()
 OR coalesce(cardinality(classes),0) NOT BETWEEN 1 AND 50 OR (detail AND cardinality(classes)<>1)
 OR (term IS NOT NULL AND term NOT BETWEEN 1 AND 3)
 THEN RAISE EXCEPTION 'DOCUMENT_SCOPE_DENIED' USING ERRCODE='42501'; END IF;
 a:=public.klasse_institutional_membership_authority(s);
 IF a->>'school_id' IS DISTINCT FROM s::text OR a->>'user_id' IS DISTINCT FROM auth.uid()::text
 OR NOT coalesce(a->>'membership_role' IN ('admin','admin_financeiro','admin_escola','diretor','secretaria','secretaria_financeiro','admin_secretaria','admin_secretario','staff_admin'),false)
 OR (SELECT count(*) FROM public.turmas t JOIN public.anos_letivos yr ON yr.id=t.session_id AND yr.escola_id=s
 WHERE t.id=ANY(classes) AND t.escola_id=s AND t.ano_letivo_id=y AND yr.id=y AND yr.ativo AND yr.arquivado_em IS NULL
 AND cc_security.allowed_turma(s,t.id,yr.ano))<>cardinality(classes)
 THEN RAISE EXCEPTION 'DOCUMENT_SCOPE_DENIED' USING ERRCODE='42501'; END IF;
 IF detail THEN
 SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY disciplina_nome,trimestre,tipo,turma_disciplina_id),'[]') INTO result
 FROM klasse_private.pauta_cells_v2(s,y,classes) x WHERE pendentes>0 AND (term IS NULL OR trimestre=term);
 ELSE
 SELECT jsonb_agg(to_jsonb(x)) INTO result FROM (
 SELECT t.id turma_id,coalesce(g.n,0) pendentes,
  (SELECT count(*) FROM public.matriculas m WHERE m.escola_id=s AND m.turma_id=t.id AND m.session_id=y AND m.ativo) alunos
 FROM unnest(classes) t(id) LEFT JOIN (
 SELECT turma_id,count(*) n FROM klasse_private.pauta_cells_v2(s,y,classes) WHERE pendentes>0 AND (term IS NULL OR trimestre=term) GROUP BY turma_id
 ) g ON g.turma_id=t.id) x;
 END IF;
 RETURN result;
END $body$;
CREATE FUNCTION public.document_gaps_v2(s uuid,y uuid,classes uuid[],detail boolean,term int DEFAULT NULL)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $body$
 SELECT klasse_private.document_gaps_v2(s,y,classes,detail,term)
$body$;

CREATE FUNCTION klasse_private.teacher_completion_v2(s uuid,tdid uuid,pid uuid)
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $body$
DECLARE ctx record;
BEGIN
 IF auth.uid() IS NULL OR public.klasse_auth_session_live() IS NOT TRUE OR s IS DISTINCT FROM public.current_tenant_escola_id()
 THEN RAISE EXCEPTION 'PAUTA_DENIED' USING ERRCODE='42501'; END IF;
 SELECT t.id,t.session_id,t.ano_letivo,t.status_fecho,t.status_validacao INTO ctx
 FROM public.turma_disciplinas td JOIN public.turmas t ON t.id=td.turma_id AND t.escola_id=s AND t.session_id=t.ano_letivo_id
 JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=s
 JOIN public.periodos_letivos p ON p.id=pid AND p.escola_id=s AND p.ano_letivo_id=t.session_id AND p.offering_id IS NULL AND p.tipo::text='TRIMESTRE'
 WHERE td.id=tdid AND td.escola_id=s AND EXISTS(SELECT FROM public.escola_users eu WHERE eu.escola_id=s AND eu.user_id=auth.uid() AND eu.papel='professor')
 AND EXISTS(SELECT FROM public.professores pr WHERE pr.escola_id=s AND pr.profile_id=auth.uid()
  AND (pr.id=td.professor_id OR EXISTS(SELECT FROM public.turma_disciplinas_professores tp
   WHERE tp.escola_id=s AND tp.turma_id=t.id AND tp.disciplina_id=cm.disciplina_id AND tp.professor_id=pr.id)));
 IF NOT FOUND OR NOT coalesce(cc_security.allowed_turma(s,ctx.id,ctx.ano_letivo),false) THEN RAISE EXCEPTION 'PAUTA_DENIED' USING ERRCODE='42501'; END IF;
 IF NOT EXISTS(SELECT FROM public.pauta_conclusoes pc WHERE pc.escola_id=s AND pc.turma_disciplina_id=tdid AND pc.periodo_letivo_id=pid) THEN RETURN false; END IF;
 IF ctx.status_fecho IS DISTINCT FROM 'ABERTO' OR ctx.status_validacao IS DISTINCT FROM 'ativo'
 OR EXISTS(SELECT FROM public.pautas_oficiais po WHERE po.escola_id=s AND po.turma_id=ctx.id AND po.periodo_letivo_id=pid AND po.status='SUCCESS')
 THEN RETURN true; END IF;
 RETURN coalesce((SELECT bool_and(pendentes=0) FROM klasse_private.pauta_cells_v2(s,ctx.session_id,ARRAY[ctx.id],tdid,pid)),false);
END $body$;
CREATE FUNCTION public.teacher_completion_v2(s uuid,tdid uuid,pid uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $body$
 SELECT klasse_private.teacher_completion_v2(s,tdid,pid)
$body$;
REVOKE ALL ON FUNCTION public.teacher_completion_v2(uuid,uuid,uuid),klasse_private.teacher_completion_v2(uuid,uuid,uuid),
 public.document_gaps_v2(uuid,uuid,uuid[],boolean,int),klasse_private.document_gaps_v2(uuid,uuid,uuid[],boolean,int) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.teacher_completion_v2(uuid,uuid,uuid),klasse_private.teacher_completion_v2(uuid,uuid,uuid),
 public.document_gaps_v2(uuid,uuid,uuid[],boolean,int),klasse_private.document_gaps_v2(uuid,uuid,uuid[],boolean,int) TO authenticated;
NOTIFY pgrst,'reload schema';

COMMIT;
