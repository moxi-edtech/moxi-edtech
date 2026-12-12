# Aprovação necessária — Agent 3
run_id: e6620000-0000-4000-8000-000000000001
timestamp: 2026-12-12 15:59:09 UTC
estado: PENDENTE; proposta não aplicada
remote_apply: false

## Acção proposta

Permitir que o Director Pedagógico reserve e execute os jobs dos fechos académicos através da competência academic.close, com actor actual e escopo de escola/ano/turma/polo.

O catálogo instalado ainda reserva INSERT/UPDATE de jobs e INSERT de etapas aos papéis administrativos. A autoridade e os guards de API não substituem estas políticas. A aprovação d662 anterior não incluía estas duas tabelas.

Acrescentar três políticas permissivas de escrita, duas restritivas de leitura e um trigger de integridade dos jobs. Preservar os ACLs, as políticas legadas e os guards de sessão. O trigger impede alteração do âmbito, saltos de estado e replay de etapas mutantes concluídas.

Os helpers e escritores estão em pedagogical_closure_writers.sql; o escopo, o escritor de período, a projecção mínima e a revogação foram exercitados em PG17 descartável. As cinco políticas e o trigger abaixo ainda não foram executados, incluindo localmente.

## Origem da confirmação

AGENTS.md, Agent 3, linhas 568–574: “aguarda um commit com mensagem `APPROVE: [run_id]`” e “Alteração de política RLS | Impacto de segurança”.

A aprovação autoriza incorporar e homologar este diff exacto, começando por PG17 descartável e homologação com dados fictícios. Não autoriza produção, merge/deploy, alteração de dados reais ou activação antecipada do perfil integral.

## Diff

