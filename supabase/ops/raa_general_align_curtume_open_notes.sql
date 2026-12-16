-- Quarterly activation authorised by project owner on 2026-12-15.
-- NOT certification of Annex III or national exam targets. No historical replay.

BEGIN;
SET LOCAL lock_timeout='2s';
SET LOCAL statement_timeout='60s';
CREATE TEMP TABLE raa_activation_manifest ON COMMIT DROP AS SELECT '{"expected_count":6,"expected_manifest":"4f93fc116dfbea6150a94c18cb1e4312","approval_ref":"owner-quarterly-50-50-2026-12-15"}'::jsonb AS m;
DO $approve$ DECLARE a jsonb; BEGIN
 SELECT m INTO STRICT a FROM pg_temp.raa_activation_manifest;
 IF current_user<>'postgres' OR session_user<>'postgres' OR public.safe_auth_uid() IS NOT NULL THEN RAISE EXCEPTION 'RAA_ACTIVATION_OWNER_REQUIRED'; END IF;
 IF jsonb_typeof(a) IS DISTINCT FROM 'object' OR coalesce(a->>'approval_ref','')='' OR a->>'approval_ref' IS DISTINCT FROM 'owner-quarterly-50-50-2026-12-15' OR coalesce(a->>'expected_manifest','') !~ '^[0-9a-f]{32}$' OR coalesce(a->>'expected_count','') !~ '^[1-9][0-9]*$' THEN RAISE EXCEPTION 'RAA_ACTIVATION_EVIDENCE_REQUIRED'; END IF;
 IF to_regprocedure('public.raa_document_period_rows_v1(uuid,uuid,uuid[],uuid[])') IS NULL OR to_regprocedure('internal.raa_general_period_summary_v1(jsonb,integer,jsonb)') IS NULL THEN RAISE EXCEPTION 'RAA_ACTIVATION_CONTRACTS_REQUIRED'; END IF;
END $approve$;
LOCK TABLE public.curso_curriculos,public.escolas,public.anos_letivos,public.turmas,public.turma_disciplinas,public.cursos,
 public.curso_matriz,public.classes,public.school_education_offerings,public.avaliacoes,public.notas,public.lancamentos,public.notas_avaliacoes,
 public.pauta_conclusoes,public.exame_sessoes,public.exame_componentes,public.exame_resultados,public.pautas_oficiais,
 public.historico_anos,public.historico_snapshot_locks,public.matriculas,public.periodos_letivos
 IN SHARE ROW EXCLUSIVE MODE NOWAIT;
CREATE TEMP TABLE raa_reconcile_input ON COMMIT DROP AS SELECT
 (m->>'expected_count')::integer expected_count,m->>'expected_manifest' expected_manifest,
 '{"transition":{"periods":{"1":[{"code":"MAC","peso":50},{"code":"NPT","peso":50}],"2":[{"code":"MAC","peso":50},{"code":"NPT","peso":50}],"3":[{"code":"MAC","peso":50},{"code":"NPT","peso":50}]}},"exam_class":{"periods":{"1":[{"code":"MAC","peso":50},{"code":"NPT","peso":50}],"2":[{"code":"MAC","peso":50},{"code":"NPT","peso":50}],"3":[{"code":"MAC","peso":100}]}}}'::jsonb AS policy,m->>'approval_ref' approval_ref FROM pg_temp.raa_activation_manifest;
