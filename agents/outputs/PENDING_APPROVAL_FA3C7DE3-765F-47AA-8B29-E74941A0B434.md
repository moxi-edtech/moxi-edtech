# Aprovação necessária — Agent 3
run_id: FA3C7DE3-765F-47AA-8B29-E74941A0B434
timestamp: 2026-12-06T19:10:39Z

## Acção proposta
Aplicar incrementalmente o candidato de resolução curricular ao projeto Supabase klasse-homologacao (hjmcxqchhqrjxdwrootk). Este primeiro passo adiciona campos e substitui funções de sincronização e triggers; não instala ainda duplicação nem executa testes autenticados. O diff representa o script integral proposto, não uma comparação com as definições actuais remotas.

## Diff
```diff
diff --git a/supabase/migration_candidates/curricular_cohort_resolution_v1.sql b/supabase/migration_candidates/curricular_cohort_resolution_v1.sql
new file mode 100644
index 000000000..d573bad00
--- /dev/null
+++ b/supabase/migration_candidates/curricular_cohort_resolution_v1.sql
@@ -0,0 +1,336 @@
+-- Candidate only; not a deployment migration. Requires coordinated writers and HTTP cutover.
+-- A group belongs to an explicit published matrix row; the turma stores the
+-- intended discipline identity, not a version-specific matrix/offering UUID.
+-- Null groups retain existing independent/individual optativa semantics.
+BEGIN;
+ALTER TABLE public.curso_matriz ADD COLUMN grupo_opcao_turma text
+  CHECK (grupo_opcao_turma IS NULL OR grupo_opcao_turma ~ '^[a-z][a-z0-9_-]{0,63}$');
+ALTER TABLE public.turmas ADD COLUMN opcoes_curriculares_turma jsonb NOT NULL DEFAULT '{}'::jsonb
+  CHECK (jsonb_typeof(opcoes_curriculares_turma)='object');
+
+-- Pure read of existing identities, invoker/RLS; no new enrolment writer.
+CREATE FUNCTION internal.curricular_cohort_matrix_ids_v1(p_escola_id uuid,p_turma_id uuid,p_curriculo_id uuid DEFAULT NULL)
+RETURNS uuid[] LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path='' AS $$
+DECLARE t public.turmas%ROWTYPE; result uuid[]; invalid boolean;
+BEGIN
+ SELECT * INTO t FROM public.turmas WHERE id=p_turma_id AND escola_id=p_escola_id;
+ IF NOT FOUND THEN RAISE EXCEPTION 'CURRICULAR_COHORT_CONTEXT_INVALID' USING ERRCODE='23514'; END IF;
+ WITH base AS (
+   SELECT cm.id,cm.disciplina_id,cm.grupo_opcao_turma
+   FROM public.curso_matriz cm
+   JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=cm.escola_id
+     AND cc.curso_id=t.curso_id AND cc.ano_letivo_id=t.ano_letivo_id
+     AND (cc.classe_id IS NULL OR cc.classe_id=t.classe_id) AND cc.status='published'
+   WHERE cm.escola_id=t.escola_id AND cm.curso_id=t.curso_id AND cm.classe_id=t.classe_id
+     AND cm.ativo IS TRUE AND (p_curriculo_id IS NULL OR cc.id=p_curriculo_id)
+ ), groups AS (
+   SELECT grupo_opcao_turma AS grp,
+     count(*) FILTER (WHERE disciplina_id::text=t.opcoes_curriculares_turma->>grupo_opcao_turma) AS matched
+   FROM base WHERE grupo_opcao_turma IS NOT NULL GROUP BY grupo_opcao_turma
+ )
+ SELECT coalesce((SELECT array_agg(id ORDER BY id) FROM base
+   WHERE grupo_opcao_turma IS NULL OR disciplina_id::text=t.opcoes_curriculares_turma->>grupo_opcao_turma),'{}'::uuid[]),
+   EXISTS(SELECT 1 FROM groups WHERE matched<>1)
+   OR EXISTS(SELECT 1 FROM jsonb_object_keys(t.opcoes_curriculares_turma) k(key)
+     WHERE NOT EXISTS(SELECT 1 FROM groups g WHERE g.grp=k.key))
+ INTO result,invalid;
+ IF invalid THEN RAISE EXCEPTION 'CURRICULAR_COHORT_CHOICE_REQUIRED_OR_INVALID' USING ERRCODE='23514'; END IF;
+ RETURN result;
+END $$;
+REVOKE ALL ON FUNCTION internal.curricular_cohort_matrix_ids_v1(uuid,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
+GRANT EXECUTE ON FUNCTION internal.curricular_cohort_matrix_ids_v1(uuid,uuid,uuid) TO authenticated,service_role;
+
+CREATE OR REPLACE FUNCTION public.curriculo_sync_published_offerings(p_escola_id uuid, p_curso_id uuid, p_ano_letivo_id uuid, p_classe_id uuid DEFAULT NULL::uuid)
+ RETURNS jsonb
+ LANGUAGE plpgsql
+ SET search_path TO ''
+AS $function$
+DECLARE v_school uuid:=public.current_tenant_escola_id(); v_default_modelo uuid;
+  v_updated integer:=0; v_inserted integer:=0; v_obsolete integer:=0; v_class record;
+BEGIN
+  IF v_school IS NULL OR p_escola_id IS DISTINCT FROM v_school OR NOT coalesce(
+    public.user_has_role_in_school(v_school,ARRAY['admin_escola','admin','admin_financeiro','admin_secretaria','diretor','super_admin','global_admin']),false)
+  THEN RAISE EXCEPTION 'ACADEMIC_CONTEXT_FORBIDDEN' USING ERRCODE='42501'; END IF;
+  IF NOT EXISTS(SELECT 1 FROM public.anos_letivos y WHERE y.escola_id=v_school AND y.id=p_ano_letivo_id AND y.ativo)
+  THEN RAISE EXCEPTION 'CURRICULUM_YEAR_NOT_ACTIVE' USING ERRCODE='23514'; END IF;
+  IF current_setting('transaction_isolation')<>'read committed' THEN
+    RAISE EXCEPTION 'ACADEMIC_CONTEXT_RETRY' USING ERRCODE='40001'; END IF;
+  -- Match the legacy and class-level publication locks. The teacher lock is
+  -- acquired with try-lock to avoid inversion against assignment RPCs.
+  PERFORM pg_advisory_xact_lock(hashtextextended(v_school::text||':'||p_curso_id::text||':'||p_ano_letivo_id::text,0));
+  FOR v_class IN SELECT DISTINCT t.classe_id FROM public.turmas t WHERE t.escola_id=v_school
+    AND t.curso_id=p_curso_id AND t.ano_letivo_id=p_ano_letivo_id
+    AND (p_classe_id IS NULL OR t.classe_id=p_classe_id) AND t.classe_id IS NOT NULL ORDER BY t.classe_id
+  LOOP
+    PERFORM pg_advisory_xact_lock(hashtextextended(v_school::text||':'||p_curso_id::text||':'||p_ano_letivo_id::text||':'||v_class.classe_id::text,0));
+  END LOOP;
+  IF NOT pg_try_advisory_xact_lock(hashtextextended('klasse:teacher-assign:'||v_school::text,0))
+  THEN RAISE EXCEPTION 'ACADEMIC_CONTEXT_RETRY' USING ERRCODE='40001'; END IF;
+
+  -- Lock the operational class identities before selecting their offerings.
+  PERFORM 1 FROM public.turmas t WHERE t.escola_id=v_school AND t.curso_id=p_curso_id
+    AND t.ano_letivo_id=p_ano_letivo_id AND (p_classe_id IS NULL OR t.classe_id=p_classe_id)
+    ORDER BY t.id FOR UPDATE;
+  IF EXISTS(SELECT 1 FROM public.turmas t WHERE t.escola_id=v_school AND t.curso_id=p_curso_id
+      AND t.ano_letivo_id=p_ano_letivo_id AND (p_classe_id IS NULL OR t.classe_id=p_classe_id)
+      AND (t.session_id IS DISTINCT FROM p_ano_letivo_id OR t.classe_id IS NULL))
+  THEN RAISE EXCEPTION 'CURRICULUM_CLASS_CONTEXT_INVALID' USING ERRCODE='23514'; END IF;
+
+  PERFORM 1 FROM public.curso_curriculos cc WHERE cc.escola_id=v_school AND cc.curso_id=p_curso_id
+    AND cc.ano_letivo_id=p_ano_letivo_id AND (p_classe_id IS NULL OR cc.classe_id IS NULL OR cc.classe_id=p_classe_id)
+    ORDER BY cc.id FOR SHARE;
+  PERFORM 1 FROM public.curso_matriz cm JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=cm.escola_id
+    WHERE cc.escola_id=v_school AND cc.curso_id=p_curso_id AND cc.ano_letivo_id=p_ano_letivo_id
+      AND (p_classe_id IS NULL OR cm.classe_id=p_classe_id) ORDER BY cm.id FOR SHARE OF cm;
+  PERFORM 1 FROM public.turma_disciplinas td JOIN public.turmas t ON t.id=td.turma_id AND t.escola_id=td.escola_id
+    WHERE td.escola_id=v_school AND t.curso_id=p_curso_id AND t.ano_letivo_id=p_ano_letivo_id
+      AND (p_classe_id IS NULL OR t.classe_id=p_classe_id) ORDER BY td.id FOR UPDATE OF td;
+
+  -- Validate even when no row would be inserted. An old offer that now
+  -- conflicts with a group needs an explicit, evidence-aware review; never
+  -- silently delete it or let a second alternative be introduced.
+  PERFORM internal.curricular_cohort_matrix_ids_v1(t.escola_id,t.id,NULL)
+    FROM public.turmas t WHERE t.escola_id=v_school AND t.curso_id=p_curso_id
+      AND t.ano_letivo_id=p_ano_letivo_id AND (p_classe_id IS NULL OR t.classe_id=p_classe_id);
+  IF EXISTS(
+    SELECT 1 FROM public.turmas t
+    JOIN public.turma_disciplinas td ON td.escola_id=t.escola_id AND td.turma_id=t.id
+    JOIN public.curso_matriz oldm ON oldm.id=td.curso_matriz_id AND oldm.escola_id=t.escola_id
+    JOIN public.curso_matriz cm ON cm.escola_id=t.escola_id AND cm.curso_id=t.curso_id
+      AND cm.classe_id=t.classe_id AND cm.disciplina_id=oldm.disciplina_id AND cm.ativo
+      AND cm.grupo_opcao_turma IS NOT NULL
+    JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=t.escola_id
+      AND cc.curso_id=t.curso_id AND cc.ano_letivo_id=t.ano_letivo_id AND cc.status='published'
+      AND (cc.classe_id IS NULL OR cc.classe_id=t.classe_id)
+    WHERE t.escola_id=v_school AND t.curso_id=p_curso_id AND t.ano_letivo_id=p_ano_letivo_id
+      AND (p_classe_id IS NULL OR t.classe_id=p_classe_id)
+      AND cm.disciplina_id::text IS DISTINCT FROM t.opcoes_curriculares_turma->>cm.grupo_opcao_turma
+  ) THEN RAISE EXCEPTION 'CURRICULAR_COHORT_OFFERING_REVIEW_REQUIRED' USING ERRCODE='23514'; END IF;
+
+  -- A single official matrix per class/subject is required. Never use latest
+  -- arbitrary or prefer a draft. Historic rows remain in place.
+  IF EXISTS(
+    SELECT cm.classe_id,cm.disciplina_id FROM public.curso_matriz cm
+    JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=cm.escola_id AND cc.status='published'
+      AND cc.ano_letivo_id=p_ano_letivo_id AND cc.curso_id=p_curso_id
+      AND (cc.classe_id IS NULL OR cc.classe_id=cm.classe_id)
+    WHERE cm.escola_id=v_school AND cm.curso_id=p_curso_id AND cm.ativo
+      AND (p_classe_id IS NULL OR cm.classe_id=p_classe_id)
+    GROUP BY cm.classe_id,cm.disciplina_id HAVING count(*)>1
+  ) THEN RAISE EXCEPTION 'CURRICULUM_MATRIX_AMBIGUOUS' USING ERRCODE='23514'; END IF;
+
+  -- Refuse a second identity for the same operational subject when there are
+  -- multiple old rows or changed semantics. A review must resolve those
+  -- explicitly; never silently reattach grades or alter a teacher's load.
+  IF EXISTS(
+    WITH desired AS (
+      SELECT t.id turma_id,cm.id matriz_id,cm.disciplina_id
+      FROM public.turmas t JOIN public.curso_matriz cm ON cm.escola_id=t.escola_id AND cm.curso_id=t.curso_id
+        AND cm.classe_id=t.classe_id AND cm.ativo
+        AND cm.id=ANY(internal.curricular_cohort_matrix_ids_v1(t.escola_id,t.id,NULL))
+      JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=cm.escola_id AND cc.status='published'
+        AND cc.ano_letivo_id=t.ano_letivo_id AND cc.curso_id=t.curso_id AND (cc.classe_id IS NULL OR cc.classe_id=t.classe_id)
+      WHERE t.escola_id=v_school AND t.curso_id=p_curso_id AND t.ano_letivo_id=p_ano_letivo_id
+        AND (p_classe_id IS NULL OR t.classe_id=p_classe_id)
+    )
+    SELECT 1 FROM desired d JOIN public.turma_disciplinas td ON td.escola_id=v_school AND td.turma_id=d.turma_id
+    JOIN public.curso_matriz oldm ON oldm.id=td.curso_matriz_id AND oldm.escola_id=td.escola_id AND oldm.disciplina_id=d.disciplina_id
+    JOIN public.curso_matriz newm ON newm.id=d.matriz_id AND newm.escola_id=v_school
+    WHERE NOT EXISTS(SELECT 1 FROM public.turma_disciplinas current_td
+      WHERE current_td.escola_id=v_school AND current_td.turma_id=d.turma_id AND current_td.curso_matriz_id=d.matriz_id)
+    GROUP BY d.turma_id,d.matriz_id
+    HAVING count(*)<>1 OR bool_or((to_jsonb(oldm)-ARRAY['id','curso_curriculo_id','created_at','ordem'])
+      IS DISTINCT FROM (to_jsonb(newm)-ARRAY['id','curso_curriculo_id','created_at','ordem']))
+  ) THEN RAISE EXCEPTION 'CURRICULUM_OFFERING_REVIEW_REQUIRED' USING ERRCODE='23514'; END IF;
+
+  -- Existing official offering wins only if unique; we don't delete or merge
+  -- archived rows. For exact equivalents preserve every field except matrix ID.
+  WITH desired AS (
+    SELECT t.id turma_id,cm.id matriz_id,cm.disciplina_id
+    FROM public.turmas t JOIN public.curso_matriz cm ON cm.escola_id=t.escola_id AND cm.curso_id=t.curso_id
+        AND cm.classe_id=t.classe_id AND cm.ativo
+        AND cm.id=ANY(internal.curricular_cohort_matrix_ids_v1(t.escola_id,t.id,NULL))
+    JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=cm.escola_id AND cc.status='published'
+      AND cc.ano_letivo_id=t.ano_letivo_id AND cc.curso_id=t.curso_id AND (cc.classe_id IS NULL OR cc.classe_id=t.classe_id)
+    WHERE t.escola_id=v_school AND t.curso_id=p_curso_id AND t.ano_letivo_id=p_ano_letivo_id
+      AND (p_classe_id IS NULL OR t.classe_id=p_classe_id)
+  ), candidates AS (
+    SELECT td.id,d.matriz_id FROM desired d JOIN public.turma_disciplinas td ON td.escola_id=v_school AND td.turma_id=d.turma_id
+    JOIN public.curso_matriz om ON om.id=td.curso_matriz_id AND om.escola_id=td.escola_id AND om.disciplina_id=d.disciplina_id
+    WHERE td.curso_matriz_id<>d.matriz_id AND NOT EXISTS(SELECT 1 FROM public.turma_disciplinas x
+      WHERE x.escola_id=v_school AND x.turma_id=d.turma_id AND x.curso_matriz_id=d.matriz_id)
+  )
+  UPDATE public.turma_disciplinas td SET curso_matriz_id=c.matriz_id FROM candidates c
+    WHERE td.id=c.id AND td.escola_id=v_school;
+  GET DIAGNOSTICS v_updated=ROW_COUNT;
+
+  SELECT id INTO v_default_modelo FROM public.modelos_avaliacao
+    WHERE escola_id=v_school AND tipo='trimestral' AND is_default=true AND (curso_id=p_curso_id OR curso_id IS NULL) ORDER BY (curso_id IS NOT NULL) DESC,updated_at DESC,id LIMIT 1;
+  INSERT INTO public.turma_disciplinas(escola_id,turma_id,curso_matriz_id,professor_id,carga_horaria_semanal,
+    classificacao,entra_no_horario,periodos_ativos,avaliacao_mode,avaliacao_disciplina_id,modelo_avaliacao_id,conta_para_media_med)
+  SELECT v_school,t.id,cm.id,NULL,cm.carga_horaria_semanal,cm.classificacao,cm.entra_no_horario,cm.periodos_ativos,
+    coalesce(cm.avaliacao_mode,'inherit_school'),coalesce(cm.avaliacao_disciplina_id,cm.disciplina_id),
+    coalesce(cm.avaliacao_modelo_id,v_default_modelo),cm.conta_para_media_med
+  FROM public.turmas t JOIN public.curso_matriz cm ON cm.escola_id=t.escola_id AND cm.curso_id=t.curso_id
+        AND cm.classe_id=t.classe_id AND cm.ativo
+        AND cm.id=ANY(internal.curricular_cohort_matrix_ids_v1(t.escola_id,t.id,NULL))
+  JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=cm.escola_id AND cc.status='published'
+    AND cc.ano_letivo_id=t.ano_letivo_id AND cc.curso_id=t.curso_id AND (cc.classe_id IS NULL OR cc.classe_id=t.classe_id)
+  WHERE t.escola_id=v_school AND t.curso_id=p_curso_id AND t.ano_letivo_id=p_ano_letivo_id
+    AND (p_classe_id IS NULL OR t.classe_id=p_classe_id)
+  ON CONFLICT(escola_id,turma_id,curso_matriz_id) DO NOTHING;
+  GET DIAGNOSTICS v_inserted=ROW_COUNT;
+  SELECT count(*)::integer INTO v_obsolete FROM public.turma_disciplinas td
+    JOIN public.turmas t ON t.id=td.turma_id AND t.escola_id=td.escola_id
+    JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=td.escola_id
+    JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=cm.escola_id
+    WHERE td.escola_id=v_school AND t.curso_id=p_curso_id AND t.ano_letivo_id=p_ano_letivo_id
+      AND (p_classe_id IS NULL OR t.classe_id=p_classe_id) AND (cc.status<>'published' OR NOT cm.ativo);
+  RETURN jsonb_build_object('updated',v_updated,'inserted',v_inserted,'archived_retained',v_obsolete);
+END $function$
+;
+
+CREATE OR REPLACE FUNCTION public.tg_fill_turma_disciplinas()
+RETURNS trigger
+LANGUAGE plpgsql
+SECURITY INVOKER
+SET search_path TO 'pg_catalog', 'public'
+AS $hydrate$
+DECLARE
+  v_curriculo_id uuid;
+  v_matriz_ids uuid[];
+BEGIN
+  -- Preserve the previous behavior for incomplete class placeholders.
+  IF NEW.escola_id IS NULL OR NEW.curso_id IS NULL
+     OR NEW.classe_id IS NULL OR NEW.ano_letivo_id IS NULL THEN
+    RETURN NEW;
+  END IF;
+
+  -- The curriculum must match the specific tenant, academic year,
+  -- course and class. Never select a curriculum merely by class/course.
+  SELECT cc.id
+    INTO v_curriculo_id
+  FROM public.curso_curriculos AS cc
+  WHERE cc.escola_id = NEW.escola_id
+    AND cc.curso_id = NEW.curso_id
+    AND cc.classe_id = NEW.classe_id
+    AND cc.ano_letivo_id = NEW.ano_letivo_id
+    AND cc.status = 'published'
+  ORDER BY cc.version DESC, cc.created_at DESC, cc.id DESC
+  LIMIT 1;
+
+  IF v_curriculo_id IS NULL THEN
+    RAISE EXCEPTION
+      'Não existe currículo publicado para a escola, curso, classe e ano letivo da turma.'
+      USING ERRCODE = '23514';
+  END IF;
+
+  v_matriz_ids:=internal.curricular_cohort_matrix_ids_v1(NEW.escola_id,NEW.id,v_curriculo_id);
+
+  INSERT INTO public.turma_disciplinas (
+    escola_id,
+    turma_id,
+    curso_matriz_id,
+    professor_id,
+    created_at
+  )
+  SELECT
+    NEW.escola_id,
+    NEW.id,
+    cm.id,
+    NULL,
+    now()
+  FROM public.curso_matriz AS cm
+  WHERE cm.curso_curriculo_id = v_curriculo_id
+    AND cm.escola_id = NEW.escola_id
+    AND cm.curso_id = NEW.curso_id
+    AND cm.classe_id = NEW.classe_id
+    AND cm.ativo IS TRUE
+    AND cm.id=ANY(v_matriz_ids)
+  ON CONFLICT (escola_id, turma_id, curso_matriz_id) DO NOTHING;
+
+  RETURN NEW;
+END;
+$hydrate$;
+
+-- Existing deferred materialization guards must enforce effective, not all, offerings.
+CREATE OR REPLACE FUNCTION internal.assert_published_curriculum_materialized()
+RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
+DECLARE v_school uuid; v_course uuid; v_year uuid; v_class uuid;
+BEGIN
+ IF TG_OP='DELETE' THEN
+   v_school:=OLD.escola_id; v_course:=OLD.curso_id; v_year:=OLD.ano_letivo_id; v_class:=OLD.classe_id;
+ ELSE
+   v_school:=NEW.escola_id; v_course:=NEW.curso_id; v_year:=NEW.ano_letivo_id; v_class:=NEW.classe_id;
+ END IF;
+ IF TG_OP='UPDATE' THEN
+   IF (NEW.escola_id,NEW.curso_id,NEW.ano_letivo_id,NEW.classe_id) IS DISTINCT FROM
+      (OLD.escola_id,OLD.curso_id,OLD.ano_letivo_id,OLD.classe_id)
+      AND (OLD.status='published' OR NEW.status='published')
+   THEN RAISE EXCEPTION 'CURRICULUM_PUBLISHED_IDENTITY_IMMUTABLE' USING ERRCODE='23514'; END IF;
+   IF OLD.status<>'published' AND NEW.status<>'published' THEN RETURN NULL; END IF;
+ ELSIF TG_OP='INSERT' AND NEW.status<>'published' THEN RETURN NULL;
+ ELSIF TG_OP='DELETE' AND OLD.status<>'published' THEN RETURN NULL;
+ END IF;
+ -- Serialized with publication; a direct status mutation may already hold a
+ -- curriculum row lock, so fail rather than wait on an inverted lock order.
+ IF NOT pg_try_advisory_xact_lock(hashtextextended(v_school::text||':'||v_course::text||':'||v_year::text,0))
+ THEN RAISE EXCEPTION 'ACADEMIC_CONTEXT_RETRY' USING ERRCODE='40001'; END IF;
+ PERFORM internal.curricular_cohort_matrix_ids_v1(t.escola_id,t.id,NULL)
+   FROM public.turmas t WHERE t.escola_id=v_school AND t.curso_id=v_course AND t.ano_letivo_id=v_year
+   AND (v_class IS NULL OR t.classe_id=v_class);
+ IF EXISTS (
+   SELECT 1 FROM public.turmas t
+   JOIN public.turma_disciplinas td ON td.escola_id=t.escola_id AND td.turma_id=t.id
+   JOIN public.curso_matriz oldm ON oldm.id=td.curso_matriz_id AND oldm.escola_id=td.escola_id
+   JOIN public.curso_matriz cm ON cm.escola_id=t.escola_id AND cm.curso_id=t.curso_id
+      AND cm.classe_id=t.classe_id AND cm.disciplina_id=oldm.disciplina_id AND cm.ativo
+      AND cm.grupo_opcao_turma IS NOT NULL
+   JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=t.escola_id
+      AND cc.curso_id=t.curso_id AND cc.ano_letivo_id=t.ano_letivo_id AND cc.status='published'
+      AND (cc.classe_id IS NULL OR cc.classe_id=t.classe_id)
+   WHERE t.escola_id=v_school AND t.curso_id=v_course AND t.ano_letivo_id=v_year
+     AND (v_class IS NULL OR t.classe_id=v_class)
+     AND cm.disciplina_id::text IS DISTINCT FROM t.opcoes_curriculares_turma->>cm.grupo_opcao_turma
+ ) THEN RAISE EXCEPTION 'CURRICULAR_COHORT_OFFERING_REVIEW_REQUIRED' USING ERRCODE='23514'; END IF;
+ IF EXISTS (
+   SELECT 1 FROM public.turmas t
+   WHERE t.escola_id=v_school AND t.curso_id=v_course AND t.ano_letivo_id=v_year
+     AND (v_class IS NULL OR t.classe_id=v_class)
+     AND EXISTS(SELECT 1 FROM public.turma_disciplinas td WHERE td.escola_id=t.escola_id AND td.turma_id=t.id)
+     AND NOT EXISTS(
+       SELECT 1 FROM public.curso_curriculos cc WHERE cc.escola_id=t.escola_id AND cc.curso_id=t.curso_id
+         AND cc.ano_letivo_id=t.ano_letivo_id AND cc.status='published' AND (cc.classe_id=t.classe_id OR cc.classe_id IS NULL)
+     )
+ ) OR EXISTS (
+   SELECT 1 FROM public.turmas t
+   JOIN public.curso_matriz cm ON cm.escola_id=t.escola_id AND cm.curso_id=t.curso_id AND cm.classe_id=t.classe_id AND cm.ativo
+   JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=cm.escola_id
+     AND cc.curso_id=t.curso_id AND cc.ano_letivo_id=t.ano_letivo_id AND cc.status='published'
+     AND (cc.classe_id=t.classe_id OR cc.classe_id IS NULL)
+   WHERE t.escola_id=v_school AND t.curso_id=v_course AND t.ano_letivo_id=v_year
+     AND (v_class IS NULL OR t.classe_id=v_class)
+     AND cm.id=ANY(internal.curricular_cohort_matrix_ids_v1(t.escola_id,t.id,NULL))
+     AND NOT EXISTS(SELECT 1 FROM public.turma_disciplinas td
+       WHERE td.escola_id=t.escola_id AND td.turma_id=t.id AND td.curso_matriz_id=cm.id)
+ ) THEN RAISE EXCEPTION 'CURRICULUM_PUBLICATION_NOT_MATERIALIZED' USING ERRCODE='23514'; END IF;
+ RETURN NULL;
+END $$;
+REVOKE ALL ON FUNCTION internal.assert_published_curriculum_materialized() FROM PUBLIC,anon,authenticated,service_role;
+
+CREATE OR REPLACE FUNCTION internal.guard_curriculum_matrix_materialized()
+RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $matrix$
+BEGIN
+ IF EXISTS(SELECT 1 FROM public.curso_matriz cm JOIN public.curso_curriculos cc
+   ON cc.id=cm.curso_curriculo_id AND cc.escola_id=cm.escola_id AND cc.status='published'
+   JOIN public.turmas t ON t.escola_id=cm.escola_id AND t.curso_id=cm.curso_id AND t.classe_id=cm.classe_id
+     AND t.ano_letivo_id=cc.ano_letivo_id
+   WHERE cm.id=NEW.id AND cm.escola_id=NEW.escola_id AND cm.ativo
+     AND cm.id=ANY(internal.curricular_cohort_matrix_ids_v1(t.escola_id,t.id,NULL))
+     AND NOT EXISTS(SELECT 1 FROM public.turma_disciplinas td WHERE td.escola_id=t.escola_id AND td.turma_id=t.id AND td.curso_matriz_id=cm.id))
+ THEN RAISE EXCEPTION 'CURRICULUM_PUBLICATION_NOT_MATERIALIZED' USING ERRCODE='23514'; END IF;
+ RETURN NULL;
+END $matrix$;
+REVOKE ALL ON FUNCTION internal.guard_curriculum_matrix_materialized() FROM PUBLIC,anon,authenticated,service_role;
+
+COMMIT;

```

## Risco
Alterações de contrato e sincronização podem afectar turmas e matrículas no ambiente de homologação; é necessário verificar dependências, dados e permissões antes da aplicação. A aplicação não é equivalente a homologação concluída.

## Como aprovar
Commit com mensagem: `APPROVE: FA3C7DE3-765F-47AA-8B29-E74941A0B434`

## Como rejeitar
Commit com mensagem: `REJECT: FA3C7DE3-765F-47AA-8B29-E74941A0B434 [motivo]`

