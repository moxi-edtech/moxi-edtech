-- Forward only after the selective role gate. No changes to academic data,
-- signatures, grants, owners, or the staff/service branches of grade writes.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $body$
DECLARE r record; routine oid; definition text; source_hash text;
BEGIN
 IF to_regprocedure('public.klasse_identity_legacy_role_allowed(uuid,text)') IS NULL
 THEN RAISE EXCEPTION 'IDENTITY_ROLE_FENCE_MISSING'; END IF;
 FOR r IN SELECT * FROM (VALUES
 ('public.raa_has_exact_school_role(uuid,text[])','9e2e49c29953b8d9d7791f957dbba1b4',
 'AND eu.papel::text = ANY (p_roles)',
 'AND ((eu.papel::text = ANY (p_roles) AND (eu.papel::text<>''professor'' OR public.klasse_identity_legacy_role_allowed(p_escola_id,''teacher''))) OR (''professor''=ANY(p_roles) AND public.klasse_identity_teacher_role_granted(p_escola_id)))'),
 ('provas_private.provas_papel(uuid,text[])','d4801f566af465f43efc9f6420a27d91',
 'AND e.tenant_type=''k12'' AND e.papel=ANY(p_roles)',
 'AND e.tenant_type=''k12'' AND ((e.papel=ANY(p_roles) AND (e.papel<>''professor'' OR public.klasse_identity_legacy_role_allowed(p_escola,''teacher''))) OR (''professor''=ANY(p_roles) AND public.klasse_identity_teacher_role_granted(p_escola)))'),
 ('internal.klasse_grade_teacher(uuid,uuid)','b216d5c669583f9b259a07084b80f084',
 'where td.id=p_td and td.escola_id=p_escola',
 'where public.klasse_identity_legacy_role_allowed(p_escola,''teacher'') and td.id=p_td and td.escola_id=p_escola'),
 ('internal.klasse_grade_teacher_subjects(uuid)','b6020762238e1ed0926b350519d75d96',
 'where pr.escola_id=p_escola and p_escola=public.current_tenant_escola_id()',
 'where public.klasse_identity_legacy_role_allowed(p_escola,''teacher'') and pr.escola_id=p_escola and p_escola=public.current_tenant_escola_id()'),
 ('public.get_professor_atribuicoes()','f4e247d37824eb4c75cc2dd09cca6454',
 'AND p.escola_id = public.current_tenant_escola_id()',
 'AND p.escola_id = public.current_tenant_escola_id() AND public.klasse_identity_legacy_role_allowed(p.escola_id,''teacher'')'),
 ('public.professor_list_presencas_turma(uuid,date,date)','0724f08b01336b3e570cf791ee5e6d31',
 'and v.escola_id = public.current_tenant_escola_id()',
 'and v.escola_id = public.current_tenant_escola_id() and public.klasse_identity_legacy_role_allowed(v.escola_id,''teacher'')'),
 ('public.professor_iniciar_aula(uuid,uuid,uuid,timestamp with time zone)','afebaa4788d426fe2b1cc271cc9de5e4',
 'IF NOT EXISTS (SELECT 1 FROM public.professores p WHERE p.id=p_professor_id AND p.escola_id=p_escola_id AND p.profile_id=auth.uid()) THEN',
 'IF NOT public.klasse_identity_legacy_role_allowed(p_escola_id,''teacher'') OR NOT EXISTS (SELECT 1 FROM public.professores p WHERE p.id=p_professor_id AND p.escola_id=p_escola_id AND p.profile_id=auth.uid()) THEN'),
 ('public.professor_finalizar_aula(uuid,uuid,uuid,text,text,text,timestamp with time zone)','62c89e350a6db0821d2bf4237969b1f7',
 'IF NOT EXISTS (SELECT 1 FROM public.professores p WHERE p.id=p_professor_id AND p.escola_id=p_escola_id AND p.profile_id=auth.uid()) THEN',
 'IF NOT public.klasse_identity_legacy_role_allowed(p_escola_id,''teacher'') OR NOT EXISTS (SELECT 1 FROM public.professores p WHERE p.id=p_professor_id AND p.escola_id=p_escola_id AND p.profile_id=auth.uid()) THEN'),
 ('public.professor_iniciar_aula_contexto(uuid,uuid,uuid,uuid,date,uuid,time without time zone,time without time zone)','c170a932d6185c4d3d820fccef73265c',
 'IF NOT EXISTS (SELECT 1 FROM public.professores p WHERE p.id=p_professor_id AND p.escola_id=p_escola_id AND p.profile_id=auth.uid()) THEN',
 'IF NOT public.klasse_identity_legacy_role_allowed(p_escola_id,''teacher'') OR NOT EXISTS (SELECT 1 FROM public.professores p WHERE p.id=p_professor_id AND p.escola_id=p_escola_id AND p.profile_id=auth.uid()) THEN'),
 ('public.lancar_notas_batch(uuid,uuid,uuid,uuid,integer,text,jsonb,boolean)','86e5a85534eab4f854f9181efe1ef84d',
 'IF NOT v_is_staff THEN',
 E'IF NOT v_is_staff THEN\n      IF NOT public.klasse_identity_legacy_role_allowed(p_escola_id,''teacher'') THEN\n        RAISE EXCEPTION ''TEACHING_ACCESS_BLOCKED'' USING ERRCODE=''42501'';\n      END IF;')
 ) AS v(signature,expected_hash,anchor,replacement)
 LOOP
 routine:=to_regprocedure(r.signature);
 SELECT pg_get_functiondef(p.oid),md5(btrim(p.prosrc)) INTO definition,source_hash
 FROM pg_proc p WHERE p.oid=routine;
 IF definition IS NULL OR source_hash IS DISTINCT FROM r.expected_hash
 OR length(definition)-length(replace(definition,r.anchor,''))<>length(r.anchor)
 THEN RAISE EXCEPTION 'IDENTITY_TEACHING_RPC_BASELINE_DRIFT: %',r.signature; END IF;
 definition:=replace(definition,r.anchor,r.replacement);
 IF r.signature IN ('internal.klasse_grade_teacher(uuid,uuid)','internal.klasse_grade_teacher_subjects(uuid)') THEN
  IF length(definition)-length(replace(definition,'eu.papel::text=''professor''',''))<>length('eu.papel::text=''professor''') THEN RAISE EXCEPTION 'IDENTITY_GRADE_ROLE_ANCHOR_DRIFT'; END IF;
  definition:=replace(definition,'eu.papel::text=''professor''','(eu.papel::text=''professor'' OR public.klasse_identity_teacher_role_granted(p_escola))');
 END IF;
 EXECUTE definition;
 END LOOP;
END $body$;
-- upsert_frequencias_batch already checks the exact professor role in its
-- teacher branch, via user_has_role_in_school. Do not fence its admin branch.
NOTIFY pgrst,'reload schema';
COMMIT;