CREATE TEMP TABLE raa_original_notes ON COMMIT DROP AS SELECT md5(string_agg(md5(to_jsonb(n)::text),',' ORDER BY n.id)) AS digest,count(*) AS n FROM public.notas n;
CREATE TEMP TABLE raa_original_offerings ON COMMIT DROP AS SELECT id,escola_id,to_jsonb(td) AS row_data FROM public.turma_disciplinas td;
CREATE TEMP TABLE raa_reconcile_plan ON COMMIT DROP AS
WITH params AS (
  SELECT escola_id,id AS ano_id FROM public.anos_letivos
), scope AS MATERIALIZED (
  SELECT td.id,td.escola_id,td.turma_id,td.curso_matriz_id,
    t.ano_letivo_id,y.ano,y.ativo,t.status_fecho,t.status_validacao,
    cl.numero,c.curriculum_key,c.tipo AS curso_tipo,y.arquivado_em,
    public.resolve_regime_academico(t.id) AS regime,
    td.avaliacao_modelo_snapshot AS old_snapshot,td.modelo_avaliacao_id,
    coalesce(td.periodos_ativos,ARRAY[1,2,3]) AS periodos_ativos
  FROM params p
  JOIN public.anos_letivos y ON y.id=p.ano_id AND y.escola_id=p.escola_id
  JOIN public.turmas t ON t.ano_letivo_id=y.id AND t.escola_id=y.escola_id
  JOIN public.turma_disciplinas td ON td.turma_id=t.id AND td.escola_id=t.escola_id
  JOIN public.cursos c ON c.id=t.curso_id AND c.escola_id=t.escola_id
  JOIN public.classes cl ON cl.id=t.classe_id AND cl.escola_id=t.escola_id
), evidence AS MATERIALIZED (
  SELECT s.*,
    EXISTS(SELECT 1 FROM public.avaliacoes a
      WHERE a.escola_id=s.escola_id AND a.turma_disciplina_id=s.id
      AND (EXISTS(SELECT 1 FROM public.notas n WHERE n.avaliacao_id=a.id AND n.escola_id=s.escola_id)
        OR EXISTS(SELECT 1 FROM public.lancamentos l WHERE l.avaliacao_id=a.id AND l.escola_id=s.escola_id)
        OR EXISTS(SELECT 1 FROM public.notas_avaliacoes n WHERE n.avaliacao_id=a.id))) AS grade_evidence,
    EXISTS(SELECT 1 FROM public.pauta_conclusoes p WHERE p.escola_id=s.escola_id AND p.turma_disciplina_id=s.id) AS concluded,
    EXISTS(SELECT 1 FROM public.exame_resultados x WHERE x.escola_id=s.escola_id AND x.turma_disciplina_id=s.id) AS exam_evidence,
    EXISTS(SELECT 1 FROM public.pautas_oficiais p WHERE p.escola_id=s.escola_id AND p.turma_id=s.turma_id) AS official_sheet,
    EXISTS(SELECT 1 FROM public.historico_anos h WHERE h.escola_id=s.escola_id AND h.turma_id=s.turma_id AND h.ano_letivo_id=s.ano_letivo_id) AS historic_evidence,
    EXISTS(SELECT 1 FROM public.matriculas m JOIN public.historico_snapshot_locks h
      ON h.matricula_id=m.id AND h.escola_id=m.escola_id AND h.ano_letivo_id=s.ano_letivo_id
      WHERE m.escola_id=s.escola_id AND m.turma_id=s.turma_id) AS historic_lock,
    EXISTS(SELECT 1 FROM public.periodos_letivos p WHERE p.escola_id=s.escola_id
      AND p.ano_letivo_id=s.ano_letivo_id AND p.tipo='TRIMESTRE'
      AND (p.offering_id IS NULL OR EXISTS(SELECT 1 FROM public.school_education_offerings seo JOIN public.turmas t ON t.curso_id=seo.course_id AND t.escola_id=seo.escola_id WHERE seo.id=p.offering_id AND seo.escola_id=s.escola_id AND t.id=s.turma_id))
      AND public.academic_grade_window_state(p.data_inicio,p.data_fim,p.trava_notas_em,now()) NOT IN ('current','future')) AS grade_window_locked
  FROM scope s
), classified AS (
  SELECT e.*, CASE
    WHEN regime->>'subsistema'='tecnico_profissional'
      OR lower(coalesce(curso_tipo,'')) IN ('tecnico','tecnico_ind','tecnico_saude')
      OR left(lower(coalesce(curriculum_key,'')),4)='tec_' THEN 'excluded_technical'
    WHEN regime->>'nivel_ensino' NOT IN ('primario','secundario')
      OR regime->>'escala' NOT IN ('quantitativa_primario','quantitativa_secundario')
      OR regime->>'classe_num' IS DISTINCT FROM numero::text
      OR regime->>'nivel_ensino' IS NULL OR regime->>'escala' IS NULL
      OR numero NOT BETWEEN 5 AND 12 THEN 'excluded_other_or_unknown_regime'
    WHEN regime->>'codigo_regime'='transicao' AND regime->>'eh_classe_exame'='false'
      AND numero IN (5,7,8,10,11) THEN 'transition'
    WHEN regime->>'eh_classe_exame'='true' AND numero IN (6,9,12)
      AND regime->>'codigo_regime'=numero::text||'_classe' THEN 'exam_class'
    ELSE 'excluded_other_or_unknown_regime'
  END AS profile FROM evidence e
), planned AS (
  SELECT c.*, CASE
    WHEN profile LIKE 'excluded_%' THEN profile
    WHEN ano IS DISTINCT FROM 2026 THEN 'preserve_outside_2026_2027'
    WHEN ativo IS DISTINCT FROM true OR arquivado_em IS NOT NULL OR status_fecho IS DISTINCT FROM 'ABERTO'
      OR status_validacao IS DISTINCT FROM 'ativo' THEN 'preserve_closed_or_inactive'
    WHEN grade_evidence OR concluded OR exam_evidence OR official_sheet OR historic_evidence OR historic_lock
      THEN 'preserve_academic_evidence'
    WHEN grade_window_locked THEN 'preserve_locked_period'
    WHEN modelo_avaliacao_id IS NOT NULL OR
      (old_snapshot IS NOT NULL AND (old_snapshot->>'estado' IS DISTINCT FROM 'configuracao_legada'
        OR old_snapshot->>'tipo' IS DISTINCT FROM 'trimestral')) THEN 'review_explicit_contract'
    WHEN periodos_ativos IS DISTINCT FROM ARRAY[1,2,3] THEN 'review_nonstandard_periods'
    ELSE 'candidate_pending_annex'
  END AS decision FROM classified c
)
SELECT id AS turma_disciplina_id,escola_id,turma_id,curso_matriz_id,ano_letivo_id,
  numero AS classe,profile,decision,old_snapshot,
  md5(coalesce(old_snapshot::text,'null')) AS old_snapshot_digest,
  grade_evidence,concluded,exam_evidence,official_sheet,historic_evidence,historic_lock,grade_window_locked,
  CASE WHEN decision='candidate_pending_annex' THEN jsonb_build_object(
    'legal_basis','DE 106/26 arts 14,20,22; Annex III pending primary verification',
    'status','proposal_not_authorized_for_publication',
    'profile',profile,
    'period_components',CASE WHEN profile='exam_class'
      THEN '{"1":["MAC","NPT"],"2":["MAC","NPT"],"3":["MAC"]}'::jsonb
      ELSE '{"1":["MAC","NPT"],"2":["MAC","NPT"],"3":["MAC","NPT"]}'::jsonb END,
    'official_rounding_decimals',0,
    'proposed_quarter_weights','{"MAC":50,"NPT":50}'::jsonb,
    'proposed_mt3',CASE WHEN profile='exam_class' THEN '(MT1 + MT2 + MAC3) / 3' ELSE '(MAC3 + NPT3) / 2' END,
    'proposed_mfd',CASE WHEN profile='exam_class' THEN regime->'formula_mfd'
      ELSE '{"tipo":"transicao","mfd":"(MT1 + MT2 + MT3) / 3"}'::jsonb END,
    'exam_target','resolve per discipline from existing official exam session; never infer from class alone'
  ) END AS proposed_contract
