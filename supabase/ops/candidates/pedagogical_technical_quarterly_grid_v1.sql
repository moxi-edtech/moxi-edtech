-- Forward-only: unblock only a proven, frozen technical quarterly assessment
-- snapshot, not the technical final-grade, exam, internship or PAP policy.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $preflight$
BEGIN
 IF (SELECT md5(prosrc) FROM pg_proc WHERE oid=to_regprocedure('klasse_private.pedagogical_grade_grid_block_reason_v1(jsonb)')) IS DISTINCT FROM 'd9ae1f7e676e3276607dd3493d15d248'
 OR (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=to_regprocedure('klasse_private.pedagogical_grade_entry_context(uuid,uuid,uuid,uuid,uuid,integer,boolean)')) IS DISTINCT FROM 'dbdc96fdf19e93021cf26c319ce57f5e'
 OR (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=to_regprocedure('klasse_private.pedagogical_grade_entry_read(uuid,text,jsonb)')) IS DISTINCT FROM '7172544b7505d2fd7feadb7cce28d28d'
 THEN RAISE EXCEPTION 'PEDAGOGICAL_TECHNICAL_QUARTERLY_PREDECESSOR_DRIFT'; END IF;
END $preflight$;

CREATE FUNCTION klasse_private.pedagogical_technical_quarter_snapshot_v1(p_regime jsonb,p_snapshot jsonb,p_curriculum uuid)
RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY INVOKER SET search_path='' AS $gate$
 SELECT coalesce(
   p_regime->>'subsistema'='tecnico_profissional'
   AND p_regime->>'escala'='quantitativa_secundario'
   AND p_regime->>'politica_academica'='pendente_homologacao_tecnica'
   AND p_regime->>'modalidade_tecnica'='formacao_media_tecnica_regular'
   AND p_regime->>'codigo_regime' IN ('tecnico_medio_10','tecnico_medio_11','tecnico_medio_12','tecnico_medio_13')
   AND p_regime->>'curriculum_key' LIKE 'tec_%'
   AND p_curriculum IS NOT NULL AND p_regime->>'curso_curriculo_id'=p_curriculum::text
   AND p_snapshot->>'tipo'='trimestral'
   AND p_snapshot->>'estado'='resolvido'
   AND p_snapshot->>'origem'='curso'
   AND p_snapshot->'version'='1'::jsonb
   AND (p_snapshot->>'modelo_id') ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
   AND p_snapshot->'regras'='{}'::jsonb
   AND p_snapshot->'formula'='{"tipo":"aritmetica_simples","mt_formula":["MAC","NPP","NPT"]}'::jsonb
   AND CASE WHEN jsonb_typeof(p_snapshot->'componentes')='array' THEN
     jsonb_array_length(p_snapshot->'componentes')=3
     AND (SELECT jsonb_agg(x ORDER BY x->>'code') FROM jsonb_array_elements(p_snapshot->'componentes') x)
       = '[{"code":"MAC","peso":1,"ativo":true},{"code":"NPP","peso":1,"ativo":true},{"code":"NPT","peso":1,"ativo":true}]'::jsonb
     ELSE false END,false)
$gate$;
REVOKE ALL ON FUNCTION klasse_private.pedagogical_technical_quarter_snapshot_v1(jsonb,jsonb,uuid) FROM PUBLIC,anon,authenticated,service_role;

