-- One-time owner maintenance, Curtume 2026/2027 only.
-- Uses the canonical period component resolver and curriculum relationship
-- checks; no fake actor, direct grants, trigger suspension or grade writes.
BEGIN;
SET LOCAL lock_timeout='2s';
SET LOCAL statement_timeout='60s';
DO $owner$ BEGIN
 IF current_user<>'postgres' OR session_user<>'postgres' OR public.safe_auth_uid() IS NOT NULL THEN RAISE EXCEPTION 'RAA_PROVISION_OWNER_REQUIRED'; END IF;
END $owner$;
LOCK TABLE public.turma_disciplinas,public.turmas,public.anos_letivos,public.classes,public.cursos,public.curso_matriz,public.curso_curriculos,public.periodos_letivos,public.avaliacoes,public.notas,public.lancamentos,public.notas_avaliacoes,public.pauta_conclusoes,public.exame_resultados,public.pautas_oficiais,public.historico_anos,public.historico_snapshot_locks,public.matriculas IN SHARE ROW EXCLUSIVE MODE NOWAIT;
CREATE TEMP TABLE raa_before_notes ON COMMIT DROP AS SELECT count(*) n,md5(string_agg(md5(to_jsonb(n)::text),',' ORDER BY n.id)) digest FROM public.notas n;
CREATE TEMP TABLE raa_before_assessments ON COMMIT DROP AS SELECT id,to_jsonb(a) AS row_data FROM public.avaliacoes a;
CREATE TEMP TABLE raa_provision_plan ON COMMIT DROP AS
WITH base AS (
 SELECT td.id AS offering_id,td.escola_id,td.avaliacao_modelo_snapshot AS snapshot,t.id turma_id,t.ano_letivo_id,y.ano,cl.numero AS classe,public.resolve_regime_academico(t.id)->>'escala' AS escala
 FROM public.turma_disciplinas td
 JOIN public.turmas t ON t.id=td.turma_id AND t.escola_id=td.escola_id AND t.session_id=t.ano_letivo_id
 JOIN public.anos_letivos y ON y.id=t.ano_letivo_id AND y.escola_id=t.escola_id AND y.ano=t.ano_letivo
 JOIN public.classes cl ON cl.id=t.classe_id AND cl.escola_id=t.escola_id
 JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=td.escola_id AND cm.curso_id=t.curso_id AND cm.classe_id=t.classe_id AND cm.ativo
 JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=td.escola_id AND cc.curso_id=t.curso_id AND (cc.classe_id IS NULL OR cc.classe_id=t.classe_id) AND cc.ano_letivo_id=y.id AND cc.status='published'
 WHERE td.escola_id='3744879f-2e19-4671-8995-78604302d8c5' AND y.id='a76b3468-0a31-484b-b9bf-4969b6fc39fe' AND y.ano=2026 AND y.ativo AND y.arquivado_em IS NULL
 AND t.status_fecho='ABERTO' AND t.status_validacao='ativo'
 AND td.avaliacao_modelo_snapshot->'regras'->>'raa_policy_source'='owner-quarterly-50-50-2026-12-15'
 AND coalesce(td.periodos_ativos,ARRAY[1,2,3])=ARRAY[1,2,3]
 AND NOT EXISTS (SELECT 1 FROM public.avaliacoes a WHERE a.escola_id=td.escola_id AND a.turma_disciplina_id=td.id)
 AND NOT EXISTS (SELECT 1 FROM public.pauta_conclusoes p WHERE p.escola_id=td.escola_id AND p.turma_disciplina_id=td.id)
 AND NOT EXISTS (SELECT 1 FROM public.exame_resultados e WHERE e.escola_id=td.escola_id AND e.turma_disciplina_id=td.id)
 AND NOT EXISTS (SELECT 1 FROM public.pautas_oficiais p WHERE p.escola_id=td.escola_id AND p.turma_id=td.turma_id)
 AND NOT EXISTS (SELECT 1 FROM public.historico_anos h WHERE h.escola_id=td.escola_id AND h.turma_id=td.turma_id AND h.ano_letivo_id=y.id)
 AND NOT EXISTS (SELECT 1 FROM public.matriculas m JOIN public.historico_snapshot_locks h ON h.matricula_id=m.id AND h.escola_id=m.escola_id AND h.ano_letivo_id=y.id WHERE m.escola_id=td.escola_id AND m.turma_id=td.turma_id)
)
SELECT b.*,p.id AS period_id,p.numero AS term,k.code,
 CASE WHEN b.escala='quantitativa_primario' AND b.classe IN (5,6) THEN 10 WHEN b.escala='quantitativa_secundario' AND b.classe BETWEEN 7 AND 12 THEN 20 END AS max_grade
 FROM base b JOIN public.periodos_letivos p ON p.escola_id=b.escola_id AND p.ano_letivo_id=b.ano_letivo_id AND p.tipo='TRIMESTRE' AND p.offering_id IS NULL AND p.numero BETWEEN 1 AND 3
 CROSS JOIN LATERAL unnest(internal.raa_general_period_components_v1(b.snapshot,p.numero)) AS k(code)
 WHERE internal.med_class_profile_id(b.escola_id,b.turma_id,b.ano_letivo_id,p.id) IS NOT NULL AND public.academic_grade_window_state(p.data_inicio,p.data_fim,p.trava_notas_em,now()) IN ('current','future');