FROM planned;
DELETE FROM raa_reconcile_plan WHERE NOT (
 escola_id='3744879f-2e19-4671-8995-78604302d8c5' AND ano_letivo_id='a76b3468-0a31-484b-b9bf-4969b6fc39fe' AND decision='preserve_academic_evidence' AND grade_evidence AND old_snapshot IS NULL
 AND NOT (concluded OR exam_evidence OR official_sheet OR historic_evidence OR historic_lock OR grade_window_locked)
 AND profile IN ('transition','exam_class'));
DO $scope$ BEGIN
 IF md5(pg_get_functiondef('internal.klasse_raw_resolve_estado_resultado_academico_base(uuid,uuid)'::regprocedure)) IS DISTINCT FROM 'f9f73acfcfcc05f9f30657fe91be7a54'
 OR md5(pg_get_functiondef('public.curriculo_create_avaliacoes_for_turmas(uuid,uuid,uuid,uuid)'::regprocedure)) IS DISTINCT FROM 'd9773ab322f737b7756d75bf0d8f29ff'
 THEN RAISE EXCEPTION 'RAA_CURTUME_CONTRACT_BASELINE_CHANGED'; END IF;
 IF (SELECT count(*) FROM public.notas n JOIN public.avaliacoes a ON a.id=n.avaliacao_id AND a.escola_id=n.escola_id JOIN pg_temp.raa_reconcile_plan p ON p.turma_disciplina_id=a.turma_disciplina_id AND p.escola_id=a.escola_id)<>30
 OR (SELECT count(*) FROM public.notas n JOIN public.avaliacoes a ON a.id=n.avaliacao_id AND a.escola_id=n.escola_id JOIN pg_temp.raa_reconcile_plan p ON p.turma_disciplina_id=a.turma_disciplina_id AND p.escola_id=a.escola_id WHERE a.tipo='NPP')<>10
 OR EXISTS(SELECT 1 FROM public.lancamentos l JOIN public.avaliacoes a ON a.id=l.avaliacao_id AND a.escola_id=l.escola_id JOIN pg_temp.raa_reconcile_plan p ON p.turma_disciplina_id=a.turma_disciplina_id AND p.escola_id=a.escola_id)
 OR EXISTS(SELECT 1 FROM public.notas_avaliacoes n JOIN public.avaliacoes a ON a.id=n.avaliacao_id JOIN pg_temp.raa_reconcile_plan p ON p.turma_disciplina_id=a.turma_disciplina_id AND p.escola_id=a.escola_id)
 THEN RAISE EXCEPTION 'RAA_CURTUME_GRADE_EVIDENCE_CHANGED'; END IF;
