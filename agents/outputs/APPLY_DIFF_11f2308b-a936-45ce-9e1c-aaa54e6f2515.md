# Proposta não aplicada

```diff
diff --git a/supabase/ops/candidates/pedagogical_sensitive_views.sql b/supabase/ops/candidates/pedagogical_sensitive_views.sql
new file mode 100644
--- /dev/null
+++ b/supabase/ops/candidates/pedagogical_sensitive_views.sql
@@ -0,0 +1,198 @@
+-- PROPOSED ONLY. No raw-table grants. No attestation activation.
+BEGIN;
+SET LOCAL lock_timeout='5s';
+SET LOCAL statement_timeout='30s';
+SET LOCAL search_path=public,extensions,pg_catalog;
+DO $preflight$
+BEGIN
+ IF to_regprocedure('klasse_private.pedagogical_domain_restricted(uuid)') IS NULL
+ OR to_regprocedure('klasse_private.pedagogical_sensitive_view_allowed(uuid)') IS NOT NULL
+ OR NOT EXISTS(SELECT 1 FROM pg_class WHERE oid='public.aggregates_financeiro'::regclass AND relrowsecurity)
+ OR EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='aggregates_financeiro' AND policyname='pedagogical_aggregate_finance_read_fence')
+ OR (SELECT md5(pg_get_viewdef(oid,false)) FROM pg_class WHERE oid=to_regclass('public.vw_alunos_active')) IS DISTINCT FROM '09918bd1148d03dfca18b8f362e39b70'
+ OR (SELECT md5(pg_get_viewdef(oid,false)) FROM pg_class WHERE oid=to_regclass('public.vw_balcao_secretaria')) IS DISTINCT FROM 'b2742f2c80141e0e7f74aebc78e5d615'
+ OR (SELECT md5(pg_get_viewdef(oid,false)) FROM pg_class WHERE oid=to_regclass('public.vw_boletim_por_matricula')) IS DISTINCT FROM 'b29cf3722441753a47a2d3c5b6b48b2d'
+ OR (SELECT md5(pg_get_viewdef(oid,false)) FROM pg_class WHERE oid=to_regclass('public.vw_financeiro_radar_resumo')) IS DISTINCT FROM 'bdccadb46e016e56ac93b053650666d8'
+ OR (SELECT md5(pg_get_viewdef(oid,false)) FROM pg_class WHERE oid=to_regclass('public.vw_matriculas_validas')) IS DISTINCT FROM '6bddbd77155bf3a7dd6738886e935dd4'
+ THEN RAISE EXCEPTION 'PEDAGOGICAL_SENSITIVE_VIEW_BASELINE_CHANGED'; END IF;
+ IF EXISTS(SELECT 1 FROM pg_depend d JOIN pg_rewrite w ON w.oid=d.objid AND d.classid='pg_rewrite'::regclass
+ JOIN pg_class c ON c.oid=w.ev_class WHERE d.refobjid='internal.mv_financeiro_radar_resumo'::regclass
+ AND c.oid NOT IN (d.refobjid,'public.vw_financeiro_radar_resumo'::regclass))
+ THEN RAISE EXCEPTION 'FINANCE_RADAR_HAS_NEW_CONSUMERS'; END IF;
+END $preflight$;
+
+-- View predicates only; no row payload, no client-visible new API.
+CREATE FUNCTION klasse_private.pedagogical_sensitive_view_allowed(p_school uuid)
+RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $guard$
+ SELECT NOT klasse_private.pedagogical_domain_restricted(p_school)
+$guard$;
+REVOKE ALL ON FUNCTION klasse_private.pedagogical_sensitive_view_allowed(uuid) FROM PUBLIC,anon,authenticated,service_role;
+-- Views already have these consumers. Preserve their view ACL; predicate
+-- receives no private value beyond the existing row's school identifier.
+GRANT EXECUTE ON FUNCTION klasse_private.pedagogical_sensitive_view_allowed(uuid) TO anon,authenticated,service_role;
+
+CREATE FUNCTION klasse_private.pedagogical_grade_view_allowed(p_school uuid,p_matricula uuid,p_aluno uuid,p_turma uuid,p_ano integer)
+RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $guard$
+DECLARE a jsonb;
+BEGIN
+ IF NOT klasse_private.pedagogical_domain_restricted(p_school) THEN RETURN true; END IF;
+ a:=klasse_private.institutional_membership_authority(p_school);
+ IF p_school IS DISTINCT FROM public.current_tenant_escola_id()
+ OR a->>'user_id' IS DISTINCT FROM auth.uid()::text
+ OR a->>'school_id' IS DISTINCT FROM p_school::text
+ OR a->>'membership_role' IS DISTINCT FROM 'diretor_pedagogico'
+ OR NOT coalesce(a->'capabilities' ? 'grades.read',false) THEN RETURN false; END IF;
+ RETURN coalesce(cc_security.allowed_aluno(p_school,p_aluno) AND cc_security.allowed_turma(p_school,p_turma,p_ano)
+ AND EXISTS(SELECT 1 FROM public.matriculas m JOIN public.turmas t ON t.id=m.turma_id AND t.escola_id=m.escola_id
+   JOIN public.anos_letivos y ON y.id=m.session_id AND y.escola_id=m.escola_id
+   WHERE m.escola_id=p_school AND m.id=p_matricula AND m.aluno_id=p_aluno AND m.turma_id=p_turma
+   AND m.ano_letivo=p_ano AND y.ano=p_ano AND t.ano_letivo=p_ano AND t.ano_letivo_id=y.id AND t.session_id=y.id),false);
+END $guard$;
+REVOKE ALL ON FUNCTION klasse_private.pedagogical_grade_view_allowed(uuid,uuid,uuid,uuid,integer) FROM PUBLIC,anon,authenticated,service_role;
+GRANT EXECUTE ON FUNCTION klasse_private.pedagogical_grade_view_allowed(uuid,uuid,uuid,uuid,integer) TO authenticated,service_role;
+
+-- Only the existing finance recipient reader needs this MV. Use the canonical
+-- role guard plus live authority. Do not permit direct scans across tenants.
+CREATE FUNCTION klasse_private.finance_radar_view_allowed(p_school uuid)
+RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $guard$
+DECLARE a jsonb;
+BEGIN
+ IF auth.uid() IS NULL OR p_school IS DISTINCT FROM public.current_tenant_escola_id()
+ OR klasse_private.pedagogical_domain_restricted(p_school) THEN RETURN false; END IF;
+ a:=klasse_private.institutional_membership_authority(p_school);
+ RETURN coalesce(a->>'user_id'=auth.uid()::text AND a->>'school_id'=p_school::text
+ AND a->>'membership_role' IN ('admin','admin_escola','staff_admin','diretor','secretaria','admin_secretaria','admin_secretario','financeiro','admin_financeiro','secretaria_financeiro'),false);
+END $guard$;
+REVOKE ALL ON FUNCTION klasse_private.finance_radar_view_allowed(uuid) FROM PUBLIC,anon,authenticated,service_role;
+GRANT EXECUTE ON FUNCTION klasse_private.finance_radar_view_allowed(uuid) TO authenticated,service_role;
+
+CREATE OR REPLACE VIEW public.vw_alunos_active WITH (security_invoker=true) AS  SELECT id,
+    created_at,
+    nome,
+    responsavel,
+    telefone_responsavel,
+    status,
+    profile_id,
+    deleted_at,
+    deleted_by,
+    deletion_reason,
+    escola_id,
+    updated_at,
+    import_id,
+    telefone,
+    bi_numero,
+    data_nascimento,
+    email,
+    sexo,
+    responsavel_nome,
+    responsavel_contato,
+    tsv,
+    naturalidade,
+    numero_processo,
+    nif,
+    encarregado_nome,
+    encarregado_telefone,
+    encarregado_email,
+    nome_completo,
+    search_text
+   FROM alunos
+  WHERE ((deleted_at IS NULL) AND (status = 'ativo'::text)) AND klasse_private.pedagogical_sensitive_view_allowed(alunos.escola_id);
+
+CREATE OR REPLACE VIEW public.vw_balcao_secretaria WITH (security_invoker=true) AS  SELECT a.id AS aluno_id,
+    a.nome AS aluno_nome,
+    a.encarregado_telefone,
+    m.turma_id,
+    t.nome AS turma_nome,
+    COALESCE(af.total_pendente, (0)::numeric) AS total_pendente,
+    (COALESCE(af.total_inadimplente, (0)::numeric) > (0)::numeric) AS esta_inadimplente,
+    COALESCE(af.sync_status, 'synced'::text) AS sync_status,
+    a.escola_id
+   FROM (((alunos a
+     JOIN matriculas m ON (((m.aluno_id = a.id) AND (m.status = ANY (ARRAY['ativa'::text, 'ativo'::text])))))
+     JOIN turmas t ON ((t.id = m.turma_id)))
+     LEFT JOIN aggregates_financeiro af ON (((af.aluno_id = a.id) AND (af.data_referencia = (date_trunc('month'::text, now()))::date) AND (af.escola_id = a.escola_id))))
+  WHERE ((a.status = 'ativo'::text) AND (a.deleted_at IS NULL)) AND klasse_private.pedagogical_sensitive_view_allowed(a.escola_id);
+
+CREATE OR REPLACE VIEW public.vw_boletim_por_matricula WITH (security_invoker=false, security_barrier=true) AS  SELECT escola_id,
+    matricula_id,
+    aluno_id,
+    turma_id,
+    ano_letivo,
+    disciplina_id,
+    disciplina_nome,
+    disciplina_sigla,
+    trimestre,
+    conta_para_media_med,
+    notas_por_tipo,
+    nota_final,
+    status,
+    needs_config,
+    total_avaliacoes,
+    total_notas,
+    missing_count,
+    has_missing
+   FROM internal.mv_boletim_por_matricula b
+  WHERE ((escola_id = ( SELECT current_tenant_escola_id() AS current_tenant_escola_id)) AND (( SELECT internal.klasse_grade_staff(current_tenant_escola_id()) AS klasse_grade_staff) OR ((((matricula_id, trimestre) IN ( SELECT t.matricula_id,
+            t.trimestre
+           FROM internal.klasse_grade_published_terms(current_tenant_escola_id()) t(matricula_id, trimestre))) OR ((turma_id, disciplina_id) IN ( SELECT t.turma_id,
+            t.disciplina_id
+           FROM internal.klasse_grade_teacher_subjects(current_tenant_escola_id()) t(turma_id, disciplina_id)))) AND (EXISTS ( SELECT 1
+           FROM matriculas m
+          WHERE ((m.id = b.matricula_id) AND (m.escola_id = b.escola_id) AND (m.turma_id = b.turma_id) AND (m.aluno_id = b.aluno_id))))))) AND klasse_private.pedagogical_grade_view_allowed(b.escola_id,b.matricula_id,b.aluno_id,b.turma_id,b.ano_letivo);
+
+CREATE OR REPLACE VIEW public.vw_financeiro_radar_resumo WITH (security_invoker=false, security_barrier=true) AS  SELECT escola_id,
+    aluno_id,
+    aluno_nome,
+    turma_nome,
+    meses_atraso,
+    valor_total_atraso,
+    responsavel_nome,
+    telefone_responsavel
+   FROM internal.mv_financeiro_radar_resumo m
+ WHERE klasse_private.finance_radar_view_allowed(m.escola_id);
+
+CREATE OR REPLACE VIEW public.vw_matriculas_validas WITH (security_invoker=true) AS  SELECT m.id,
+    m.escola_id,
+    m.aluno_id,
+    a.nome AS aluno_nome,
+    a.nome_completo,
+    a.bi_numero,
+    a.numero_processo,
+    m.numero_matricula,
+    m.numero_chamada,
+    m.status,
+    m.ano_letivo,
+    m.session_id AS ano_letivo_id,
+    m.session_id,
+    m.data_matricula,
+    m.created_at,
+    m.turma_id,
+    t.nome AS turma_nome,
+    t.sala,
+    t.turno,
+    t.classe_id,
+    cl.nome AS classe_nome,
+    t.curso_id,
+    c.nome AS curso_nome,
+    c.tipo AS curso_tipo
+   FROM ((((matriculas m
+     JOIN alunos a ON ((a.id = m.aluno_id)))
+     LEFT JOIN turmas t ON (((t.id = m.turma_id) AND (t.escola_id = m.escola_id))))
+     LEFT JOIN classes cl ON (((cl.id = t.classe_id) AND (cl.escola_id = m.escola_id))))
+     LEFT JOIN cursos c ON (((c.id = t.curso_id) AND (c.escola_id = m.escola_id)))) WHERE klasse_private.pedagogical_sensitive_view_allowed(m.escola_id);
+-- Radar is now read through the checked view only. Preserve trusted worker access.
+REVOKE SELECT ON internal.mv_financeiro_radar_resumo FROM PUBLIC,anon,authenticated;
+DO $columns$
+DECLARE col text;
+BEGIN
+ SELECT string_agg(quote_ident(attname),',') INTO col FROM pg_attribute
+ WHERE attrelid='internal.mv_financeiro_radar_resumo'::regclass AND attnum>0 AND NOT attisdropped;
+ EXECUTE 'REVOKE SELECT ('||col||') ON internal.mv_financeiro_radar_resumo FROM PUBLIC,anon,authenticated';
+ IF has_any_column_privilege('authenticated','internal.mv_financeiro_radar_resumo','SELECT')
+ OR has_any_column_privilege('anon','internal.mv_financeiro_radar_resumo','SELECT')
+ THEN RAISE EXCEPTION 'FINANCE_RADAR_DIRECT_READ_REMAINS'; END IF;
+END $columns$;
+CREATE POLICY pedagogical_aggregate_finance_read_fence ON public.aggregates_financeiro AS RESTRICTIVE FOR SELECT TO authenticated
+ USING (NOT klasse_private.pedagogical_domain_restricted(escola_id));
+NOTIFY pgrst,'reload schema';
+COMMIT;
```

