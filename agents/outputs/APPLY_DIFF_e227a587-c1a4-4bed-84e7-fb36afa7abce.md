# Proposta não aplicada

```diff
diff --git a/supabase/ops/candidates/pedagogical_private_read_contracts.sql b/supabase/ops/candidates/pedagogical_private_read_contracts.sql
new file mode 100644
--- /dev/null
+++ b/supabase/ops/candidates/pedagogical_private_read_contracts.sql
@@ -0,0 +1,196 @@
+-- Proposed incremental contract, NOT installed; no rollout or raw RLS changes.
+BEGIN;
+SET LOCAL lock_timeout = '5s';
+SET LOCAL statement_timeout = '30s';
+DO $preflight$
+BEGIN
+  IF to_regprocedure('klasse_private.institutional_membership_authority(uuid)') IS NULL
+     OR to_regprocedure('cc_security.allowed_turma(uuid,uuid,integer)') IS NULL
+     OR to_regprocedure('cc_security.allowed_aluno(uuid,uuid)') IS NULL
+     OR to_regprocedure('public.normalize_search_text(text[])') IS NULL
+     OR to_regprocedure('public.klasse_pedagogical_backend_contract_v1(uuid)') IS NOT NULL
+     OR to_regprocedure('public.klasse_pedagogical_students_page_v1(uuid,uuid,jsonb)') IS NOT NULL
+     OR to_regprocedure('public.klasse_pedagogical_teachers_page_v1(uuid,text,integer,integer)') IS NOT NULL
+  THEN RAISE EXCEPTION 'PEDAGOGICAL_READ_CONTRACT_BASELINE_CHANGED'; END IF;
+END $preflight$;
+
+-- Each reader independently resolves live actor, membership and capability.
+-- Private helper, not a second authority; no execution grant to clients.
+CREATE FUNCTION klasse_private.assert_pedagogical_private_reader(p_school uuid,p_cap text)
+RETURNS void LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path='' AS $guard$
+DECLARE a jsonb;
+BEGIN
+ IF auth.uid() IS NULL OR p_school IS NULL
+    OR p_school IS DISTINCT FROM public.current_tenant_escola_id()
+    OR p_cap NOT IN ('students.read','teachers.read')
+ THEN RAISE EXCEPTION 'PEDAGOGICAL_READ_FORBIDDEN' USING ERRCODE='42501'; END IF;
+ a := klasse_private.institutional_membership_authority(p_school);
+ IF a->>'user_id' IS DISTINCT FROM auth.uid()::text
+    OR a->>'school_id' IS DISTINCT FROM p_school::text
+    OR a->>'membership_role' IS DISTINCT FROM 'diretor_pedagogico'
+    OR NOT coalesce(a->'capabilities' ? p_cap,false)
+ THEN RAISE EXCEPTION 'PEDAGOGICAL_READ_FORBIDDEN' USING ERRCODE='42501'; END IF;
+END $guard$;
+REVOKE ALL ON FUNCTION klasse_private.assert_pedagogical_private_reader(uuid,text) FROM PUBLIC,anon,authenticated,service_role;
+
+-- Contract discovery is metadata, not a permission grant.
+-- Privacy is deliberately FALSE until all raw-table/view/definer paths and
+-- existing DP consumers have been reconciled and tested with signed JWTs.
+CREATE FUNCTION public.klasse_pedagogical_backend_contract_v1(p_school uuid)
+RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $contract$
+DECLARE v_actor uuid:=auth.uid(); v_worker boolean:=false; v_year boolean; a jsonb;
+BEGIN
+ v_worker := current_setting('role',true)='service_role' AND auth.role()='service_role' AND v_actor IS NULL;
+ IF p_school IS NULL OR NOT EXISTS(SELECT 1 FROM public.escolas e WHERE e.id=p_school AND e.tenant_type='k12')
+ THEN RAISE EXCEPTION 'PEDAGOGICAL_CONTRACT_FORBIDDEN' USING ERRCODE='42501'; END IF;
+ IF NOT coalesce(v_worker,false) THEN
+  IF v_actor IS NULL OR public.klasse_auth_session_live() IS DISTINCT FROM true
+  THEN RAISE EXCEPTION 'PEDAGOGICAL_CONTRACT_FORBIDDEN' USING ERRCODE='42501'; END IF;
+  a:=klasse_private.institutional_membership_authority(p_school);
+  IF (a->>'user_id' IS DISTINCT FROM v_actor::text OR a->>'school_id' IS DISTINCT FROM p_school::text)
+     AND NOT coalesce(public.check_super_admin_role(),false)
+  THEN RAISE EXCEPTION 'PEDAGOGICAL_CONTRACT_FORBIDDEN' USING ERRCODE='42501'; END IF;
+ END IF;
+ SELECT EXISTS(SELECT 1 FROM pg_catalog.pg_attribute pa
+   WHERE pa.attrelid='public.pautas_lote_jobs'::regclass
+     AND pa.attname='ano_letivo_id' AND pa.atttypid='uuid'::regtype AND NOT pa.attisdropped) INTO v_year;
+ RETURN jsonb_build_object('version',1,'school_id',p_school,'actor_id',v_actor,
+   'worker',coalesce(v_worker,false),'privacy',false,'students',false,'teachers',false,
+   'document_jobs_year',v_year);
+END $contract$;
+REVOKE ALL ON FUNCTION public.klasse_pedagogical_backend_contract_v1(uuid) FROM PUBLIC,anon,authenticated,service_role;
+GRANT EXECUTE ON FUNCTION public.klasse_pedagogical_backend_contract_v1(uuid) TO authenticated,service_role;
+
+-- Read projection only. Client execution remains revoked in this candidate.
+-- Future activation must prove the complete privacy boundary, not just this RPC.
+CREATE FUNCTION public.klasse_pedagogical_students_page_v1(p_school uuid,p_year uuid,p_filters jsonb)
+RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $students$
+DECLARE
+ v_limit integer; v_offset integer; v_year uuid; v_ano integer; v_requested_year integer;
+ v_q text; v_status text; v_enrolment_status text; v_turno text; v_order text;
+ v_turma uuid; v_classe uuid; v_cursor timestamptz; v_cursor_id uuid;
+ v_items jsonb; v_more boolean; v_next jsonb;
+BEGIN
+ PERFORM klasse_private.assert_pedagogical_private_reader(p_school,'students.read');
+ IF jsonb_typeof(p_filters) IS DISTINCT FROM 'object' OR EXISTS (
+   SELECT 1 FROM jsonb_object_keys(p_filters) k WHERE k NOT IN
+   ('q','status','ano','turmaId','classeId','turno','limit','page','offset','cursorCreatedAt','cursorId','statusMatricula','orderBy','includeResumo'))
+ THEN RAISE EXCEPTION 'PEDAGOGICAL_FILTER_INVALID' USING ERRCODE='22023'; END IF;
+ IF EXISTS(SELECT 1 FROM jsonb_each(p_filters) f WHERE
+   CASE WHEN f.key IN ('limit','offset','page','ano') THEN jsonb_typeof(f.value)<>'number'
+        WHEN f.key='includeResumo' THEN jsonb_typeof(f.value)<>'boolean'
+        ELSE jsonb_typeof(f.value)<>'string' END)
+ THEN RAISE EXCEPTION 'PEDAGOGICAL_FILTER_INVALID' USING ERRCODE='22023'; END IF;
+ v_limit:=coalesce((p_filters->>'limit')::integer,20);
+ v_offset:=coalesce((p_filters->>'offset')::integer,0);
+ v_requested_year:=(p_filters->>'ano')::integer;
+ v_q:=public.normalize_search_text(coalesce(p_filters->>'q',''));
+ v_status:=lower(coalesce(p_filters->>'status','ativo'));
+ v_status:=CASE v_status WHEN 'active' THEN 'ativo' WHEN 'archived' THEN 'arquivado' ELSE v_status END;
+ v_enrolment_status:=nullif(p_filters->>'statusMatricula','');
+ v_turma:=(p_filters->>'turmaId')::uuid; v_classe:=(p_filters->>'classeId')::uuid;
+ v_turno:=p_filters->>'turno'; v_order:=p_filters->>'orderBy';
+ v_cursor_id:=(p_filters->>'cursorId')::uuid;
+ IF p_filters ? 'cursorCreatedAt' AND
+    (p_filters->>'cursorCreatedAt') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\.[0-9]{1,6})?(Z|[+-][0-9]{2}:[0-9]{2})$'
+ THEN RAISE EXCEPTION 'PEDAGOGICAL_CURSOR_INVALID' USING ERRCODE='22023'; END IF;
+ v_cursor:=(p_filters->>'cursorCreatedAt')::timestamptz;
+ IF v_limit NOT BETWEEN 1 AND 50 OR v_offset NOT BETWEEN 0 AND 10000
+    OR length(coalesce(p_filters->>'q',''))>120
+    OR (v_turno IS NOT NULL AND v_turno NOT IN ('manha','tarde','noite'))
+    OR (v_order IS NOT NULL AND v_order<>'nome_asc')
+    OR ((v_cursor IS NULL)<>(v_cursor_id IS NULL))
+    OR (v_cursor IS NOT NULL AND (v_order IS NOT NULL OR v_offset<>0))
+ THEN RAISE EXCEPTION 'PEDAGOGICAL_FILTER_INVALID' USING ERRCODE='22023'; END IF;
+ SELECT y.id,y.ano INTO v_year,v_ano FROM public.anos_letivos y
+ WHERE y.escola_id=p_school AND (p_year IS NULL OR y.id=p_year)
+   AND (v_requested_year IS NULL OR y.ano=v_requested_year)
+   AND (p_year IS NOT NULL OR v_requested_year IS NOT NULL OR y.ativo)
+ ORDER BY y.ano DESC,y.id LIMIT 1;
+ IF v_year IS NULL THEN
+  RETURN jsonb_build_object('items','[]'::jsonb,'page',jsonb_build_object('limit',v_limit,'offset',v_offset,'hasMore',false,'nextOffset',NULL,'nextCursor',NULL));
+ END IF;
+ WITH page_rows AS (
+  SELECT a.id,a.nome,a.numero_processo,a.status,a.created_at,
+   m.status AS status_matricula,m.turma_id,m.turma_nome,m.turma_codigo,m.turma_ano,m.classe_id,m.turno,
+   public.normalize_search_text(a.nome) AS sort_name
+  FROM public.alunos a
+  JOIN LATERAL (
+   SELECT e.status,t.id AS turma_id,t.nome AS turma_nome,t.turma_codigo,
+    t.ano_letivo AS turma_ano,t.classe_id,t.turno
+   FROM public.matriculas e JOIN public.turmas t ON t.id=e.turma_id AND t.escola_id=e.escola_id
+   WHERE e.escola_id=p_school AND e.aluno_id=a.id AND e.session_id=v_year AND e.ano_letivo=v_ano
+     AND t.session_id=v_year AND t.ano_letivo_id=v_year AND t.ano_letivo=v_ano
+     AND (v_turma IS NULL OR t.id=v_turma) AND (v_classe IS NULL OR t.classe_id=v_classe)
+     AND (v_enrolment_status IS NULL OR e.status=v_enrolment_status)
+     AND (v_turno IS NULL OR CASE public.normalize_search_text(t.turno)
+           WHEN 'm' THEN 'manha' WHEN 't' THEN 'tarde' WHEN 'n' THEN 'noite'
+           ELSE public.normalize_search_text(t.turno) END = v_turno)
+     AND cc_security.allowed_turma(p_school,t.id,v_ano)
+   ORDER BY e.created_at DESC NULLS LAST,e.id DESC LIMIT 1
+  ) m ON true
+  WHERE a.escola_id=p_school AND a.deleted_at IS NULL AND a.status=v_status
+    AND cc_security.allowed_aluno(p_school,a.id)
+    AND (coalesce(v_q,'')='' OR strpos(public.normalize_search_text(a.nome,a.nome_completo,a.numero_processo),v_q)>0)
+    AND (v_cursor IS NULL OR (a.created_at,a.id)<(v_cursor,v_cursor_id))
+  ORDER BY CASE WHEN v_order='nome_asc' THEN public.normalize_search_text(a.nome) END ASC NULLS LAST,
+    CASE WHEN v_order='nome_asc' THEN a.id END ASC,
+    CASE WHEN v_order IS NULL THEN a.created_at END DESC,
+    a.id DESC
+  LIMIT v_limit+1 OFFSET v_offset
+ ), numbered AS (
+  SELECT r.*,row_number() OVER(ORDER BY CASE WHEN v_order='nome_asc' THEN sort_name END ASC NULLS LAST,
+    CASE WHEN v_order='nome_asc' THEN id END ASC,CASE WHEN v_order IS NULL THEN created_at END DESC,id DESC) rn
+  FROM page_rows r
+ )
+ SELECT coalesce(jsonb_agg(jsonb_build_object('id',id,'aluno_id',id,'origem','aluno','nome',nome,
+    'numero_processo',numero_processo,'status',status,'created_at',created_at,'status_matricula',status_matricula,
+    'turma_id',turma_id,'turma_nome',turma_nome,'turma_codigo',turma_codigo,'turma_ano',turma_ano,'classe_id',classe_id,'turno',turno)
+    ORDER BY rn) FILTER (WHERE rn<=v_limit),'[]'::jsonb),count(*)>v_limit,
+    (jsonb_agg(jsonb_build_object('created_at',created_at,'id',id)) FILTER (WHERE rn=v_limit))->0
+ INTO v_items,v_more,v_next FROM numbered;
+ RETURN jsonb_build_object('items',v_items,'page',jsonb_build_object('limit',v_limit,'offset',v_offset,
+  'hasMore',v_more,'nextOffset',CASE WHEN v_more THEN v_offset+v_limit END,
+  'nextCursor',CASE WHEN v_more AND v_order IS NULL THEN v_next END));
+END $students$;
+REVOKE ALL ON FUNCTION public.klasse_pedagogical_students_page_v1(uuid,uuid,jsonb) FROM PUBLIC,anon,authenticated,service_role;
+
+CREATE FUNCTION public.klasse_pedagogical_teachers_page_v1(p_school uuid,p_query text,p_page integer,p_limit integer)
+RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $teachers$
+DECLARE v_q text; v_offset bigint; v_items jsonb; v_more boolean;
+BEGIN
+ PERFORM klasse_private.assert_pedagogical_private_reader(p_school,'teachers.read');
+ IF p_page IS NULL OR p_page<1 OR p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 50 OR length(coalesce(p_query,''))>80
+ THEN RAISE EXCEPTION 'PEDAGOGICAL_FILTER_INVALID' USING ERRCODE='22023'; END IF;
+ v_offset:=(p_page::bigint-1)*p_limit;
+ IF v_offset>10000 THEN RAISE EXCEPTION 'PEDAGOGICAL_FILTER_INVALID' USING ERRCODE='22023'; END IF;
+ v_q:=public.normalize_search_text(coalesce(p_query,''));
+ WITH page_rows AS (
+  SELECT eu.id,t.profile_id AS user_id,t.id AS teacher_id,p.id AS professor_id,t.nome_completo,
+    t.habilitacoes,t.area_formacao,coalesce(t.turnos_disponiveis,ARRAY[]::text[]) AS turnos_disponiveis,
+    t.carga_horaria_maxima,t.carga_lectiva_limite_minutos,public.normalize_search_text(t.nome_completo) AS sort_name
+  FROM public.teachers t
+  JOIN public.profiles pf ON pf.user_id=t.profile_id AND pf.deleted_at IS NULL
+  JOIN LATERAL (SELECT e.id FROM public.escola_users e WHERE e.user_id=t.profile_id AND e.escola_id=p_school
+       AND e.tenant_type='k12' AND e.papel='professor' ORDER BY e.id LIMIT 1) eu ON true
+  LEFT JOIN LATERAL (SELECT pr.id FROM public.professores pr WHERE pr.profile_id=t.profile_id AND pr.escola_id=p_school ORDER BY pr.id LIMIT 1) p ON true
+  WHERE t.escola_id=p_school
+    AND (coalesce(v_q,'')='' OR strpos(public.normalize_search_text(t.nome_completo),v_q)>0)
+    AND (NOT cc_security.is_enforced(p_school) OR EXISTS (
+      SELECT 1 FROM public.turma_disciplinas td JOIN public.turmas tu ON tu.id=td.turma_id AND tu.escola_id=td.escola_id
+      JOIN public.anos_letivos y ON y.id=tu.session_id AND y.escola_id=tu.escola_id AND y.ano=tu.ano_letivo
+      WHERE td.escola_id=p_school AND td.professor_id=p.id AND tu.ano_letivo_id=y.id AND y.ativo AND y.arquivado_em IS NULL
+        AND cc_security.allowed_turma(p_school,tu.id,tu.ano_letivo)))
+  ORDER BY sort_name ASC NULLS LAST,t.id LIMIT p_limit+1 OFFSET v_offset
+ ), numbered AS (
+  SELECT r.*,row_number() OVER(ORDER BY sort_name ASC NULLS LAST,teacher_id) rn FROM page_rows r
+ )
+ SELECT coalesce(jsonb_agg(jsonb_build_object('id',id,'user_id',user_id,'teacher_id',teacher_id,'professor_id',professor_id,
+   'nome',nome_completo,'nome_completo',nome_completo,'cargo','professor','habilitacoes',habilitacoes,'area_formacao',area_formacao,
+   'turnos_disponiveis',turnos_disponiveis,'carga_horaria_maxima',carga_horaria_maxima,'carga_lectiva_limite_minutos',carga_lectiva_limite_minutos)
+   ORDER BY rn) FILTER(WHERE rn<=p_limit),'[]'::jsonb),count(*)>p_limit INTO v_items,v_more FROM numbered;
+ RETURN jsonb_build_object('items',v_items,'page',jsonb_build_object('limit',p_limit,'offset',v_offset,'hasMore',v_more));
+END $teachers$;
+REVOKE ALL ON FUNCTION public.klasse_pedagogical_teachers_page_v1(uuid,text,integer,integer) FROM PUBLIC,anon,authenticated,service_role;
+NOTIFY pgrst,'reload schema';
+COMMIT;
```