END $scope$;
CREATE TEMP TABLE raa_old_assessments ON COMMIT DROP AS SELECT id,to_jsonb(a) AS row_data FROM public.avaliacoes a;
ALTER TABLE pg_temp.raa_reconcile_plan ADD PRIMARY KEY (turma_disciplina_id);
DO $check$
DECLARE i record; actual_digest text; actual_count integer;
BEGIN
 SELECT * INTO STRICT i FROM pg_temp.raa_reconcile_input;
 SELECT count(*),md5(string_agg(turma_disciplina_id::text||':'||old_snapshot_digest,',' ORDER BY turma_disciplina_id))
   INTO actual_count,actual_digest FROM pg_temp.raa_reconcile_plan;
 IF i.expected_count IS NULL OR i.expected_count<=0 OR actual_count IS DISTINCT FROM i.expected_count
   OR actual_digest IS NULL OR actual_digest IS DISTINCT FROM i.expected_manifest
 THEN RAISE EXCEPTION 'RAA_RECONCILIATION_MANIFEST_CHANGED'; END IF;
END $check$;
-- Build exact target snapshots using the externally reviewed policy,
-- not the provisional formula embedded in the read-only report.
ALTER TABLE raa_reconcile_plan ADD COLUMN new_snapshot jsonb;
UPDATE raa_reconcile_plan p SET new_snapshot=jsonb_build_object(
 'version',1,'tipo','trimestral','estado','resolvido','origem','raa_106_26_reconciliacao','modelo_id',NULL,
 'componentes',i.policy->p.profile->'periods'->'1',
 'regras',jsonb_build_object('raa_profile',p.profile,'raa_policy_source',i.approval_ref,'raa_policy_sha256',encode(sha256(convert_to((i.policy->p.profile->'periods')::text,'UTF8')),'hex'))||CASE WHEN p.profile='exam_class' THEN jsonb_build_object('raa_exam_target','pending','raa_exam_scope_status','pending') ELSE '{}'::jsonb END,
 'formula',jsonb_build_object('raa_106_26_periods',i.policy->p.profile->'periods'))
FROM raa_reconcile_input i;
DO $validate$
DECLARE p record; k integer;
BEGIN
 FOR p IN SELECT * FROM pg_temp.raa_reconcile_plan LOOP
  FOR k IN 1..3 LOOP
   IF internal.raa_general_period_components_v1(p.new_snapshot,k) IS NULL THEN
    RAISE EXCEPTION 'RAA_RECONCILIATION_INVALID_POLICY';
   END IF;
  END LOOP;
 END LOOP;
