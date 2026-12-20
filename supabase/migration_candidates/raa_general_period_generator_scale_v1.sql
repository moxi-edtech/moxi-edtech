-- Incremental correction to the canonical curriculum writer. No historical replay.
BEGIN;
SET LOCAL lock_timeout='2s';
DO $fence$ BEGIN
 IF current_user<>'postgres' OR public.safe_auth_uid() IS NOT NULL OR NOT pg_has_role(current_user,'klasse_curriculum_writer','SET')
 OR has_schema_privilege('klasse_curriculum_writer','public','CREATE')
 OR md5(pg_get_functiondef('public.curriculo_create_avaliacoes_for_turmas(uuid,uuid,uuid,uuid)'::regprocedure)) IS DISTINCT FROM 'f3538ae555a2bb698c314562b71e616c'
 THEN RAISE EXCEPTION 'RAA_GENERATOR_BASELINE_CHANGED'; END IF;
END $fence$;
CREATE TEMP TABLE raa_generator_acl ON COMMIT DROP AS
 SELECT proowner,proacl,prosecdef,proconfig FROM pg_proc WHERE oid='public.curriculo_create_avaliacoes_for_turmas(uuid,uuid,uuid,uuid)'::regprocedure;
GRANT CREATE ON SCHEMA public TO klasse_curriculum_writer;
SET LOCAL ROLE klasse_curriculum_writer;
DO $patch$
DECLARE d text; prev text; nxt text;
BEGIN
 SELECT pg_get_functiondef('public.curriculo_create_avaliacoes_for_turmas(uuid,uuid,uuid,uuid)'::regprocedure) INTO STRICT d;
 prev:='SELECT td.id AS turma_disciplina_id,td.avaliacao_modelo_snapshot,y.ano,unnest(coalesce(td.periodos_ativos,ARRAY[1,2,3])) AS trimestre';
 nxt:=$s$SELECT td.id AS turma_disciplina_id,td.avaliacao_modelo_snapshot,y.ano,unnest(coalesce(td.periodos_ativos,ARRAY[1,2,3])) AS trimestre,
      CASE WHEN td.avaliacao_modelo_snapshot->'formula' ? 'raa_106_26_periods'
        THEN CASE WHEN cl.numero IN (5,6) THEN 10 WHEN cl.numero BETWEEN 7 AND 12 THEN 20 END
        ELSE 20 END AS nota_max$s$;
 IF length(d)-length(replace(d,prev,''))<>length(prev) THEN RAISE EXCEPTION 'RAA_GENERATOR_PATCH_MISSING'; END IF;
 d:=replace(d,prev,nxt);
 prev:='JOIN public.anos_letivos y ON y.id=t.ano_letivo_id AND y.escola_id=t.escola_id AND y.ano=t.ano_letivo';
 nxt:=prev||chr(10)||'    LEFT JOIN public.classes cl ON cl.id=t.classe_id AND cl.escola_id=t.escola_id';
 IF length(d)-length(replace(d,prev,''))<>length(prev) THEN RAISE EXCEPTION 'RAA_GENERATOR_PATCH_MISSING'; END IF;
 d:=replace(d,prev,nxt);
 prev:='SELECT v_school,base.turma_disciplina_id,p.id,base.ano,base.trimestre,k.tipo,k.tipo,1,20';
 nxt:='SELECT v_school,base.turma_disciplina_id,p.id,base.ano,base.trimestre,k.tipo,k.tipo,1,base.nota_max';
 IF length(d)-length(replace(d,prev,''))<>length(prev) THEN RAISE EXCEPTION 'RAA_GENERATOR_PATCH_MISSING'; END IF;
 EXECUTE replace(d,prev,nxt);
END $patch$;
RESET ROLE;
REVOKE CREATE ON SCHEMA public FROM klasse_curriculum_writer;
DO $verify$ BEGIN
 IF has_schema_privilege('klasse_curriculum_writer','public','CREATE')
 OR EXISTS(SELECT 1 FROM pg_temp.raa_generator_acl a CROSS JOIN pg_proc p WHERE p.oid='public.curriculo_create_avaliacoes_for_turmas(uuid,uuid,uuid,uuid)'::regprocedure
 AND (a.proowner,a.proacl,a.prosecdef,a.proconfig) IS DISTINCT FROM (p.proowner,p.proacl,p.prosecdef,p.proconfig))
 THEN RAISE EXCEPTION 'RAA_GENERATOR_AUTHORITY_CHANGED'; END IF;
END $verify$;
COMMIT;
