-- Operator-only, one-time national exam scope ratification. Never run with
-- a previous-year regulation, invented source digests or synthetic inputs in production.
-- psql -X -v ON_ERROR_STOP=1 -v exam_manifest='<reviewed JSON>' -f this_file
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL lock_timeout='2s';
SET LOCAL statement_timeout='60s';
CREATE TEMP TABLE raa_exam_input ON COMMIT DROP AS SELECT :'exam_manifest'::jsonb AS m;
DO $gate$
DECLARE a jsonb;
BEGIN
 SELECT m INTO STRICT a FROM pg_temp.raa_exam_input;
 IF current_user<>'postgres' OR session_user<>'postgres' OR public.safe_auth_uid() IS NOT NULL
 THEN RAISE EXCEPTION 'RAA_EXAM_OWNER_REQUIRED'; END IF;
 IF a->'academic_year' IS DISTINCT FROM '2026'::jsonb OR a->>'status' IS DISTINCT FROM 'official_reviewed'
 OR coalesce(a->>'regulation_ref','')='' OR coalesce(a->>'regulation_sha256','') !~ '^[0-9a-f]{64}$'
 OR coalesce(a->>'annex_sha256','') !~ '^[0-9a-f]{64}$' OR coalesce(a->>'approval_ref','')=''
 OR coalesce(a->>'expected_count','') !~ '^[1-9][0-9]*$' OR coalesce(a->>'expected_manifest','') !~ '^[0-9a-f]{32}$'
 OR jsonb_typeof(a->'catalogue') IS DISTINCT FROM 'object' OR jsonb_typeof(a->'targets') IS DISTINCT FROM 'object'
 THEN RAISE EXCEPTION 'RAA_EXAM_OFFICIAL_EVIDENCE_REQUIRED'; END IF;
 IF a->>'formula_contract_hash' IS DISTINCT FROM '14374e3a3dadbc0d1ee8ac59bf35519c'
 OR md5(pg_get_functiondef('internal.raa_general_exam_final_from_percurso_v1(integer,numeric,text,numeric,integer,integer)'::regprocedure)) IS DISTINCT FROM a->>'formula_contract_hash'
 OR md5(pg_get_functiondef('internal.klasse_raw_resolve_estado_resultado_academico_base(uuid,uuid)'::regprocedure)) IS DISTINCT FROM 'f9f73acfcfcc05f9f30657fe91be7a54'
 THEN RAISE EXCEPTION 'RAA_EXAM_FORMULA_CONTRACT_CHANGED'; END IF;
END $gate$;
LOCK TABLE public.escolas,public.anos_letivos,public.turmas,public.turma_disciplinas,public.classes,public.cursos,public.curso_matriz,public.curso_curriculos,public.disciplinas_catalogo,public.avaliacoes,public.notas,public.lancamentos,public.notas_avaliacoes,public.pautas_oficiais,public.historico_anos,public.historico_snapshot_locks,public.matriculas,public.exame_sessoes,public.exame_componentes,public.exame_resultados,public.periodos_letivos IN SHARE ROW EXCLUSIVE MODE NOWAIT;
CREATE TEMP TABLE raa_exam_baseline ON COMMIT DROP AS
SELECT (SELECT md5(string_agg(md5(to_jsonb(n)::text),',' ORDER BY n.id)) FROM public.notas n) notes,
 (SELECT md5(string_agg(md5(to_jsonb(a)::text),',' ORDER BY a.id)) FROM public.avaliacoes a) instruments,
 (SELECT md5(string_agg(md5(to_jsonb(x)::text),',' ORDER BY x.id)) FROM public.exame_resultados x) results;