ALTER TABLE pg_temp.raa_provision_plan ADD PRIMARY KEY(offering_id,term,code);
DO $manifest$
DECLARE actual record;
BEGIN
 SELECT count(distinct offering_id) offers,count(*) instruments,count(*) filter(where max_grade=10) primary_instruments,count(*) filter(where max_grade=20) secondary_instruments,count(*) filter(where max_grade is null) bad_scale,
 md5(string_agg(offering_id::text||':'||period_id::text||':'||term::text||':'||code||':'||coalesce(max_grade::text,'null')||':'||md5(snapshot::text),',' ORDER BY offering_id,period_id,term,code)) digest INTO STRICT actual FROM pg_temp.raa_provision_plan;
 IF (actual.offers,actual.instruments,actual.primary_instruments,actual.secondary_instruments,actual.bad_scale,actual.digest) IS DISTINCT FROM (87::bigint,488::bigint,104::bigint,384::bigint,0::bigint,'9617116ecd9d93f6ace0f438cc43a484'::text)
 THEN RAISE EXCEPTION 'RAA_PROVISION_MANIFEST_CHANGED: %',to_jsonb(actual); END IF;
END $manifest$;
CREATE TEMP TABLE raa_inserted_instruments ON COMMIT DROP AS
 WITH ins AS (INSERT INTO public.avaliacoes(escola_id,turma_disciplina_id,periodo_letivo_id,ano_letivo,trimestre,nome,tipo,peso,nota_max)
 SELECT escola_id,offering_id,period_id,ano,term,code,code,1,max_grade FROM pg_temp.raa_provision_plan ORDER BY offering_id,term,code
 RETURNING id,escola_id,turma_disciplina_id,periodo_letivo_id,ano_letivo,trimestre,tipo,peso,nota_max)
 SELECT * FROM ins;
DO $verify$
DECLARE b record;
BEGIN
 SELECT * INTO STRICT b FROM pg_temp.raa_before_notes;
 IF b.n IS DISTINCT FROM (SELECT count(*) FROM public.notas) OR b.digest IS DISTINCT FROM (SELECT md5(string_agg(md5(to_jsonb(n)::text),',' ORDER BY n.id)) FROM public.notas n)
 THEN RAISE EXCEPTION 'RAA_PROVISION_NOTES_CHANGED'; END IF;
 IF (SELECT count(*) FROM pg_temp.raa_inserted_instruments)<>488 OR (SELECT count(*) FROM public.avaliacoes) IS DISTINCT FROM ((SELECT count(*) FROM pg_temp.raa_before_assessments)+488)
 OR EXISTS(SELECT 1 FROM pg_temp.raa_before_assessments old_a LEFT JOIN public.avaliacoes a ON a.id=old_a.id WHERE to_jsonb(a) IS DISTINCT FROM old_a.row_data)
 OR EXISTS(SELECT 1 FROM pg_temp.raa_provision_plan p LEFT JOIN pg_temp.raa_inserted_instruments a ON a.escola_id=p.escola_id AND a.turma_disciplina_id=p.offering_id AND a.periodo_letivo_id=p.period_id AND a.ano_letivo=p.ano AND a.trimestre=p.term AND a.tipo=p.code WHERE a.id IS NULL OR a.nota_max IS DISTINCT FROM p.max_grade::numeric OR a.peso IS DISTINCT FROM 1::numeric)
 THEN RAISE EXCEPTION 'RAA_PROVISION_ASSESSMENT_MISMATCH'; END IF;
END $verify$;
INSERT INTO public.escola_auditoria(escola_id,acao,mensagem,dados)
SELECT escola_id,'raa_instrument_provision','RAA — provisionamento de instrumentos sem notas',jsonb_build_object('offering_id',turma_disciplina_id,'manifest','9617116ecd9d93f6ace0f438cc43a484','executor','database_owner_maintenance','assessment_ids',jsonb_agg(id ORDER BY trimestre,tipo),'count',count(*)) FROM pg_temp.raa_inserted_instruments GROUP BY escola_id,turma_disciplina_id;
DO $audit$ BEGIN
 IF (SELECT count(*) FROM public.escola_auditoria WHERE acao='raa_instrument_provision' AND dados->>'manifest'='9617116ecd9d93f6ace0f438cc43a484')<>87 THEN RAISE EXCEPTION 'RAA_PROVISION_AUDIT_MISMATCH'; END IF;
END $audit$;
SELECT count(*) AS instruments,count(distinct turma_disciplina_id) AS offers,count(*) filter(where nota_max=10) AS primary_scale,count(*) filter(where nota_max=20) AS secondary_scale FROM pg_temp.raa_inserted_instruments;
COMMIT;
