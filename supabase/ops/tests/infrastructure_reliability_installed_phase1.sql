-- Run after installing the exact first two candidate migrations.
BEGIN;
DO $check$
DECLARE f jsonb; p jsonb; school uuid:='10000000-0000-4000-8000-000000000001'; c uuid;
BEGIN
 f:=public.get_secretaria_produtividade_hoje(school);
 p:=public.get_secretaria_produtividade_hoje(school,false);
 IF jsonb_array_length(f->'atividades_recentes')<>1 OR jsonb_array_length(f->'alertas_notificacoes')<>1 OR (f-'admissoes_hoje'-'atividades_recentes') IS DISTINCT FROM (p-'admissoes_hoje'-'atividades_recentes') OR p->'atividades_recentes' IS DISTINCT FROM '[]'::jsonb THEN RAISE EXCEPTION 'Projection with nonempty data failed'; END IF;
 IF (SELECT jsonb_agg(jsonb_build_array(a.grantee,a.privilege_type,a.is_grantable) ORDER BY a.grantee,a.privilege_type,a.is_grantable) FROM pg_proc p CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE p.oid='public.get_secretaria_produtividade_hoje(uuid)'::regprocedure) IS DISTINCT FROM (SELECT jsonb_agg(jsonb_build_array(a.grantee,a.privilege_type,a.is_grantable) ORDER BY a.grantee,a.privilege_type,a.is_grantable) FROM pg_proc p CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE p.oid='public.get_secretaria_produtividade_hoje(uuid,boolean)'::regprocedure) THEN RAISE EXCEPTION 'Productivity ACL drift'; END IF;
 INSERT INTO public.cursos(escola_id,nome) VALUES(school,'Synthetic course') RETURNING id INTO c;
 IF internal.refresh_school_catalog_if_changed('escola_cursos_stats')<>'refreshed' THEN RAISE EXCEPTION 'Insert refresh failed'; END IF;
 IF NOT EXISTS(SELECT 1 FROM internal.mv_escola_cursos_stats WHERE id=c) THEN RAISE EXCEPTION 'Inserted course missing'; END IF;
 UPDATE public.cursos SET nome='Changed synthetic course' WHERE id=c;
 IF internal.refresh_school_catalog_if_changed('escola_cursos_stats')<>'refreshed' THEN RAISE EXCEPTION 'Update refresh failed'; END IF;
 IF NOT EXISTS(SELECT 1 FROM internal.mv_escola_cursos_stats WHERE id=c AND nome='Changed synthetic course') THEN RAISE EXCEPTION 'Updated course missing'; END IF;
 DELETE FROM public.cursos WHERE id=c;
 IF internal.refresh_school_catalog_if_changed('escola_cursos_stats')<>'refreshed' THEN RAISE EXCEPTION 'Delete refresh failed'; END IF;
 IF EXISTS(SELECT 1 FROM internal.mv_escola_cursos_stats WHERE id=c) THEN RAISE EXCEPTION 'Deleted course still present'; END IF;
 IF internal.refresh_school_catalog_if_changed('escola_cursos_stats')<>'unchanged' THEN RAISE EXCEPTION 'No-op refresh did not skip'; END IF;
END $check$;
ROLLBACK;