END $validate$;
-- The snapshot is immutable. Apply the narrow maintenance exception
-- under the table fence and restore the exact original guard before commit.
-- Only postgres can use the exception; no grant, disabled trigger or public RPC.
CREATE TEMP TABLE raa_original_guard ON COMMIT DROP AS
 SELECT pg_get_functiondef('internal.raa_offering_snapshot_guard_v1()'::regprocedure) d;
DO $patch$
DECLARE d text; old_fragment text; new_fragment text;
BEGIN
 IF current_user<>'postgres' THEN RAISE EXCEPTION 'RAA_RECONCILIATION_OWNER_REQUIRED'; END IF;
 SELECT g.d INTO STRICT d FROM pg_temp.raa_original_guard g;
 IF md5(d) IS DISTINCT FROM 'e219a54ecc075df6a45a073030a79856' THEN
   RAISE EXCEPTION 'RAA_SNAPSHOT_GUARD_BASELINE_CHANGED'; END IF;
 old_fragment:='  RAISE EXCEPTION ''RAA_OFFERING_MODEL_IMMUTABLE'' USING ERRCODE=''23514'';'||chr(10)||' END IF;'||chr(10)||' RETURN NEW;';
 new_fragment:=$s$  IF current_user='postgres'
    AND (to_jsonb(NEW)-'avaliacao_modelo_snapshot') IS NOT DISTINCT FROM (to_jsonb(OLD)-'avaliacao_modelo_snapshot')
    AND EXISTS(SELECT 1 FROM pg_temp.raa_reconcile_plan p
      WHERE p.turma_disciplina_id=OLD.id AND p.escola_id=OLD.escola_id
        AND p.old_snapshot IS NOT DISTINCT FROM OLD.avaliacao_modelo_snapshot
        AND p.new_snapshot IS NOT DISTINCT FROM NEW.avaliacao_modelo_snapshot)
  THEN RETURN NEW; END IF;
  RAISE EXCEPTION 'RAA_OFFERING_MODEL_IMMUTABLE' USING ERRCODE='23514';
 END IF;
 RETURN NEW;$s$;
 IF strpos(d,old_fragment)=0 THEN RAISE EXCEPTION 'RAA_SNAPSHOT_PATCH_MISSING'; END IF;
 EXECUTE replace(d,old_fragment,new_fragment);
END $patch$;
DO $apply$
DECLARE expected integer; changed integer;
BEGIN
 SELECT count(*) INTO expected FROM pg_temp.raa_reconcile_plan;
 UPDATE public.turma_disciplinas td SET avaliacao_modelo_snapshot=p.new_snapshot
 FROM pg_temp.raa_reconcile_plan p WHERE td.id=p.turma_disciplina_id AND td.escola_id=p.escola_id
 AND td.avaliacao_modelo_snapshot IS NOT DISTINCT FROM p.old_snapshot;
 GET DIAGNOSTICS changed=ROW_COUNT;
 IF changed<>expected THEN RAISE EXCEPTION 'RAA_RECONCILIATION_COUNT_CHANGED'; END IF;
 -- Existing assessment IDs and all notes are preserved. Retired instrument
 -- writes must be rejected by the coordinated period-boundary migration.
 INSERT INTO public.escola_auditoria(escola_id,acao,mensagem,dados)
 SELECT p.escola_id,'raa_model_reconciliation','RAA 106/26 — activation',
   jsonb_build_object('offering_id',p.turma_disciplina_id,'before',p.old_snapshot,'after',p.new_snapshot,'approval_ref',i.approval_ref,'policy_source','owner_instruction_and_published_secondary_guidance','exam_scope_status',CASE WHEN p.profile='exam_class' THEN 'pending' ELSE 'not_applicable' END,'manifest',i.expected_manifest)
 FROM pg_temp.raa_reconcile_plan p CROSS JOIN pg_temp.raa_reconcile_input i;
END $apply$;
DO $restore$
DECLARE d text;
BEGIN
 SELECT g.d INTO STRICT d FROM pg_temp.raa_original_guard g;
 EXECUTE d;
 IF pg_get_functiondef('internal.raa_offering_snapshot_guard_v1()'::regprocedure) IS DISTINCT FROM d THEN
  RAISE EXCEPTION 'RAA_SNAPSHOT_GUARD_RESTORE_FAILED';
 END IF;