CREATE TEMP TABLE raa_exam_old_rows ON COMMIT DROP AS SELECT id,escola_id,to_jsonb(td) row_data FROM public.turma_disciplinas td;
CREATE TEMP TABLE raa_exam_plan ON COMMIT DROP AS
WITH scope AS (
 SELECT td.id offering_id,td.escola_id,t.id turma_id,y.id year_id,cl.numero grade,
 dc.id evaluation_subject_id,dc.nome subject,td.avaliacao_modelo_snapshot old_snapshot
 FROM public.turma_disciplinas td
 JOIN public.turmas t ON t.id=td.turma_id AND t.escola_id=td.escola_id AND t.session_id=t.ano_letivo_id
 JOIN public.anos_letivos y ON y.id=t.ano_letivo_id AND y.escola_id=t.escola_id AND y.ano=t.ano_letivo
 JOIN public.classes cl ON cl.id=t.classe_id AND cl.escola_id=t.escola_id
 JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=td.escola_id AND cm.curso_id=t.curso_id AND cm.classe_id=t.classe_id AND cm.ativo
 JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=td.escola_id AND cc.ano_letivo_id=y.id AND cc.curso_id=t.curso_id AND cc.status='published'
 JOIN public.disciplinas_catalogo dc ON dc.id=coalesce(td.avaliacao_disciplina_id,cm.avaliacao_disciplina_id,cm.disciplina_id) AND dc.escola_id=td.escola_id
 WHERE y.ano=2026 AND y.ativo AND y.arquivado_em IS NULL AND t.status_validacao='ativo' AND t.status_fecho='ABERTO'
 AND td.avaliacao_modelo_snapshot->'formula' ? 'raa_106_26_periods'
 AND td.avaliacao_modelo_snapshot->'regras'->>'raa_profile'='exam_class'
 AND td.avaliacao_modelo_snapshot->'regras'->>'raa_exam_target'='pending'
), mapped AS (
 SELECT s.*,i.m,i.m->'targets'->s.offering_id::text AS binding
 FROM scope s CROSS JOIN pg_temp.raa_exam_input i
)
SELECT b.*,b.m->'catalogue'->(b.binding->>'rule_key') AS rule,
 NULL::jsonb AS new_snapshot FROM mapped b;
