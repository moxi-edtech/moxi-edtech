# Aprovação necessária — Agent 3
run_id: f6670000-0000-4000-8000-000000000001
timestamp: 2026-12-12
estado: PENDENTE; proposta não aplicada
remote_apply: false

## Acção proposta

Substituir a proposta histórica e662 (reprovada na homologação) por duas
políticas restritivas de SELECT da fila. Nenhuma política permissiva de
escrita nova: reserva/recuperação por RPC autenticada estrita, metadados
pelo executor de máquina e operações académicas pelo actor original.
O âmbito respeita o vínculo por escola e o polo actual, incluindo leitura
de jobs concluídos quando o ano já não está activo.

## Diff

```diff
diff --git a/supabase/ops/candidates/pedagogical_closure_queue_read_scope.sql b/supabase/ops/candidates/pedagogical_closure_queue_read_scope.sql
new file mode 100644
--- /dev/null
+++ b/supabase/ops/candidates/pedagogical_closure_queue_read_scope.sql
@@ -0,0 +1,31 @@
+-- PROPOSAL ONLY: f6670000-0000-4000-8000-000000000001.
+BEGIN;
+SET LOCAL lock_timeout='5s';
+DO $preflight$ BEGIN
+ IF to_regprocedure('klasse_private.pedagogical_domain_restricted(uuid)') IS NULL
+ OR to_regprocedure('klasse_private.pedagogical_closure_job_scope(uuid,uuid,uuid[],uuid[])') IS NULL
+ OR to_regprocedure('public.klasse_trusted_closure_queue_write_v1(uuid,uuid,uuid,text,jsonb)') IS NULL
+ OR (SELECT count(*) FROM pg_policies WHERE schemaname='public'
+  AND tablename IN ('fechamento_academico_jobs','fechamento_academico_job_steps')
+  AND policyname='klasse_live_session_guard' AND permissive='RESTRICTIVE'
+  AND cmd='ALL' AND roles=ARRAY['authenticated']::name[])<>2
+ OR EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND policyname IN
+ ('pedagogical_closure_jobs_read_scope','pedagogical_closure_steps_read_scope',
+ 'pedagogical_closure_jobs_insert','pedagogical_closure_jobs_update','pedagogical_closure_steps_insert'))
+ THEN RAISE EXCEPTION 'TRUSTED_CLOSURE_READ_BASELINE_CHANGED'; END IF;
+END $preflight$;
+CREATE POLICY pedagogical_closure_jobs_read_scope
+ ON public.fechamento_academico_jobs AS RESTRICTIVE FOR SELECT TO authenticated
+ USING(CASE WHEN klasse_private.pedagogical_domain_restricted(escola_id) THEN
+   klasse_private.pedagogical_closure_job_scope(escola_id,ano_letivo_id,turma_ids,matricula_ids)
+ ELSE true END);
+CREATE POLICY pedagogical_closure_steps_read_scope
+ ON public.fechamento_academico_job_steps AS RESTRICTIVE FOR SELECT TO authenticated
+ USING(CASE WHEN klasse_private.pedagogical_domain_restricted(escola_id) THEN EXISTS(
+  SELECT 1 FROM public.fechamento_academico_jobs j
+  WHERE j.run_id=fechamento_academico_job_steps.run_id
+   AND j.escola_id=fechamento_academico_job_steps.escola_id
+   AND klasse_private.pedagogical_closure_job_scope(j.escola_id,j.ano_letivo_id,j.turma_ids,j.matricula_ids)
+ ) ELSE true END);
+NOTIFY pgrst,'reload schema';
+COMMIT;
```

## Risco

A política antiga permite leitura de metadados de toda a escola pelo
papel legado. Aplicação incorrecta pode expor turmas de outro polo ou
impedir leitura legítima. Validar com JWTs reais, incluindo vínculos
múltiplos e revogação. Não autoriza produção, merge, deploy ou e662.

## Como aprovar

Commit com mensagem: `APPROVE: f6670000-0000-4000-8000-000000000001`

## Como rejeitar

Commit com mensagem: `REJECT: f6670000-0000-4000-8000-000000000001 [motivo]`
