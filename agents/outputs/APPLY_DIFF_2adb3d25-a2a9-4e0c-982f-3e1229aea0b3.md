# Proposta não aplicada

```diff
diff --git a/supabase/ops/candidates/pedagogical_mixed_read_reconciliation.sql b/supabase/ops/candidates/pedagogical_mixed_read_reconciliation.sql
new file mode 100644
--- /dev/null
+++ b/supabase/ops/candidates/pedagogical_mixed_read_reconciliation.sql
@@ -0,0 +1,1151 @@
+-- PROPOSED ONLY. No remote changes or historical replay.
+BEGIN;
+SET LOCAL lock_timeout='5s';
+SET LOCAL statement_timeout='30s';
+DO $preflight$
+BEGIN
+ IF to_regprocedure('klasse_private.assert_pedagogical_private_reader(uuid,text)') IS NULL
+ OR to_regprocedure('public.klasse_pedagogical_backend_contract_v1(uuid)') IS NULL
+ OR to_regprocedure('klasse_private.pedagogical_domain_restricted(uuid)') IS NULL
+ OR to_regprocedure('klasse_private.pedagogical_academic_search(uuid,text,integer,double precision,timestamp with time zone,timestamp with time zone,uuid)') IS NOT NULL
+ OR (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=to_regprocedure('public.get_aluno_dossier_contextual(uuid,uuid,integer)')) IS DISTINCT FROM 'b63124c2ac8c55677f39bf0db1c5bb41'
+ OR (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=to_regprocedure('public.get_aluno_dossier(uuid,uuid)')) IS DISTINCT FROM '69360221fe8a56527257dbc0317ec6c5'
+ OR (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=to_regprocedure('public.get_aluno_timeline_360(uuid,uuid)')) IS DISTINCT FROM '016d1fce2d03f28a6d4dfcd3a80b8a9c'
+ OR (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=to_regprocedure('public.search_alunos_global_min(uuid,text,integer,double precision,timestamp with time zone,timestamp with time zone,uuid)')) IS DISTINCT FROM '22488f9b37e3e36212bb48b8b16cf6e9'
+ OR (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=to_regprocedure('public.search_alunos_global_min(uuid,text,integer)')) IS DISTINCT FROM '37470c0ea3cec6791ebdf1357fce6a93'
+ OR (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=to_regprocedure('public.search_alunos_global(uuid,text,integer)')) IS DISTINCT FROM '7096f0cf92661836572c2c8fc761b9a3'
+ OR (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=to_regprocedure('public.search_global_entities(uuid,text,text[],integer,double precision,timestamp with time zone,timestamp with time zone,uuid)')) IS DISTINCT FROM '3c263c1024e1b89d3ab01120d12ba5f5'
+ OR (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=to_regprocedure('public.tenant_profiles_by_ids(uuid[])')) IS DISTINCT FROM '2f9a31911c7c8ca1e5a71e0a1e23f1b7'
+ THEN RAISE EXCEPTION 'PEDAGOGICAL_MIXED_READ_BASELINE_CHANGED'; END IF;
+END $preflight$;
+
+-- Private helpers, invoked exclusively by existing SECURITY DEFINER entrypoints.
+CREATE FUNCTION klasse_private.assert_pedagogical_student_projection(p_school uuid)
+RETURNS void LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path='' AS $guard$
+BEGIN
+ PERFORM klasse_private.assert_pedagogical_private_reader(p_school,'students.read');
+ IF (public.klasse_pedagogical_backend_contract_v1(p_school)->>'privacy') IS DISTINCT FROM 'true'
+ THEN RAISE EXCEPTION 'PEDAGOGICAL_PRIVATE_READ_NOT_READY' USING ERRCODE='42501'; END IF;
+END $guard$;
+REVOKE ALL ON FUNCTION klasse_private.assert_pedagogical_student_projection(uuid) FROM PUBLIC,anon,authenticated,service_role;
+
+CREATE FUNCTION klasse_private.pedagogical_academic_search(p_school uuid,p_query text,p_limit integer,p_score double precision,p_updated timestamptz,p_created timestamptz,p_id uuid)
+RETURNS TABLE(id uuid,label text,score double precision,updated_at timestamptz,created_at timestamptz)
+LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path='' AS $academic$
+DECLARE v_query text; v_cursor boolean; v_limit integer;
+BEGIN
+ PERFORM klasse_private.assert_pedagogical_student_projection(p_school);
+ v_cursor:=p_score IS NOT NULL;
+ IF (v_cursor AND (p_updated IS NULL OR p_created IS NULL OR p_id IS NULL OR p_score NOT IN (1,2,3)))
+    OR (NOT v_cursor AND (p_updated IS NOT NULL OR p_created IS NOT NULL OR p_id IS NOT NULL))
+    OR length(coalesce(p_query,''))>120
+ THEN RAISE EXCEPTION 'PEDAGOGICAL_SEARCH_INVALID' USING ERRCODE='22023'; END IF;
+ v_query:=public.normalize_search_text(coalesce(p_query,''));
+ IF length(v_query)<2 THEN RETURN; END IF;
+ v_limit:=least(greatest(coalesce(p_limit,10),1),50);
+ RETURN QUERY
+ WITH ranked AS (
+  SELECT a.id,coalesce(nullif(a.nome_completo,''),a.nome) AS label,
+   CASE WHEN public.normalize_search_text(a.numero_processo)=v_query THEN 3::double precision
+        WHEN public.normalize_search_text(a.nome_completo,a.nome) LIKE v_query||'%' THEN 2::double precision
+        ELSE 1::double precision END AS score,
+   coalesce(a.updated_at,a.created_at) AS updated_at,a.created_at
+  FROM public.alunos a
+  WHERE a.escola_id=p_school AND a.deleted_at IS NULL
+   AND cc_security.allowed_aluno(p_school,a.id)
+   AND EXISTS (
+    SELECT 1 FROM public.matriculas m
+    JOIN public.turmas t ON t.id=m.turma_id AND t.escola_id=m.escola_id
+    JOIN public.anos_letivos y ON y.id=m.session_id AND y.escola_id=m.escola_id
+    WHERE m.escola_id=p_school AND m.aluno_id=a.id AND y.ativo AND y.arquivado_em IS NULL
+      AND m.ano_letivo=y.ano AND t.session_id=y.id AND t.ano_letivo_id=y.id AND t.ano_letivo=y.ano
+      AND cc_security.allowed_turma(p_school,t.id,y.ano))
+   AND strpos(public.normalize_search_text(a.nome_completo,a.nome,a.numero_processo),v_query)>0
+ )
+ SELECT r.id,r.label,r.score,r.updated_at,r.created_at FROM ranked r
+ WHERE NOT v_cursor OR (r.score,r.updated_at,r.created_at,r.id)<(p_score,p_updated,p_created,p_id)
+ ORDER BY r.score DESC,r.updated_at DESC,r.created_at DESC,r.id DESC LIMIT v_limit;
+END $academic$;
+REVOKE ALL ON FUNCTION klasse_private.pedagogical_academic_search(uuid,text,integer,double precision,timestamptz,timestamptz,uuid) FROM PUBLIC,anon,authenticated,service_role;
+
+CREATE FUNCTION klasse_private.pedagogical_academic_dossier(p_school uuid,p_aluno uuid,p_ano integer)
+RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path='' AS $academic$
+DECLARE v_profile jsonb; v_rows jsonb; v_current jsonb; v_year integer;
+BEGIN
+ PERFORM klasse_private.assert_pedagogical_student_projection(p_school);
+ IF p_aluno IS NULL OR NOT cc_security.allowed_aluno(p_school,p_aluno) THEN RETURN NULL; END IF;
+ SELECT jsonb_build_object('id',a.id,'escola_id',a.escola_id,'nome',a.nome,'nome_completo',a.nome_completo,'status',a.status,'numero_processo',a.numero_processo)
+ INTO v_profile FROM public.alunos a WHERE a.escola_id=p_school AND a.id=p_aluno AND a.deleted_at IS NULL;
+ IF v_profile IS NULL THEN RETURN NULL; END IF;
+ SELECT y.ano INTO v_year FROM public.anos_letivos y
+ WHERE y.escola_id=p_school AND ((p_ano IS NOT NULL AND y.ano=p_ano) OR (p_ano IS NULL AND y.ativo))
+ ORDER BY y.ano DESC,y.id LIMIT 1;
+ IF p_ano IS NOT NULL AND v_year IS NULL THEN RETURN NULL; END IF;
+ WITH scoped AS (
+  SELECT m.id,m.ano_letivo,m.status,m.data_matricula,m.numero_matricula,t.id AS turma_id,t.nome AS turma,t.turno,t.turma_codigo,
+     t.turma_code,c.nome AS classe,t.ano_letivo AS turma_ano_letivo,cu.nome AS curso,coalesce(cu.codigo,cu.course_code) AS curso_codigo,m.created_at
+  FROM public.matriculas m JOIN public.turmas t ON t.id=m.turma_id AND t.escola_id=m.escola_id
+  JOIN public.anos_letivos y ON y.id=m.session_id AND y.escola_id=m.escola_id
+  LEFT JOIN public.classes c ON c.id=t.classe_id AND c.escola_id=t.escola_id
+  LEFT JOIN public.cursos cu ON cu.id=t.curso_id AND cu.escola_id=t.escola_id
+  WHERE m.escola_id=p_school AND m.aluno_id=p_aluno AND m.ano_letivo=y.ano
+   AND t.session_id=y.id AND t.ano_letivo_id=y.id AND t.ano_letivo=y.ano
+   AND cc_security.allowed_turma(p_school,t.id,y.ano)
+  ORDER BY m.ano_letivo DESC,m.data_matricula DESC NULLS LAST,m.created_at DESC NULLS LAST,m.id DESC LIMIT 201
+ )
+ SELECT jsonb_agg(to_jsonb(s)-'created_at' ORDER BY ano_letivo DESC,data_matricula DESC NULLS LAST,created_at DESC NULLS LAST,id DESC),
+   (jsonb_agg(to_jsonb(s)-'created_at' ORDER BY data_matricula DESC NULLS LAST,created_at DESC NULLS LAST,id DESC)
+    FILTER (WHERE ano_letivo=v_year AND (p_ano IS NOT NULL OR status IN ('ativo','ativa','active'))))->0
+ INTO v_rows,v_current FROM scoped s;
+ IF coalesce(jsonb_array_length(v_rows),0)=0 OR (p_ano IS NOT NULL AND v_current IS NULL) THEN RETURN NULL; END IF;
+ IF jsonb_array_length(v_rows)>200 THEN RAISE EXCEPTION 'PEDAGOGICAL_DOSSIER_LIMIT' USING ERRCODE='22023'; END IF;
+ RETURN jsonb_build_object('perfil',v_profile,'historico',v_rows,'matricula_ativa',v_current,'ano_letivo_ativo',v_year,'financeiro',NULL,'academic_only',true);
+END $academic$;
+REVOKE ALL ON FUNCTION klasse_private.pedagogical_academic_dossier(uuid,uuid,integer) FROM PUBLIC,anon,authenticated,service_role;
+
+CREATE OR REPLACE FUNCTION public.get_aluno_dossier_contextual(p_escola_id uuid, p_aluno_id uuid, p_ano_letivo integer)
+ RETURNS jsonb
+ LANGUAGE plpgsql
+ SECURITY DEFINER
+ SET search_path TO 'public'
+AS $function$
+DECLARE
+  v_base jsonb;
+  v_matricula jsonb;
+  v_matricula_id uuid;
+  v_financeiro jsonb;
+BEGIN
+  IF klasse_private.pedagogical_domain_restricted(p_escola_id) THEN RETURN klasse_private.pedagogical_academic_dossier(p_escola_id,p_aluno_id,p_ano_letivo); END IF;
+  v_base := public.get_aluno_dossier(p_escola_id, p_aluno_id);
+  IF v_base IS NULL OR p_ano_letivo IS NULL THEN
+    RETURN v_base;
+  END IF;
+
+  SELECT to_jsonb(selected_matricula.*)
+    INTO v_matricula
+  FROM (
+    SELECT
+      m.id,
+      m.ano_letivo,
+      m.status,
+      m.data_matricula,
+      m.numero_matricula,
+      t.id AS turma_id,
+      t.nome AS turma,
+      t.turno,
+      t.turma_codigo,
+      t.turma_code,
+      c.nome AS classe,
+      t.ano_letivo AS turma_ano_letivo,
+      cu.nome AS curso,
+      COALESCE(cu.codigo, cu.course_code) AS curso_codigo
+    FROM public.matriculas m
+    LEFT JOIN public.turmas t ON t.id = m.turma_id
+    LEFT JOIN public.classes c ON c.id = t.classe_id
+    LEFT JOIN public.cursos cu ON cu.id = t.curso_id
+    WHERE m.aluno_id = p_aluno_id
+      AND m.escola_id = p_escola_id
+      AND m.ano_letivo = p_ano_letivo
+    ORDER BY m.data_matricula DESC NULLS LAST, m.created_at DESC NULLS LAST, m.id DESC
+    LIMIT 1
+  ) selected_matricula;
+
+  v_matricula_id := NULLIF(v_matricula->>'id', '')::uuid;
+
+  SELECT jsonb_build_object(
+    'total_previsto', COALESCE(SUM(m.valor_previsto), 0),
+    'total_pago', COALESCE(SUM(m.valor_pago_total), 0),
+    'total_em_atraso', COALESCE(SUM(
+      CASE
+        WHEN m.status <> 'pago' AND m.data_vencimento < CURRENT_DATE
+        THEN GREATEST(m.valor_previsto - m.valor_pago_total, 0)
+        ELSE 0
+      END
+    ), 0),
+    'mensalidades', COALESCE(jsonb_agg(jsonb_build_object(
+      'id', m.id,
+      'mes', m.mes_referencia,
+      'ano', m.ano_referencia,
+      'ano_letivo', m.ano_letivo,
+      'valor', m.valor_previsto,
+      'pago', m.valor_pago_total,
+      'status', m.status,
+      'vencimento', m.data_vencimento,
+      'pago_em', m.data_pagamento_efetiva
+    ) ORDER BY m.ano_referencia ASC, m.mes_referencia ASC, m.id ASC), '[]'::jsonb)
+  )
+    INTO v_financeiro
+  FROM public.mensalidades m
+  WHERE m.escola_id = p_escola_id
+    AND m.aluno_id = p_aluno_id
+    AND (m.status IS NULL OR m.status IN ('pendente', 'pago_parcial'));
+
+  v_base := jsonb_set(v_base, '{matricula_ativa}', COALESCE(v_matricula, 'null'::jsonb), true);
+  v_base := jsonb_set(v_base, '{ano_letivo_ativo}', to_jsonb(p_ano_letivo), true);
+  v_base := jsonb_set(v_base, '{financeiro}', COALESCE(v_financeiro, '{}'::jsonb), true);
+
+  RETURN v_base;
+END;
+$function$;
+
+CREATE OR REPLACE FUNCTION public.get_aluno_dossier(p_escola_id uuid, p_aluno_id uuid)
+ RETURNS jsonb
+ LANGUAGE plpgsql
+ SECURITY DEFINER
+ SET search_path TO ''
+AS $function$
+DECLARE
+  v_aluno jsonb;
+  v_matriculas jsonb;
+  v_financeiro jsonb;
+  v_ano_letivo int;
+  v_matricula_ativa jsonb;
+  v_matricula_ativa_id uuid;
+BEGIN
+  IF klasse_private.pedagogical_domain_restricted(p_escola_id) THEN RETURN klasse_private.pedagogical_academic_dossier(p_escola_id,p_aluno_id,NULL); END IF;
+  -- The RPC is called directly by authenticated clients. HTTP guards alone do
+  -- not protect it. Use live profile/membership, not the claimed role in JWT.
+  IF auth.uid() IS NULL OR p_escola_id IS NULL OR p_aluno_id IS NULL
+    OR NOT EXISTS (
+      SELECT 1 FROM public.profiles p
+      WHERE p.user_id = auth.uid() AND p.deleted_at IS NULL
+    )
+    OR NOT (
+      EXISTS (
+        SELECT 1 FROM public.profiles p
+        WHERE p.user_id = auth.uid() AND p.deleted_at IS NULL
+          AND p.role::text IN ('super_admin','global_admin')
+      )
+      OR (
+        public.current_tenant_escola_id() IS NOT DISTINCT FROM p_escola_id
+        AND EXISTS (
+          SELECT 1 FROM public.escola_users eu
+          WHERE eu.user_id = auth.uid() AND eu.escola_id = p_escola_id
+            AND eu.papel IN ('secretaria','secretaria_financeiro','admin_financeiro',
+              'admin','admin_escola','staff_admin','diretor','admin_secretaria',
+              'admin_secretario','financeiro')
+        )
+      )
+    )
+  THEN
+    RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501';
+  END IF;
+
+  -- Explicit fields consumed by the existing dossier and Balcao. Do not
+  -- serialize arbitrary JSON, identity internals, or future columns.
+  SELECT jsonb_build_object(
+    'id', a.id, 'escola_id', a.escola_id, 'nome', a.nome,
+    'nome_completo', a.nome_completo, 'foto_url', a.foto_url,
+    'status', a.status, 'numero_processo', a.numero_processo,
+    'bi_numero', a.bi_numero, 'data_nascimento', a.data_nascimento,
+    'encarregado_nome', a.encarregado_nome, 'responsavel', a.responsavel,
+    'encarregado_telefone', a.encarregado_telefone,
+    'telefone_responsavel', a.telefone_responsavel,
+    'responsavel_contato', a.responsavel_contato,
+    'endereco', a.endereco, 'provincia', a.provincia
+  ) INTO v_aluno
+  FROM public.alunos a
+  WHERE a.id = p_aluno_id
+    AND a.escola_id = p_escola_id;
+
+  IF v_aluno IS NULL THEN
+    RETURN NULL;
+  END IF;
+
+  SELECT al.ano
+    INTO v_ano_letivo
+  FROM public.anos_letivos al
+  WHERE al.escola_id = p_escola_id
+    AND al.ativo = true
+  ORDER BY al.ano DESC NULLS LAST
+  LIMIT 1;
+
+  SELECT m.id, row_to_json(m.*)
+    INTO v_matricula_ativa_id, v_matricula_ativa
+  FROM (
+    SELECT
+      m.id,
+      m.ano_letivo,
+      m.status,
+      m.data_matricula,
+      m.numero_matricula,
+      t.id AS turma_id,
+      t.nome AS turma,
+      t.turno,
+      t.turma_codigo,
+      t.turma_code,
+      c.nome AS classe,
+      t.ano_letivo AS turma_ano_letivo,
+      cu.nome AS curso,
+      COALESCE(cu.codigo, cu.course_code) AS curso_codigo
+    FROM public.matriculas m
+    LEFT JOIN public.turmas t ON t.id = m.turma_id
+    LEFT JOIN public.classes c ON c.id = t.classe_id
+    LEFT JOIN public.cursos cu ON cu.id = t.curso_id
+    WHERE m.aluno_id = p_aluno_id
+      AND m.escola_id = p_escola_id
+      AND m.status IN ('ativo', 'ativa', 'active')
+      AND (v_ano_letivo IS NULL OR m.ano_letivo = v_ano_letivo)
+    ORDER BY m.data_matricula DESC NULLS LAST
+    LIMIT 1
+  ) m;
+
+  SELECT jsonb_agg(row_to_json(m.*) ORDER BY m.ano_letivo DESC, m.data_matricula DESC)
+    INTO v_matriculas
+  FROM (
+    SELECT
+      m.id,
+      m.ano_letivo,
+      m.status,
+      m.data_matricula,
+      m.numero_matricula,
+      t.id AS turma_id,
+      t.nome AS turma,
+      t.turno,
+      t.turma_codigo,
+      t.turma_code,
+      c.nome AS classe,
+      t.ano_letivo AS turma_ano_letivo,
+      cu.nome AS curso,
+      COALESCE(cu.codigo, cu.course_code) AS curso_codigo
+    FROM public.matriculas m
+    LEFT JOIN public.turmas t ON t.id = m.turma_id
+    LEFT JOIN public.classes c ON c.id = t.classe_id
+    LEFT JOIN public.cursos cu ON cu.id = t.curso_id
+    WHERE m.aluno_id = p_aluno_id
+      AND m.escola_id = p_escola_id
+    ORDER BY m.ano_letivo DESC, m.data_matricula DESC NULLS LAST
+  ) m;
+
+  SELECT jsonb_build_object(
+    'total_previsto', COALESCE(SUM(m.valor_previsto), 0),
+    'total_pago', COALESCE(SUM(m.valor_pago_total), 0),
+    'total_em_atraso', COALESCE(SUM(
+      CASE
+        WHEN m.status <> 'pago' AND m.data_vencimento < CURRENT_DATE
+        THEN (m.valor_previsto - m.valor_pago_total)
+        ELSE 0
+      END
+    ), 0),
+    'mensalidades', COALESCE(jsonb_agg(jsonb_build_object(
+      'id', m.id,
+      'mes', m.mes_referencia,
+      'ano', m.ano_referencia,
+      'valor', m.valor_previsto,
+      'pago', m.valor_pago_total,
+      'status', m.status,
+      'vencimento', m.data_vencimento,
+      'pago_em', m.data_pagamento_efetiva
+    ) ORDER BY m.ano_referencia DESC, m.mes_referencia DESC), '[]'::jsonb)
+  )
+  INTO v_financeiro
+  FROM public.mensalidades m
+  WHERE m.escola_id = p_escola_id
+    AND (
+      m.aluno_id = p_aluno_id
+      OR EXISTS (
+        SELECT 1
+        FROM public.matriculas mat
+        WHERE mat.id = m.matricula_id
+          AND mat.escola_id = p_escola_id
+          AND mat.aluno_id = p_aluno_id
+      )
+    );
+
+  RETURN jsonb_build_object(
+    'perfil', v_aluno,
+    'historico', COALESCE(v_matriculas, '[]'::jsonb),
+    'matricula_ativa', v_matricula_ativa,
+    'ano_letivo_ativo', v_ano_letivo,
+    'financeiro', COALESCE(v_financeiro, '{}'::jsonb)
+  );
+END;
+$function$;
+
+CREATE OR REPLACE FUNCTION public.get_aluno_timeline_360(p_escola_id uuid, p_aluno_id uuid)
+ RETURNS jsonb
+ LANGUAGE plpgsql
+ SECURITY DEFINER
+ SET search_path TO 'public'
+AS $function$
+BEGIN
+  IF klasse_private.pedagogical_domain_restricted(p_escola_id) THEN RAISE EXCEPTION 'PEDAGOGICAL_MIXED_TIMELINE_FORBIDDEN' USING ERRCODE='42501'; END IF;
+  IF auth.uid() IS NULL OR p_escola_id IS NULL OR p_aluno_id IS NULL THEN
+    RAISE EXCEPTION 'AUTH: acesso não autorizado ao dossier.'
+      USING ERRCODE = '42501';
+  END IF;
+
+  IF NOT COALESCE(
+    public.user_has_role_in_school(
+      p_escola_id,
+      ARRAY[
+        'admin', 'admin_escola', 'staff_admin', 'admin_secretaria',
+        'admin_secretario', 'diretor',
+        'secretaria', 'secretaria_financeiro', 'admin_financeiro'
+      ]::text[]
+    ),
+    FALSE
+  ) THEN
+    RAISE EXCEPTION 'AUTH: acesso não autorizado ao dossier.'
+      USING ERRCODE = '42501';
+  END IF;
+
+  IF NOT EXISTS (
+    SELECT 1
+    FROM public.alunos a
+    WHERE a.id = p_aluno_id
+      AND a.escola_id = p_escola_id
+  ) THEN
+    RAISE EXCEPTION 'AUTH: aluno não pertence à escola autorizada.'
+      USING ERRCODE = '42501';
+  END IF;
+
+  RETURN (
+    WITH matriculas_ranked AS (
+      SELECT
+        m.id,
+        m.escola_id,
+        m.aluno_id,
+        m.ano_letivo,
+        m.numero_matricula,
+        m.status,
+        m.data_matricula,
+        ROW_NUMBER() OVER (
+          PARTITION BY m.escola_id, m.aluno_id, m.ano_letivo
+          ORDER BY m.data_matricula DESC NULLS LAST, m.created_at DESC NULLS LAST, m.id DESC
+        ) AS rn
+      FROM public.matriculas m
+      WHERE m.escola_id = p_escola_id
+        AND m.aluno_id = p_aluno_id
+        AND m.ano_letivo IS NOT NULL
+    ),
+    matriculas_base AS (
+      SELECT
+        id,
+        ano_letivo,
+        numero_matricula,
+        status,
+        data_matricula
+      FROM matriculas_ranked
+      WHERE rn = 1
+    ),
+    anos_base AS (
+      SELECT DISTINCT ano_letivo
+      FROM (
+        SELECT mb.ano_letivo FROM matriculas_base mb
+        UNION ALL
+        SELECT ha.ano_letivo
+        FROM public.historico_anos ha
+        WHERE ha.escola_id = p_escola_id
+          AND ha.aluno_id = p_aluno_id
+          AND ha.ano_letivo IS NOT NULL
+        UNION ALL
+        SELECT m.ano_referencia
+        FROM public.mensalidades m
+        WHERE m.escola_id = p_escola_id
+          AND m.aluno_id = p_aluno_id
+          AND m.ano_referencia IS NOT NULL
+      ) years
+    ),
+    anos_enriquecidos AS (
+      SELECT
+        ab.ano_letivo,
+        al.id AS ano_letivo_id,
+        mb.id AS matricula_id,
+        mb.numero_matricula,
+        mb.status AS status_matricula,
+        mb.data_matricula
+      FROM anos_base ab
+      LEFT JOIN matriculas_base mb
+        ON mb.ano_letivo = ab.ano_letivo
+      LEFT JOIN LATERAL (
+        SELECT a.id
+        FROM public.anos_letivos a
+        WHERE a.escola_id = p_escola_id
+          AND a.ano = ab.ano_letivo
+        ORDER BY a.ativo DESC, a.updated_at DESC NULLS LAST, a.created_at DESC, a.id DESC
+        LIMIT 1
+      ) al ON TRUE
+    ),
+    academico AS (
+      SELECT
+        ha.ano_letivo,
+        ROUND(AVG(COALESCE(ha.media_geral, hd.nota_media_ano))::numeric, 2) AS media_geral,
+        (
+          ARRAY_AGG(ha.resultado_final ORDER BY ha.data_fechamento DESC NULLS LAST, ha.id DESC)
+        )[1] AS estado_final,
+        COALESCE(
+          jsonb_agg(
+            jsonb_build_object(
+              'disciplina_id', kd.disciplina_id,
+              'disciplina_nome', kd.disciplina_nome,
+              'media_final', kd.media_final,
+              'resultado', kd.resultado,
+              'em_risco', kd.em_risco
+            )
+            ORDER BY kd.prioridade, kd.media_final DESC NULLS LAST, kd.disciplina_nome
+          ) FILTER (WHERE kd.disciplina_id IS NOT NULL),
+          '[]'::jsonb
+        ) AS disciplinas_chave
+      FROM public.historico_anos ha
+      LEFT JOIN LATERAL (
+        SELECT AVG(hd.media_final) AS nota_media_ano
+        FROM public.historico_disciplinas hd
+        WHERE hd.historico_ano_id = ha.id
+      ) hd ON TRUE
+      LEFT JOIN LATERAL (
+        SELECT
+          hdx.disciplina_id,
+          dc.nome AS disciplina_nome,
+          ROUND(hdx.media_final::numeric, 2) AS media_final,
+          hdx.resultado AS resultado,
+          COALESCE(hdx.media_final, 0) < 10 OR COALESCE(LOWER(hdx.resultado), '') LIKE '%reprov%' AS em_risco,
+          CASE
+            WHEN LOWER(COALESCE(dc.nome, '')) LIKE '%portug%' THEN 1
+            WHEN LOWER(COALESCE(dc.nome, '')) LIKE '%matem%' THEN 2
+            WHEN LOWER(COALESCE(dc.nome, '')) LIKE '%fisic%' THEN 3
+            WHEN LOWER(COALESCE(dc.nome, '')) LIKE '%quim%' THEN 4
+            WHEN LOWER(COALESCE(dc.nome, '')) LIKE '%biolog%' THEN 5
+            ELSE 99
+          END AS prioridade
+        FROM public.historico_disciplinas hdx
+        LEFT JOIN public.disciplinas_catalogo dc
+          ON dc.id = hdx.disciplina_id
+        WHERE hdx.historico_ano_id = ha.id
+        ORDER BY prioridade, hdx.media_final DESC NULLS LAST, dc.nome
+        LIMIT 8
+      ) kd ON TRUE
+      WHERE ha.escola_id = p_escola_id
+        AND ha.aluno_id = p_aluno_id
+      GROUP BY ha.ano_letivo
+    ),
+    presenca_snapshot AS (
+      SELECT
+        m.ano_letivo,
+        SUM(fsp.faltas) AS faltas,
+        SUM(fsp.presencas) AS presencas,
+        SUM(fsp.aulas_previstas) AS aulas_previstas,
+        ROUND(AVG(fsp.frequencia_min_percent)::numeric, 2) AS frequencia_min_percent
+      FROM public.frequencia_status_periodo fsp
+      INNER JOIN public.matriculas m
+        ON m.id = fsp.matricula_id
+       AND m.escola_id = p_escola_id
+       AND m.aluno_id = p_aluno_id
+       AND m.ano_letivo IS NOT NULL
+      WHERE fsp.escola_id = p_escola_id
+        AND fsp.aluno_id = p_aluno_id
+      GROUP BY m.ano_letivo
+    ),
+    presenca_fallback AS (
+      SELECT
+        m.ano_letivo,
+        COUNT(*) FILTER (WHERE COALESCE(f.status, '') IN ('falta', 'ausente'))::int AS faltas,
+        COUNT(*) FILTER (WHERE COALESCE(f.status, '') IN ('presente', 'presenca'))::int AS presencas,
+        COUNT(*)::int AS aulas_previstas
+      FROM public.frequencias f
+      INNER JOIN public.matriculas m
+        ON m.id = f.matricula_id
+       AND m.escola_id = p_escola_id
+       AND m.aluno_id = p_aluno_id
+       AND m.ano_letivo IS NOT NULL
+      WHERE f.escola_id = p_escola_id
+      GROUP BY m.ano_letivo
+    ),
+    financeiro_mensalidades AS (
+      SELECT
+        COALESCE(m.ano_referencia, mb.ano_letivo) AS ano_letivo,
+        SUM(COALESCE(m.valor_previsto, m.valor, 0)) AS total_previsto,
+        SUM(COALESCE(m.valor_pago_total, 0)) AS total_pago_mensalidades,
+        SUM(
+          CASE
+            WHEN COALESCE(m.status, '') <> 'pago'
+             AND m.data_vencimento < CURRENT_DATE
+            THEN GREATEST(COALESCE(m.valor_previsto, m.valor, 0) - COALESCE(m.valor_pago_total, 0), 0)
+            ELSE 0
+          END
+        ) AS total_em_atraso,
+        COUNT(*) FILTER (
+          WHERE COALESCE(m.status, '') <> 'pago'
+            AND m.data_vencimento < CURRENT_DATE
+        )::int AS mensalidades_em_atraso
+      FROM public.mensalidades m
+      LEFT JOIN matriculas_base mb
+        ON mb.id = m.matricula_id
+      WHERE m.escola_id = p_escola_id
+        AND m.aluno_id = p_aluno_id
+      GROUP BY COALESCE(m.ano_referencia, mb.ano_letivo)
+    ),
+    financeiro_pagamentos AS (
+      SELECT
+        COALESCE(m.ano_referencia, mb.ano_letivo, EXTRACT(YEAR FROM p.data_pagamento)::int) AS ano_letivo,
+        SUM(
+          CASE
+            WHEN COALESCE(p.status, '') IN ('pago', 'confirmado', 'concluido', 'aprovado')
+            THEN COALESCE(p.valor_pago, 0)
+            ELSE 0
+          END
+        ) AS total_pago_pagamentos,
+        COALESCE(
+          jsonb_agg(
+            jsonb_build_object(
+              'pagamento_id', p.id,
+              'data_pagamento', p.data_pagamento,
+              'valor_pago', p.valor_pago,
+              'metodo', COALESCE(p.metodo_pagamento, p.metodo),
+              'status', p.status
+            )
+            ORDER BY p.data_pagamento DESC NULLS LAST, p.created_at DESC
+          ) FILTER (WHERE p.id IS NOT NULL),
+          '[]'::jsonb
+        ) AS pagamentos_ordenados
+      FROM public.pagamentos p
+      LEFT JOIN public.mensalidades m
+        ON m.id = p.mensalidade_id
+       AND m.escola_id = p_escola_id
+      LEFT JOIN matriculas_base mb
+        ON mb.id = m.matricula_id
+      WHERE p.escola_id = p_escola_id
+        AND (
+          p.aluno_id = p_aluno_id
+          OR m.aluno_id = p_aluno_id
+        )
+      GROUP BY COALESCE(m.ano_referencia, mb.ano_letivo, EXTRACT(YEAR FROM p.data_pagamento)::int)
+    )
+    SELECT COALESCE(
+      jsonb_agg(
+        jsonb_build_object(
+          'ano_letivo', ae.ano_letivo,
+          'ano_letivo_id', ae.ano_letivo_id,
+          'matricula', jsonb_build_object(
+            'matricula_id', ae.matricula_id,
+            'numero_matricula', ae.numero_matricula,
+            'status', ae.status_matricula,
+            'data_matricula', ae.data_matricula
+          ),
+          'academico', jsonb_build_object(
+            'media_geral', ac.media_geral,
+            'estado_final', ac.estado_final,
+            'disciplinas_chave', COALESCE(ac.disciplinas_chave, '[]'::jsonb)
+          ),
+          'presenca', jsonb_build_object(
+            'fonte', CASE WHEN ps.ano_letivo IS NOT NULL THEN 'snapshot_frequencia_status_periodo' ELSE 'fallback_frequencias' END,
+            'faltas', COALESCE(ps.faltas, pf.faltas, 0),
+            'presencas', COALESCE(ps.presencas, pf.presencas, 0),
+            'aulas_previstas', COALESCE(ps.aulas_previstas, pf.aulas_previstas, 0),
+            'frequencia_min_percent', COALESCE(ps.frequencia_min_percent, 75),
+            'percentual_presenca',
+              CASE
+                WHEN COALESCE(ps.aulas_previstas, pf.aulas_previstas, 0) > 0 THEN
+                  ROUND((COALESCE(ps.presencas, pf.presencas, 0)::numeric / COALESCE(ps.aulas_previstas, pf.aulas_previstas, 0)::numeric) * 100, 2)
+                ELSE NULL
+              END
+          ),
+          'financeiro', jsonb_build_object(
+            'total_previsto', COALESCE(fm.total_previsto, 0),
+            'total_pago', GREATEST(COALESCE(fm.total_pago_mensalidades, 0), COALESCE(fp.total_pago_pagamentos, 0)),
+            'total_em_atraso', COALESCE(fm.total_em_atraso, 0),
+            'mensalidades_em_atraso', COALESCE(fm.mensalidades_em_atraso, 0),
+            'ultimos_pagamentos', COALESCE((
+              SELECT jsonb_agg(up.item ORDER BY up.pos)
+              FROM (
+                SELECT value AS item, ordinality AS pos
+                FROM jsonb_array_elements(COALESCE(fp.pagamentos_ordenados, '[]'::jsonb)) WITH ORDINALITY
+                ORDER BY ordinality
+                LIMIT 3
+              ) up
+            ), '[]'::jsonb)
+          )
+        )
+        ORDER BY ae.ano_letivo ASC
+      ),
+      '[]'::jsonb
+    )
+    FROM anos_enriquecidos ae
+    LEFT JOIN academico ac
+      ON ac.ano_letivo = ae.ano_letivo
+    LEFT JOIN presenca_snapshot ps
+      ON ps.ano_letivo = ae.ano_letivo
+    LEFT JOIN presenca_fallback pf
+      ON pf.ano_letivo = ae.ano_letivo
+    LEFT JOIN financeiro_mensalidades fm
+      ON fm.ano_letivo = ae.ano_letivo
+    LEFT JOIN financeiro_pagamentos fp
+      ON fp.ano_letivo = ae.ano_letivo
+  );
+END;
+$function$;
+
+CREATE OR REPLACE FUNCTION public.search_alunos_global_min(p_escola_id uuid, p_query text, p_limit integer DEFAULT 10, p_cursor_score double precision DEFAULT NULL::double precision, p_cursor_updated_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_cursor_created_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_cursor_id uuid DEFAULT NULL::uuid)
+ RETURNS TABLE(id uuid, label text, type text, highlight text, score double precision, updated_at timestamp with time zone, created_at timestamp with time zone)
+ LANGUAGE plpgsql
+ SECURITY DEFINER
+ SET search_path TO 'public'
+AS $function$
+DECLARE
+  v_query text := coalesce(trim(p_query), '');
+  v_limit int := LEAST(GREATEST(coalesce(p_limit, 10), 1), 50);
+  v_tsquery tsquery := NULL;
+  v_tokens text[];
+  v_tsquery_text text;
+  v_has_cursor boolean :=
+    p_cursor_score IS NOT NULL
+    AND p_cursor_updated_at IS NOT NULL
+    AND p_cursor_created_at IS NOT NULL
+    AND p_cursor_id IS NOT NULL;
+BEGIN
+  IF klasse_private.pedagogical_domain_restricted(p_escola_id) THEN RETURN QUERY SELECT s.id,s.label,'aluno'::text,s.label,s.score,s.updated_at,s.created_at FROM klasse_private.pedagogical_academic_search(p_escola_id,p_query,p_limit,p_cursor_score,p_cursor_updated_at,p_cursor_created_at,p_cursor_id) s; RETURN; END IF;
+  IF p_escola_id IS DISTINCT FROM public.current_tenant_escola_id() THEN
+    RAISE EXCEPTION 'forbidden';
+  END IF;
+
+  IF v_query = '' OR length(v_query) < 2 THEN
+    RETURN;
+  END IF;
+
+  v_query := replace(v_query, '''', ' ');
+
+  v_tokens := regexp_split_to_array(regexp_replace(v_query, '\\s+', ' ', 'g'), ' ');
+  v_tsquery_text := array_to_string(
+    ARRAY(
+      SELECT regexp_replace(t, '[^[:alnum:]_]+', '', 'g') || ':*'
+      FROM unnest(v_tokens) t
+      WHERE length(t) > 0
+    ),
+    ' & '
+  );
+
+  IF v_tsquery_text <> '' THEN
+    v_tsquery := to_tsquery('simple', v_tsquery_text);
+  END IF;
+
+  RETURN QUERY
+  WITH base AS (
+    SELECT
+      a.id,
+      coalesce(a.nome_completo, a.nome) AS nome,
+      coalesce(a.updated_at, a.created_at) AS updated_at_sort,
+      a.created_at,
+      GREATEST(
+        CASE
+          WHEN v_tsquery IS NULL THEN 0
+          ELSE ts_rank(to_tsvector('simple', a.search_text), v_tsquery)
+        END,
+        similarity(coalesce(a.nome_completo, a.nome), v_query),
+        similarity(coalesce(a.numero_processo, ''), v_query)
+      ) AS score
+    FROM public.alunos a
+    WHERE a.escola_id = p_escola_id
+      AND a.deleted_at IS NULL
+      AND (
+        (v_tsquery IS NOT NULL AND to_tsvector('simple', a.search_text) @@ v_tsquery)
+        OR similarity(coalesce(a.nome_completo, a.nome), v_query) > 0.2
+        OR similarity(coalesce(a.numero_processo, ''), v_query) > 0.25
+      )
+  ),
+  filtered AS (
+    SELECT *
+    FROM base
+    WHERE NOT v_has_cursor
+       OR (score, updated_at_sort, created_at, id)
+          < (p_cursor_score, p_cursor_updated_at, p_cursor_created_at, p_cursor_id)
+  ),
+  candidates AS (
+    SELECT *
+    FROM filtered
+    ORDER BY score DESC, updated_at_sort DESC, created_at DESC, id DESC
+    LIMIT v_limit
+  )
+  SELECT
+    c.id,
+    c.nome AS label,
+    'aluno'::text AS type,
+    c.nome AS highlight,
+    c.score,
+    c.updated_at_sort AS updated_at,
+    c.created_at
+  FROM candidates c
+  ORDER BY c.score DESC, c.updated_at_sort DESC, c.created_at DESC, c.id DESC;
+END;
+$function$;
+
+CREATE OR REPLACE FUNCTION public.search_alunos_global_min(p_escola_id uuid, p_query text, p_limit integer DEFAULT 10)
+ RETURNS TABLE(id uuid, label text, type text, highlight text)
+ LANGUAGE plpgsql
+ SECURITY DEFINER
+ SET search_path TO 'public', 'extensions'
+AS $function$
+DECLARE
+  v_query text := coalesce(trim(p_query), '');
+  v_limit int := LEAST(GREATEST(coalesce(p_limit, 10), 1), 50);
+  v_tsquery tsquery := NULL;
+  v_tokens text[];
+  v_tsquery_text text;
+BEGIN
+  IF klasse_private.pedagogical_domain_restricted(p_escola_id) THEN RETURN QUERY SELECT s.id,s.label,'aluno'::text,s.label FROM klasse_private.pedagogical_academic_search(p_escola_id,p_query,p_limit,NULL,NULL,NULL,NULL) s; RETURN; END IF;
+  IF p_escola_id IS DISTINCT FROM public.current_tenant_escola_id() THEN
+    RAISE EXCEPTION 'forbidden';
+  END IF;
+
+  IF v_query = '' OR length(v_query) < 2 THEN
+    RETURN;
+  END IF;
+
+  v_query := replace(v_query, '''', ' ');
+
+  v_tokens := regexp_split_to_array(regexp_replace(v_query, '\\s+', ' ', 'g'), ' ');
+  v_tsquery_text := array_to_string(
+    ARRAY(
+      SELECT regexp_replace(t, '[^[:alnum:]_]+', '', 'g') || ':*'
+      FROM unnest(v_tokens) t
+      WHERE length(t) > 0
+    ),
+    ' & '
+  );
+
+  IF v_tsquery_text <> '' THEN
+    v_tsquery := to_tsquery('simple', v_tsquery_text);
+  END IF;
+
+  RETURN QUERY
+  WITH candidates AS (
+    SELECT
+      a.id,
+      coalesce(a.nome_completo, a.nome) AS nome,
+      a.updated_at,
+      a.created_at,
+      GREATEST(
+        CASE
+          WHEN v_tsquery IS NULL THEN 0
+          ELSE ts_rank(to_tsvector('simple', a.search_text), v_tsquery)
+        END,
+        similarity(coalesce(a.nome_completo, a.nome), v_query),
+        similarity(coalesce(a.numero_processo, ''), v_query)
+      ) AS score
+    FROM public.alunos a
+    WHERE a.escola_id = p_escola_id
+      AND a.deleted_at IS NULL
+      AND (
+        (v_tsquery IS NOT NULL AND to_tsvector('simple', a.search_text) @@ v_tsquery)
+        OR similarity(coalesce(a.nome_completo, a.nome), v_query) > 0.2
+        OR similarity(coalesce(a.numero_processo, ''), v_query) > 0.25
+      )
+    ORDER BY score DESC, a.updated_at DESC NULLS LAST, a.created_at DESC, a.id DESC
+    LIMIT v_limit
+  )
+  SELECT
+    c.id,
+    c.nome AS label,
+    'aluno'::text AS type,
+    c.nome AS highlight
+  FROM candidates c
+  ORDER BY c.score DESC, c.updated_at DESC NULLS LAST, c.created_at DESC, c.id DESC;
+END;
+$function$;
+
+CREATE OR REPLACE FUNCTION public.search_alunos_global(p_escola_id uuid, p_query text, p_limit integer DEFAULT 10)
+ RETURNS TABLE(id uuid, nome text, processo text, turma text, status text, aluno_status text, turma_id uuid, aluno_bi text)
+ LANGUAGE plpgsql
+ SECURITY DEFINER
+ SET search_path TO 'public', 'extensions'
+AS $function$
+DECLARE
+  v_query text := coalesce(trim(p_query), '');
+  v_limit int := LEAST(GREATEST(coalesce(p_limit, 10), 1), 50);
+  v_tsquery tsquery := NULL;
+  v_tokens text[];
+  v_tsquery_text text;
+BEGIN
+  IF klasse_private.pedagogical_domain_restricted(p_escola_id) THEN RAISE EXCEPTION 'PEDAGOGICAL_USE_MINIMAL_SEARCH' USING ERRCODE='42501'; END IF;
+  IF p_escola_id IS DISTINCT FROM public.current_tenant_escola_id() THEN
+    RAISE EXCEPTION 'forbidden';
+  END IF;
+
+  IF v_query = '' OR length(v_query) < 2 THEN
+    RETURN;
+  END IF;
+
+  v_query := replace(v_query, '''', ' ');
+
+  v_tokens := regexp_split_to_array(regexp_replace(v_query, '\\s+', ' ', 'g'), ' ');
+  v_tsquery_text := array_to_string(
+    ARRAY(
+      SELECT regexp_replace(t, '[^[:alnum:]_]+', '', 'g') || ':*'
+      FROM unnest(v_tokens) t
+      WHERE length(t) > 0
+    ),
+    ' & '
+  );
+
+  IF v_tsquery_text <> '' THEN
+    v_tsquery := to_tsquery('simple', v_tsquery_text);
+  END IF;
+
+  RETURN QUERY
+  WITH candidates AS (
+    SELECT
+      a.id,
+      coalesce(a.nome_completo, a.nome) AS nome,
+      a.numero_processo AS processo,
+      a.status AS aluno_status,
+      a.bi_numero AS aluno_bi,
+      a.updated_at,
+      a.created_at,
+      GREATEST(
+        CASE
+          WHEN v_tsquery IS NULL THEN 0
+          ELSE ts_rank(to_tsvector('simple', a.search_text), v_tsquery)
+        END,
+        similarity(coalesce(a.nome_completo, a.nome), v_query),
+        similarity(coalesce(a.numero_processo, ''), v_query),
+        similarity(coalesce(a.bi_numero, ''), v_query)
+      ) AS score
+    FROM public.alunos a
+    WHERE a.escola_id = p_escola_id
+      AND a.deleted_at IS NULL
+      AND (
+        (v_tsquery IS NOT NULL AND to_tsvector('simple', a.search_text) @@ v_tsquery)
+        OR similarity(coalesce(a.nome_completo, a.nome), v_query) > 0.2
+        OR similarity(coalesce(a.numero_processo, ''), v_query) > 0.25
+        OR similarity(coalesce(a.bi_numero, ''), v_query) > 0.25
+      )
+    ORDER BY score DESC, a.updated_at DESC NULLS LAST, a.created_at DESC, a.id DESC
+    LIMIT v_limit
+  )
+  SELECT
+    c.id,
+    c.nome,
+    c.processo,
+    coalesce(t.nome, 'Sem turma') AS turma,
+    coalesce(m.status, 'sem_matricula') AS status,
+    c.aluno_status,
+    t.id AS turma_id,
+    c.aluno_bi
+  FROM candidates c
+  LEFT JOIN LATERAL (
+    SELECT m.turma_id, m.status, m.data_matricula, m.created_at
+    FROM public.matriculas m
+    WHERE m.aluno_id = c.id
+      AND m.escola_id = p_escola_id
+    ORDER BY m.data_matricula DESC NULLS LAST, m.created_at DESC
+    LIMIT 1
+  ) m ON TRUE
+  LEFT JOIN public.turmas t ON t.id = m.turma_id
+  ORDER BY c.score DESC, c.updated_at DESC NULLS LAST, c.created_at DESC, c.id DESC;
+END;
+$function$;
+
+CREATE OR REPLACE FUNCTION public.search_global_entities(p_escola_id uuid, p_query text, p_types text[] DEFAULT NULL::text[], p_limit integer DEFAULT 10, p_cursor_score double precision DEFAULT NULL::double precision, p_cursor_updated_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_cursor_created_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_cursor_id uuid DEFAULT NULL::uuid)
+ RETURNS TABLE(id uuid, type text, label text, highlight text, score double precision, updated_at timestamp with time zone, created_at timestamp with time zone)
+ LANGUAGE plpgsql
+ SECURITY DEFINER
+ SET search_path TO 'public', 'extensions'
+AS $function$
+#variable_conflict use_column
+declare
+  v_query text := coalesce(trim(p_query), '');
+  v_clean_query text;
+  v_limit int := least(greatest(coalesce(p_limit, 10), 1), 50);
+  v_tsquery tsquery := null;
+  v_tokens text[];
+  v_tsquery_text text;
+  v_has_cursor boolean :=
+    p_cursor_score is not null
+    and p_cursor_updated_at is not null
+    and p_cursor_created_at is not null
+    and p_cursor_id is not null;
+  v_types text[] := null;
+  v_roles text[] := array[]::text[];
+  v_allowed_types text[] := array[]::text[];
+begin
+  IF klasse_private.pedagogical_domain_restricted(p_escola_id) THEN
+   IF p_types IS NULL OR cardinality(p_types)<>1 OR p_types[1] IS DISTINCT FROM 'aluno'
+   THEN RAISE EXCEPTION 'PEDAGOGICAL_SEARCH_SCOPE' USING ERRCODE='42501'; END IF;
+   RETURN QUERY SELECT s.id,'aluno'::text,s.label,s.label,s.score,s.updated_at,s.created_at FROM klasse_private.pedagogical_academic_search(p_escola_id,p_query,p_limit,p_cursor_score,p_cursor_updated_at,p_cursor_created_at,p_cursor_id) s;
+   RETURN;
+ END IF;
+  if not public.has_access_to_escola_fast(p_escola_id) then
+    raise exception 'forbidden';
+  end if;
+
+  if v_query = '' or length(v_query) < 2 then
+    return;
+  end if;
+
+  v_clean_query := public.unaccent(v_query);
+  v_clean_query := replace(v_clean_query, '''', ' ');
+
+  if p_types is not null then
+    select array_agg(distinct lower(trim(t)))
+      into v_types
+      from unnest(p_types) t
+     where length(trim(t)) > 0;
+  end if;
+
+  -- Roles come from server-owned school membership, not portal flags or client p_types.
+  -- Deliberately exclude professor/aluno access to school-wide personal search
+  -- until scoped (class/self) search has its own explicit authorization.
+  select coalesce(array_agg(distinct lower(trim(role_name))), array[]::text[])
+    into v_roles
+  from (
+    select eu.papel as role_name from public.escola_users eu
+      where eu.escola_id = p_escola_id and eu.user_id = auth.uid()
+    union all
+    select eu.role from public.escola_users eu
+      where eu.escola_id = p_escola_id and eu.user_id = auth.uid()
+  ) memberships
+  where role_name is not null and btrim(role_name) <> '';
+
+  -- Access to the Command Center global index is available to every verified
+  -- K12 internal operator, excluding student and teacher identities. Keep the
+  -- tenant boundary in has_access_to_escola_fast and the live escola_users record.
+  if v_roles && array[
+       'admin','admin_escola','staff_admin','diretor','super_admin',
+       'secretaria','admin_secretaria','secretaria_financeiro',
+       'admin_financeiro','financeiro'
+     ]::text[] or public.check_super_admin_role() then
+    v_allowed_types := array['aluno','matricula','turma','documento','candidatura',
+      'mensalidade','pagamento','recibo','professor','classe','curso','usuario'];
+  end if;
+
+  -- No implicit "all": NULL, empty, unknown, or mixed authorized/unauthorized
+  -- requests must not fall back to searching all SECURITY DEFINER views.
+  if coalesce(cardinality(v_types), 0) = 0
+     or exists (
+       select 1 from unnest(v_types) as requested(kind)
+       where not (requested.kind = any(v_allowed_types))
+     )
+  then
+    raise exception 'forbidden' using errcode = '42501';
+  end if;
+
+  v_tokens := regexp_split_to_array(regexp_replace(v_clean_query, '\\s+', ' ', 'g'), ' ');
+  v_tsquery_text := array_to_string(
+    array(
+      select regexp_replace(t, '[^[:alnum:]_]+', '', 'g') || ':*'
+      from unnest(v_tokens) t
+      where length(t) > 0
+    ),
+    ' & '
+  );
+
+  if v_tsquery_text <> '' then
+    v_tsquery := to_tsquery('simple', v_tsquery_text);
+  end if;
+
+  return query
+  with base as (
+    select * from public.vw_search_alunos
+    union all select * from public.vw_search_turmas
+    union all select * from public.vw_search_matriculas
+    union all select * from public.vw_search_candidaturas
+    union all select * from public.vw_search_documentos
+    union all select * from public.vw_search_mensalidades
+    union all select * from public.vw_search_pagamentos
+    union all select * from public.vw_search_recibos
+    union all select * from public.vw_search_professores
+    union all select * from public.vw_search_cursos
+    union all select * from public.vw_search_classes
+    union all select * from public.vw_search_usuarios
+  ),
+  ranked as (
+    select
+      b.id,
+      b.type,
+      b.label,
+      b.highlight,
+      b.search_text,
+      b.updated_at,
+      b.created_at,
+      greatest(
+        case
+          when v_tsquery is null then 0::real
+          else ts_rank(
+            to_tsvector('simple', public.unaccent(coalesce(b.search_text, ''))),
+            v_tsquery
+          )
+        end,
+        similarity(public.unaccent(coalesce(b.label, '')), v_clean_query),
+        similarity(public.unaccent(coalesce(b.highlight, '')), v_clean_query)
+      )::double precision as score
+    from base b
+    where b.escola_id = p_escola_id
+      and (v_types is null or b.type = any(v_types))
+      and (
+        (
+          v_tsquery is not null
+          and to_tsvector('simple', public.unaccent(coalesce(b.search_text, ''))) @@ v_tsquery
+        )
+        or similarity(public.unaccent(coalesce(b.label, '')), v_clean_query) > 0.15
+        or similarity(public.unaccent(coalesce(b.highlight, '')), v_clean_query) > 0.2
+      )
+  ),
+  filtered as (
+    select r.*
+    from ranked r
+    where not v_has_cursor
+       or (score, updated_at, created_at, id)
+          < (p_cursor_score, p_cursor_updated_at, p_cursor_created_at, p_cursor_id)
+  ),
+  candidates as (
+    select f.*
+    from filtered f
+    order by score desc, updated_at desc, created_at desc, id desc
+    limit v_limit
+  )
+  select
+    c.id,
+    c.type,
+    c.label,
+    c.highlight,
+    c.score,
+    c.updated_at,
+    c.created_at
+  from candidates c
+  order by c.score desc, c.updated_at desc, c.created_at desc, c.id desc;
+end;
+$function$;
+
+CREATE OR REPLACE FUNCTION public.tenant_profiles_by_ids(p_user_ids uuid[])
+ RETURNS TABLE(user_id uuid, nome text, email text, telefone text, role text, numero_processo_login text, escola_id uuid, current_escola_id uuid, created_at timestamp with time zone, last_login timestamp with time zone)
+ LANGUAGE plpgsql
+ SECURITY DEFINER
+ SET search_path TO ''
+AS $function$
+DECLARE v_escola_id uuid:=public.current_tenant_escola_id();
+ v_global boolean:=public.check_super_admin_role(); v_service boolean:=COALESCE(auth.role()='service_role',false);
+BEGIN
+  IF NOT v_service AND klasse_private.pedagogical_domain_restricted(v_escola_id) THEN
+   IF v_escola_id IS NULL OR coalesce(cardinality(p_user_ids),0)>100
+   THEN RAISE EXCEPTION 'PEDAGOGICAL_PROFILE_SCOPE' USING ERRCODE='42501'; END IF;
+   IF NOT EXISTS (
+     SELECT 1 FROM (SELECT klasse_private.institutional_membership_authority(v_escola_id) a) x
+     WHERE a->>'user_id'=auth.uid()::text AND a->>'school_id'=v_escola_id::text
+       AND a->>'membership_role'='diretor_pedagogico'
+       AND ((a->'capabilities' ? 'teachers.read') OR ((a->'capabilities' ? 'exams.review') AND (a->'capabilities' ? 'exams.approve')))
+   ) THEN RAISE EXCEPTION 'PEDAGOGICAL_PROFILE_FORBIDDEN' USING ERRCODE='42501'; END IF;
+   RETURN QUERY SELECT p.user_id,p.nome,NULL::text,NULL::text,NULL::text,NULL::text,NULL::uuid,NULL::uuid,NULL::timestamptz,NULL::timestamptz
+   FROM public.profiles p
+   WHERE p.user_id=ANY(p_user_ids) AND p.deleted_at IS NULL
+     AND EXISTS(SELECT 1 FROM public.escola_users eu WHERE eu.escola_id=v_escola_id AND eu.user_id=p.user_id AND eu.tenant_type='k12' AND eu.papel='professor')
+     AND EXISTS(SELECT 1 FROM public.professores pr WHERE pr.escola_id=v_escola_id AND pr.profile_id=p.user_id
+       AND (NOT cc_security.is_enforced(v_escola_id) OR EXISTS(
+         SELECT 1 FROM public.turmas t JOIN public.anos_letivos y ON y.id=t.session_id AND y.escola_id=t.escola_id
+         WHERE t.escola_id=v_escola_id AND t.ano_letivo_id=y.id AND t.ano_letivo=y.ano
+           AND cc_security.allowed_turma(v_escola_id,t.id,y.ano)
+           AND (t.professor_titular_id=pr.id OR EXISTS(SELECT 1 FROM public.turma_disciplinas td WHERE td.escola_id=t.escola_id AND td.turma_id=t.id AND td.professor_id=pr.id)
+             OR EXISTS(SELECT 1 FROM public.turma_disciplinas_professores tdp WHERE tdp.escola_id=t.escola_id AND tdp.turma_id=t.id AND tdp.professor_id=pr.id)))))
+   ORDER BY p.user_id;
+   RETURN;
+ END IF;
+ IF NOT v_service AND NOT v_global AND
+  (auth.uid() IS NULL OR v_escola_id IS NULL OR NOT EXISTS(
+    SELECT 1 FROM public.escola_users eu JOIN public.profiles a ON a.user_id=eu.user_id
+    WHERE eu.escola_id=v_escola_id AND eu.user_id=auth.uid() AND a.deleted_at IS NULL
+  )) THEN RETURN; END IF;
+ RETURN QUERY SELECT p.user_id,p.nome,p.email,p.telefone,p.role::text,p.numero_processo_login,p.escola_id,p.current_escola_id,p.created_at,u.last_sign_in_at
+ FROM public.profiles p LEFT JOIN auth.users u ON u.id=p.user_id
+ WHERE p.user_id=ANY(p_user_ids)
+ AND (v_global OR v_service OR EXISTS(SELECT 1 FROM public.escola_users eu WHERE eu.user_id=p.user_id AND eu.escola_id=v_escola_id));
+END $function$;
+NOTIFY pgrst,'reload schema';
+COMMIT;
```