END $restore$;

-- Accept only the exact owner-approved transition policy; the exam final
-- remains fail closed until genuine exam evidence is supplied.
CREATE TEMP TABLE raa_curtume_expected ON COMMIT DROP AS
 SELECT p.turma_disciplina_id AS offering_id,p.escola_id,p.turma_id,p.ano_letivo_id,y.ano,p.classe,pl.id period_id,pl.numero term,k.code,
 CASE WHEN p.classe IN (5,6) THEN 10 WHEN p.classe BETWEEN 7 AND 9 THEN 20 END max_grade
 FROM pg_temp.raa_reconcile_plan p
 JOIN public.turma_disciplinas td ON td.id=p.turma_disciplina_id AND td.escola_id=p.escola_id
 JOIN public.turmas t ON t.id=p.turma_id AND t.escola_id=p.escola_id AND t.session_id=t.ano_letivo_id
 JOIN public.anos_letivos y ON y.id=p.ano_letivo_id AND y.escola_id=p.escola_id AND y.ano=2026 AND y.ativo AND y.arquivado_em IS NULL
 JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=td.escola_id AND cm.curso_id=t.curso_id AND cm.classe_id=t.classe_id AND cm.ativo
 JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=td.escola_id AND cc.curso_id=t.curso_id AND (cc.classe_id IS NULL OR cc.classe_id=t.classe_id) AND cc.ano_letivo_id=y.id AND cc.status='published'
 JOIN public.periodos_letivos pl ON pl.escola_id=p.escola_id AND pl.ano_letivo_id=p.ano_letivo_id AND pl.tipo='TRIMESTRE' AND pl.offering_id IS NULL AND pl.numero BETWEEN 1 AND 3
 CROSS JOIN LATERAL unnest(internal.raa_general_period_components_v1(td.avaliacao_modelo_snapshot,pl.numero)) k(code)
 WHERE internal.med_class_profile_id(p.escola_id,p.turma_id,p.ano_letivo_id,pl.id) IS NOT NULL AND public.academic_grade_window_state(pl.data_inicio,pl.data_fim,pl.trava_notas_em,now()) IN ('current','future');
ALTER TABLE pg_temp.raa_curtume_expected ADD PRIMARY KEY(offering_id,term,code);
CREATE TEMP TABLE raa_curtume_missing ON COMMIT DROP AS SELECT e.* FROM pg_temp.raa_curtume_expected e WHERE NOT EXISTS(SELECT 1 FROM public.avaliacoes a WHERE a.escola_id=e.escola_id AND a.turma_disciplina_id=e.offering_id AND a.trimestre=e.term AND a.tipo=e.code);
DO $instruments$ BEGIN
 IF (SELECT count(*) FROM pg_temp.raa_curtume_expected)<>35
 OR (SELECT count(*) FROM pg_temp.raa_curtume_missing)<>24
 OR (SELECT count(*) FROM pg_temp.raa_curtume_missing WHERE max_grade=10)<>8
 OR (SELECT md5(string_agg(offering_id::text||':'||period_id::text||':'||term::text||':'||code||':'||max_grade::text,',' ORDER BY offering_id,period_id,term,code)) FROM pg_temp.raa_curtume_missing) IS DISTINCT FROM '4d3fc39b4163cfe41afa712e82b6fcb0'
 OR EXISTS(SELECT 1 FROM pg_temp.raa_curtume_expected e JOIN public.avaliacoes a ON a.escola_id=e.escola_id AND a.turma_disciplina_id=e.offering_id AND a.trimestre=e.term AND a.tipo=e.code WHERE a.periodo_letivo_id IS DISTINCT FROM e.period_id OR a.nota_max IS DISTINCT FROM e.max_grade::numeric OR a.ano_letivo<>2026)
 THEN RAISE EXCEPTION 'RAA_CURTUME_INSTRUMENT_MANIFEST_CHANGED'; END IF;