-- Patch only exact, reviewed anchors within existing private scoped readers;
-- no changes to role grants, grade writers, calendar, locks or old notes.
DO $delta$
DECLARE f regprocedure; d text; a text; b text; original_acl aclitem[]; original_owner oid;
BEGIN
 f:='klasse_private.pedagogical_grade_entry_context(uuid,uuid,uuid,uuid,uuid,integer,boolean)'::regprocedure;
 SELECT proacl,proowner INTO original_acl,original_owner FROM pg_proc WHERE oid=f;
 d:=pg_get_functiondef(f);
 a:=$a$td.avaliacao_modelo_snapshot AS snapshot,td.periodos_ativos$a$;
 b:=$b$td.avaliacao_modelo_snapshot AS snapshot,td.periodos_ativos,cc.id AS curriculum_id$b$;
 IF length(d)-length(replace(d,a,''))<>length(a) THEN RAISE EXCEPTION 'TECHNICAL_QUARTER_CONTEXT_ANCHOR_DRIFT'; END IF;
 d:=replace(d,a,b);
 a:=$a$ -- Do not feed a technical/unresolved class into the general grade grid,
 -- even if its legacy snapshot happens to be quarterly.
 v_regime:=public.resolve_regime_academico(p_turma);
 IF klasse_private.pedagogical_grade_grid_block_reason_v1(v_regime) IS NOT NULL$a$;
 b:=$b$ -- The unresolved/final technical gate remains closed. A published
 -- offering with the precise frozen quarterly contract may enter this grid.
 v_regime:=public.resolve_regime_academico(p_turma);
 IF klasse_private.pedagogical_grade_grid_block_reason_v1(v_regime) IS NOT NULL
 AND NOT (klasse_private.pedagogical_grade_grid_block_reason_v1(v_regime)='technical_grid_unavailable'
   AND klasse_private.pedagogical_technical_quarter_snapshot_v1(v_regime,v.snapshot,v.curriculum_id))$b$;
 IF length(d)-length(replace(d,a,''))<>length(a) THEN RAISE EXCEPTION 'TECHNICAL_QUARTER_CONTEXT_GATE_DRIFT'; END IF;
 EXECUTE replace(d,a,b);
 IF NOT EXISTS(SELECT 1 FROM pg_proc WHERE oid=f AND proowner=original_owner AND proacl IS NOT DISTINCT FROM original_acl) THEN RAISE EXCEPTION 'TECHNICAL_QUARTER_CONTEXT_ACL_DRIFT'; END IF;

 f:='klasse_private.pedagogical_grade_entry_read(uuid,text,jsonb)'::regprocedure;
 SELECT proacl,proowner INTO original_acl,original_owner FROM pg_proc WHERE oid=f;
 d:=pg_get_functiondef(f);
 a:=$a$v_block_reason text;$a$;
 b:=$b$v_block_reason text; v_regime jsonb;$b$;
 IF length(d)-length(replace(d,a,''))<>length(a) THEN RAISE EXCEPTION 'TECHNICAL_QUARTER_READER_DECLARATION_DRIFT'; END IF;
 d:=replace(d,a,b);
 a:=$a$  v_block_reason:=klasse_private.pedagogical_grade_grid_block_reason_v1(public.resolve_regime_academico(v_turma));
  IF v_block_reason IS NOT NULL THEN$a$;
 b:=$b$  v_regime:=public.resolve_regime_academico(v_turma);
  v_block_reason:=klasse_private.pedagogical_grade_grid_block_reason_v1(v_regime);
  IF v_block_reason IS NOT NULL AND v_block_reason<>'technical_grid_unavailable' THEN$b$;
 IF length(d)-length(replace(d,a,''))<>length(a) THEN RAISE EXCEPTION 'TECHNICAL_QUARTER_READER_GATE_DRIFT'; END IF;
 d:=replace(d,a,b);
 a:=$a$'meta',jsonb_build_object('periodos_ativos',td.periodos_ativos))$a$;
 b:=$b$'meta',jsonb_build_object('periodos_ativos',td.periodos_ativos)
    || CASE WHEN v_block_reason='technical_grid_unavailable' AND NOT klasse_private.pedagogical_technical_quarter_snapshot_v1(v_regime,td.avaliacao_modelo_snapshot,cc.id)
         THEN jsonb_build_object('entry_unavailable','technical_quarter_snapshot_unsupported') ELSE '{}'::jsonb END)$b$;
 IF length(d)-length(replace(d,a,''))<>length(a) THEN RAISE EXCEPTION 'TECHNICAL_QUARTER_READER_OFFERING_DRIFT'; END IF;
 d:=replace(d,a,b);
 a:=$a$  SELECT jsonb_agg(jsonb_build_object('id',p.id,'numero',p.numero) ORDER BY p.numero) INTO v_periods$a$;
 b:=$b$  IF v_block_reason='technical_grid_unavailable' AND NOT EXISTS(SELECT 1 FROM jsonb_array_elements(v_items) e WHERE e->'meta'->>'entry_unavailable' IS NULL) THEN
    RETURN jsonb_build_object('items','[]'::jsonb,'periodos','[]'::jsonb,'entry_unavailable','technical_quarter_snapshot_unsupported');
  END IF;
  SELECT jsonb_agg(jsonb_build_object('id',p.id,'numero',p.numero) ORDER BY p.numero) INTO v_periods$b$;
 IF length(d)-length(replace(d,a,''))<>length(a) THEN RAISE EXCEPTION 'TECHNICAL_QUARTER_READER_PERIOD_DRIFT'; END IF;
 EXECUTE replace(d,a,b);
 IF NOT EXISTS(SELECT 1 FROM pg_proc WHERE oid=f AND proowner=original_owner AND proacl IS NOT DISTINCT FROM original_acl) THEN RAISE EXCEPTION 'TECHNICAL_QUARTER_READER_ACL_DRIFT'; END IF;
END $delta$;
COMMIT;