ALTER TABLE pg_temp.raa_exam_plan ADD PRIMARY KEY(offering_id);
DO $manifest$
DECLARE a jsonb; n bigint; d text;
BEGIN
 SELECT m INTO STRICT a FROM pg_temp.raa_exam_input;
 SELECT count(*),md5(string_agg(offering_id::text||':'||md5(old_snapshot::text),',' ORDER BY offering_id)) INTO n,d FROM pg_temp.raa_exam_plan;
 IF n IS DISTINCT FROM (a->>'expected_count')::bigint OR d IS DISTINCT FROM a->>'expected_manifest'
 OR (SELECT count(*) FROM jsonb_object_keys(a->'targets'))<>n
 OR (SELECT count(*) FROM public.turma_disciplinas td JOIN public.turmas t ON t.id=td.turma_id AND t.escola_id=td.escola_id JOIN public.anos_letivos y ON y.id=t.ano_letivo_id AND y.escola_id=t.escola_id WHERE y.ano=2026 AND y.ativo AND t.status_fecho='ABERTO' AND t.status_validacao='ativo' AND td.avaliacao_modelo_snapshot->'regras'->>'raa_exam_target'='pending')<>n
 THEN RAISE EXCEPTION 'RAA_EXAM_MANIFEST_CHANGED'; END IF;
 IF EXISTS(SELECT 1 FROM pg_temp.raa_exam_plan p WHERE
 jsonb_typeof(p.binding) IS DISTINCT FROM 'object' OR jsonb_typeof(p.rule) IS DISTINCT FROM 'object'
 OR p.binding->>'escola_id' IS DISTINCT FROM p.escola_id::text
 OR p.binding->>'year_id' IS DISTINCT FROM p.year_id::text
 OR p.binding->>'evaluation_subject_id' IS DISTINCT FROM p.evaluation_subject_id::text
 OR p.binding->>'snapshot_digest' IS DISTINCT FROM md5(p.old_snapshot::text)
 OR p.rule->'grade' IS DISTINCT FROM to_jsonb(p.grade)
 OR p.rule->>'subject' IS DISTINCT FROM p.subject
 OR p.grade NOT IN (6,9,12)
 OR (p.grade=12 AND p.subject IN ('Língua Estrangeira','Língua Estrangeira II','Opção'))
 OR coalesce(p.rule->>'target','') NOT IN ('required','not_required')
 OR p.rule->'max_grade' IS DISTINCT FROM to_jsonb(CASE WHEN p.grade=6 THEN 10 ELSE 20 END)
 OR coalesce(p.rule->>'source_locator','')=''
 OR jsonb_typeof(p.rule->'components') IS DISTINCT FROM 'array'
 OR (p.rule->>'target'='required' AND (coalesce(p.rule->>'paper_code','')='' OR p.rule->'components'='[]'::jsonb))
 OR (p.rule->>'target'='not_required' AND (p.rule->'components'<>'[]'::jsonb OR p.rule->>'paper_code' IS NOT NULL))
 ) THEN RAISE EXCEPTION 'RAA_EXAM_IDENTITY_OR_RULE_INVALID'; END IF;
 IF EXISTS(SELECT 1 FROM pg_temp.raa_exam_plan p CROSS JOIN LATERAL jsonb_array_elements(p.rule->'components') c(v) WHERE jsonb_typeof(c.v)<>'string' OR btrim(c.v#>>'{}')='' OR btrim(c.v#>>'{}') IS DISTINCT FROM c.v#>>'{}')
 OR EXISTS(SELECT 1 FROM pg_temp.raa_exam_plan p WHERE (SELECT count(*) FROM jsonb_array_elements_text(p.rule->'components'))<>(SELECT count(DISTINCT x) FROM jsonb_array_elements_text(p.rule->'components') c(x)))
 OR EXISTS(SELECT 1 FROM pg_temp.raa_exam_plan p JOIN public.exame_resultados x ON x.escola_id=p.escola_id AND x.turma_disciplina_id=p.offering_id)
 OR EXISTS(SELECT 1 FROM pg_temp.raa_exam_plan p JOIN public.exame_sessoes x ON x.escola_id=p.escola_id AND x.ano_letivo_id=p.year_id AND (x.turma_id=p.turma_id OR x.turma_id IS NULL) AND x.tipo='exame_nacional')
 OR EXISTS(SELECT 1 FROM pg_temp.raa_exam_plan p JOIN public.pautas_oficiais x ON x.escola_id=p.escola_id AND x.turma_id=p.turma_id)
 OR EXISTS(SELECT 1 FROM pg_temp.raa_exam_plan p JOIN public.historico_anos x ON x.escola_id=p.escola_id AND x.turma_id=p.turma_id AND x.ano_letivo_id=p.year_id)
 OR EXISTS(SELECT 1 FROM pg_temp.raa_exam_plan p JOIN public.matriculas m ON m.escola_id=p.escola_id AND m.turma_id=p.turma_id JOIN public.historico_snapshot_locks h ON h.escola_id=m.escola_id AND h.matricula_id=m.id AND h.ano_letivo_id=p.year_id)
 THEN RAISE EXCEPTION 'RAA_EXAM_COMPONENT_OR_HISTORICAL_EVIDENCE_CONFLICT'; END IF;
END $manifest$;
UPDATE pg_temp.raa_exam_plan p SET new_snapshot=jsonb_set(p.old_snapshot,'{regras}',
 (p.old_snapshot->'regras')||jsonb_build_object(
 'raa_exam_target',p.rule->>'target','raa_exam_scope_status','ratified',
 'raa_exam_component_codes',p.rule->'components',
 'raa_exam_scope_sha256',encode(sha256(convert_to(jsonb_build_object('catalogue',p.m->'catalogue','targets',p.m->'targets')::text,'UTF8')),'hex'),
 'raa_annex_sha256',p.m->>'annex_sha256','raa_exam_regulation_sha256',p.m->>'regulation_sha256',
 'raa_exam_regulation_ref',p.m->>'regulation_ref','raa_exam_rule_key',p.binding->>'rule_key',
 'raa_exam_paper_code',p.rule->>'paper_code','raa_exam_approval_ref',p.m->>'approval_ref'));
-- Reuse the immutable guard's narrow transaction-scoped maintenance pattern.
CREATE TEMP TABLE raa_exam_original_guard ON COMMIT DROP AS SELECT pg_get_functiondef('internal.raa_offering_snapshot_guard_v1()'::regprocedure) d;
DO $patch$
DECLARE d text; old_fragment text; new_fragment text;
BEGIN
 SELECT g.d INTO STRICT d FROM pg_temp.raa_exam_original_guard g;
 IF md5(d) IS DISTINCT FROM 'e219a54ecc075df6a45a073030a79856' THEN RAISE EXCEPTION 'RAA_EXAM_GUARD_BASELINE_CHANGED'; END IF;
 old_fragment:='  RAISE EXCEPTION ''RAA_OFFERING_MODEL_IMMUTABLE'' USING ERRCODE=''23514'';'||chr(10)||' END IF;'||chr(10)||' RETURN NEW;';
 new_fragment:=$s$  IF current_user='postgres'
 AND (to_jsonb(NEW)-'avaliacao_modelo_snapshot') IS NOT DISTINCT FROM (to_jsonb(OLD)-'avaliacao_modelo_snapshot')
 AND EXISTS(SELECT 1 FROM pg_temp.raa_exam_plan p WHERE p.offering_id=OLD.id AND p.escola_id=OLD.escola_id AND p.old_snapshot IS NOT DISTINCT FROM OLD.avaliacao_modelo_snapshot AND p.new_snapshot IS NOT DISTINCT FROM NEW.avaliacao_modelo_snapshot)
 THEN RETURN NEW; END IF;
  RAISE EXCEPTION 'RAA_OFFERING_MODEL_IMMUTABLE' USING ERRCODE='23514';
 END IF;
 RETURN NEW;$s$;
 IF length(d)-length(replace(d,old_fragment,''))<>length(old_fragment) THEN RAISE EXCEPTION 'RAA_EXAM_GUARD_PATCH_MISSING'; END IF;
 EXECUTE replace(d,old_fragment,new_fragment);
END $patch$;
DO $apply$
DECLARE n bigint; changed bigint; d text;
BEGIN
 SELECT count(*) INTO n FROM pg_temp.raa_exam_plan;
 UPDATE public.turma_disciplinas td SET avaliacao_modelo_snapshot=p.new_snapshot FROM pg_temp.raa_exam_plan p
 WHERE td.id=p.offering_id AND td.escola_id=p.escola_id AND td.avaliacao_modelo_snapshot IS NOT DISTINCT FROM p.old_snapshot;
 GET DIAGNOSTICS changed=ROW_COUNT;
 IF changed<>n THEN RAISE EXCEPTION 'RAA_EXAM_UPDATE_COUNT_CHANGED'; END IF;
 SELECT g.d INTO STRICT d FROM pg_temp.raa_exam_original_guard g;
 EXECUTE d;
 IF pg_get_functiondef('internal.raa_offering_snapshot_guard_v1()'::regprocedure) IS DISTINCT FROM d THEN RAISE EXCEPTION 'RAA_EXAM_GUARD_RESTORE_FAILED'; END IF;
 INSERT INTO public.escola_auditoria(escola_id,acao,mensagem,dados)
 SELECT p.escola_id,'raa_national_exam_ratification','RAA — ratificação do âmbito nacional',jsonb_build_object('offering_id',p.offering_id,'before',p.old_snapshot,'after',p.new_snapshot,'manifest',p.m->>'expected_manifest','approval_ref',p.m->>'approval_ref','rule_key',p.binding->>'rule_key','source_locator',p.rule->>'source_locator') FROM pg_temp.raa_exam_plan p;
END $apply$;
DO $verify$
DECLARE b record;
BEGIN
 SELECT * INTO STRICT b FROM pg_temp.raa_exam_baseline;
 IF b.notes IS DISTINCT FROM (SELECT md5(string_agg(md5(to_jsonb(n)::text),',' ORDER BY n.id)) FROM public.notas n)
 OR b.instruments IS DISTINCT FROM (SELECT md5(string_agg(md5(to_jsonb(a)::text),',' ORDER BY a.id)) FROM public.avaliacoes a)
 OR b.results IS DISTINCT FROM (SELECT md5(string_agg(md5(to_jsonb(x)::text),',' ORDER BY x.id)) FROM public.exame_resultados x)
 OR (SELECT count(*) FROM pg_temp.raa_exam_old_rows)<>(SELECT count(*) FROM public.turma_disciplinas)
 OR EXISTS(SELECT 1 FROM pg_temp.raa_exam_old_rows o LEFT JOIN public.turma_disciplinas t ON t.id=o.id AND t.escola_id=o.escola_id LEFT JOIN pg_temp.raa_exam_plan p ON p.offering_id=o.id AND p.escola_id=o.escola_id WHERE to_jsonb(t) IS DISTINCT FROM CASE WHEN p.offering_id IS NULL THEN o.row_data ELSE jsonb_set(o.row_data,'{avaliacao_modelo_snapshot}',p.new_snapshot) END)
 OR EXISTS(SELECT 1 FROM pg_temp.raa_exam_plan p WHERE (p.new_snapshot-'regras') IS DISTINCT FROM (p.old_snapshot-'regras'))
 OR (SELECT count(*) FROM public.escola_auditoria a CROSS JOIN pg_temp.raa_exam_input i WHERE a.acao='raa_national_exam_ratification' AND a.dados->>'manifest'=i.m->>'expected_manifest' AND a.dados->>'approval_ref'=i.m->>'approval_ref')<>(SELECT count(*) FROM pg_temp.raa_exam_plan)
 THEN RAISE EXCEPTION 'RAA_EXAM_RATIFICATION_INTEGRITY_FAILED'; END IF;
END $verify$;
SELECT escola_id,grade,rule->>'target' AS target,count(*) offers FROM pg_temp.raa_exam_plan GROUP BY 1,2,3 ORDER BY 1,2,3;
COMMIT;