END $instruments$;
CREATE TEMP TABLE raa_curtume_inserted ON COMMIT DROP AS WITH ins AS (
 INSERT INTO public.avaliacoes(escola_id,turma_disciplina_id,periodo_letivo_id,ano_letivo,trimestre,nome,tipo,peso,nota_max)
 SELECT escola_id,offering_id,period_id,ano,term,code,code,1,max_grade FROM pg_temp.raa_curtume_missing ORDER BY offering_id,term,code
 RETURNING id,escola_id,turma_disciplina_id,trimestre,tipo,nota_max,periodo_letivo_id
) SELECT * FROM ins;
DO $verify_instruments$ BEGIN
 IF (SELECT count(*) FROM pg_temp.raa_curtume_inserted)<>24
 OR (SELECT count(*) FROM public.avaliacoes) IS DISTINCT FROM ((SELECT count(*) FROM pg_temp.raa_old_assessments)+24)
 OR EXISTS(SELECT 1 FROM pg_temp.raa_old_assessments b LEFT JOIN public.avaliacoes a ON a.id=b.id WHERE to_jsonb(a) IS DISTINCT FROM b.row_data)
 OR EXISTS(SELECT 1 FROM pg_temp.raa_curtume_expected e WHERE NOT EXISTS(SELECT 1 FROM public.avaliacoes a WHERE a.escola_id=e.escola_id AND a.turma_disciplina_id=e.offering_id AND a.trimestre=e.term AND a.tipo=e.code AND a.nota_max=e.max_grade AND a.periodo_letivo_id=e.period_id))
 THEN RAISE EXCEPTION 'RAA_CURTUME_INSTRUMENTS_CHANGED'; END IF;
END $verify_instruments$;
INSERT INTO public.escola_auditoria(escola_id,acao,mensagem,dados)
 SELECT escola_id,'raa_instrument_provision','RAA Curtume — alinhamento de ofertas com notas não encerradas',jsonb_build_object('offering_id',turma_disciplina_id,'manifest','4d3fc39b4163cfe41afa712e82b6fcb0','assessment_ids',jsonb_agg(id ORDER BY trimestre,tipo),'count',count(*),'executor','database_owner_maintenance') FROM pg_temp.raa_curtume_inserted GROUP BY escola_id,turma_disciplina_id;

DO $postcheck$ DECLARE note_baseline record; BEGIN
 SELECT * INTO STRICT note_baseline FROM pg_temp.raa_original_notes;
 IF note_baseline.n IS DISTINCT FROM (SELECT count(*) FROM public.notas) OR note_baseline.digest IS DISTINCT FROM (SELECT md5(string_agg(md5(to_jsonb(n)::text),',' ORDER BY n.id)) FROM public.notas n) THEN RAISE EXCEPTION 'RAA_ACTIVATION_NOTES_CHANGED'; END IF;
 IF (SELECT count(*) FROM pg_temp.raa_original_offerings) IS DISTINCT FROM (SELECT count(*) FROM public.turma_disciplinas) OR EXISTS(SELECT 1 FROM pg_temp.raa_original_offerings b LEFT JOIN public.turma_disciplinas t ON t.id=b.id AND t.escola_id=b.escola_id LEFT JOIN pg_temp.raa_reconcile_plan p ON p.turma_disciplina_id=b.id AND p.escola_id=b.escola_id WHERE t.id IS NULL OR to_jsonb(t) IS DISTINCT FROM CASE WHEN p.turma_disciplina_id IS NULL THEN b.row_data ELSE jsonb_set(b.row_data,'{avaliacao_modelo_snapshot}',p.new_snapshot) END) THEN RAISE EXCEPTION 'RAA_ACTIVATION_OFFERINGS_CHANGED'; END IF;
 IF (SELECT count(*) FROM public.escola_auditoria a CROSS JOIN pg_temp.raa_reconcile_input i WHERE a.acao='raa_model_reconciliation' AND a.dados->>'manifest'=i.expected_manifest AND a.dados->>'approval_ref'=i.approval_ref) IS DISTINCT FROM (SELECT count(*) FROM pg_temp.raa_reconcile_plan) THEN RAISE EXCEPTION 'RAA_ACTIVATION_AUDIT_MISMATCH'; END IF;
END $postcheck$;
SELECT (SELECT count(*) FROM pg_temp.raa_reconcile_plan) aligned_offers,(SELECT count(*) FROM pg_temp.raa_curtume_inserted) inserted_instruments,(SELECT count(*) FROM public.notas) notes;
COMMIT;