```diff
diff --git a/supabase/ops/candidates/pedagogical_closure_queue_authority.sql b/supabase/ops/candidates/pedagogical_closure_queue_authority.sql
new file mode 100644
--- /dev/null
+++ b/supabase/ops/candidates/pedagogical_closure_queue_authority.sql
@@ -0,0 +1,94 @@
+-- Proposed only. Do not install until APPROVE: e6620000-0000-4000-8000-000000000001.
+-- Adds scoped academic queue authority; preserves all existing policies and ACLs.
+BEGIN;
+SET LOCAL lock_timeout='5s';
+DO $preflight$ BEGIN
+ IF to_regprocedure('klasse_private.pedagogical_closure_scope(uuid,uuid,uuid[],uuid[])') IS NULL
+ OR to_regprocedure('klasse_private.pedagogical_closure_job_scope(uuid,uuid,uuid[],uuid[])') IS NULL
+ OR EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND policyname IN (
+  'pedagogical_closure_jobs_read_scope','pedagogical_closure_steps_read_scope',
+  'pedagogical_closure_jobs_insert','pedagogical_closure_jobs_update','pedagogical_closure_steps_insert'))
+ OR (SELECT count(*) FROM pg_class WHERE oid IN ('public.fechamento_academico_jobs'::regclass,
+   'public.fechamento_academico_job_steps'::regclass) AND relrowsecurity)<>2
+ OR (SELECT count(*) FROM pg_policies WHERE schemaname='public'
+   AND tablename IN ('fechamento_academico_jobs','fechamento_academico_job_steps')
+   AND policyname='klasse_live_session_guard' AND permissive='RESTRICTIVE'
+   AND cmd='ALL' AND roles=ARRAY['authenticated']::name[])<>2
+ THEN RAISE EXCEPTION 'PEDAGOGICAL_CLOSURE_QUEUE_BASELINE_CHANGED'; END IF;
+END $preflight$;
+CREATE POLICY pedagogical_closure_jobs_read_scope
+ ON public.fechamento_academico_jobs AS RESTRICTIVE FOR SELECT TO authenticated
+ USING(CASE WHEN (SELECT klasse_private.is_pedagogical_principal()) THEN
+   klasse_private.pedagogical_closure_job_scope(escola_id,ano_letivo_id,turma_ids,matricula_ids)
+ ELSE true END);
+CREATE POLICY pedagogical_closure_steps_read_scope
+ ON public.fechamento_academico_job_steps AS RESTRICTIVE FOR SELECT TO authenticated
+ USING(CASE WHEN (SELECT klasse_private.is_pedagogical_principal()) THEN EXISTS(
+  SELECT 1 FROM public.fechamento_academico_jobs j WHERE j.run_id=fechamento_academico_job_steps.run_id
+   AND j.escola_id=fechamento_academico_job_steps.escola_id
+   AND klasse_private.pedagogical_closure_job_scope(j.escola_id,j.ano_letivo_id,j.turma_ids,j.matricula_ids)
+ ) ELSE true END);
+CREATE POLICY pedagogical_closure_jobs_insert
+ ON public.fechamento_academico_jobs FOR INSERT TO authenticated
+ WITH CHECK(executor_user_id=auth.uid() AND estado='PENDING_VALIDATION'
+  AND started_at IS NULL AND finished_at IS NULL
+  AND klasse_private.pedagogical_closure_scope(escola_id,ano_letivo_id,turma_ids,matricula_ids));
+CREATE POLICY pedagogical_closure_jobs_update
+ ON public.fechamento_academico_jobs FOR UPDATE TO authenticated
+ USING((executor_user_id=auth.uid() OR estado='FAILED')
+  AND klasse_private.pedagogical_closure_job_scope(escola_id,ano_letivo_id,turma_ids,matricula_ids))
+ WITH CHECK(executor_user_id=auth.uid()
+  AND klasse_private.pedagogical_closure_job_scope(escola_id,ano_letivo_id,turma_ids,matricula_ids));
+CREATE POLICY pedagogical_closure_steps_insert
+ ON public.fechamento_academico_job_steps FOR INSERT TO authenticated
+ WITH CHECK(executor_user_id=auth.uid() AND EXISTS(
+  SELECT 1 FROM public.fechamento_academico_jobs j WHERE j.run_id=fechamento_academico_job_steps.run_id
+   AND j.escola_id=fechamento_academico_job_steps.escola_id AND j.executor_user_id=auth.uid()
+   AND klasse_private.pedagogical_closure_job_scope(j.escola_id,j.ano_letivo_id,j.turma_ids,j.matricula_ids)
+ ));
+CREATE FUNCTION klasse_private.guard_pedagogical_closure_job()
+RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $guard$
+BEGIN
+ IF NOT (SELECT klasse_private.is_pedagogical_principal()) THEN RETURN NEW; END IF;
+ IF TG_OP='INSERT' THEN
+  IF NEW.executor_user_id IS DISTINCT FROM auth.uid() OR NEW.estado IS DISTINCT FROM 'PENDING_VALIDATION'
+    OR NEW.started_at IS NOT NULL OR NEW.finished_at IS NOT NULL THEN
+   RAISE EXCEPTION 'PEDAGOGICAL_CLOSURE_JOB_INITIAL_STATE_INVALID' USING ERRCODE='23514'; END IF;
+  RETURN NEW;
+ END IF;
+ IF (to_jsonb(NEW)-ARRAY['estado','executor_user_id','started_at','finished_at','updated_at',
+     'errors','counters','relatorio_preflight','matricula_ids'])
+  IS DISTINCT FROM
+    (to_jsonb(OLD)-ARRAY['estado','executor_user_id','started_at','finished_at','updated_at',
+     'errors','counters','relatorio_preflight','matricula_ids'])
+ THEN RAISE EXCEPTION 'PEDAGOGICAL_CLOSURE_SCOPE_IMMUTABLE' USING ERRCODE='23514'; END IF;
+ IF NEW.executor_user_id IS DISTINCT FROM OLD.executor_user_id
+   AND NOT(OLD.estado='FAILED' AND NEW.estado='PENDING_VALIDATION' AND NEW.executor_user_id=auth.uid()) THEN
+  RAISE EXCEPTION 'PEDAGOGICAL_CLOSURE_EXECUTOR_IMMUTABLE' USING ERRCODE='23514'; END IF;
+ IF NOT coalesce(OLD.estado=NEW.estado
+   OR (OLD.estado='PENDING_VALIDATION' AND NEW.estado IN ('CLOSING_PERIOD','FAILED'))
+   OR (OLD.estado='CLOSING_PERIOD' AND NEW.estado IN ('FINALIZING_ENROLLMENTS','DONE','FAILED'))
+   OR (OLD.estado='FINALIZING_ENROLLMENTS' AND NEW.estado IN ('GENERATING_HISTORY','FAILED'))
+   OR (OLD.estado='GENERATING_HISTORY' AND NEW.estado IN ('OPENING_NEXT_PERIOD','FAILED'))
+   OR (OLD.estado='OPENING_NEXT_PERIOD' AND NEW.estado IN ('DONE','FAILED'))
+   OR (OLD.estado='FAILED' AND NEW.estado='PENDING_VALIDATION'),false) THEN
+  RAISE EXCEPTION 'PEDAGOGICAL_CLOSURE_STATE_TRANSITION_INVALID' USING ERRCODE='23514'; END IF;
+ IF OLD.estado='FAILED' AND NEW.estado='PENDING_VALIDATION' AND EXISTS(
+   SELECT 1 FROM public.fechamento_academico_job_steps s
+    WHERE s.run_id=OLD.run_id AND s.escola_id=OLD.escola_id AND s.status='DONE'
+     AND s.etapa IN ('CLOSING_PERIOD','FINALIZING_ENROLLMENTS','GENERATING_HISTORY','OPENING_NEXT_PERIOD')
+ ) THEN RAISE EXCEPTION 'PEDAGOGICAL_CLOSURE_REPLAY_FORBIDDEN' USING ERRCODE='23514'; END IF;
+ IF NEW.matricula_ids IS DISTINCT FROM OLD.matricula_ids THEN
+  IF (coalesce(cardinality(OLD.matricula_ids),0)>0
+       AND (NEW.matricula_ids @> OLD.matricula_ids AND OLD.matricula_ids @> NEW.matricula_ids) IS DISTINCT FROM true)
+     OR NEW.estado NOT IN ('DONE','FAILED')
+     OR NOT klasse_private.pedagogical_closure_job_scope(OLD.escola_id,OLD.ano_letivo_id,OLD.turma_ids,NEW.matricula_ids)
+  THEN RAISE EXCEPTION 'PEDAGOGICAL_CLOSURE_ENROLLMENTS_IMMUTABLE' USING ERRCODE='23514'; END IF;
+ END IF;
+ RETURN NEW;
+END $guard$;
+REVOKE ALL ON FUNCTION klasse_private.guard_pedagogical_closure_job() FROM PUBLIC,anon,authenticated,service_role;
+CREATE TRIGGER trg_guard_pedagogical_closure_job BEFORE INSERT OR UPDATE
+ ON public.fechamento_academico_jobs FOR EACH ROW EXECUTE FUNCTION klasse_private.guard_pedagogical_closure_job();
+NOTIFY pgrst,'reload schema';
+COMMIT;
```

## Risco

Uma autorização incorrecta permitiria criar ou alterar a fila fora do âmbito do Director Pedagógico, ou apresentar um estado de fecho sem a execução esperada. Os helpers limitam o âmbito, o trigger protege a sequência e os escritores canónicos continuam a validar as operações reais. A homologação RLS/JWT permanece obrigatória.

Não altera audit_logs, tabelas financeiras, dados pessoais, políticas de Storage ou permissões de matrículas administrativas.

## Como aprovar

Commit com mensagem: `APPROVE: e6620000-0000-4000-8000-000000000001`

## Como rejeitar

Commit com mensagem: `REJECT: e6620000-0000-4000-8000-000000000001 [motivo]`

## Pendências fora desta aprovação

Emissão/descarga de documentos, criação de eventos da agenda escolar, restantes destinos académicos da sidebar, cadeia anual integral e homologação autenticada. O perfil completo recusa instalação enquanto os contratos prévios não estiverem presentes. Não há declaração de paridade integral.
