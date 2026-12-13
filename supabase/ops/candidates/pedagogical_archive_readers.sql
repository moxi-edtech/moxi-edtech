-- Purpose-bound historical projections for the existing AcademicArchiveHub.
-- No raw-PII grants, no administrative writer and no financial query.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL search_path='';
DO $preflight$ BEGIN
 IF to_regprocedure('klasse_private.pedagogical_archive_storage_scope(text,text)') IS NULL
 OR klasse_private.pedagogical_read_boundary_ready() IS DISTINCT FROM true
 OR to_regprocedure('public.klasse_pedagogical_archive_turmas_v1(uuid,uuid,integer,text)') IS NOT NULL
 THEN RAISE EXCEPTION 'PEDAGOGICAL_ARCHIVE_READER_BASELINE_CHANGED'; END IF;
END $preflight$;

CREATE FUNCTION klasse_private.pedagogical_archive_year_scope(p_school uuid,p_year uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $scope$
 SELECT coalesce(klasse_private.pedagogical_read_boundary_ready() IS TRUE
 AND klasse_private.has_academic_capability(p_school,'classes.read')
 AND klasse_private.has_academic_capability(p_school,'documents.academic.read')
 AND EXISTS(SELECT 1 FROM public.anos_letivos y WHERE y.id=p_year AND y.escola_id=p_school
   AND y.ativo IS FALSE AND (y.data_inicio IS NULL OR y.data_inicio<=(current_timestamp AT TIME ZONE 'Africa/Luanda')::date)),false)
$scope$;
REVOKE ALL ON FUNCTION klasse_private.pedagogical_archive_year_scope(uuid,uuid) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION klasse_private.pedagogical_archive_year_scope(uuid,uuid) TO authenticated;

CREATE FUNCTION public.klasse_pedagogical_archive_turmas_v1(p_school uuid,p_year uuid,p_page integer DEFAULT 1,p_query text DEFAULT '')
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $classes$
DECLARE result jsonb; total bigint; label integer;
BEGIN
 IF NOT klasse_private.pedagogical_archive_year_scope(p_school,p_year) THEN
  RAISE EXCEPTION 'ACADEMIC_ARCHIVE_FORBIDDEN' USING ERRCODE='42501'; END IF;
 IF p_page IS NULL OR p_page NOT BETWEEN 1 AND 10000 OR length(coalesce(p_query,''))>80 THEN
  RAISE EXCEPTION 'ACADEMIC_ARCHIVE_INVALID' USING ERRCODE='22023'; END IF;
 SELECT ano INTO label FROM public.anos_letivos WHERE id=p_year AND escola_id=p_school;
 WITH eligible AS MATERIALIZED(
  SELECT t.id,coalesce(t.nome,'Turma') nome,t.turma_codigo codigo,t.turno,c.nome classe,course.nome curso
  FROM public.turmas t LEFT JOIN public.classes c ON c.id=t.classe_id AND c.escola_id=p_school
  LEFT JOIN public.cursos course ON course.id=t.curso_id AND course.escola_id=p_school
  WHERE t.escola_id=p_school AND t.session_id=p_year
   AND klasse_private.pedagogical_document_turma_scope(p_school,p_year,t.id,'documents.academic.read',false)
   AND (btrim(coalesce(p_query,''))='' OR strpos(lower(coalesce(t.nome,'')),lower(btrim(p_query)))>0)
 ), page AS(SELECT * FROM eligible ORDER BY nome,id LIMIT 25 OFFSET (p_page-1)*25)
 SELECT coalesce((SELECT jsonb_agg(to_jsonb(page) ORDER BY nome,id) FROM page),'[]'::jsonb),
  (SELECT count(*) FROM eligible) INTO result,total;
 RETURN jsonb_build_object('ok',true,'ano_letivo_id',p_year,'ano',label,'page',p_page,'page_size',25,'total',total,'items',result);
END $classes$;
REVOKE ALL ON FUNCTION public.klasse_pedagogical_archive_turmas_v1(uuid,uuid,integer,text) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.klasse_pedagogical_archive_turmas_v1(uuid,uuid,integer,text) TO authenticated;

CREATE FUNCTION public.klasse_pedagogical_archive_records_v1(p_school uuid,p_year uuid,p_turma uuid,p_kind text,p_version uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $records$
DECLARE t public.turmas%ROWTYPE; y public.anos_letivos%ROWTYPE;
 periods jsonb; ids uuid[]; context jsonb; rows jsonb; versions jsonb; chosen uuid; curricula uuid[]; n bigint; needed text;
BEGIN
 needed:=CASE p_kind WHEN 'pautas' THEN 'documents.academic.read' WHEN 'horarios' THEN 'schedules.read'
  WHEN 'frequencia' THEN 'attendance.read' WHEN 'curriculo' THEN 'curriculum.read' END;
 IF needed IS NULL OR (p_kind<>'horarios' AND p_version IS NOT NULL) THEN
  RAISE EXCEPTION 'ACADEMIC_ARCHIVE_INVALID' USING ERRCODE='22023'; END IF;
 IF NOT klasse_private.pedagogical_archive_year_scope(p_school,p_year)
 OR NOT klasse_private.has_academic_capability(p_school,needed)
 OR NOT klasse_private.pedagogical_document_turma_scope(p_school,p_year,p_turma,'documents.academic.read',false)
 THEN RAISE EXCEPTION 'ACADEMIC_ARCHIVE_FORBIDDEN' USING ERRCODE='42501'; END IF;
 SELECT * INTO STRICT y FROM public.anos_letivos WHERE id=p_year AND escola_id=p_school;
 SELECT * INTO STRICT t FROM public.turmas WHERE id=p_turma AND escola_id=p_school AND session_id=p_year;
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',p.id,'numero',p.numero,'tipo',p.tipo) ORDER BY p.numero,p.id),'[]'::jsonb),
  array_agg(p.id),count(*) INTO periods,ids,n FROM public.periodos_letivos p WHERE p.escola_id=p_school AND p.ano_letivo_id=p_year;
 IF n>25 THEN RAISE EXCEPTION 'ACADEMIC_ARCHIVE_TOO_LARGE' USING ERRCODE='54000'; END IF;
 context:=jsonb_build_object('ano_letivo_id',p_year,'turma_id',p_turma,'ano',y.ano,'tipo',p_kind,'periodos',periods);
 IF p_kind='pautas' THEN
  WITH page AS(
   SELECT p.id,p.periodo_letivo_id,p.tipo,p.status,p.generated_at,
    coalesce(klasse_private.pedagogical_archive_storage_scope('pautas_oficiais_fechadas',p.pdf_path),false) tem_pdf,
    coalesce(p.hash<>'',false) tem_hash
   FROM public.pautas_oficiais p WHERE p.escola_id=p_school AND p.turma_id=p_turma AND p.periodo_letivo_id=ANY(ids)
   ORDER BY p.generated_at DESC NULLS LAST,p.id LIMIT 101
  ) SELECT coalesce(jsonb_agg(to_jsonb(page) ORDER BY generated_at DESC NULLS LAST,id),'[]'::jsonb),count(*) INTO rows,n FROM page;
  IF n>100 THEN RAISE EXCEPTION 'ACADEMIC_ARCHIVE_TOO_LARGE' USING ERRCODE='54000'; END IF;
  RETURN jsonb_build_object('ok',true,'context',context,'items',rows);
 ELSIF p_kind='horarios' THEN
  WITH page AS(
   SELECT v.id,v.status,v.publicado_em,v.created_at FROM public.horario_versoes v
   WHERE v.escola_id=p_school AND v.turma_id=p_turma AND v.status IN ('publicada','arquivada')
   ORDER BY v.created_at DESC,v.id LIMIT 51
  ) SELECT coalesce(jsonb_agg(to_jsonb(page) ORDER BY created_at DESC,id),'[]'::jsonb),count(*) INTO versions,n FROM page;
  IF n>50 THEN RAISE EXCEPTION 'ACADEMIC_ARCHIVE_TOO_LARGE' USING ERRCODE='54000'; END IF;
  chosen:=coalesce(p_version,(versions->0->>'id')::uuid);
  IF chosen IS NOT NULL AND NOT EXISTS(SELECT 1 FROM jsonb_array_elements(versions) v WHERE v->>'id'=chosen::text)
   THEN RAISE EXCEPTION 'ACADEMIC_ARCHIVE_FORBIDDEN' USING ERRCODE='42501'; END IF;
  WITH page AS(
   SELECT q.id,coalesce(d.nome,'Disciplina') disciplina,
    CASE WHEN s.id IS NULL THEN NULL ELSE jsonb_build_object('id',s.id,'dia_semana',s.dia_semana,'ordem',s.ordem,
      'inicio',s.inicio,'fim',s.fim,'is_intervalo',s.is_intervalo) END slot,
    q.slot_id
   FROM public.quadro_horarios q LEFT JOIN public.horario_slots s ON s.id=q.slot_id AND s.escola_id=p_school
   LEFT JOIN public.disciplinas_catalogo d ON d.id=q.disciplina_id AND (d.escola_id IS NULL OR d.escola_id=p_school)
   WHERE q.escola_id=p_school AND q.turma_id=p_turma AND q.versao_id=chosen ORDER BY q.slot_id,q.id LIMIT 201
  ) SELECT coalesce(jsonb_agg(to_jsonb(page)-'slot_id' ORDER BY slot_id,id),'[]'::jsonb),count(*) INTO rows,n FROM page;
  IF n>200 THEN RAISE EXCEPTION 'ACADEMIC_ARCHIVE_TOO_LARGE' USING ERRCODE='54000'; END IF;
  RETURN jsonb_build_object('ok',true,'context',context,'versoes',versions,'versao_id',chosen,'itens',rows);
 ELSIF p_kind='frequencia' THEN
  IF (SELECT count(*) FROM public.frequencia_status_periodo f WHERE f.escola_id=p_school AND f.turma_id=p_turma
   AND f.periodo_letivo_id=ANY(ids))>10000 THEN RAISE EXCEPTION 'ACADEMIC_ARCHIVE_TOO_LARGE' USING ERRCODE='54000'; END IF;
  WITH summary AS(
   SELECT p.id periodo_letivo_id,p.numero,count(f.id) registos,coalesce(sum(f.faltas),0) faltas,
    coalesce(sum(f.presencas),0) presencas,coalesce(sum(f.aulas_previstas),0) aulas_previstas,
    count(f.id) FILTER(WHERE f.abaixo_minimo IS TRUE) abaixo_minimo
   FROM public.periodos_letivos p LEFT JOIN public.frequencia_status_periodo f
    ON f.periodo_letivo_id=p.id AND f.escola_id=p_school AND f.turma_id=p_turma
   WHERE p.escola_id=p_school AND p.ano_letivo_id=p_year GROUP BY p.id,p.numero
  ) SELECT coalesce(jsonb_agg(to_jsonb(summary)-'numero' ORDER BY numero,periodo_letivo_id),'[]'::jsonb) INTO rows FROM summary;
  RETURN jsonb_build_object('ok',true,'context',context,'items',rows);
 END IF;
 WITH page AS(
  SELECT c.id,c.version,c.status,c.created_at FROM public.curso_curriculos c WHERE c.escola_id=p_school
   AND c.ano_letivo_id=p_year AND c.classe_id=t.classe_id AND c.curso_id IS NOT DISTINCT FROM t.curso_id
   ORDER BY c.version DESC,c.id LIMIT 21
 ) SELECT coalesce(jsonb_agg(to_jsonb(page) ORDER BY version DESC,id),'[]'::jsonb),array_agg(id),count(*) INTO versions,curricula,n FROM page;
 IF n>20 OR (SELECT count(*) FROM public.curso_matriz m WHERE m.escola_id=p_school AND m.curso_curriculo_id=ANY(curricula))>250
 THEN RAISE EXCEPTION 'ACADEMIC_ARCHIVE_TOO_LARGE' USING ERRCODE='54000'; END IF;
 SELECT coalesce(jsonb_agg(v||jsonb_build_object('disciplinas',(
  SELECT coalesce(jsonb_agg(jsonb_build_object('id',m.id,'nome',coalesce(d.nome,'Disciplina'),'ordem',m.ordem,
   'carga_horaria_semanal',m.carga_horaria_semanal,'ativo',m.ativo) ORDER BY m.ordem,m.id),'[]'::jsonb)
  FROM public.curso_matriz m LEFT JOIN public.disciplinas_catalogo d ON d.id=m.disciplina_id AND (d.escola_id IS NULL OR d.escola_id=p_school)
  WHERE m.escola_id=p_school AND m.curso_curriculo_id=(v->>'id')::uuid)) ORDER BY (v->>'version')::integer DESC,v->>'id'),'[]'::jsonb)
 INTO rows FROM jsonb_array_elements(versions) v;
 RETURN jsonb_build_object('ok',true,'context',context,'versoes',rows);
END $records$;
REVOKE ALL ON FUNCTION public.klasse_pedagogical_archive_records_v1(uuid,uuid,uuid,text,uuid) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.klasse_pedagogical_archive_records_v1(uuid,uuid,uuid,text,uuid) TO authenticated;

CREATE FUNCTION public.klasse_pedagogical_archive_pauta_v1(p_school uuid,p_year uuid,p_turma uuid,p_pauta uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $pauta$
DECLARE path text;
BEGIN
 IF NOT klasse_private.pedagogical_archive_year_scope(p_school,p_year)
 OR NOT klasse_private.pedagogical_document_turma_scope(p_school,p_year,p_turma,'documents.academic.read',false)
 THEN RAISE EXCEPTION 'ACADEMIC_ARCHIVE_FORBIDDEN' USING ERRCODE='42501'; END IF;
 SELECT p.pdf_path INTO path FROM public.pautas_oficiais p JOIN public.periodos_letivos period
 ON period.id=p.periodo_letivo_id AND period.escola_id=p_school AND period.ano_letivo_id=p_year
 WHERE p.id=p_pauta AND p.escola_id=p_school AND p.turma_id=p_turma AND p.status='SUCCESS';
 IF path IS NULL OR NOT klasse_private.pedagogical_archive_storage_scope('pautas_oficiais_fechadas',path)
 THEN RAISE EXCEPTION 'ACADEMIC_ARCHIVE_FORBIDDEN' USING ERRCODE='42501'; END IF;
 RETURN jsonb_build_object('id',p_pauta,'school_id',p_school,'year_id',p_year,'turma_id',p_turma,'path',path);
END $pauta$;
REVOKE ALL ON FUNCTION public.klasse_pedagogical_archive_pauta_v1(uuid,uuid,uuid,uuid) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.klasse_pedagogical_archive_pauta_v1(uuid,uuid,uuid,uuid) TO authenticated;

CREATE FUNCTION public.klasse_pedagogical_archive_allowed_v1(p_school uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $ready$
 SELECT coalesce(klasse_private.has_academic_capability(p_school,'classes.read')
  AND klasse_private.has_academic_capability(p_school,'documents.academic.read')
  AND klasse_private.pedagogical_read_boundary_ready(),false)
$ready$;
REVOKE ALL ON FUNCTION public.klasse_pedagogical_archive_allowed_v1(uuid) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.klasse_pedagogical_archive_allowed_v1(uuid) TO authenticated;

-- Internal projection only; callers never receive student/financial rows.
CREATE FUNCTION klasse_private.pedagogical_archive_metrics(p_school uuid,p_year uuid,p_trimester integer)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $metrics$
DECLARE y public.anos_letivos%ROWTYPE; ids uuid[]; period uuid; period_data jsonb;
BEGIN
 IF klasse_private.pedagogical_read_boundary_ready() IS DISTINCT FROM true
 OR klasse_private.has_academic_capability(p_school,'reports.academic') IS DISTINCT FROM true
 OR klasse_private.has_academic_capability(p_school,'classes.read') IS DISTINCT FROM true
 OR klasse_private.has_academic_capability(p_school,'documents.academic.read') IS DISTINCT FROM true
 THEN RAISE EXCEPTION 'ACADEMIC_ARCHIVE_FORBIDDEN' USING ERRCODE='42501'; END IF;
 SELECT * INTO y FROM public.anos_letivos WHERE id=p_year AND escola_id=p_school;
 IF NOT FOUND OR (y.ativo IS NOT TRUE AND y.data_inicio>(current_timestamp AT TIME ZONE 'Africa/Luanda')::date)
 THEN RAISE EXCEPTION 'ACADEMIC_ARCHIVE_FORBIDDEN' USING ERRCODE='42501'; END IF;
 SELECT coalesce(array_agg(t.id),ARRAY[]::uuid[]) INTO ids FROM public.turmas t WHERE t.escola_id=p_school AND t.session_id=p_year
 AND klasse_private.pedagogical_document_turma_scope(p_school,p_year,t.id,'documents.academic.read',false);
 IF p_trimester IS NOT NULL THEN
  IF p_trimester NOT BETWEEN 1 AND 3 THEN RAISE EXCEPTION 'ACADEMIC_ARCHIVE_INVALID' USING ERRCODE='22023'; END IF;
  IF (SELECT count(*) FROM public.periodos_letivos WHERE escola_id=p_school AND ano_letivo_id=p_year AND tipo::text='TRIMESTRE' AND numero=p_trimester)<>1
  THEN RAISE EXCEPTION 'ACADEMIC_ARCHIVE_PERIOD_UNAVAILABLE' USING ERRCODE='23514'; END IF;
  SELECT id INTO period FROM public.periodos_letivos WHERE escola_id=p_school AND ano_letivo_id=p_year AND tipo::text='TRIMESTRE' AND numero=p_trimester;
  period_data:=jsonb_build_object('numero',p_trimester,
   'pautas_publicadas',(SELECT count(*) FROM public.pautas_oficiais WHERE escola_id=p_school AND turma_id=ANY(ids) AND periodo_letivo_id=period AND status='SUCCESS'),
   'registos_frequencia',(SELECT count(*) FROM public.frequencia_status_periodo WHERE escola_id=p_school AND turma_id=ANY(ids) AND periodo_letivo_id=period));
 END IF;
 RETURN jsonb_build_object('ano_letivo_id',p_year,'ano',y.ano,'status',CASE WHEN y.ativo THEN 'ACTIVE' ELSE 'CLOSED' END,
  'turmas',cardinality(ids),'matriculas_vinculadas',(SELECT count(*) FROM public.matriculas WHERE escola_id=p_school AND session_id=p_year AND turma_id=ANY(ids)),
  'historicos_documentados',(SELECT count(*) FROM public.historico_anos WHERE escola_id=p_school AND ano_letivo=y.ano AND turma_id=ANY(ids)),
  'periodo',period_data);
END $metrics$;
REVOKE ALL ON FUNCTION klasse_private.pedagogical_archive_metrics(uuid,uuid,integer) FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.klasse_pedagogical_archive_comparison_v1(p_school uuid,p_left uuid,p_right uuid,p_trimester integer DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $compare$
DECLARE a jsonb; b jsonb;
BEGIN
 IF p_left IS NOT DISTINCT FROM p_right THEN RAISE EXCEPTION 'ACADEMIC_ARCHIVE_INVALID' USING ERRCODE='22023'; END IF;
 a:=klasse_private.pedagogical_archive_metrics(p_school,p_left,p_trimester);
 b:=klasse_private.pedagogical_archive_metrics(p_school,p_right,p_trimester);
 RETURN jsonb_build_object('ok',true,'atual',a,'comparado',b,'trimestre',p_trimester,
  'diferenca',jsonb_build_object('turmas',(a->>'turmas')::bigint-(b->>'turmas')::bigint,
   'matriculas_vinculadas',(a->>'matriculas_vinculadas')::bigint-(b->>'matriculas_vinculadas')::bigint,
   'historicos_documentados',(a->>'historicos_documentados')::bigint-(b->>'historicos_documentados')::bigint,
   'pautas_publicadas',(a->'periodo'->>'pautas_publicadas')::bigint-(b->'periodo'->>'pautas_publicadas')::bigint,
   'registos_frequencia',(a->'periodo'->>'registos_frequencia')::bigint-(b->'periodo'->>'registos_frequencia')::bigint),
  'metodo','Contagem por escola, sessão e turmas autorizadas. Não inclui dados financeiros nem infere matrículas sem sessão.');
END $compare$;
REVOKE ALL ON FUNCTION public.klasse_pedagogical_archive_comparison_v1(uuid,uuid,uuid,integer) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.klasse_pedagogical_archive_comparison_v1(uuid,uuid,uuid,integer) TO authenticated;

NOTIFY pgrst,'reload schema';
COMMIT;