# Approval — PR #662

run_id: 11f2308b-a936-45ce-9e1c-aaa54e6f2515
SHA256: 4e0111ff3fff7e39fc5a948538258f19ea566113578feaf000b283f9bf8e0c08
Scope: explicit user approval for homologation only; no activation or production.

```diff
diff --git a/supabase/ops/candidates/pedagogical_sensitive_views.sql b/supabase/ops/candidates/pedagogical_sensitive_views.sql
new file mode 100644
--- /dev/null
+++ b/supabase/ops/candidates/pedagogical_sensitive_views.sql
@@ -0,0 +1,198 @@
+-- PROPOSED ONLY. No raw-table grants. No attestation activation.
+BEGIN;
+SET LOCAL lock_timeout='5s';
+SET LOCAL statement_timeout='30s';
+SET LOCAL search_path=public,extensions,pg_catalog;
+DO $preflight$
+BEGIN
+ IF to_regprocedure('klasse_private.pedagogical_domain_restricted(uuid)') IS NULL
+ OR to_regprocedure('klasse_private.pedagogical_sensitive_view_allowed(uuid)') IS NOT NULL
+ OR NOT EXISTS(SELECT 1 FROM pg_class WHERE oid='public.aggregates_financeiro'::regclass AND relrowsecurity)
+ OR EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='aggregates_financeiro' AND policyname='pedagogical_aggregate_finance_read_fence')
+ OR (SELECT md5(pg_get_viewdef(oid,false)) FROM pg_class WHERE oid=to_regclass('public.vw_alunos_active')) IS DISTINCT FROM '09918bd1148d03dfca18b8f362e39b70'
+ OR (SELECT md5(pg_get_viewdef(oid,false)) FROM pg_class WHERE oid=to_regclass('public.vw_balcao_secretaria')) IS DISTINCT FROM 'b2742f2c80141e0e7f74aebc78e5d615'
+ OR (SELECT md5(pg_get_viewdef(oid,false)) FROM pg_class WHERE oid=to_regclass('public.vw_boletim_por_matricula')) IS DISTINCT FROM 'b29cf3722441753a47a2d3c5b6b48b2d'
+ OR (SELECT md5(pg_get_viewdef(oid,false)) FROM pg_class WHERE oid=to_regclass('public.vw_financeiro_radar_resumo')) IS DISTINCT FROM 'bdccadb46e016e56ac93b053650666d8'
+ OR (SELECT md5(pg_get_viewdef(oid,false)) FROM pg_class WHERE oid=to_regclass('public.vw_matriculas_validas')) IS DISTINCT FROM '6bddbd77155bf3a7dd6738886e935dd4'
+ THEN RAISE EXCEPTION 'PEDAGOGICAL_SENSITIVE_VIEW_BASELINE_CHANGED'; END IF;
+ IF EXISTS(SELECT 1 FROM pg_depend d JOIN pg_rewrite w ON w.oid=d.objid AND d.classid='pg_rewrite'::regclass
+ JOIN pg_class c ON c.oid=w.ev_class WHERE d.refobjid='internal.mv_financeiro_radar_resumo'::regclass
+ AND c.oid NOT IN (d.refobjid,'public.vw_financeiro_radar_resumo'::regclass))
+ THEN RAISE EXCEPTION 'FINANCE_RADAR_HAS_NEW_CONSUMERS'; END IF;
+END $preflight$;
+
+-- View predicates only; no row payload, no client-visible new API.
+CREATE FUNCTION klasse_private.pedagogical_sensitive_view_allowed(p_school uuid)
+RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $guard$
+ SELECT NOT klasse_private.pedagogical_domain_restricted(p_school)
+$guard$;
+REVOKE ALL ON FUNCTION klasse_private.pedagogical_sensitive_view_allowed(uuid) FROM PUBLIC,anon,authenticated,service_role;
+-- Views already have these consumers. Preserve their view ACL; predicate
+-- receives no private value beyond the existing row's school identifier.
+GRANT EXECUTE ON FUNCTION klasse_private.pedagogical_sensitive_view_allowed(uuid) TO anon,authenticated,service_role;
+
+CREATE FUNCTION klasse_private.pedagogical_grade_view_allowed(p_school uuid,p_matricula uuid,p_aluno uuid,p_turma uuid,p_ano integer)
+RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $guard$
+DECLARE a jsonb;
+BEGIN
+ IF NOT klasse_private.pedagogical_domain_restricted(p_school) THEN RETURN true; END IF;
+ a:=klasse_private.institutional_membership_authority(p_school);
+ IF p_school IS DISTINCT FROM public.current_tenant_escola_id()
+ OR a->>'user_id' IS DISTINCT FROM auth.uid()::text
+ OR a->>'school_id' IS DISTINCT FROM p_school::text
+ OR a->>'membership_role' IS DISTINCT FROM 'diretor_pedagogico'
+ OR NOT coalesce(a->'capabilities' ? 'grades.read',false) THEN RETURN false; END IF;
+ RETURN coalesce(cc_security.allowed_aluno(p_school,p_aluno) AND cc_security.allowed_turma(p_school,p_turma,p_ano)
+ AND EXISTS(SELECT 1 FROM public.matriculas m JOIN public.turmas t ON t.id=m.turma_id AND t.escola_id=m.escola_id
+   JOIN public.anos_letivos y ON y.id=m.session_id AND y.escola_id=m.escola_id
+   WHERE m.escola_id=p_school AND m.id=p_matricula AND m.aluno_id=p_aluno AND m.turma_id=p_turma
+   AND m.ano_letivo=p_ano AND y.ano=p_ano AND t.ano_letivo=p_ano AND t.ano_letivo_id=y.id AND t.session_id=y.id),false);
+END $guard$;
+REVOKE ALL ON FUNCTION klasse_private.pedagogical_grade_view_allowed(uuid,uuid,uuid,uuid,integer) FROM PUBLIC,anon,authenticated,service_role;
+GRANT EXECUTE ON FUNCTION klasse_private.pedagogical_grade_view_allowed(uuid,uuid,uuid,uuid,integer) TO authenticated,service_role;
+
+-- Only the existing finance recipient reader needs this MV. Use the canonical
+-- role guard plus live authority. Do not permit direct scans across tenants.
+CREATE FUNCTION klasse_private.finance_radar_view_allowed(p_school uuid)
+RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $guard$
+DECLARE a jsonb;
+BEGIN
+ IF auth.uid() IS NULL OR p_school IS DISTINCT FROM public.current_tenant_escola_id()
+ OR klasse_private.pedagogical_domain_restricted(p_school) THEN RETURN false; END IF;
+ a:=klasse_private.institutional_membership_authority(p_school);
+ RETURN coalesce(a->>'user_id'=auth.uid()::text AND a->>'school_id'=p_school::text
+ AND a->>'membership_role' IN ('admin','admin_escola','staff_admin','diretor','secretaria','admin_secretaria','admin_secretario','financeiro','admin_financeiro','secretaria_financeiro'),false);
+END $guard$;
+REVOKE ALL ON FUNCTION klasse_private.finance_radar_view_allowed(uuid) FROM PUBLIC,anon,authenticated,service_role;
+GRANT EXECUTE ON FUNCTION klasse_private.finance_radar_view_allowed(uuid) TO authenticated,service_role;
+
+CREATE OR REPLACE VIEW public.vw_alunos_active WITH (security_invoker=true) AS  SELECT id,
+    created_at,
+    nome,
+    responsavel,
+    telefone_responsavel,
+    status,
+    profile_id,
+    deleted_at,
+    deleted_by,
+    deletion_reason,
+    escola_id,
+    updated_at,
+    import_id,
+    telefone,
+    bi_numero,
+    data_nascimento,
+    email,
+    sexo,
+    responsavel_nome,
+    responsavel_contato,
+    tsv,
+    naturalidade,
+    numero_processo,
+    nif,
+    encarregado_nome,
+    encarregado_telefone,
+    encarregado_email,
+    nome_completo,
+    search_text
+   FROM alunos
+  WHERE ((deleted_at IS NULL) AND (status = 'ativo'::text)) AND klasse_private.pedagogical_sensitive_view_allowed(alunos.escola_id);
+
+CREATE OR REPLACE VIEW public.vw_balcao_secretaria WITH (security_invoker=true) AS  SELECT a.id AS aluno_id,
+    a.nome AS aluno_nome,
+    a.encarregado_telefone,
+    m.turma_id,
+    t.nome AS turma_nome,
+    COALESCE(af.total_pendente, (0)::numeric) AS total_pendente,
+    (COALESCE(af.total_inadimplente, (0)::numeric) > (0)::numeric) AS esta_inadimplente,
+    COALESCE(af.sync_status, 'synced'::text) AS sync_status,
+    a.escola_id
+   FROM (((alunos a
+     JOIN matriculas m ON (((m.aluno_id = a.id) AND (m.status = ANY (ARRAY['ativa'::text, 'ativo'::text])))))
+     JOIN turmas t ON ((t.id = m.turma_id)))
+     LEFT JOIN aggregates_financeiro af ON (((af.aluno_id = a.id) AND (af.data_referencia = (date_trunc('month'::text, now()))::date) AND (af.escola_id = a.escola_id))))
+  WHERE ((a.status = 'ativo'::text) AND (a.deleted_at IS NULL)) AND klasse_private.pedagogical_sensitive_view_allowed(a.escola_id);
+
+CREATE OR REPLACE VIEW public.vw_boletim_por_matricula WITH (security_invoker=false, security_barrier=true) AS  SELECT escola_id,
+    matricula_id,
+    aluno_id,
+    turma_id,
+    ano_letivo,
+    disciplina_id,
+    disciplina_nome,
+    disciplina_sigla,
+    trimestre,
+    conta_para_media_med,
+    notas_por_tipo,
+    nota_final,
+    status,
+    needs_config,
+    total_avaliacoes,
+    total_notas,
+    missing_count,
+    has_missing
+   FROM internal.mv_boletim_por_matricula b
+  WHERE ((escola_id = ( SELECT current_tenant_escola_id() AS current_tenant_escola_id)) AND (( SELECT internal.klasse_grade_staff(current_tenant_escola_id()) AS klasse_grade_staff) OR ((((matricula_id, trimestre) IN ( SELECT t.matricula_id,
+            t.trimestre
+           FROM internal.klasse_grade_published_terms(current_tenant_escola_id()) t(matricula_id, trimestre))) OR ((turma_id, disciplina_id) IN ( SELECT t.turma_id,
+            t.disciplina_id
+           FROM internal.klasse_grade_teacher_subjects(current_tenant_escola_id()) t(turma_id, disciplina_id)))) AND (EXISTS ( SELECT 1
+           FROM matriculas m
+          WHERE ((m.id = b.matricula_id) AND (m.escola_id = b.escola_id) AND (m.turma_id = b.turma_id) AND (m.aluno_id = b.aluno_id))))))) AND klasse_private.pedagogical_grade_view_allowed(b.escola_id,b.matricula_id,b.aluno_id,b.turma_id,b.ano_letivo);
+
+CREATE OR REPLACE VIEW public.vw_financeiro_radar_resumo WITH (security_invoker=false, security_barrier=true) AS  SELECT escola_id,
+    aluno_id,
+    aluno_nome,
+    turma_nome,
+    meses_atraso,
+    valor_total_atraso,
+    responsavel_nome,
+    telefone_responsavel
+   FROM internal.mv_financeiro_radar_resumo m
+ WHERE klasse_private.finance_radar_view_allowed(m.escola_id);
+
+CREATE OR REPLACE VIEW public.vw_matriculas_validas WITH (security_invoker=true) AS  SELECT m.id,
+    m.escola_id,
+    m.aluno_id,
+    a.nome AS aluno_nome,
+    a.nome_completo,
+    a.bi_numero,
+    a.numero_processo,
+    m.numero_matricula,
+    m.numero_chamada,
+    m.status,
+    m.ano_letivo,
+    m.session_id AS ano_letivo_id,
+    m.session_id,
+    m.data_matricula,
+    m.created_at,
+    m.turma_id,
+    t.nome AS turma_nome,
+    t.sala,
+    t.turno,
+    t.classe_id,
+    cl.nome AS classe_nome,
+    t.curso_id,
+    c.nome AS curso_nome,
+    c.tipo AS curso_tipo
+   FROM ((((matriculas m
+     JOIN alunos a ON ((a.id = m.aluno_id)))
+     LEFT JOIN turmas t ON (((t.id = m.turma_id) AND (t.escola_id = m.escola_id))))
+     LEFT JOIN classes cl ON (((cl.id = t.classe_id) AND (cl.escola_id = m.escola_id))))
+     LEFT JOIN cursos c ON (((c.id = t.curso_id) AND (c.escola_id = m.escola_id)))) WHERE klasse_private.pedagogical_sensitive_view_allowed(m.escola_id);
+-- Radar is now read through the checked view only. Preserve trusted worker access.
+REVOKE SELECT ON internal.mv_financeiro_radar_resumo FROM PUBLIC,anon,authenticated;
+DO $columns$
+DECLARE col text;
+BEGIN
+ SELECT string_agg(quote_ident(attname),',') INTO col FROM pg_attribute
+ WHERE attrelid='internal.mv_financeiro_radar_resumo'::regclass AND attnum>0 AND NOT attisdropped;
+ EXECUTE 'REVOKE SELECT ('||col||') ON internal.mv_financeiro_radar_resumo FROM PUBLIC,anon,authenticated';
+ IF has_any_column_privilege('authenticated','internal.mv_financeiro_radar_resumo','SELECT')
+ OR has_any_column_privilege('anon','internal.mv_financeiro_radar_resumo','SELECT')
+ THEN RAISE EXCEPTION 'FINANCE_RADAR_DIRECT_READ_REMAINS'; END IF;
+END $columns$;
+CREATE POLICY pedagogical_aggregate_finance_read_fence ON public.aggregates_financeiro AS RESTRICTIVE FOR SELECT TO authenticated
+ USING (NOT klasse_private.pedagogical_domain_restricted(escola_id));
+NOTIFY pgrst,'reload schema';
+COMMIT;
```