# Approval — PR #662

run_id: 2adb3d25-a2a9-4e0c-982f-3e1229aea0b3
SHA256: 1c7b63749d75b10f154d5cd82beddeef84b4cd76ea876161be10332fb2da29f0
Scope: explicit user approval for homologation only; no activation or production.

```diff
diff --git a/supabase/ops/candidates/pedagogical_mixed_read_reconciliation.sql b/supabase/ops/candidates/pedagogical_mixed_read_reconciliation.sql
new file mode 100644
--- /dev/null
+++ b/supabase/ops/candidates/pedagogical_mixed_read_reconciliation.sql
@@ -0,0 +1,1151 @@
+-- PROPOSED ONLY. No remote changes or historical replay.
+BEGIN;
+SET LOCAL lock_timeout='5s';
+SET LOCAL statement_timeout='30s';
+DO $preflight$
+BEGIN
+ IF to_regprocedure('klasse_private.assert_pedagogical_private_reader(uuid,text)') IS NULL
+ OR to_regprocedure('public.klasse_pedagogical_backend_contract_v1(uuid)') IS NULL
+ OR to_regprocedure('klasse_private.pedagogical_domain_restricted(uuid)') IS NULL
+ OR to_regprocedure('klasse_private.pedagogical_academic_search(uuid,text,integer,double precision,timestamp with time zone,timestamp with time zone,uuid)') IS NOT NULL
+ OR (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=to_regprocedure('public.get_aluno_dossier_contextual(uuid,uuid,integer)')) IS DISTINCT FROM 'b63124c2ac8c55677f39bf0db1c5bb41'
+ OR (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=to_regprocedure('public.get_aluno_dossier(uuid,uuid)')) IS DISTINCT FROM '69360221fe8a56527257dbc0317ec6c5'
+ OR (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=to_regprocedure('public.get_aluno_timeline_360(uuid,uuid)')) IS DISTINCT FROM '016d1fce2d03f28a6d4dfcd3a80b8a9c'
+ OR (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=to_regprocedure('public.search_alunos_global_min(uuid,text,integer,double precision,timestamp with time zone,timestamp with time zone,uuid)')) IS DISTINCT FROM '22488f9b37e3e36212bb48b8b16cf6e9'
+ OR (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=to_regprocedure('public.search_alunos_global_min(uuid,text,integer)')) IS DISTINCT FROM '37470c0ea3cec6791ebdf1357fce6a93'
+ OR (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=to_regprocedure('public.search_alunos_global(uuid,text,integer)')) IS DISTINCT FROM '7096f0cf92661836572c2c8fc761b9a3'
+ OR (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=to_regprocedure('public.search_global_entities(uuid,text,text[],integer,double precision,timestamp with time zone,timestamp with time zone,uuid)')) IS DISTINCT FROM '3c263c1024e1b89d3ab01120d12ba5f5'
+ OR (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=to_regprocedure('public.tenant_profiles_by_ids(uuid[])')) IS DISTINCT FROM '2f9a31911c7c8ca1e5a71e0a1e23f1b7'
+ THEN RAISE EXCEPTION 'PEDAGOGICAL_MIXED_READ_BASELINE_CHANGED'; END IF;
+END $preflight$;
+
+-- Private helpers, invoked exclusively by existing SECURITY DEFINER entrypoints.
+CREATE FUNCTION klasse_private.assert_pedagogical_student_projection(p_school uuid)
+RETURNS void LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path='' AS $guard$
+BEGIN
+ PERFORM klasse_private.assert_pedagogical_private_reader(p_school,'students.read');
+ IF (public.klasse_pedagogical_backend_contract_v1(p_school)->>'privacy') IS DISTINCT FROM 'true'
+ THEN RAISE EXCEPTION 'PEDAGOGICAL_PRIVATE_READ_NOT_READY' USING ERRCODE='42501'; END IF;
+END $guard$;
+REVOKE ALL ON FUNCTION klasse_private.assert_pedagogical_student_projection(uuid) FROM PUBLIC,anon,authenticated,service_role;
+
+CREATE FUNCTION klasse_private.pedagogical_academic_search(p_school uuid,p_query text,p_limit integer,p_score double precision,p_updated timestamptz,p_created timestamptz,p_id uuid)
+RETURNS TABLE(id uuid,label text,score double precision,updated_at timestamptz,created_at timestamptz)
+LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path='' AS $academic$
+DECLARE v_query text; v_cursor boolean; v_limit integer;
+BEGIN
+ PERFORM klasse_private.assert_pedagogical_student_projection(p_school);
+ v_cursor:=p_score IS NOT NULL;
+ IF (v_cursor AND (p_updated IS NULL OR p_created IS NULL OR p_id IS NULL OR p_score NOT IN (1,2,3)))
+    OR (NOT v_cursor AND (p_updated IS NOT NULL OR p_created IS NOT NULL OR p_id IS NOT NULL))
+    OR length(coalesce(p_query,''))>120
+ THEN RAISE EXCEPTION 'PEDAGOGICAL_SEARCH_INVALID' USING ERRCODE='22023'; END IF;
+ v_query:=public.normalize_search_text(coalesce(p_query,''));
+ IF length(v_query)<2 THEN RETURN; END IF;
+ v_limit:=least(greatest(coalesce(p_limit,10),1),50);
+ RETURN QUERY
+ WITH ranked AS (
+  SELECT a.id,coalesce(nullif(a.nome_completo,''),a.nome) AS label,
+   CASE WHEN public.normalize_search_text(a.numero_processo)=v_query THEN 3::double precision
+        WHEN public.normalize_search_text(a.nome_completo,a.nome) LIKE v_query||'%' THEN 2::double precision
+        ELSE 1::double precision END AS score,
+   coalesce(a.updated_at,a.created_at) AS updated_at,a.created_at
+  FROM public.alunos a
+  WHERE a.escola_id=p_school AND a.deleted_at IS NULL
+   AND cc_security.allowed_aluno(p_school,a.id)
+   AND EXISTS (
+    SELECT 1 FROM public.matriculas m
+    JOIN public.turmas t ON t.id=m.turma_id AND t.escola_id=m.escola_id
+    JOIN public.anos_letivos y ON y.id=m.session_id AND y.escola_id=m.escola_id
+    WHERE m.escola_id=p_school AND m.aluno_id=a.id AND y.ativo AND y.arquivado_em IS NULL
+      AND m.ano_letivo=y.ano AND t.session_id=y.id AND t.ano_letivo_id=y.id AND t.ano_letivo=y.ano
+      AND cc_security.allowed_turma(p_school,t.id,y.ano))
+   AND strpos(public.normalize_search_text(a.nome_completo,a.nome,a.numero_processo),v_query)>0
+ )
+ SELECT r.id,r.label,r.score,r.updated_at,r.created_at FROM ranked r
+ WHERE NOT v_cursor OR (r.score,r.updated_at,r.created_at,r.id)<(p_score,p_updated,p_created,p_id)
+ ORDER BY r.score DESC,r.updated_at DESC,r.created_at DESC,r.id DESC LIMIT v_limit;
+END $academic$;
+REVOKE ALL ON FUNCTION klasse_private.pedagogical_academic_search(uuid,text,integer,double precision,timestamptz,timestamptz,uuid) FROM PUBLIC,anon,authenticated,service_role;
+
+CREATE FUNCTION klasse_private.pedagogical_academic_dossier(p_school uuid,p_aluno uuid,p_ano integer)
+RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path='' AS $academic$
+DECLARE v_profile jsonb; v_rows jsonb; v_current jsonb; v_year integer;
+BEGIN
+ PERFORM klasse_private.assert_pedagogical_student_projection(p_school);
+ IF p_aluno IS NULL OR NOT cc_security.allowed_aluno(p_school,p_aluno) THEN RETURN NULL; END IF;
+ SELECT jsonb_build_object('id',a.id,'escola_id',a.escola_id,'nome',a.nome,'nome_completo',a.nome_completo,'status',a.status,'numero_processo',a.numero_processo)
+ INTO v_profile FROM public.alunos a WHERE a.escola_id=p_school AND a.id=p_aluno AND a.deleted_at IS NULL;
+ IF v_profile IS NULL THEN RETURN NULL; END IF;
+ SELECT y.ano INTO v_year FROM public.anos_letivos y
+ WHERE y.escola_id=p_school AND ((p_ano IS NOT NULL AND y.ano=p_ano) OR (p_ano IS NULL AND y.ativo))
+ ORDER BY y.ano DESC,y.id LIMIT 1;
+ IF p_ano IS NOT NULL AND v_year IS NULL THEN RETURN NULL; END IF;
+ WITH scoped AS (
+  SELECT m.id,m.ano_letivo,m.status,m.data_matricula,m.numero_matricula,t.id AS turma_id,t.nome AS turma,t.turno,t.turma_codigo,
+     t.turma_code,c.nome AS classe,t.ano_letivo AS turma_ano_letivo,cu.nome AS curso,coalesce(cu.codigo,cu.course_code) AS curso_codigo,m.created_at
+  FROM public.matriculas m JOIN public.turmas t ON t.id=m.turma_id AND t.escola_id=m.escola_id
+  JOIN public.anos_letivos y ON y.id=m.session_id AND y.escola_id=m.escola_id
+  LEFT JOIN public.classes c ON c.id=t.classe_id AND c.escola_id=t.escola_id
+  LEFT JOIN public.cursos cu ON cu.id=t.curso_id AND cu.escola_id=t.escola_id
+  WHERE m.escola_id=p_school AND m.aluno_id=p_aluno AND m.ano_letivo=y.ano
+   AND t.session_id=y.id AND t.ano_letivo_id=y.id AND t.ano_letivo=y.ano
+   AND cc_security.allowed_turma(p_school,t.id,y.ano)
+  ORDER BY m.ano_letivo DESC,m.data_matricula DESC NULLS LAST,m.created_at DESC NULLS LAST,m.id DESC LIMIT 201
+ )
+ SELECT jsonb_agg(to_jsonb(s)-'created_at' ORDER BY ano_letivo DESC,data_matricula DESC NULLS LAST,created_at DESC NULLS LAST,id DESC),
+   (jsonb_agg(to_jsonb(s)-'created_at' ORDER BY data_matricula DESC NULLS LAST,created_at DESC NULLS LAST,id DESC)
+    FILTER (WHERE ano_letivo=v_year AND (p_ano IS NOT NULL OR status IN ('ativo','ativa','active'))))->0
+ INTO v_rows,v_current FROM scoped s;
+ IF coalesce(jsonb_array_length(v_rows),0)=0 OR (p_ano IS NOT NULL AND v_current IS NULL) THEN RETURN NULL; END IF;
+ IF jsonb_array_length(v_rows)>200 THEN RAISE EXCEPTION 'PEDAGOGICAL_DOSSIER_LIMIT' USING ERRCODE='22023'; END IF;
+ RETURN jsonb_build_object('perfil',v_profile,'historico',v_rows,'matricula_ativa',v_current,'ano_letivo_ativo',v_year,'financeiro',NULL,'academic_only',true);
+END $academic$;
+REVOKE ALL ON FUNCTION klasse_private.pedagogical_academic_dossier(uuid,uuid,integer) FROM PUBLIC,anon,authenticated,service_role;
+
+CREATE OR REPLACE FUNCTION public.get_aluno_dossier_contextual(p_escola_id uuid, p_aluno_id uuid, p_ano_letivo integer)
+ RETURNS jsonb
+ LANGUAGE plpgsql
+ SECURITY DEFINER
+ SET search_path TO 'public'
+AS $function$
+DECLARE
+  v_base jsonb;
+  v_matricula jsonb;
+  v_matricula_id uuid;
+  v_financeiro jsonb;
+BEGIN
+  IF klasse_private.pedagogical_domain_restricted(p_escola_id) THEN RETURN klasse_private.pedagogical_academic_dossier(p_escola_id,p_aluno_id,p_ano_letivo); END IF;
+  v_base := public.get_aluno_dossier(p_escola_id, p_aluno_id);
+  IF v_base IS NULL OR p_ano_letivo IS NULL THEN
+    RETURN v_base;
+  END IF;
+
+  SELECT to_jsonb(selected_matricula.*)
+    INTO v_matricula
+  FROM (
+    SELECT
+      m.id,
+      m.ano_letivo,
+      m.status,
+      m.data_matricula,
+      m.numero_matricula,
+      t.id AS turma_id,
+      t.nome AS turma,
+      t.turno,
+      t.turma_codigo,
+      t.turma_code,
+      c.nome AS classe,
+      t.ano_letivo AS turma_ano_letivo,
+      cu.nome AS curso,
+      COALESCE(cu.codigo, cu.course_code) AS curso_codigo
+    FROM public.matriculas m
+    LEFT JOIN public.turmas t ON t.id = m.turma_id
+    LEFT JOIN public.classes c ON c.id = t.classe_id
+    LEFT JOIN public.cursos cu ON cu.id = t.curso_id
+    WHERE m.aluno_id = p_aluno_id
+      AND m.escola_id = p_escola_id
+      AND m.ano_letivo = p_ano_letivo
+    ORDER BY m.data_matricula DESC NULLS LAST, m.created_at DESC NULLS LAST, m.id DESC
+    LIMIT 1
+  ) selected_matricula;
+
+  v_matricula_id := NULLIF(v_matricula->>'id', '')::uuid;
+
+  SELECT jsonb_build_object(
+    'total_previsto', COALESCE(SUM(m.valor_previsto), 0),
+    'total_pago', COALESCE(SUM(m.valor_pago_total), 0),
+    'total_em_atraso', COALESCE(SUM(
+      CASE
+        WHEN m.status <> 'pago' AND m.data_vencimento < CURRENT_DATE
+        THEN GREATEST(m.valor_previsto - m.valor_pago_total, 0)
+        ELSE 0
+      END
+    ), 0),
+    'mensalidades', COALESCE(jsonb_agg(jsonb_build_object(
+      'id', m.id,
+      'mes', m.mes_referencia,
+      'ano', m.ano_referencia,
+      'ano_letivo', m.ano_letivo,
+      'valor', m.valor_previsto,
+      'pago', m.valor_pago_total,
+      'status', m.status,
+      'vencimento', m.data_vencimento,
+      'pago_em', m.data_pagamento_efetiva
+    ) ORDER BY m.ano_referencia ASC, m.mes_referencia ASC, m.id ASC), '[]'::jsonb)
+  )
+    INTO v_financeiro
+  FROM public.mensalidades m
+  WHERE m.escola_id = p_escola_id
+    AND m.aluno_id = p_aluno_id
+    AND (m.status IS NULL OR m.status IN ('pendente', 'pago_parcial'));
+
+  v_base := jsonb_set(v_base, '{matricula_ativa}', COALESCE(v_matricula, 'null'::jsonb), true);
+  v_base := jsonb_set(v_base, '{ano_letivo_ativo}', to_jsonb(p_ano_letivo), true);
+  v_base := jsonb_set(v_base, '{financeiro}', COALESCE(v_financeiro, '{}'::jsonb), true);
+
+  RETURN v_base;
+END;
+$function$;
+
+CREATE OR REPLACE FUNCTION public.get_aluno_dossier(p_escola_id uuid, p_aluno_id uuid)
+ RETURNS jsonb
+ LANGUAGE plpgsql
+ SECURITY DEFINER
+ SET search_path TO ''
+AS $function$
+DECLARE
+  v_aluno jsonb;
+  v_matriculas jsonb;
+  v_financeiro jsonb;
+  v_ano_letivo int;
+  v_matricula_ativa jsonb;
+  v_matricula_ativa_id uuid;
+BEGIN
+  IF klasse_private.pedagogical_domain_restricted(p_escola_id) THEN RETURN klasse_private.pedagogical_academic_dossier(p_escola_id,p_aluno_id,NULL); END IF;
+  -- The RPC is called directly by authenticated clients. HTTP guards alone do
+  -- not protect it. Use live profile/membership, not the claimed role in JWT.
+  IF auth.uid() IS NULL OR p_escola_id IS NULL OR p_aluno_id IS NULL
+    OR NOT EXISTS (
+      SELECT 1 FROM public.profiles p
+      WHERE p.user_id = auth.uid() AND p.deleted_at IS NULL
+    )
+    OR NOT (
+      EXISTS (
+        SELECT 1 FROM public.profiles p
+        WHERE p.user_id = auth.uid() AND p.deleted_at IS NULL
+          AND p.role::text IN ('super_admin','global_admin')
+      )
+      OR (
+        public.current_tenant_escola_id() IS NOT DISTINCT FROM p_escola_id
+        AND EXISTS (
+          SELECT 1 FROM public.escola_users eu
+          WHERE eu.user_id = auth.uid() AND eu.escola_id = p_escola_id
+            AND eu.papel IN ('secretaria','secretaria_financeiro','admin_financeiro',
+              'admin','admin_escola','staff_admin','diretor','admin_secretaria',
+              'admin_secretario','financeiro')
+        )
+      )
+    )
+  THEN
+    RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501';
+  END IF;
+
+  -- Explicit fields consumed by the existing dossier and Balcao. Do not
+  -- serialize arbitrary JSON, identity internals, or future columns.
+  SELECT jsonb_build_object(
+    'id', a.id, 'escola_id', a.escola_id, 'nome', a.nome,
+    'nome_completo', a.nome_completo, 'foto_url', a.foto_url,
+    'status', a.status, 'numero_processo', a.numero_processo,
+    'bi_numero', a.bi_numero, 'data_nascimento', a.data_nascimento,
+    'encarregado_nome', a.encarregado_nome, 'responsavel', a.responsavel,
+    'encarregado_telefone', a.encarregado_telefone,
+    'telefone_responsavel', a.telefone_responsavel,
+    'responsavel_contato', a.responsavel_contato,
+    'endereco', a.endereco, 'provincia', a.provincia
+  ) INTO v_aluno
+  FROM public.alunos a
+  WHERE a.id = p_aluno_id
+    AND a.escola_id = p_escola_id;
+
+  IF v_aluno IS NULL THEN
+    RETURN NULL;
+  END IF;
+
+  SELECT al.ano
+    INTO v_ano_letivo
+  FROM public.anos_letivos al
+  WHERE al.escola_id = p_escola_id
+    AND al.ativo = true
+  ORDER BY al.ano DESC NULLS LAST
+  LIMIT 1;
+
+  SELECT m.id, row_to_json(m.*)
+    INTO v_matricula_ativa_id, v_matricula_ativa
+  FROM (
+    SELECT
+      m.id,
+      m.ano_letivo,
+      m.status,
+      m.data_matricula,
+      m.numero_matricula,
+      t.id AS turma_id,
+      t.nome AS turma,
+      t.turno,
+      t.turma_codigo,
+      t.turma_code,
+      c.nome AS classe,
+      t.ano_letivo AS turma_ano_letivo,
+      cu.nome AS curso,
+      COALESCE(cu.codigo, cu.course_code) AS curso_codigo
+    FROM public.matriculas m
+    LEFT JOIN public.turmas t ON t.id = m.turma_id
+    LEFT JOIN public.classes c ON c.id = t.classe_id
+    LEFT JOIN public.cursos cu ON cu.id = t.curso_id
+    WHERE m.aluno_id = p_aluno_id
+      AND m.escola_id = p_escola_id
+      AND m.status IN ('ativo', 'ativa', 'active')
+      AND (v_ano_letivo IS NULL OR m.ano_letivo = v_ano_letivo)
+    ORDER BY m.data_matricula DESC NULLS LAST
+    LIMIT 1
+  ) m;
+
+  SELECT jsonb_agg(row_to_json(m.*) ORDER BY m.ano_letivo DESC, m.data_matricula DESC)
+    INTO v_matriculas
+  FROM (
+    SELECT
+      m.id,
+      m.ano_letivo,
+      m.status,
+      m.data_matricula,
+      m.numero_matricula,
+      t.id AS turma_id,
+      t.nome AS turma,
+      t.turno,
+      t.turma_codigo,
+      t.turma_code,
+      c.nome AS classe,
+      t.ano_letivo AS turma_ano_letivo,
+      cu.nome AS curso,
+      COALESCE(cu.codigo, cu.course_code) AS curso_codigo
+    FROM public.matriculas m
+    LEFT JOIN public.turmas t ON t.id = m.turma_id
+    LEFT JOIN public.classes c ON c.id = t.classe_id
+    LEFT JOIN public.cursos cu ON cu.id = t.curso_id
+    WHERE m.aluno_id = p_aluno_id
+      AND m.escola_id = p_escola_id
+    ORDER BY m.ano_letivo DESC, m.data_matricula DESC NULLS LAST
+  ) m;
+
+  SELECT jsonb_build_object(
+    'total_previsto', COALESCE(SUM(m.valor_previsto), 0),
+    'total_pago', COALESCE(SUM(m.valor_pago_total), 0),
+    'total_em_atraso', COALESCE(SUM(
+      CASE
+        WHEN m.status <> 'pago' AND m.data_vencimento < CURRENT_DATE
+        THEN (m.valor_previsto - m.valor_pago_total)
+        ELSE 0
+      END
+    ), 0),
+    'mensalidades', COALESCE(jsonb_agg(jsonb_build_object(
+      'id', m.id,
+      'mes', m.mes_referencia,
+      'ano', m.ano_referencia,
+      'valor', m.valor_previsto,
+      'pago', m.valor_pago_total,
+      'status', m.status,
+      'vencimento', m.data_vencimento,
+      'pago_em', m.data_pagamento_efetiva
+    ) ORDER BY m.ano_referencia DESC, m.mes_referencia DESC), '[]'::jsonb)
+  )
+  INTO v_financeiro
+  FROM public.mensalidades m
+  WHERE m.escola_id = p_escola_id
+    AND (
+      m.aluno_id = p_aluno_id
+      OR EXISTS (
+        SELECT 1
+        FROM public.matriculas mat
+        WHERE mat.id = m.matricula_id
+          AND mat.escola_id = p_escola_id
+          AND mat.aluno_id = p_aluno_id
+      )
+    );
+
+  RETURN jsonb_build_object(
+    'perfil', v_aluno,
+    'historico', COALESCE(v_matriculas, '[]'::jsonb),
+    'matricula_ativa', v_matricula_ativa,
+    'ano_letivo_ativo', v_ano_letivo,
+    'financeiro', COALESCE(v_financeiro, '{}'::jsonb)
+  );
+END;
+$function$;
+
+CREATE OR REPLACE FUNCTION public.get_aluno_timeline_360(p_escola_id uuid, p_aluno_id uuid)
+ RETURNS jsonb
+ LANGUAGE plpgsql
+ SECURITY DEFINER
+ SET search_path TO 'public'
+AS $function$
+BEGIN
+  IF klasse_private.pedagogical_domain_restricted(p_escola_id) THEN RAISE EXCEPTION 'PEDAGOGICAL_MIXED_TIMELINE_FORBIDDEN' USING ERRCODE='42501'; END IF;
+  IF auth.uid() IS NULL OR p_escola_id IS NULL OR p_aluno_id IS NULL THEN
+    RAISE EXCEPTION 'AUTH: acesso não autorizado ao dossier.'
+      USING ERRCODE = '42501';
+  END IF;
+
+  IF NOT COALESCE(
+    public.user_has_role_in_school(
+      p_escola_id,
+      ARRAY[
+        'admin', 'admin_escola', 'staff_admin', 'admin_secretaria',
+        'admin_secretario', 'diretor',
+        'secretaria', 'secretaria_financeiro', 'admin_financeiro'
+      ]::text[]
+    ),
+    FALSE
+  ) THEN
+    RAISE EXCEPTION 'AUTH: acesso não autorizado ao dossier.'
+      USING ERRCODE = '42501';
+  END IF;
+
+  IF NOT EXISTS (
+    SELECT 1
+    FROM public.alunos a
+    WHERE a.id = p_aluno_id
+      AND a.escola_id = p_escola_id
+  ) THEN
+    RAISE EXCEPTION 'AUTH: aluno não pertence à escola autorizada.'
+      USING ERRCODE = '42501';
+  END IF;
+
+  RETURN (
+    WITH matriculas_ranked AS (
+      SELECT
+        m.id,
+        m.escola_id,
+        m.aluno_id,
+        m.ano_letivo,
+        m.numero_matricula,
+        m.status,
+        m.data_matricula,
+        ROW_NUMBER() OVER (
+          PARTITION BY m.escola_id, m.aluno_id, m.ano_letivo
+          ORDER BY m.data_matricula DESC NULLS LAST, m.created_at DESC NULLS LAST, m.id DESC
+        ) AS rn
+      FROM public.matriculas m
+      WHERE m.escola_id = p_escola_id
+        AND m.aluno_id = p_aluno_id
+        AND m.ano_letivo IS NOT NULL
+    ),
+    matriculas_base AS (
+      SELECT
+        id,
+        ano_letivo,
+        numero_matricula,
+        status,
+        data_matricula
+      FROM matriculas_ranked
+      WHERE rn = 1
+    ),
+    anos_base AS (
+      SELECT DISTINCT ano_letivo
+      FROM (
+        SELECT mb.ano_letivo FROM matriculas_base mb
+        UNION ALL
+        SELECT ha.ano_letivo
+        FROM public.historico_anos ha
+        WHERE ha.escola_id = p_escola_id
+          AND ha.aluno_id = p_aluno_id
+          AND ha.ano_letivo IS NOT NULL
+        UNION ALL
+        SELECT m.ano_referencia
+        FROM public.mensalidades m
+        WHERE m.escola_id = p_escola_id
+          AND m.aluno_id = p_aluno_id
+          AND m.ano_referencia IS NOT NULL
+      ) years
+    ),
+    anos_enriquecidos AS (
+      SELECT
+        ab.ano_letivo,
+        al.id AS ano_letivo_id,
+        mb.id AS matricula_id,
+        mb.numero_matricula,
+        mb.status AS status_matricula,
+        mb.data_matricula
+      FROM anos_base ab
+      LEFT JOIN matriculas_base mb
+        ON mb.ano_letivo = ab.ano_letivo
+      LEFT JOIN LATERAL (
+        SELECT a.id
+        FROM public.anos_letivos a
+        WHERE a.escola_id = p_escola_id
+          AND a.ano = ab.ano_letivo
+        ORDER BY a.ativo DESC, a.updated_at DESC NULLS LAST, a.created_at DESC, a.id DESC
+        LIMIT 1
+      ) al ON TRUE
+    ),
+    academico AS (
+      SELECT
+        ha.ano_letivo,
+        ROUND(AVG(COALESCE(ha.media_geral, hd.nota_media_ano))::numeric, 2) AS media_geral,
+        (
+          ARRAY_AGG(ha.resultado_final ORDER BY ha.data_fechamento DESC NULLS LAST, ha.id DESC)
+        )[1] AS estado_final,
+        COALESCE(
+          jsonb_agg(
+            jsonb_build_object(
+              'disciplina_id', kd.disciplina_id,
+              'disciplina_nome', kd.disciplina_nome,
+              'media_final', kd.media_final,
+              'resultado', kd.resultado,
+              'em_risco', kd.em_risco
+            )
+            ORDER BY kd.prioridade, kd.media_final DESC NULLS LAST, kd.disciplina_nome
+          ) FILTER (WHERE kd.disciplina_id IS NOT NULL),
+          '[]'::jsonb
+        ) AS disciplinas_chave
+      FROM public.historico_anos ha
+      LEFT JOIN LATERAL (
+        SELECT AVG(hd.media_final) AS nota_media_ano
+        FROM public.historico_disciplinas hd
+        WHERE hd.historico_ano_id = ha.id
+      ) hd ON TRUE
+      LEFT JOIN LATERAL (
+        SELECT
+          hdx.disciplina_id,
+          dc.nome AS disciplina_nome,
+          ROUND(hdx.media_final::numeric, 2) AS media_final,
+          hdx.resultado AS resultado,
+          COALESCE(hdx.media_final, 0) < 10 OR COALESCE(LOWER(hdx.resultado), '') LIKE '%reprov%' AS em_risco,
+          CASE
+            WHEN LOWER(COALESCE(dc.nome, '')) LIKE '%portug%' THEN 1
+            WHEN LOWER(COALESCE(dc.nome, '')) LIKE '%matem%' THEN 2
+            WHEN LOWER(COALESCE(dc.nome, '')) LIKE '%fisic%' THEN 3
+            WHEN LOWER(COALESCE(dc.nome, '')) LIKE '%quim%' THEN 4
+            WHEN LOWER(COALESCE(dc.nome, '')) LIKE '%biolog%' THEN 5
+            ELSE 99
+          END AS prioridade
+        FROM public.historico_disciplinas hdx
+        LEFT JOIN public.disciplinas_catalogo dc
+          ON dc.id = hdx.disciplina_id
+        WHERE hdx.historico_ano_id = ha.id
+        ORDER BY prioridade, hdx.media_final DESC NULLS LAST, dc.nome
+        LIMIT 8
+      ) kd ON TRUE
+      WHERE ha.escola_id = p_escola_id
+        AND ha.aluno_id = p_aluno_id
+      GROUP BY ha.ano_letivo
+    ),
+    presenca_snapshot AS (
+      SELECT
+        m.ano_letivo,
+        SUM(fsp.faltas) AS faltas,
+        SUM(fsp.presencas) AS presencas,
+        SUM(fsp.aulas_previstas) AS aulas_previstas,
+        ROUND(AVG(fsp.frequencia_min_percent)::numeric, 2) AS frequencia_min_percent
+      FROM public.frequencia_status_periodo fsp
+      INNER JOIN public.matriculas m
+        ON m.id = fsp.matricula_id
+       AND m.escola_id = p_escola_id
+       AND m.aluno_id = p_aluno_id
+       AND m.ano_letivo IS NOT NULL
+      WHERE fsp.escola_id = p_escola_id
+        AND fsp.aluno_id = p_aluno_id
+      GROUP BY m.ano_letivo
+    ),
+    presenca_fallback AS (
+      SELECT
+        m.ano_letivo,
+        COUNT(*) FILTER (WHERE COALESCE(f.status, '') IN ('falta', 'ausente'))::int AS faltas,
+        COUNT(*) FILTER (WHERE COALESCE(f.status, '') IN ('presente', 'presenca'))::int AS presencas,
+        COUNT(*)::int AS aulas_previstas
+      FROM public.frequencias f
+      INNER JOIN public.matriculas m
+        ON m.id = f.matricula_id
+       AND m.escola_id = p_escola_id
+       AND m.aluno_id = p_aluno_id
+       AND m.ano_letivo IS NOT NULL
+      WHERE f.escola_id = p_escola_id
+      GROUP BY m.ano_letivo
+    ),
+    financeiro_mensalidades AS (
+      SELECT
+        COALESCE(m.ano_referencia, mb.ano_letivo) AS ano_letivo,
+        SUM(COALESCE(m.valor_previsto, m.valor, 0)) AS total_previsto,
+        SUM(COALESCE(m.valor_pago_total, 0)) AS total_pago_mensalidades,
+        SUM(
+          CASE
+            WHEN COALESCE(m.status, '') <> 'pago'
+             AND m.data_vencimento < CURRENT_DATE
+            THEN GREATEST(COALESCE(m.valor_previsto, m.valor, 0) - COALESCE(m.valor_pago_total, 0), 0)
+            ELSE 0
+          END
+        ) AS total_em_atraso,
+        COUNT(*) FILTER (
+          WHERE COALESCE(m.status, '') <> 'pago'
+            AND m.data_vencimento < CURRENT_DATE
+        )::int AS mensalidades_em_atraso
+      FROM public.mensalidades m
+      LEFT JOIN matriculas_base mb
+        ON mb.id = m.matricula_id
+      WHERE m.escola_id = p_escola_id
+        AND m.aluno_id = p_aluno_id
+      GROUP BY COALESCE(m.ano_referencia, mb.ano_letivo)
+    ),
+    financeiro_pagamentos AS (
+      SELECT
+        COALESCE(m.ano_referencia, mb.ano_letivo, EXTRACT(YEAR FROM p.data_pagamento)::int) AS ano_letivo,
+        SUM(
+          CASE
+            WHEN COALESCE(p.status, '') IN ('pago', 'confirmado', 'concluido', 'aprovado')
+            THEN COALESCE(p.valor_pago, 0)
+            ELSE 0
+          END
+        ) AS total_pago_pagamentos,
+        COALESCE(
+          jsonb_agg(
+            jsonb_build_object(
+              'pagamento_id', p.id,
+              'data_pagamento', p.data_pagamento,
+              'valor_pago', p.valor_pago,
+              'metodo', COALESCE(p.metodo_pagamento, p.metodo),
+              'status', p.status
+            )
+            ORDER BY p.data_pagamento DESC NULLS LAST, p.created_at DESC
+          ) FILTER (WHERE p.id IS NOT NULL),
+          '[]'::jsonb
+        ) AS pagamentos_ordenados
+      FROM public.pagamentos p
+      LEFT JOIN public.mensalidades m
+        ON m.id = p.mensalidade_id
+       AND m.escola_id = p_escola_id
+      LEFT JOIN matriculas_base mb
+        ON mb.id = m.matricula_id
+      WHERE p.escola_id = p_escola_id
+        AND (
+          p.aluno_id = p_aluno_id
+          OR m.aluno_id = p_aluno_id
+        )
+      GROUP BY COALESCE(m.ano_referencia, mb.ano_letivo, EXTRACT(YEAR FROM p.data_pagamento)::int)
+    )
+    SELECT COALESCE(
+      jsonb_agg(
+        jsonb_build_object(
+          'ano_letivo', ae.ano_letivo,
+          'ano_letivo_id', ae.ano_letivo_id,
+          'matricula', jsonb_build_object(
+            'matricula_id', ae.matricula_id,
+            'numero_matricula', ae.numero_matricula,
+            'status', ae.status_matricula,
+            'data_matricula', ae.data_matricula
+          ),
+          'academico', jsonb_build_object(
+            'media_geral', ac.media_geral,
+            'estado_final', ac.estado_final,
+            'disciplinas_chave', COALESCE(ac.disciplinas_chave, '[]'::jsonb)
+          ),
+          'presenca', jsonb_build_object(
+            'fonte', CASE WHEN ps.ano_letivo IS NOT NULL THEN 'snapshot_frequencia_status_periodo' ELSE 'fallback_frequencias' END,
+            'faltas', COALESCE(ps.faltas, pf.faltas, 0),
+            'presencas', COALESCE(ps.presencas, pf.presencas, 0),
+            'aulas_previstas', COALESCE(ps.aulas_previstas, pf.aulas_previstas, 0),
+            'frequencia_min_percent', COALESCE(ps.frequencia_min_percent, 75),
+            'percentual_presenca',
+              CASE
+                WHEN COALESCE(ps.aulas_previstas, pf.aulas_previstas, 0) > 0 THEN
+                  ROUND((COALESCE(ps.presencas, pf.presencas, 0)::numeric / COALESCE(ps.aulas_previstas, pf.aulas_previstas, 0)::numeric) * 100, 2)
+                ELSE NULL
+              END
+          ),
+          'financeiro', jsonb_build_object(
+            'total_previsto', COALESCE(fm.total_previsto, 0),
+            'total_pago', GREATEST(COALESCE(fm.total_pago_mensalidades, 0), COALESCE(fp.total_pago_pagamentos, 0)),
+            'total_em_atraso', COALESCE(fm.total_em_atraso, 0),
+            'mensalidades_em_atraso', COALESCE(fm.mensalidades_em_atraso, 0),
+            'ultimos_pagamentos', COALESCE((
+              SELECT jsonb_agg(up.item ORDER BY up.pos)
+              FROM (
+                SELECT value AS item, ordinality AS pos
+                FROM jsonb_array_elements(COALESCE(fp.pagamentos_ordenados, '[]'::jsonb)) WITH ORDINALITY
+                ORDER BY ordinality
+                LIMIT 3
+              ) up
+            ), '[]'::jsonb)
+          )
+        )
+        ORDER BY ae.ano_letivo ASC
+      ),
+      '[]'::jsonb
+    )
+    FROM anos_enriquecidos ae
+    LEFT JOIN academico ac
+      ON ac.ano_letivo = ae.ano_letivo
+    LEFT JOIN presenca_snapshot ps
+      ON ps.ano_letivo = ae.ano_letivo
+    LEFT JOIN presenca_fallback pf
+      ON pf.ano_letivo = ae.ano_letivo
+    LEFT JOIN financeiro_mensalidades fm
+      ON fm.ano_letivo = ae.ano_letivo
+    LEFT JOIN financeiro_pagamentos fp
+      ON fp.ano_letivo = ae.ano_letivo
+  );
+END;
+$function$;
+
+CREATE OR REPLACE FUNCTION public.search_alunos_global_min(p_escola_id uuid, p_query text, p_limit integer DEFAULT 10, p_cursor_score double precision DEFAULT NULL::double precision, p_cursor_updated_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_cursor_created_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_cursor_id uuid DEFAULT NULL::uuid)
+ RETURNS TABLE(id uuid, label text, type text, highlight text, score double precision, updated_at timestamp with time zone, created_at timestamp with time zone)
+ LANGUAGE plpgsql
+ SECURITY DEFINER
+ SET search_path TO 'public'
+AS $function$
+DECLARE
+  v_query text := coalesce(trim(p_query), '');
+  v_limit int := LEAST(GREATEST(coalesce(p_limit, 10), 1), 50);
+  v_tsquery tsquery := NULL;
+  v_tokens text[];
+  v_tsquery_text text;
+  v_has_cursor boolean :=
+    p_cursor_score IS NOT NULL
+    AND p_cursor_updated_at IS NOT NULL
+    AND p_cursor_created_at IS NOT NULL
+    AND p_cursor_id IS NOT NULL;
+BEGIN
+  IF klasse_private.pedagogical_domain_restricted(p_escola_id) THEN RETURN QUERY SELECT s.id,s.label,'aluno'::text,s.label,s.score,s.updated_at,s.created_at FROM klasse_private.pedagogical_academic_search(p_escola_id,p_query,p_limit,p_cursor_score,p_cursor_updated_at,p_cursor_created_at,p_cursor_id) s; RETURN; END IF;
+  IF p_escola_id IS DISTINCT FROM public.current_tenant_escola_id() THEN
+    RAISE EXCEPTION 'forbidden';
+  END IF;
+
+  IF v_query = '' OR length(v_query) < 2 THEN
+    RETURN;
+  END IF;
+
+  v_query := replace(v_query, '''', ' ');
+
+  v_tokens := regexp_split_to_array(regexp_replace(v_query, '\\s+', ' ', 'g'), ' ');
+  v_tsquery_text := array_to_string(
+    ARRAY(
+      SELECT regexp_replace(t, '[^[:alnum:]_]+', '', 'g') || ':*'
+      FROM unnest(v_tokens) t
+      WHERE length(t) > 0
+    ),
+    ' & '
+  );
+
+  IF v_tsquery_text <> '' THEN
+    v_tsquery := to_tsquery('simple', v_tsquery_text);
+  END IF;
+
+  RETURN QUERY
+  WITH base AS (
+    SELECT
+      a.id,
+      coalesce(a.nome_completo, a.nome) AS nome,
+      coalesce(a.updated_at, a.created_at) AS updated_at_sort,
+      a.created_at,
+      GREATEST(
+        CASE
+          WHEN v_tsquery IS NULL THEN 0
+          ELSE ts_rank(to_tsvector('simple', a.search_text), v_tsquery)
+        END,
+        similarity(coalesce(a.nome_completo, a.nome), v_query),
+        similarity(coalesce(a.numero_processo, ''), v_query)
+      ) AS score
+    FROM public.alunos a
+    WHERE a.escola_id = p_escola_id
+      AND a.deleted_at IS NULL
+      AND (
+        (v_tsquery IS NOT NULL AND to_tsvector('simple', a.search_text) @@ v_tsquery)
+        OR similarity(coalesce(a.nome_completo, a.nome), v_query) > 0.2
+        OR similarity(coalesce(a.numero_processo, ''), v_query) > 0.25
+      )
+  ),
+  filtered AS (
+    SELECT *
+    FROM base
+    WHERE NOT v_has_cursor
+       OR (score, updated_at_sort, created_at, id)
+          < (p_cursor_score, p_cursor_updated_at, p_cursor_created_at, p_cursor_id)
+  ),
+  candidates AS (
+    SELECT *
+    FROM filtered
+    ORDER BY score DESC, updated_at_sort DESC, created_at DESC, id DESC
+    LIMIT v_limit
+  )
+  SELECT
+    c.id,
+    c.nome AS label,
+    'aluno'::text AS type,
+    c.nome AS highlight,
+    c.score,
+    c.updated_at_sort AS updated_at,
+    c.created_at
+  FROM candidates c
+  ORDER BY c.score DESC, c.updated_at_sort DESC, c.created_at DESC, c.id DESC;
+END;
+$function$;
+
+CREATE OR REPLACE FUNCTION public.search_alunos_global_min(p_escola_id uuid, p_query text, p_limit integer DEFAULT 10)
+ RETURNS TABLE(id uuid, label text, type text, highlight text)
+ LANGUAGE plpgsql
+ SECURITY DEFINER
+ SET search_path TO 'public', 'extensions'
+AS $function$
+DECLARE
+  v_query text := coalesce(trim(p_query), '');
+  v_limit int := LEAST(GREATEST(coalesce(p_limit, 10), 1), 50);
+  v_tsquery tsquery := NULL;
+  v_tokens text[];
+  v_tsquery_text text;
+BEGIN
+  IF klasse_private.pedagogical_domain_restricted(p_escola_id) THEN RETURN QUERY SELECT s.id,s.label,'aluno'::text,s.label FROM klasse_private.pedagogical_academic_search(p_escola_id,p_query,p_limit,NULL,NULL,NULL,NULL) s; RETURN; END IF;
+  IF p_escola_id IS DISTINCT FROM public.current_tenant_escola_id() THEN
+    RAISE EXCEPTION 'forbidden';
+  END IF;
+
+  IF v_query = '' OR length(v_query) < 2 THEN
+    RETURN;
+  END IF;
+
+  v_query := replace(v_query, '''', ' ');
+
+  v_tokens := regexp_split_to_array(regexp_replace(v_query, '\\s+', ' ', 'g'), ' ');
+  v_tsquery_text := array_to_string(
+    ARRAY(
+      SELECT regexp_replace(t, '[^[:alnum:]_]+', '', 'g') || ':*'
+      FROM unnest(v_tokens) t
+      WHERE length(t) > 0
+    ),
+    ' & '
+  );
+
+  IF v_tsquery_text <> '' THEN
+    v_tsquery := to_tsquery('simple', v_tsquery_text);
+  END IF;
+
+  RETURN QUERY
+  WITH candidates AS (
+    SELECT
+      a.id,
+      coalesce(a.nome_completo, a.nome) AS nome,
+      a.updated_at,
+      a.created_at,
+      GREATEST(
+        CASE
+          WHEN v_tsquery IS NULL THEN 0
+          ELSE ts_rank(to_tsvector('simple', a.search_text), v_tsquery)
+        END,
+        similarity(coalesce(a.nome_completo, a.nome), v_query),
+        similarity(coalesce(a.numero_processo, ''), v_query)
+      ) AS score
+    FROM public.alunos a
+    WHERE a.escola_id = p_escola_id
+      AND a.deleted_at IS NULL
+      AND (
+        (v_tsquery IS NOT NULL AND to_tsvector('simple', a.search_text) @@ v_tsquery)
+        OR similarity(coalesce(a.nome_completo, a.nome), v_query) > 0.2
+        OR similarity(coalesce(a.numero_processo, ''), v_query) > 0.25
+      )
+    ORDER BY score DESC, a.updated_at DESC NULLS LAST, a.created_at DESC, a.id DESC
+    LIMIT v_limit
+  )
+  SELECT
+    c.id,
+    c.nome AS label,
+    'aluno'::text AS type,
+    c.nome AS highlight
+  FROM candidates c
+  ORDER BY c.score DESC, c.updated_at DESC NULLS LAST, c.created_at DESC, c.id DESC;
+END;
+$function$;
+
+CREATE OR REPLACE FUNCTION public.search_alunos_global(p_escola_id uuid, p_query text, p_limit integer DEFAULT 10)
+ RETURNS TABLE(id uuid, nome text, processo text, turma text, status text, aluno_status text, turma_id uuid, aluno_bi text)
+ LANGUAGE plpgsql
+ SECURITY DEFINER
+ SET search_path TO 'public', 'extensions'
+AS $function$
+DECLARE
+  v_query text := coalesce(trim(p_query), '');
+  v_limit int := LEAST(GREATEST(coalesce(p_limit, 10), 1), 50);
+  v_tsquery tsquery := NULL;
+  v_tokens text[];
+  v_tsquery_text text;
+BEGIN
+  IF klasse_private.pedagogical_domain_restricted(p_escola_id) THEN RAISE EXCEPTION 'PEDAGOGICAL_USE_MINIMAL_SEARCH' USING ERRCODE='42501'; END IF;
+  IF p_escola_id IS DISTINCT FROM public.current_tenant_escola_id() THEN
+    RAISE EXCEPTION 'forbidden';
+  END IF;
+
+  IF v_query = '' OR length(v_query) < 2 THEN
+    RETURN;
+  END IF;
+
+  v_query := replace(v_query, '''', ' ');
+
+  v_tokens := regexp_split_to_array(regexp_replace(v_query, '\\s+', ' ', 'g'), ' ');
+  v_tsquery_text := array_to_string(
+    ARRAY(
+      SELECT regexp_replace(t, '[^[:alnum:]_]+', '', 'g') || ':*'
+      FROM unnest(v_tokens) t
+      WHERE length(t) > 0
+    ),
+    ' & '
+  );
+
+  IF v_tsquery_text <> '' THEN
+    v_tsquery := to_tsquery('simple', v_tsquery_text);
+  END IF;
+
+  RETURN QUERY
+  WITH candidates AS (
+    SELECT
+      a.id,
+      coalesce(a.nome_completo, a.nome) AS nome,
+      a.numero_processo AS processo,
+      a.status AS aluno_status,
+      a.bi_numero AS aluno_bi,
+      a.updated_at,
+      a.created_at,
+      GREATEST(
+        CASE
+          WHEN v_tsquery IS NULL THEN 0
+          ELSE ts_rank(to_tsvector('simple', a.search_text), v_tsquery)
+        END,
+        similarity(coalesce(a.nome_completo, a.nome), v_query),
+        similarity(coalesce(a.numero_processo, ''), v_query),
+        similarity(coalesce(a.bi_numero, ''), v_query)
+      ) AS score
+    FROM public.alunos a
+    WHERE a.escola_id = p_escola_id
+      AND a.deleted_at IS NULL
+      AND (
+        (v_tsquery IS NOT NULL AND to_tsvector('simple', a.search_text) @@ v_tsquery)
+        OR similarity(coalesce(a.nome_completo, a.nome), v_query) > 0.2
+        OR similarity(coalesce(a.numero_processo, ''), v_query) > 0.25
+        OR similarity(coalesce(a.bi_numero, ''), v_query) > 0.25
+      )
+    ORDER BY score DESC, a.updated_at DESC NULLS LAST, a.created_at DESC, a.id DESC
+    LIMIT v_limit
+  )
+  SELECT
+    c.id,
+    c.nome,
+    c.processo,
+    coalesce(t.nome, 'Sem turma') AS turma,
+    coalesce(m.status, 'sem_matricula') AS status,
+    c.aluno_status,
+    t.id AS turma_id,
+    c.aluno_bi
+  FROM candidates c
+  LEFT JOIN LATERAL (
+    SELECT m.turma_id, m.status, m.data_matricula, m.created_at
+    FROM public.matriculas m
+    WHERE m.aluno_id = c.id
+      AND m.escola_id = p_escola_id
+    ORDER BY m.data_matricula DESC NULLS LAST, m.created_at DESC
+    LIMIT 1
+  ) m ON TRUE
+  LEFT JOIN public.turmas t ON t.id = m.turma_id
+  ORDER BY c.score DESC, c.updated_at DESC NULLS LAST, c.created_at DESC, c.id DESC;
+END;
+$function$;
+
+CREATE OR REPLACE FUNCTION public.search_global_entities(p_escola_id uuid, p_query text, p_types text[] DEFAULT NULL::text[], p_limit integer DEFAULT 10, p_cursor_score double precision DEFAULT NULL::double precision, p_cursor_updated_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_cursor_created_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_cursor_id uuid DEFAULT NULL::uuid)
+ RETURNS TABLE(id uuid, type text, label text, highlight text, score double precision, updated_at timestamp with time zone, created_at timestamp with time zone)
+ LANGUAGE plpgsql
+ SECURITY DEFINER
+ SET search_path TO 'public', 'extensions'
+AS $function$
+#variable_conflict use_column
+declare
+  v_query text := coalesce(trim(p_query), '');
+  v_clean_query text;
+  v_limit int := least(greatest(coalesce(p_limit, 10), 1), 50);
+  v_tsquery tsquery := null;
+  v_tokens text[];
+  v_tsquery_text text;
+  v_has_cursor boolean :=
+    p_cursor_score is not null
+    and p_cursor_updated_at is not null
+    and p_cursor_created_at is not null
+    and p_cursor_id is not null;
+  v_types text[] := null;
+  v_roles text[] := array[]::text[];
+  v_allowed_types text[] := array[]::text[];
+begin
+  IF klasse_private.pedagogical_domain_restricted(p_escola_id) THEN
+   IF p_types IS NULL OR cardinality(p_types)<>1 OR p_types[1] IS DISTINCT FROM 'aluno'
+   THEN RAISE EXCEPTION 'PEDAGOGICAL_SEARCH_SCOPE' USING ERRCODE='42501'; END IF;
+   RETURN QUERY SELECT s.id,'aluno'::text,s.label,s.label,s.score,s.updated_at,s.created_at FROM klasse_private.pedagogical_academic_search(p_escola_id,p_query,p_limit,p_cursor_score,p_cursor_updated_at,p_cursor_created_at,p_cursor_id) s;
+   RETURN;
+ END IF;
+  if not public.has_access_to_escola_fast(p_escola_id) then
+    raise exception 'forbidden';
+  end if;
+
+  if v_query = '' or length(v_query) < 2 then
+    return;
+  end if;
+
+  v_clean_query := public.unaccent(v_query);
+  v_clean_query := replace(v_clean_query, '''', ' ');
+
+  if p_types is not null then
+    select array_agg(distinct lower(trim(t)))
+      into v_types
+      from unnest(p_types) t
+     where length(trim(t)) > 0;
+  end if;
+
+  -- Roles come from server-owned school membership, not portal flags or client p_types.
+  -- Deliberately exclude professor/aluno access to school-wide personal search
+  -- until scoped (class/self) search has its own explicit authorization.
+  select coalesce(array_agg(distinct lower(trim(role_name))), array[]::text[])
+    into v_roles
+  from (
+    select eu.papel as role_name from public.escola_users eu
+      where eu.escola_id = p_escola_id and eu.user_id = auth.uid()
+    union all
+    select eu.role from public.escola_users eu
+      where eu.escola_id = p_escola_id and eu.user_id = auth.uid()
+  ) memberships
+  where role_name is not null and btrim(role_name) <> '';
+
+  -- Access to the Command Center global index is available to every verified
+  -- K12 internal operator, excluding student and teacher identities. Keep the
+  -- tenant boundary in has_access_to_escola_fast and the live escola_users record.
+  if v_roles && array[
+       'admin','admin_escola','staff_admin','diretor','super_admin',
+       'secretaria','admin_secretaria','secretaria_financeiro',
+       'admin_financeiro','financeiro'
+     ]::text[] or public.check_super_admin_role() then
+    v_allowed_types := array['aluno','matricula','turma','documento','candidatura',
+      'mensalidade','pagamento','recibo','professor','classe','curso','usuario'];
+  end if;
+
+  -- No implicit "all": NULL, empty, unknown, or mixed authorized/unauthorized
+  -- requests must not fall back to searching all SECURITY DEFINER views.
+  if coalesce(cardinality(v_types), 0) = 0
+     or exists (
+       select 1 from unnest(v_types) as requested(kind)
+       where not (requested.kind = any(v_allowed_types))
+     )
+  then
+    raise exception 'forbidden' using errcode = '42501';
+  end if;
+
+  v_tokens := regexp_split_to_array(regexp_replace(v_clean_query, '\\s+', ' ', 'g'), ' ');
+  v_tsquery_text := array_to_string(
+    array(
+      select regexp_replace(t, '[^[:alnum:]_]+', '', 'g') || ':*'
+      from unnest(v_tokens) t
+      where length(t) > 0
+    ),
+    ' & '
+  );
+
+  if v_tsquery_text <> '' then
+    v_tsquery := to_tsquery('simple', v_tsquery_text);
+  end if;
+
+  return query
+  with base as (
+    select * from public.vw_search_alunos
+    union all select * from public.vw_search_turmas
+    union all select * from public.vw_search_matriculas
+    union all select * from public.vw_search_candidaturas
+    union all select * from public.vw_search_documentos
+    union all select * from public.vw_search_mensalidades
+    union all select * from public.vw_search_pagamentos
+    union all select * from public.vw_search_recibos
+    union all select * from public.vw_search_professores
+    union all select * from public.vw_search_cursos
+    union all select * from public.vw_search_classes
+    union all select * from public.vw_search_usuarios
+  ),
+  ranked as (
+    select
+      b.id,
+      b.type,
+      b.label,
+      b.highlight,
+      b.search_text,
+      b.updated_at,
+      b.created_at,
+      greatest(
+        case
+          when v_tsquery is null then 0::real
+          else ts_rank(
+            to_tsvector('simple', public.unaccent(coalesce(b.search_text, ''))),
+            v_tsquery
+          )
+        end,
+        similarity(public.unaccent(coalesce(b.label, '')), v_clean_query),
+        similarity(public.unaccent(coalesce(b.highlight, '')), v_clean_query)
+      )::double precision as score
+    from base b
+    where b.escola_id = p_escola_id
+      and (v_types is null or b.type = any(v_types))
+      and (
+        (
+          v_tsquery is not null
+          and to_tsvector('simple', public.unaccent(coalesce(b.search_text, ''))) @@ v_tsquery
+        )
+        or similarity(public.unaccent(coalesce(b.label, '')), v_clean_query) > 0.15
+        or similarity(public.unaccent(coalesce(b.highlight, '')), v_clean_query) > 0.2
+      )
+  ),
+  filtered as (
+    select r.*
+    from ranked r
+    where not v_has_cursor
+       or (score, updated_at, created_at, id)
+          < (p_cursor_score, p_cursor_updated_at, p_cursor_created_at, p_cursor_id)
+  ),
+  candidates as (
+    select f.*
+    from filtered f
+    order by score desc, updated_at desc, created_at desc, id desc
+    limit v_limit
+  )
+  select
+    c.id,
+    c.type,
+    c.label,
+    c.highlight,
+    c.score,
+    c.updated_at,
+    c.created_at
+  from candidates c
+  order by c.score desc, c.updated_at desc, c.created_at desc, c.id desc;
+end;
+$function$;
+
+CREATE OR REPLACE FUNCTION public.tenant_profiles_by_ids(p_user_ids uuid[])
+ RETURNS TABLE(user_id uuid, nome text, email text, telefone text, role text, numero_processo_login text, escola_id uuid, current_escola_id uuid, created_at timestamp with time zone, last_login timestamp with time zone)
+ LANGUAGE plpgsql
+ SECURITY DEFINER
+ SET search_path TO ''
+AS $function$
+DECLARE v_escola_id uuid:=public.current_tenant_escola_id();
+ v_global boolean:=public.check_super_admin_role(); v_service boolean:=COALESCE(auth.role()='service_role',false);
+BEGIN
+  IF NOT v_service AND klasse_private.pedagogical_domain_restricted(v_escola_id) THEN
+   IF v_escola_id IS NULL OR coalesce(cardinality(p_user_ids),0)>100
+   THEN RAISE EXCEPTION 'PEDAGOGICAL_PROFILE_SCOPE' USING ERRCODE='42501'; END IF;
+   IF NOT EXISTS (
+     SELECT 1 FROM (SELECT klasse_private.institutional_membership_authority(v_escola_id) a) x
+     WHERE a->>'user_id'=auth.uid()::text AND a->>'school_id'=v_escola_id::text
+       AND a->>'membership_role'='diretor_pedagogico'
+       AND ((a->'capabilities' ? 'teachers.read') OR ((a->'capabilities' ? 'exams.review') AND (a->'capabilities' ? 'exams.approve')))
+   ) THEN RAISE EXCEPTION 'PEDAGOGICAL_PROFILE_FORBIDDEN' USING ERRCODE='42501'; END IF;
+   RETURN QUERY SELECT p.user_id,p.nome,NULL::text,NULL::text,NULL::text,NULL::text,NULL::uuid,NULL::uuid,NULL::timestamptz,NULL::timestamptz
+   FROM public.profiles p
+   WHERE p.user_id=ANY(p_user_ids) AND p.deleted_at IS NULL
+     AND EXISTS(SELECT 1 FROM public.escola_users eu WHERE eu.escola_id=v_escola_id AND eu.user_id=p.user_id AND eu.tenant_type='k12' AND eu.papel='professor')
+     AND EXISTS(SELECT 1 FROM public.professores pr WHERE pr.escola_id=v_escola_id AND pr.profile_id=p.user_id
+       AND (NOT cc_security.is_enforced(v_escola_id) OR EXISTS(
+         SELECT 1 FROM public.turmas t JOIN public.anos_letivos y ON y.id=t.session_id AND y.escola_id=t.escola_id
+         WHERE t.escola_id=v_escola_id AND t.ano_letivo_id=y.id AND t.ano_letivo=y.ano
+           AND cc_security.allowed_turma(v_escola_id,t.id,y.ano)
+           AND (t.professor_titular_id=pr.id OR EXISTS(SELECT 1 FROM public.turma_disciplinas td WHERE td.escola_id=t.escola_id AND td.turma_id=t.id AND td.professor_id=pr.id)
+             OR EXISTS(SELECT 1 FROM public.turma_disciplinas_professores tdp WHERE tdp.escola_id=t.escola_id AND tdp.turma_id=t.id AND tdp.professor_id=pr.id)))))
+   ORDER BY p.user_id;
+   RETURN;
+ END IF;
+ IF NOT v_service AND NOT v_global AND
+  (auth.uid() IS NULL OR v_escola_id IS NULL OR NOT EXISTS(
+    SELECT 1 FROM public.escola_users eu JOIN public.profiles a ON a.user_id=eu.user_id
+    WHERE eu.escola_id=v_escola_id AND eu.user_id=auth.uid() AND a.deleted_at IS NULL
+  )) THEN RETURN; END IF;
+ RETURN QUERY SELECT p.user_id,p.nome,p.email,p.telefone,p.role::text,p.numero_processo_login,p.escola_id,p.current_escola_id,p.created_at,u.last_sign_in_at
+ FROM public.profiles p LEFT JOIN auth.users u ON u.id=p.user_id
+ WHERE p.user_id=ANY(p_user_ids)
+ AND (v_global OR v_service OR EXISTS(SELECT 1 FROM public.escola_users eu WHERE eu.user_id=p.user_id AND eu.escola_id=v_escola_id));
+END $function$;
+NOTIFY pgrst,'reload schema';
+COMMIT;
```