# Approval — PR #662

run_id: e227a587-c1a4-4bed-84e7-fb36afa7abce
SHA256: d01af6587b54fbe09994155194ff9030c2c7afc9f591061bb7e66cfde761f176
Scope: explicit user approval for homologation only; no activation or production.

```diff
diff --git a/supabase/ops/candidates/pedagogical_private_read_contracts.sql b/supabase/ops/candidates/pedagogical_private_read_contracts.sql
new file mode 100644
--- /dev/null
+++ b/supabase/ops/candidates/pedagogical_private_read_contracts.sql
@@ -0,0 +1,196 @@
+-- Proposed incremental contract, NOT installed; no rollout or raw RLS changes.
+BEGIN;
+SET LOCAL lock_timeout = '5s';
+SET LOCAL statement_timeout = '30s';
+DO $preflight$
+BEGIN
+  IF to_regprocedure('klasse_private.institutional_membership_authority(uuid)') IS NULL
+     OR to_regprocedure('cc_security.allowed_turma(uuid,uuid,integer)') IS NULL
+     OR to_regprocedure('cc_security.allowed_aluno(uuid,uuid)') IS NULL
+     OR to_regprocedure('public.normalize_search_text(text[])') IS NULL
+     OR to_regprocedure('public.klasse_pedagogical_backend_contract_v1(uuid)') IS NOT NULL
+     OR to_regprocedure('public.klasse_pedagogical_students_page_v1(uuid,uuid,jsonb)') IS NOT NULL
+     OR to_regprocedure('public.klasse_pedagogical_teachers_page_v1(uuid,text,integer,integer)') IS NOT NULL
+  THEN RAISE EXCEPTION 'PEDAGOGICAL_READ_CONTRACT_BASELINE_CHANGED'; END IF;
+END $preflight$;
+
+-- Each reader independently resolves live actor, membership and capability.
+-- Private helper, not a second authority; no execution grant to clients.
+CREATE FUNCTION klasse_private.assert_pedagogical_private_reader(p_school uuid,p_cap text)
+RETURNS void LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path='' AS $guard$
+DECLARE a jsonb;
+BEGIN
+ IF auth.uid() IS NULL OR p_school IS NULL
+    OR p_school IS DISTINCT FROM public.current_tenant_escola_id()
+    OR p_cap NOT IN ('students.read','teachers.read')
+ THEN RAISE EXCEPTION 'PEDAGOGICAL_READ_FORBIDDEN' USING ERRCODE='42501'; END IF;
+ a := klasse_private.institutional_membership_authority(p_school);
+ IF a->>'user_id' IS DISTINCT FROM auth.uid()::text
+    OR a->>'school_id' IS DISTINCT FROM p_school::text
+    OR a->>'membership_role' IS DISTINCT FROM 'diretor_pedagogico'
+    OR NOT coalesce(a->'capabilities' ? p_cap,false)
+ THEN RAISE EXCEPTION 'PEDAGOGICAL_READ_FORBIDDEN' USING ERRCODE='42501'; END IF;
+END $guard$;
+REVOKE ALL ON FUNCTION klasse_private.assert_pedagogical_private_reader(uuid,text) FROM PUBLIC,anon,authenticated,service_role;
+
+-- Contract discovery is metadata, not a permission grant.
+-- Privacy is deliberately FALSE until all raw-table/view/definer paths and
+-- existing DP consumers have been reconciled and tested with signed JWTs.
+CREATE FUNCTION public.klasse_pedagogical_backend_contract_v1(p_school uuid)
+RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $contract$
+DECLARE v_actor uuid:=auth.uid(); v_worker boolean:=false; v_year boolean; a jsonb;
+BEGIN
+ v_worker := current_setting('role',true)='service_role' AND auth.role()='service_role' AND v_actor IS NULL;
+ IF p_school IS NULL OR NOT EXISTS(SELECT 1 FROM public.escolas e WHERE e.id=p_school AND e.tenant_type='k12')
+ THEN RAISE EXCEPTION 'PEDAGOGICAL_CONTRACT_FORBIDDEN' USING ERRCODE='42501'; END IF;
+ IF NOT coalesce(v_worker,false) THEN
+  IF v_actor IS NULL OR public.klasse_auth_session_live() IS DISTINCT FROM true
+  THEN RAISE EXCEPTION 'PEDAGOGICAL_CONTRACT_FORBIDDEN' USING ERRCODE='42501'; END IF;
+  a:=klasse_private.institutional_membership_authority(p_school);
+  IF (a->>'user_id' IS DISTINCT FROM v_actor::text OR a->>'school_id' IS DISTINCT FROM p_school::text)
+     AND NOT coalesce(public.check_super_admin_role(),false)
+  THEN RAISE EXCEPTION 'PEDAGOGICAL_CONTRACT_FORBIDDEN' USING ERRCODE='42501'; END IF;
+ END IF;
+ SELECT EXISTS(SELECT 1 FROM pg_catalog.pg_attribute pa
+   WHERE pa.attrelid='public.pautas_lote_jobs'::regclass
+     AND pa.attname='ano_letivo_id' AND pa.atttypid='uuid'::regtype AND NOT pa.attisdropped) INTO v_year;
+ RETURN jsonb_build_object('version',1,'school_id',p_school,'actor_id',v_actor,
+   'worker',coalesce(v_worker,false),'privacy',false,'students',false,'teachers',false,
+   'document_jobs_year',v_year);
+END $contract$;
+REVOKE ALL ON FUNCTION public.klasse_pedagogical_backend_contract_v1(uuid) FROM PUBLIC,anon,authenticated,service_role;
+GRANT EXECUTE ON FUNCTION public.klasse_pedagogical_backend_contract_v1(uuid) TO authenticated,service_role;
+
+-- Read projection only. Client execution remains revoked in this candidate.
+-- Future activation must prove the complete privacy boundary, not just this RPC.
+CREATE FUNCTION public.klasse_pedagogical_students_page_v1(p_school uuid,p_year uuid,p_filters jsonb)
+RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $students$
+DECLARE
+ v_limit integer; v_offset integer; v_year uuid; v_ano integer; v_requested_year integer;
+ v_q text; v_status text; v_enrolment_status text; v_turno text; v_order text;
+ v_turma uuid; v_classe uuid; v_cursor timestamptz; v_cursor_id uuid;
+ v_items jsonb; v_more boolean; v_next jsonb;
+BEGIN
+ PERFORM klasse_private.assert_pedagogical_private_reader(p_school,'students.read');
+ IF jsonb_typeof(p_filters) IS DISTINCT FROM 'object' OR EXISTS (
+   SELECT 1 FROM jsonb_object_keys(p_filters) k WHERE k NOT IN
+   ('q','status','ano','turmaId','classeId','turno','limit','page','offset','cursorCreatedAt','cursorId','statusMatricula','orderBy','includeResumo'))
+ THEN RAISE EXCEPTION 'PEDAGOGICAL_FILTER_INVALID' USING ERRCODE='22023'; END IF;
+ IF EXISTS(SELECT 1 FROM jsonb_each(p_filters) f WHERE
+   CASE WHEN f.key IN ('limit','offset','page','ano') THEN jsonb_typeof(f.value)<>'number'
+        WHEN f.key='includeResumo' THEN jsonb_typeof(f.value)<>'boolean'
+        ELSE jsonb_typeof(f.value)<>'string' END)
+ THEN RAISE EXCEPTION 'PEDAGOGICAL_FILTER_INVALID' USING ERRCODE='22023'; END IF;
+ v_limit:=coalesce((p_filters->>'limit')::integer,20);
+ v_offset:=coalesce((p_filters->>'offset')::integer,0);
+ v_requested_year:=(p_filters->>'ano')::integer;
+ v_q:=public.normalize_search_text(coalesce(p_filters->>'q',''));
+ v_status:=lower(coalesce(p_filters->>'status','ativo'));
+ v_status:=CASE v_status WHEN 'active' THEN 'ativo' WHEN 'archived' THEN 'arquivado' ELSE v_status END;
+ v_enrolment_status:=nullif(p_filters->>'statusMatricula','');
+ v_turma:=(p_filters->>'turmaId')::uuid; v_classe:=(p_filters->>'classeId')::uuid;
+ v_turno:=p_filters->>'turno'; v_order:=p_filters->>'orderBy';
+ v_cursor_id:=(p_filters->>'cursorId')::uuid;
+ IF p_filters ? 'cursorCreatedAt' AND
+    (p_filters->>'cursorCreatedAt') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\.[0-9]{1,6})?(Z|[+-][0-9]{2}:[0-9]{2})$'
+ THEN RAISE EXCEPTION 'PEDAGOGICAL_CURSOR_INVALID' USING ERRCODE='22023'; END IF;
+ v_cursor:=(p_filters->>'cursorCreatedAt')::timestamptz;
+ IF v_limit NOT BETWEEN 1 AND 50 OR v_offset NOT BETWEEN 0 AND 10000
+    OR length(coalesce(p_filters->>'q',''))>120
+    OR (v_turno IS NOT NULL AND v_turno NOT IN ('manha','tarde','noite'))
+    OR (v_order IS NOT NULL AND v_order<>'nome_asc')
+    OR ((v_cursor IS NULL)<>(v_cursor_id IS NULL))
+    OR (v_cursor IS NOT NULL AND (v_order IS NOT NULL OR v_offset<>0))
+ THEN RAISE EXCEPTION 'PEDAGOGICAL_FILTER_INVALID' USING ERRCODE='22023'; END IF;
+ SELECT y.id,y.ano INTO v_year,v_ano FROM public.anos_letivos y
+ WHERE y.escola_id=p_school AND (p_year IS NULL OR y.id=p_year)
+   AND (v_requested_year IS NULL OR y.ano=v_requested_year)
+   AND (p_year IS NOT NULL OR v_requested_year IS NOT NULL OR y.ativo)
+ ORDER BY y.ano DESC,y.id LIMIT 1;
+ IF v_year IS NULL THEN
+  RETURN jsonb_build_object('items','[]'::jsonb,'page',jsonb_build_object('limit',v_limit,'offset',v_offset,'hasMore',false,'nextOffset',NULL,'nextCursor',NULL));
+ END IF;
+ WITH page_rows AS (
+  SELECT a.id,a.nome,a.numero_processo,a.status,a.created_at,
+   m.status AS status_matricula,m.turma_id,m.turma_nome,m.turma_codigo,m.turma_ano,m.classe_id,m.turno,
+   public.normalize_search_text(a.nome) AS sort_name
+  FROM public.alunos a
+  JOIN LATERAL (
+   SELECT e.status,t.id AS turma_id,t.nome AS turma_nome,t.turma_codigo,
+    t.ano_letivo AS turma_ano,t.classe_id,t.turno
+   FROM public.matriculas e JOIN public.turmas t ON t.id=e.turma_id AND t.escola_id=e.escola_id
+   WHERE e.escola_id=p_school AND e.aluno_id=a.id AND e.session_id=v_year AND e.ano_letivo=v_ano
+     AND t.session_id=v_year AND t.ano_letivo_id=v_year AND t.ano_letivo=v_ano
+     AND (v_turma IS NULL OR t.id=v_turma) AND (v_classe IS NULL OR t.classe_id=v_classe)
+     AND (v_enrolment_status IS NULL OR e.status=v_enrolment_status)
+     AND (v_turno IS NULL OR CASE public.normalize_search_text(t.turno)
+           WHEN 'm' THEN 'manha' WHEN 't' THEN 'tarde' WHEN 'n' THEN 'noite'
+           ELSE public.normalize_search_text(t.turno) END = v_turno)
+     AND cc_security.allowed_turma(p_school,t.id,v_ano)
+   ORDER BY e.created_at DESC NULLS LAST,e.id DESC LIMIT 1
+  ) m ON true
+  WHERE a.escola_id=p_school AND a.deleted_at IS NULL AND a.status=v_status
+    AND cc_security.allowed_aluno(p_school,a.id)
+    AND (coalesce(v_q,'')='' OR strpos(public.normalize_search_text(a.nome,a.nome_completo,a.numero_processo),v_q)>0)
+    AND (v_cursor IS NULL OR (a.created_at,a.id)<(v_cursor,v_cursor_id))
+  ORDER BY CASE WHEN v_order='nome_asc' THEN public.normalize_search_text(a.nome) END ASC NULLS LAST,
+    CASE WHEN v_order='nome_asc' THEN a.id END ASC,
+    CASE WHEN v_order IS NULL THEN a.created_at END DESC,
+    a.id DESC
+  LIMIT v_limit+1 OFFSET v_offset
+ ), numbered AS (
+  SELECT r.*,row_number() OVER(ORDER BY CASE WHEN v_order='nome_asc' THEN sort_name END ASC NULLS LAST,
+    CASE WHEN v_order='nome_asc' THEN id END ASC,CASE WHEN v_order IS NULL THEN created_at END DESC,id DESC) rn
+  FROM page_rows r
+ )
+ SELECT coalesce(jsonb_agg(jsonb_build_object('id',id,'aluno_id',id,'origem','aluno','nome',nome,
+    'numero_processo',numero_processo,'status',status,'created_at',created_at,'status_matricula',status_matricula,
+    'turma_id',turma_id,'turma_nome',turma_nome,'turma_codigo',turma_codigo,'turma_ano',turma_ano,'classe_id',classe_id,'turno',turno)
+    ORDER BY rn) FILTER (WHERE rn<=v_limit),'[]'::jsonb),count(*)>v_limit,
+    (jsonb_agg(jsonb_build_object('created_at',created_at,'id',id)) FILTER (WHERE rn=v_limit))->0
+ INTO v_items,v_more,v_next FROM numbered;
+ RETURN jsonb_build_object('items',v_items,'page',jsonb_build_object('limit',v_limit,'offset',v_offset,
+  'hasMore',v_more,'nextOffset',CASE WHEN v_more THEN v_offset+v_limit END,
+  'nextCursor',CASE WHEN v_more AND v_order IS NULL THEN v_next END));
+END $students$;
+REVOKE ALL ON FUNCTION public.klasse_pedagogical_students_page_v1(uuid,uuid,jsonb) FROM PUBLIC,anon,authenticated,service_role;
+
+CREATE FUNCTION public.klasse_pedagogical_teachers_page_v1(p_school uuid,p_query text,p_page integer,p_limit integer)
+RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $teachers$
+DECLARE v_q text; v_offset bigint; v_items jsonb; v_more boolean;
+BEGIN
+ PERFORM klasse_private.assert_pedagogical_private_reader(p_school,'teachers.read');
+ IF p_page IS NULL OR p_page<1 OR p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 50 OR length(coalesce(p_query,''))>80
+ THEN RAISE EXCEPTION 'PEDAGOGICAL_FILTER_INVALID' USING ERRCODE='22023'; END IF;
+ v_offset:=(p_page::bigint-1)*p_limit;
+ IF v_offset>10000 THEN RAISE EXCEPTION 'PEDAGOGICAL_FILTER_INVALID' USING ERRCODE='22023'; END IF;
+ v_q:=public.normalize_search_text(coalesce(p_query,''));
+ WITH page_rows AS (
+  SELECT eu.id,t.profile_id AS user_id,t.id AS teacher_id,p.id AS professor_id,t.nome_completo,
+    t.habilitacoes,t.area_formacao,coalesce(t.turnos_disponiveis,ARRAY[]::text[]) AS turnos_disponiveis,
+    t.carga_horaria_maxima,t.carga_lectiva_limite_minutos,public.normalize_search_text(t.nome_completo) AS sort_name
+  FROM public.teachers t
+  JOIN public.profiles pf ON pf.user_id=t.profile_id AND pf.deleted_at IS NULL
+  JOIN LATERAL (SELECT e.id FROM public.escola_users e WHERE e.user_id=t.profile_id AND e.escola_id=p_school
+       AND e.tenant_type='k12' AND e.papel='professor' ORDER BY e.id LIMIT 1) eu ON true
+  LEFT JOIN LATERAL (SELECT pr.id FROM public.professores pr WHERE pr.profile_id=t.profile_id AND pr.escola_id=p_school ORDER BY pr.id LIMIT 1) p ON true
+  WHERE t.escola_id=p_school
+    AND (coalesce(v_q,'')='' OR strpos(public.normalize_search_text(t.nome_completo),v_q)>0)
+    AND (NOT cc_security.is_enforced(p_school) OR EXISTS (
+      SELECT 1 FROM public.turma_disciplinas td JOIN public.turmas tu ON tu.id=td.turma_id AND tu.escola_id=td.escola_id
+      JOIN public.anos_letivos y ON y.id=tu.session_id AND y.escola_id=tu.escola_id AND y.ano=tu.ano_letivo
+      WHERE td.escola_id=p_school AND td.professor_id=p.id AND tu.ano_letivo_id=y.id AND y.ativo AND y.arquivado_em IS NULL
+        AND cc_security.allowed_turma(p_school,tu.id,tu.ano_letivo)))
+  ORDER BY sort_name ASC NULLS LAST,t.id LIMIT p_limit+1 OFFSET v_offset
+ ), numbered AS (
+  SELECT r.*,row_number() OVER(ORDER BY sort_name ASC NULLS LAST,teacher_id) rn FROM page_rows r
+ )
+ SELECT coalesce(jsonb_agg(jsonb_build_object('id',id,'user_id',user_id,'teacher_id',teacher_id,'professor_id',professor_id,
+   'nome',nome_completo,'nome_completo',nome_completo,'cargo','professor','habilitacoes',habilitacoes,'area_formacao',area_formacao,
+   'turnos_disponiveis',turnos_disponiveis,'carga_horaria_maxima',carga_horaria_maxima,'carga_lectiva_limite_minutos',carga_lectiva_limite_minutos)
+   ORDER BY rn) FILTER(WHERE rn<=p_limit),'[]'::jsonb),count(*)>p_limit INTO v_items,v_more FROM numbered;
+ RETURN jsonb_build_object('items',v_items,'page',jsonb_build_object('limit',p_limit,'offset',v_offset,'hasMore',v_more));
+END $teachers$;
+REVOKE ALL ON FUNCTION public.klasse_pedagogical_teachers_page_v1(uuid,text,integer,integer) FROM PUBLIC,anon,authenticated,service_role;
+NOTIFY pgrst,'reload schema';
+COMMIT;
```
