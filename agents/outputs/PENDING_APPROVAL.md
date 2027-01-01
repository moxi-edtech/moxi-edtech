# Aprovação necessária — Agent 3
run_id: 117beecd-dd07-4517-a824-fd5a0d68ae0c
timestamp: 2027-01-01T21:27:47.391848+00:00

## Acção proposta

Alargar o contrato da coluna provider_type no catálogo escolar existente para aceitar WhatsApp Business API. Hoje o CHECK da migration 20260626130000 aceita apenas manual e WAHA. A aprovação anterior abrangia a política de leitura.

## Diff

```diff
--- /dev/null
+++ b/supabase/ops/candidates/school_whatsapp_meta_provider_type.sql
@@ -0,0 +1,7 @@
+BEGIN;
+ALTER TABLE public.school_notification_providers
+  DROP CONSTRAINT school_notification_providers_provider_type_check;
+ALTER TABLE public.school_notification_providers
+  ADD CONSTRAINT school_notification_providers_provider_type_check
+  CHECK (provider_type IN ('whatsapp_manual','whatsapp_waha','whatsapp_meta'));
+COMMIT;
```

## Risco

Consumidores que assumam apenas dois tipos podem interpretar uma ligação Meta como WAHA. Rever leitores antes de permitir criar a primeira ligação. O índice por escola e tipo permite coexistência de configurações e ainda exige selecção activa única por finalidade no despacho. O valor novo por si só não autoriza envio.

A reversão repõe a expressão original na mesma transacção, apenas enquanto não houver linhas Meta. Se existirem, preservar os dados e suspender a promoção até preparar uma reversão compatível.

## Como aprovar

Commit com mensagem `APPROVE: 117beecd-dd07-4517-a824-fd5a0d68ae0c` para desenvolvimento e testes locais.

## Como rejeitar

Commit com mensagem `REJECT: 117beecd-dd07-4517-a824-fd5a0d68ae0c [motivo]`.

---

# Aprovação necessária — Agent 3
run_id: e7ed363e-e496-4a47-8f33-4584999e8a2b
timestamp: 2027-01-01T19:30:44.711772+00:00

## Acção proposta

Reservar a leitura dos canais escolares ao Super Admin sob o papel authenticated e retirar a política que também autoriza INSERT, UPDATE e DELETE directos. A selecção e activação por escola e finalidade precisam de um escritor no servidor que valide a ligação testada, a versão e o actor e registe a auditoria. Uma sessão com acesso à tabela poderia hoje alterar o estado fora desse escritor.

## Diff

```diff
--- /dev/null
+++ b/supabase/ops/candidates/school_notification_providers_read_boundary.sql
@@ -0,0 +1,8 @@
+BEGIN;
+DROP POLICY school_notification_providers_super_admin_all
+  ON public.school_notification_providers;
+CREATE POLICY school_notification_providers_super_admin_read
+  ON public.school_notification_providers
+  FOR SELECT TO authenticated
+  USING (public.is_super_admin());
+COMMIT;
```

## Risco

O POST actual em apps/web/src/app/api/super-admin/escolas/[id]/providers/route.ts usa a sessão do utilizador para o upsert. Aplicar a política isoladamente impediria esse POST de gravar. Incorporar o escritor e testar a transição em PostgreSQL descartável antes de qualquer promoção. As rotas escolares e o webhook usam um cliente privilegiado e requerem validação própria. A política por si só não unifica esses caminhos.

## Reversão da política

```sql
BEGIN;
DROP POLICY school_notification_providers_super_admin_read
  ON public.school_notification_providers;
CREATE POLICY school_notification_providers_super_admin_all
  ON public.school_notification_providers
  FOR ALL
  USING (public.is_super_admin())
  WITH CHECK (public.is_super_admin());
COMMIT;
```

## Como aprovar

Commit com mensagem `APPROVE: e7ed363e-e496-4a47-8f33-4584999e8a2b`. Autoriza o desenvolvimento e os testes locais. Produção segue o handoff original.

## Como rejeitar

Commit com mensagem `REJECT: e7ed363e-e496-4a47-8f33-4584999e8a2b [motivo]`.

---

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

---

## Histórico preservado da aprovação d662

# Aprovação recebida e executada localmente — Agent 3
run_id: d6620000-0000-4000-8000-000000000001
timestamp: 2026-12-11T21:24:23.251Z
base: 61f8ff84a3780358bd63cd4f7637e70247a33da9
PR: https://github.com/moxi-edtech/moxi-edtech/pull/662
estado: APROVADO; candidato exacto aplicado apenas em PG17 descartável
approval_commit: 11534d902
approved_sql_sha256: c4f85c5c5f1e5eebf715cd8d6e4ddeee527b969938c1a47455c72e156ee3e2f2
remote_apply: false
evidence: docs/security/pedagogical-operations-reconciliation-662.md

## Acção proposta

Reconciliar os limites SQL necessários para os contratos já existentes de planos,
frequência, calendários e leitura de lotes académicos. Usar a autoridade do KLASSE ID
já aprovada, actor de auth.uid e escopo explícito de escola/turma/ano/polo.
Preservar as APIs e os writers canónicos; não criar outro portal ou motor de permissões.

A proposta contém 16 policies novas, alteração de uma fence de UPDATE de planos,
um trigger de revisão, três writers/triggers de calendário reconciliados e um campo
nullable ano_letivo_id em pautas_lote_jobs. Nenhum backfill ou alteração de dados reais.
Certificados e listas nominais não entram na whitelist de leitura de lotes deste
passo: os seus payloads exigem revisão própria antes de concessão.

## Diff

```diff
diff --git a/supabase/ops/candidates/pedagogical_operation_scope_reconciliation.sql b/supabase/ops/candidates/pedagogical_operation_scope_reconciliation.sql
new file mode 100644
--- /dev/null
+++ b/supabase/ops/candidates/pedagogical_operation_scope_reconciliation.sql
@@ -0,0 +1,343 @@
+-- PROPOSED ONLY: scoped policies and existing calendar/lesson writers.
+BEGIN;
+SET LOCAL lock_timeout='5s';
+DO $preflight$
+BEGIN
+ IF (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=to_regprocedure('klasse_private.institutional_membership_authority(uuid)'))
+      IS DISTINCT FROM '78afd245f4472f32147d59532f51ee4d'
+ OR (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=to_regprocedure('public.calendario_avaliacoes_realizacao_guard()')) IS DISTINCT FROM '45da06c00efffbb5120e38eae52c509e'
+ OR (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=to_regprocedure('public.calendario_avaliacoes_validate()')) IS DISTINCT FROM '5f34abddf3f015e78da64e52ac37b52b'
+ OR (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=to_regprocedure('public.publicar_calendario_avaliacoes(uuid[])')) IS DISTINCT FROM '85caeeedd9bf8e4bd25549d7cf2d1ad8'
+ OR to_regprocedure('klasse_private.pedagogical_operation_capability(uuid,text)') IS NOT NULL
+ OR EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid='public.pautas_lote_jobs'::regclass AND attname='ano_letivo_id' AND NOT attisdropped)
+ OR (SELECT count(*) FROM pg_policies WHERE schemaname='public'
+     AND tablename IN ('planos_aula','configuracoes_escola','configuracoes_pedagogicas','pautas_lote_jobs','pautas_lote_itens')
+     AND policyname IN ('pedagogical_direct_insert_fence','pedagogical_direct_update_fence','pedagogical_direct_delete_fence')
+     AND permissive='RESTRICTIVE' AND roles=ARRAY['authenticated']::name[])<>15
+ OR EXISTS (SELECT 1 FROM unnest(ARRAY['planos_aula','frequencias','frequencia_status_periodo','calendario_eventos','calendario_avaliacoes','pautas_lote_jobs','pautas_lote_itens']) rel
+     WHERE NOT EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
+       WHERE n.nspname='public' AND c.relname=rel AND c.relrowsecurity))
+ THEN RAISE EXCEPTION 'PEDAGOGICAL_OPERATIONS_BASELINE_CHANGED'; END IF;
+END $preflight$;
+
+-- Persist the missing academic scope for new official-document jobs. No backfill.
+ALTER TABLE public.pautas_lote_jobs ADD COLUMN ano_letivo_id uuid REFERENCES public.anos_letivos(id);
+
+-- No second permission engine: consult the current canonical authority.
+CREATE FUNCTION klasse_private.pedagogical_operation_capability(p_school uuid,p_cap text)
+RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $cap$
+ SELECT coalesce(p_school=public.current_tenant_escola_id()
+   AND p_cap IN ('lessons.review','attendance.read','calendar.read','calendar.manage','documents.academic.read')
+   AND a->>'user_id'=auth.uid()::text AND a->>'school_id'=p_school::text
+   AND a->>'membership_role'='diretor_pedagogico' AND (a->'capabilities' ? p_cap),false)
+ FROM (SELECT public.klasse_institutional_membership_authority(p_school) a) q
+$cap$;
+REVOKE ALL ON FUNCTION klasse_private.pedagogical_operation_capability(uuid,text) FROM PUBLIC,anon,authenticated,service_role;
+GRANT EXECUTE ON FUNCTION klasse_private.pedagogical_operation_capability(uuid,text) TO authenticated;
+
+-- Private boolean lookup avoids recursive RLS evaluation. Returns no business data.
+-- Read scopes may be historical; decisions require an active, open class/year.
+CREATE FUNCTION klasse_private.pedagogical_operation_turma_scope(p_school uuid,p_cap text,p_turma uuid,p_year uuid)
+RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $scope$
+BEGIN
+ IF NOT klasse_private.pedagogical_operation_capability(p_school,p_cap) THEN RETURN false; END IF;
+ RETURN coalesce(EXISTS(SELECT 1 FROM public.turmas t JOIN public.anos_letivos y
+     ON y.id=t.session_id AND y.escola_id=t.escola_id
+     WHERE t.id=p_turma AND t.escola_id=p_school AND t.session_id=p_year
+       AND t.ano_letivo_id=y.id AND t.ano_letivo=y.ano
+       AND cc_security.allowed_turma(t.escola_id,t.id,t.ano_letivo)
+       AND (p_cap NOT IN ('lessons.review','calendar.manage')
+         OR (y.ativo AND y.arquivado_em IS NULL AND t.status_validacao='ativo' AND t.status_fecho='ABERTO'))),false);
+END $scope$;
+REVOKE ALL ON FUNCTION klasse_private.pedagogical_operation_turma_scope(uuid,text,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
+GRANT EXECUTE ON FUNCTION klasse_private.pedagogical_operation_turma_scope(uuid,text,uuid,uuid) TO authenticated;
+
+CREATE FUNCTION klasse_private.pedagogical_lesson_scope(p_school uuid,p_td uuid,p_professor uuid)
+RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $lesson$
+BEGIN
+ IF NOT klasse_private.pedagogical_operation_capability(p_school,'lessons.review') THEN RETURN false; END IF;
+ RETURN coalesce(EXISTS(SELECT 1 FROM public.turma_disciplinas td
+   JOIN public.turmas t ON t.id=td.turma_id AND t.escola_id=td.escola_id
+   JOIN public.professores p ON p.id=p_professor AND p.escola_id=td.escola_id
+   WHERE td.id=p_td AND td.escola_id=p_school
+     AND klasse_private.pedagogical_operation_turma_scope(p_school,'lessons.review',t.id,t.session_id)),false);
+END $lesson$;
+REVOKE ALL ON FUNCTION klasse_private.pedagogical_lesson_scope(uuid,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
+GRANT EXECUTE ON FUNCTION klasse_private.pedagogical_lesson_scope(uuid,uuid,uuid) TO authenticated;
+
+CREATE FUNCTION klasse_private.pedagogical_attendance_scope(p_school uuid,p_matricula uuid,p_turma uuid DEFAULT NULL,p_period uuid DEFAULT NULL)
+RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $attendance$
+BEGIN
+ IF NOT klasse_private.pedagogical_operation_capability(p_school,'attendance.read') THEN RETURN false; END IF;
+ RETURN coalesce(EXISTS(SELECT 1 FROM public.matriculas m
+   WHERE m.id=p_matricula AND m.escola_id=p_school AND (p_turma IS NULL OR m.turma_id=p_turma)
+   AND (p_period IS NULL OR EXISTS(SELECT 1 FROM public.periodos_letivos p
+     WHERE p.id=p_period AND p.escola_id=m.escola_id AND p.ano_letivo_id=m.session_id))
+   AND klasse_private.pedagogical_operation_turma_scope(p_school,'attendance.read',m.turma_id,m.session_id)),false);
+END $attendance$;
+REVOKE ALL ON FUNCTION klasse_private.pedagogical_attendance_scope(uuid,uuid,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
+GRANT EXECUTE ON FUNCTION klasse_private.pedagogical_attendance_scope(uuid,uuid,uuid,uuid) TO authenticated;
+
+CREATE FUNCTION klasse_private.pedagogical_academic_job_read(p_school uuid,p_job uuid)
+RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $job$
+BEGIN
+ IF NOT klasse_private.pedagogical_operation_capability(p_school,'documents.academic.read') THEN RETURN false; END IF;
+ RETURN coalesce(EXISTS(SELECT 1 FROM public.pautas_lote_jobs j JOIN public.anos_letivos y
+   ON y.id=j.ano_letivo_id AND y.escola_id=j.escola_id
+   WHERE j.id=p_job AND j.escola_id=p_school
+     AND j.documento_tipo=CASE j.tipo WHEN 'trimestral' THEN 'pauta_trimestral'
+       WHEN 'anual' THEN 'pauta_anual' WHEN 'boletim_trimestral' THEN 'boletim_trimestral'
+       WHEN 'attendance' THEN 'mapa_frequencia' ELSE NULL END
+     AND (j.periodo_letivo_id IS NULL OR EXISTS(SELECT 1 FROM public.periodos_letivos p
+       WHERE p.id=j.periodo_letivo_id AND p.escola_id=j.escola_id AND p.ano_letivo_id=j.ano_letivo_id))
+     AND EXISTS(SELECT 1 FROM public.pautas_lote_itens i WHERE i.job_id=j.id)
+     AND NOT EXISTS(SELECT 1 FROM public.pautas_lote_itens i WHERE i.job_id=j.id
+       AND klasse_private.pedagogical_operation_turma_scope(j.escola_id,'documents.academic.read',i.turma_id,j.ano_letivo_id) IS DISTINCT FROM true)),false);
+END $job$;
+REVOKE ALL ON FUNCTION klasse_private.pedagogical_academic_job_read(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
+GRANT EXECUTE ON FUNCTION klasse_private.pedagogical_academic_job_read(uuid,uuid) TO authenticated;
+
+-- Keep legitimate legacy actors governed by their current policies.
+CREATE POLICY pedagogical_lesson_read_scope ON public.planos_aula AS RESTRICTIVE FOR SELECT TO authenticated
+ USING (CASE WHEN (SELECT klasse_private.is_pedagogical_principal()) AND klasse_private.pedagogical_domain_restricted(escola_id)
+   THEN klasse_private.pedagogical_lesson_scope(escola_id,turma_disciplina_id,professor_id) ELSE true END);
+ALTER POLICY pedagogical_direct_update_fence ON public.planos_aula
+ USING (CASE WHEN (SELECT klasse_private.is_pedagogical_principal()) AND klasse_private.pedagogical_domain_restricted(escola_id)
+   THEN status='enviado' AND klasse_private.pedagogical_lesson_scope(escola_id,turma_disciplina_id,professor_id) ELSE true END)
+ WITH CHECK (CASE WHEN (SELECT klasse_private.is_pedagogical_principal()) AND klasse_private.pedagogical_domain_restricted(escola_id)
+   THEN status IN ('aprovado','devolvido','arquivado') AND klasse_private.pedagogical_lesson_scope(escola_id,turma_disciplina_id,professor_id) ELSE true END);
+CREATE FUNCTION klasse_private.guard_pedagogical_lesson_review()
+RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $review$
+BEGIN
+ IF (SELECT klasse_private.is_pedagogical_principal()) AND klasse_private.pedagogical_domain_restricted(OLD.escola_id) THEN
+   IF NOT klasse_private.pedagogical_lesson_scope(OLD.escola_id,OLD.turma_disciplina_id,OLD.professor_id)
+     OR OLD.status IS DISTINCT FROM 'enviado'
+     OR NEW.status NOT IN ('aprovado','devolvido','arquivado')
+     OR (to_jsonb(NEW)-ARRAY['status','returned_reason','approved_by','approved_at','updated_at','updated_by'])
+        IS DISTINCT FROM (to_jsonb(OLD)-ARRAY['status','returned_reason','approved_by','approved_at','updated_at','updated_by'])
+   THEN RAISE EXCEPTION 'PEDAGOGICAL_LESSON_REVIEW_FORBIDDEN' USING ERRCODE='42501'; END IF;
+   IF NEW.status='devolvido' AND length(btrim(coalesce(NEW.returned_reason,''))) NOT BETWEEN 1 AND 2000
+   THEN RAISE EXCEPTION 'PEDAGOGICAL_LESSON_REASON_REQUIRED' USING ERRCODE='23514'; END IF;
+   NEW.returned_reason:=CASE WHEN NEW.status='devolvido' THEN btrim(NEW.returned_reason) ELSE NULL END;
+   NEW.approved_by:=CASE WHEN NEW.status='aprovado' THEN auth.uid() ELSE NULL END;
+   NEW.approved_at:=CASE WHEN NEW.status='aprovado' THEN now() ELSE NULL END;
+   NEW.updated_by:=auth.uid(); NEW.updated_at:=now();
+ END IF;
+ RETURN NEW;
+END $review$;
+REVOKE ALL ON FUNCTION klasse_private.guard_pedagogical_lesson_review() FROM PUBLIC,anon,authenticated,service_role;
+CREATE TRIGGER trg_guard_pedagogical_lesson_review BEFORE UPDATE ON public.planos_aula
+ FOR EACH ROW EXECUTE FUNCTION klasse_private.guard_pedagogical_lesson_review();
+
+CREATE POLICY pedagogical_attendance_read_scope ON public.frequencias AS RESTRICTIVE FOR SELECT TO authenticated
+ USING (CASE WHEN (SELECT klasse_private.is_pedagogical_principal()) AND klasse_private.pedagogical_domain_restricted(escola_id)
+   THEN klasse_private.pedagogical_attendance_scope(escola_id,matricula_id,NULL,periodo_letivo_id) ELSE true END);
+CREATE POLICY pedagogical_attendance_summary_read_scope ON public.frequencia_status_periodo AS RESTRICTIVE FOR SELECT TO authenticated
+ USING (CASE WHEN (SELECT klasse_private.is_pedagogical_principal()) AND klasse_private.pedagogical_domain_restricted(escola_id)
+   THEN klasse_private.pedagogical_attendance_scope(escola_id,matricula_id,turma_id,periodo_letivo_id) ELSE true END);
+CREATE POLICY pedagogical_calendar_event_read_scope ON public.calendario_eventos AS RESTRICTIVE FOR SELECT TO authenticated
+ USING (CASE WHEN (SELECT klasse_private.is_pedagogical_principal()) AND klasse_private.pedagogical_domain_restricted(escola_id)
+   THEN klasse_private.pedagogical_operation_capability(escola_id,'calendar.read') AND EXISTS(SELECT 1 FROM public.anos_letivos y WHERE y.id=calendario_eventos.ano_letivo_id AND y.escola_id=calendario_eventos.escola_id) ELSE true END);
+CREATE POLICY pedagogical_calendar_event_insert_fence ON public.calendario_eventos AS RESTRICTIVE FOR INSERT TO authenticated
+
+ WITH CHECK (CASE WHEN (SELECT klasse_private.is_pedagogical_principal()) AND klasse_private.pedagogical_domain_restricted(escola_id)
+   THEN false ELSE true END);
+CREATE POLICY pedagogical_calendar_event_update_fence ON public.calendario_eventos AS RESTRICTIVE FOR UPDATE TO authenticated
+ USING (CASE WHEN (SELECT klasse_private.is_pedagogical_principal()) AND klasse_private.pedagogical_domain_restricted(escola_id)
+   THEN false ELSE true END)
+ WITH CHECK (CASE WHEN (SELECT klasse_private.is_pedagogical_principal()) AND klasse_private.pedagogical_domain_restricted(escola_id)
+   THEN false ELSE true END);
+CREATE POLICY pedagogical_calendar_event_delete_fence ON public.calendario_eventos AS RESTRICTIVE FOR DELETE TO authenticated
+ USING (CASE WHEN (SELECT klasse_private.is_pedagogical_principal()) AND klasse_private.pedagogical_domain_restricted(escola_id)
+   THEN false ELSE true END);
+CREATE POLICY pedagogical_assessment_read_scope ON public.calendario_avaliacoes AS RESTRICTIVE FOR SELECT TO authenticated
+ USING (CASE WHEN (SELECT klasse_private.is_pedagogical_principal()) AND klasse_private.pedagogical_domain_restricted(escola_id)
+   THEN klasse_private.pedagogical_operation_turma_scope(escola_id,'calendar.read',turma_id,ano_letivo_id) ELSE true END);
+CREATE POLICY pedagogical_assessment_read ON public.calendario_avaliacoes FOR SELECT TO authenticated
+ USING (klasse_private.pedagogical_operation_turma_scope(escola_id,'calendar.read',turma_id,ano_letivo_id));
+CREATE POLICY pedagogical_assessment_insert ON public.calendario_avaliacoes FOR INSERT TO authenticated
+ WITH CHECK (estado='rascunho' AND created_by=auth.uid() AND updated_by=auth.uid()
+   AND klasse_private.pedagogical_operation_turma_scope(escola_id,'calendar.manage',turma_id,ano_letivo_id));
+CREATE POLICY pedagogical_assessment_update ON public.calendario_avaliacoes FOR UPDATE TO authenticated
+ USING (klasse_private.pedagogical_operation_turma_scope(escola_id,'calendar.manage',turma_id,ano_letivo_id))
+ WITH CHECK (updated_by=auth.uid() AND estado IN ('rascunho','publicado','cancelado')
+   AND klasse_private.pedagogical_operation_turma_scope(escola_id,'calendar.manage',turma_id,ano_letivo_id));
+CREATE POLICY pedagogical_assessment_insert_scope ON public.calendario_avaliacoes AS RESTRICTIVE FOR INSERT TO authenticated
+
+ WITH CHECK (CASE WHEN (SELECT klasse_private.is_pedagogical_principal()) AND klasse_private.pedagogical_domain_restricted(escola_id)
+   THEN estado='rascunho' AND klasse_private.pedagogical_operation_turma_scope(escola_id,'calendar.manage',turma_id,ano_letivo_id) ELSE true END);
+CREATE POLICY pedagogical_assessment_update_scope ON public.calendario_avaliacoes AS RESTRICTIVE FOR UPDATE TO authenticated
+ USING (CASE WHEN (SELECT klasse_private.is_pedagogical_principal()) AND klasse_private.pedagogical_domain_restricted(escola_id)
+   THEN klasse_private.pedagogical_operation_turma_scope(escola_id,'calendar.manage',turma_id,ano_letivo_id) ELSE true END)
+ WITH CHECK (CASE WHEN (SELECT klasse_private.is_pedagogical_principal()) AND klasse_private.pedagogical_domain_restricted(escola_id)
+   THEN klasse_private.pedagogical_operation_turma_scope(escola_id,'calendar.manage',turma_id,ano_letivo_id) ELSE true END);
+CREATE POLICY pedagogical_assessment_delete_fence ON public.calendario_avaliacoes AS RESTRICTIVE FOR DELETE TO authenticated
+ USING (CASE WHEN (SELECT klasse_private.is_pedagogical_principal()) AND klasse_private.pedagogical_domain_restricted(escola_id)
+   THEN false ELSE true END);
+CREATE POLICY pedagogical_academic_job_read_scope ON public.pautas_lote_jobs AS RESTRICTIVE FOR SELECT TO authenticated
+ USING (CASE WHEN (SELECT klasse_private.is_pedagogical_principal()) AND klasse_private.pedagogical_domain_restricted(escola_id)
+   THEN klasse_private.pedagogical_academic_job_read(escola_id,id) ELSE true END);
+CREATE POLICY pedagogical_academic_item_read_scope ON public.pautas_lote_itens AS RESTRICTIVE FOR SELECT TO authenticated
+ USING (CASE WHEN (SELECT klasse_private.is_pedagogical_principal())
+   THEN EXISTS(SELECT 1 FROM public.pautas_lote_jobs j WHERE j.id=job_id
+     AND (NOT klasse_private.pedagogical_domain_restricted(j.escola_id)
+       OR klasse_private.pedagogical_academic_job_read(j.escola_id,j.id))) ELSE true END);
+
+-- Same calendar writers/triggers, same invoker semantics, same locks and audit.
+CREATE OR REPLACE FUNCTION public.calendario_avaliacoes_validate()
+ RETURNS trigger
+ LANGUAGE plpgsql
+ SET search_path TO ''
+AS $function$
+DECLARE
+  v_turma public.turmas%ROWTYPE;
+  v_periodo public.periodos_letivos%ROWTYPE;
+  v_ano public.anos_letivos%ROWTYPE;
+BEGIN
+  IF (SELECT auth.uid()) IS NULL
+    OR NOT (public.user_has_role_in_school(NEW.escola_id,
+      ARRAY['admin','admin_escola','staff_admin','admin_financeiro','admin_secretaria','admin_secretario',
+            'secretaria','secretaria_financeiro','diretor']::text[]) OR klasse_private.pedagogical_operation_turma_scope(NEW.escola_id,'calendar.manage',NEW.turma_id,NEW.ano_letivo_id))
+    OR NEW.escola_id IS DISTINCT FROM public.current_tenant_escola_id() THEN
+    RAISE EXCEPTION 'CALENDARIO_SEM_PERMISSAO' USING ERRCODE = '42501';
+  END IF;
+
+  IF TG_OP = 'UPDATE' AND (
+      NEW.id IS DISTINCT FROM OLD.id OR
+      NEW.escola_id IS DISTINCT FROM OLD.escola_id OR
+      NEW.ano_letivo_id IS DISTINCT FROM OLD.ano_letivo_id OR
+      NEW.turma_id IS DISTINCT FROM OLD.turma_id OR
+      NEW.turma_disciplina_id IS DISTINCT FROM OLD.turma_disciplina_id OR
+      NEW.created_at IS DISTINCT FROM OLD.created_at OR
+      NEW.created_by IS DISTINCT FROM OLD.created_by) THEN
+    RAISE EXCEPTION 'CALENDARIO_IDENTIDADE_IMUTAVEL' USING ERRCODE = '23514';
+  END IF;
+
+  SELECT * INTO v_ano FROM public.anos_letivos
+    WHERE id = NEW.ano_letivo_id AND escola_id = NEW.escola_id AND ativo = true;
+  SELECT * INTO v_turma FROM public.turmas
+    WHERE id = NEW.turma_id AND escola_id = NEW.escola_id AND ano_letivo_id = NEW.ano_letivo_id;
+  SELECT * INTO v_periodo FROM public.periodos_letivos
+    WHERE id = NEW.periodo_letivo_id AND escola_id = NEW.escola_id AND ano_letivo_id = NEW.ano_letivo_id;
+  IF v_ano.id IS NULL OR v_turma.id IS NULL OR v_periodo.id IS NULL OR
+     NEW.data < v_periodo.data_inicio OR NEW.data > v_periodo.data_fim OR
+     NEW.data < v_ano.data_inicio OR NEW.data > v_ano.data_fim OR
+     NOT EXISTS (SELECT 1 FROM public.turma_disciplinas td
+       WHERE td.id = NEW.turma_disciplina_id AND td.escola_id = NEW.escola_id
+         AND td.turma_id = NEW.turma_id) OR
+     (v_periodo.offering_id IS NOT NULL AND NOT EXISTS (
+       SELECT 1 FROM public.school_education_offerings seo
+       WHERE seo.id = v_periodo.offering_id AND seo.escola_id = NEW.escola_id
+         AND seo.course_id = v_turma.curso_id)) THEN
+    RAISE EXCEPTION 'CALENDARIO_CONTEXTO_INVALIDO' USING ERRCODE = '23514';
+  END IF;
+
+  NEW.created_by := CASE WHEN TG_OP = 'INSERT' THEN auth.uid() ELSE OLD.created_by END;
+  NEW.updated_by := auth.uid();
+  NEW.updated_at := now();
+  IF NEW.estado = 'publicado' AND (TG_OP = 'INSERT' OR OLD.estado IS DISTINCT FROM 'publicado') THEN
+    NEW.published_at := now();
+    NEW.published_by := auth.uid();
+  ELSIF NEW.estado <> 'publicado' THEN
+    NEW.published_at := NULL;
+    NEW.published_by := NULL;
+  ELSE
+    NEW.published_at := OLD.published_at;
+    NEW.published_by := OLD.published_by;
+  END IF;
+  RETURN NEW;
+END;
+$function$;
+
+CREATE OR REPLACE FUNCTION public.calendario_avaliacoes_realizacao_guard()
+ RETURNS trigger
+ LANGUAGE plpgsql
+ SET search_path TO ''
+AS $function$
+DECLARE v_changed boolean;
+BEGIN
+ IF TG_OP='DELETE' THEN
+   IF OLD.realizacao_confirmada_em IS NOT NULL THEN RAISE EXCEPTION 'ASSESSMENT_REALIZATION_IMMUTABLE' USING ERRCODE='23514'; END IF;
+   RETURN OLD;
+ END IF;
+ IF TG_OP='INSERT' THEN
+   IF NEW.realizacao_confirmada_em IS NOT NULL OR NEW.realizacao_confirmada_por IS NOT NULL OR NEW.realizacao_revisao_motivo IS NOT NULL
+   THEN RAISE EXCEPTION 'ASSESSMENT_REALIZATION_REQUIRES_PUBLICATION' USING ERRCODE='23514'; END IF;
+   RETURN NEW;
+ END IF;
+ v_changed:=ROW(NEW.realizacao_confirmada_em,NEW.realizacao_confirmada_por,NEW.realizacao_revisao_motivo)
+   IS DISTINCT FROM ROW(OLD.realizacao_confirmada_em,OLD.realizacao_confirmada_por,OLD.realizacao_revisao_motivo);
+ IF NOT v_changed AND OLD.realizacao_confirmada_em IS NULL THEN RETURN NEW; END IF;
+ -- The trigger is authoritative for direct PostgREST writes as well as the API.
+ IF (to_jsonb(NEW)-ARRAY['realizacao_confirmada_em','realizacao_confirmada_por','realizacao_revisao_motivo','updated_at','updated_by'])
+    IS DISTINCT FROM (to_jsonb(OLD)-ARRAY['realizacao_confirmada_em','realizacao_confirmada_por','realizacao_revisao_motivo','updated_at','updated_by'])
+ THEN RAISE EXCEPTION 'ASSESSMENT_REALIZATION_IMMUTABLE' USING ERRCODE='23514'; END IF;
+ IF NOT v_changed THEN RETURN NEW; END IF;
+ IF (SELECT auth.uid()) IS NULL OR NOT coalesce(public.klasse_auth_session_live(),false)
+ OR NEW.escola_id IS DISTINCT FROM public.current_tenant_escola_id()
+ OR NOT (coalesce(public.user_has_role_in_school(NEW.escola_id,ARRAY['admin','admin_escola','staff_admin','admin_financeiro','admin_secretaria','admin_secretario','secretaria','secretaria_financeiro','diretor']),false) OR klasse_private.pedagogical_operation_turma_scope(OLD.escola_id,'calendar.manage',OLD.turma_id,OLD.ano_letivo_id))
+ THEN RAISE EXCEPTION 'ASSESSMENT_REALIZATION_FORBIDDEN' USING ERRCODE='42501'; END IF;
+ IF OLD.estado IS DISTINCT FROM 'publicado' OR OLD.published_at IS NULL
+ OR NOT EXISTS(SELECT 1 FROM public.turmas t JOIN public.anos_letivos y ON y.id=t.session_id AND y.escola_id=t.escola_id
+   WHERE t.id=OLD.turma_id AND t.escola_id=OLD.escola_id AND t.session_id=OLD.ano_letivo_id
+   AND t.ano_letivo_id=y.id AND t.ano_letivo=y.ano AND t.status_validacao='ativo' AND t.status_fecho='ABERTO'
+   AND y.ativo IS TRUE AND y.arquivado_em IS NULL)
+ THEN RAISE EXCEPTION 'ASSESSMENT_REALIZATION_SCOPE_INVALID' USING ERRCODE='23514'; END IF;
+ IF OLD.realizacao_confirmada_em IS NULL THEN
+   IF NEW.realizacao_confirmada_em IS NULL OR NEW.realizacao_revisao_motivo IS NOT NULL
+   THEN RAISE EXCEPTION 'ASSESSMENT_REALIZATION_INVALID' USING ERRCODE='23514'; END IF;
+   -- Without a scheduled end, wait until the next Luanda civil day.
+   IF clock_timestamp() < (CASE WHEN OLD.fim IS NULL THEN (OLD.data+1)::timestamp ELSE OLD.data+OLD.fim END AT TIME ZONE 'Africa/Luanda')
+   THEN RAISE EXCEPTION 'ASSESSMENT_REALIZATION_NOT_DUE' USING ERRCODE='23514'; END IF;
+   NEW.realizacao_confirmada_em:=clock_timestamp();
+   NEW.realizacao_confirmada_por:=auth.uid();
+ ELSE
+   IF NEW.realizacao_confirmada_em IS NOT NULL OR NEW.realizacao_revisao_motivo IS NULL
+   OR NEW.realizacao_revisao_motivo NOT IN ('registo_incorrecto','nao_realizada','reagendamento')
+   THEN RAISE EXCEPTION 'ASSESSMENT_REALIZATION_REVISION_REQUIRED' USING ERRCODE='23514'; END IF;
+   NEW.realizacao_confirmada_por:=NULL;
+ END IF;
+ RETURN NEW;
+END $function$;
+
+CREATE OR REPLACE FUNCTION public.publicar_calendario_avaliacoes(p_ids uuid[])
+ RETURNS integer
+ LANGUAGE plpgsql
+ SET search_path TO ''
+AS $function$
+DECLARE
+  v_escola uuid := public.current_tenant_escola_id();
+  v_total integer;
+  v_updated integer;
+BEGIN
+  IF (SELECT auth.uid()) IS NULL OR v_escola IS NULL OR
+     NOT (coalesce(public.user_has_role_in_school(v_escola,
+       ARRAY['admin','admin_escola','staff_admin','admin_financeiro','admin_secretaria','admin_secretario',
+             'secretaria','secretaria_financeiro','diretor']::text[]),false) OR klasse_private.pedagogical_operation_capability(v_escola,'calendar.manage')) THEN
+    RAISE EXCEPTION 'CALENDARIO_SEM_PERMISSAO' USING ERRCODE = '42501';
+  END IF;
+  v_total := coalesce(array_length(p_ids, 1), 0);
+  IF v_total < 1 OR v_total > 1000 OR
+     v_total IS DISTINCT FROM (SELECT count(DISTINCT i) FROM unnest(p_ids) i) THEN
+    RAISE EXCEPTION 'CALENDARIO_LOTE_INVALIDO' USING ERRCODE = '22023';
+  END IF;
+  -- Lock first to prevent competing publish/edit requests from racing.
+  PERFORM 1 FROM public.calendario_avaliacoes c
+    WHERE c.id = ANY(p_ids) AND c.escola_id = v_escola
+    ORDER BY c.id FOR UPDATE;
+  IF (SELECT count(*) FROM public.calendario_avaliacoes c
+      WHERE c.id = ANY(p_ids) AND c.escola_id = v_escola AND c.estado = 'rascunho') <> v_total THEN
+    RAISE EXCEPTION 'CALENDARIO_ITENS_INVALIDOS_OU_JA_PUBLICADOS' USING ERRCODE = '23514';
+  END IF;
+  UPDATE public.calendario_avaliacoes c SET estado = 'publicado'
+    WHERE c.id = ANY(p_ids) AND c.escola_id = v_escola AND c.estado = 'rascunho';
+  GET DIAGNOSTICS v_updated = ROW_COUNT;
+  IF v_updated <> v_total THEN
+    RAISE EXCEPTION 'CALENDARIO_LOTE_INCOMPLETO' USING ERRCODE = '23514';
+  END IF;
+  RETURN v_updated;
+END;
+$function$;
+
+NOTIFY pgrst,'reload schema';
+COMMIT;
```

## Risco

Alterar RLS pode mudar a visibilidade e as decisões de planos/calendários. O DP não
poderá ler jobs históricos sem ano explícito nem jobs com itens fora do seu escopo.
Leituras académicas actuais que dependam de permissões por tenant precisam de
regressão com as mesmas APIs e os mesmos modais. Os outros perfis continuam nas
políticas existentes. Os helpers definer privados devolvem somente bool e fazem a
autorização antes de consultar escopos; não há conversão dos writers invoker em definer.

A escrita de resumo de frequência e os writers de fecho, workload/regimes, provas e
emissão ainda precisam de reconciliação própria. A presente aprovação não os dá
como concluídos, não abre escrita de evidência, RH, jobs ou finanças, e não autoriza
outros diffs de RLS. Detalhes na matriz de dez domínios:
docs/security/pedagogical-operations-reconciliation-662.md.

## Motivo da pausa

AGENTS.md, Agent 3: "Alteração de política RLS" e "Mudança de contrato SQL (nomes
de colunas, tipos)" exigem este diff e commit APPROVE antes de executar.
As aprovações a2f761e4 e c6620000 cobrem apenas os seus próprios deltas.
P0_CHECKLIST.md não tem FAIL explícito; a pausa decorre desta aprovação específica.

## Validação obrigatória após aprovação

- Mesmo SQL, com hashes de predecessor, gates/containment anteriores instalados.
- Helpers: sessão, rotação, suspensão, actor, tenant, turma/ano/polo e gate off negados.
- Plano: concorrência/CAS, motivo de devolução, conteúdo imutável, actor servidor,
  professor legítimo preservado e auditoria before/after.
- Calendário: mesmo writer invoker, create/edit/publish/cancel/realização, turma activa,
  ano/período/oferta, colisões, lote com escopo misto, rollback e legado.
- Frequência: leitura por matrícula/período, sem ampliar DML de evidência ou fecho.
- Lotes: tipo/documento coerentes, ano explícito, todos os itens autorizados,
  sem recursão RLS, jobs vazios/históricos sem scope negados e worker preservado.
- JWT/API/RPC e deep links com dois tenants e perfis legados; testes não substituídos
  pela presença de uma competência no snapshot.
- Metas p95 dos leitores <=500ms e dashboard <200ms por derivados, em homologação.
- Nenhum gate activado, dado real alterado, SQL remoto, merge ou deploy autorizado.

## Como aprovar

Commit com mensagem: `APPROVE: d6620000-0000-4000-8000-000000000001`

## Como rejeitar

Commit com mensagem: `REJECT: d6620000-0000-4000-8000-000000000001 [motivo]`

---

## Registos anteriores preservados

# Aprovação recebida — Agent 3
run_id: c6620000-0000-4000-8000-000000000001
timestamp: 2026-12-11T20:51:58.832Z
base: 788ebbee5fd944a4881faafc1035c0c647509585
PR: https://github.com/moxi-edtech/moxi-edtech/pull/662
estado: APROVADO; SQL exacto aplicado apenas no PostgreSQL local de testes
aprovacao_commit: a94c22838

Autorização explícita recebida nesta conversa e registada antes de aplicar.
O candidato corresponde byte a byte ao diff abaixo. Parser, catálogo fechado e
guards compostos reconciliados; gates reais não habilitados; SQL remoto não aplicado.
Evidências: docs/security/pedagogical-domain-capabilities-662.md.

## Acção proposta

Estender a autoridade canónica existente do KLASSE ID com doze gates de domínio,
por escola, todos boolean NOT NULL DEFAULT false, na tabela privada já existente.
Preservar a mesma identidade, vínculo, suspensão, sessão, rotação, fonte SQL,
assinatura, owner e ACL da função de autoridade; não criar outro motor de permissões.
Não alterar gates existentes, inserir linhas, habilitar escolas, atribuir cargos,
modificar políticas RLS ou conceder grants de tabelas.

As novas competências distinguem leitura e gestão de calendário, workload e regime
académico de RH, documentos académicos de emissão financeira, e provas de autoria/
distribuição da revisão já delegada. O catálogo/presets não são uma concessão.
Cada gate depende das atribuições académicas; fecho exige leituras de evidência;
autoria de provas depende do gate de provas. O writer deve revalidar a competência
e o objecto dentro da transacção, mesmo depois de um guard HTTP positivo.

O preflight exige as quinze fences de escrita directa aprovadas anteriormente,
o hash exacto da autoridade lida em produção e ausência de ACL de escrita
authenticated na tabela privada. O incremento anterior ainda não foi instalado
remotamente; por isso a proposta recusa instalação remota no estado actual.

## Diff

```diff
diff --git a/supabase/ops/candidates/pedagogical_domain_capability_gates.sql b/supabase/ops/candidates/pedagogical_domain_capability_gates.sql
new file mode 100644
--- /dev/null
+++ b/supabase/ops/candidates/pedagogical_domain_capability_gates.sql
@@ -0,0 +1,177 @@
+-- PROPOSED ONLY: next authority increment; no enabling gates or membership changes.
+BEGIN;
+SET LOCAL lock_timeout='5s';
+DO $preflight$
+BEGIN
+ IF (SELECT md5(btrim(prosrc)) FROM pg_proc
+     WHERE oid=to_regprocedure('klasse_private.institutional_membership_authority(uuid)'))
+     IS DISTINCT FROM '0d02524144fef548de6987d36c6181c8'
+ OR has_table_privilege('authenticated','klasse_presence_private.institutional_staff_rollout','INSERT,UPDATE,DELETE')
+ OR (SELECT count(*) FROM pg_policies WHERE schemaname='public'
+     AND tablename IN ('planos_aula','configuracoes_escola','configuracoes_pedagogicas','pautas_lote_jobs','pautas_lote_itens')
+     AND policyname IN ('pedagogical_direct_insert_fence','pedagogical_direct_update_fence','pedagogical_direct_delete_fence')
+     AND permissive='RESTRICTIVE' AND roles=ARRAY['authenticated']::name[]) <> 15
+ THEN RAISE EXCEPTION 'PEDAGOGICAL_DOMAIN_AUTHORITY_BASELINE_CHANGED'; END IF;
+END $preflight$;
+ALTER TABLE klasse_presence_private.institutional_staff_rollout
+ ADD COLUMN pedagogical_students_enabled boolean NOT NULL DEFAULT false,
+ ADD COLUMN pedagogical_attendance_enabled boolean NOT NULL DEFAULT false,
+ ADD COLUMN pedagogical_lessons_enabled boolean NOT NULL DEFAULT false,
+ ADD COLUMN pedagogical_academic_close_enabled boolean NOT NULL DEFAULT false,
+ ADD COLUMN pedagogical_reports_enabled boolean NOT NULL DEFAULT false,
+ ADD COLUMN pedagogical_calendar_read_enabled boolean NOT NULL DEFAULT false,
+ ADD COLUMN pedagogical_calendar_manage_enabled boolean NOT NULL DEFAULT false,
+ ADD COLUMN pedagogical_preferences_enabled boolean NOT NULL DEFAULT false,
+ ADD COLUMN pedagogical_teacher_workload_enabled boolean NOT NULL DEFAULT false,
+ ADD COLUMN pedagogical_teacher_regimes_enabled boolean NOT NULL DEFAULT false,
+ ADD COLUMN pedagogical_academic_documents_enabled boolean NOT NULL DEFAULT false,
+ ADD COLUMN pedagogical_exam_authoring_enabled boolean NOT NULL DEFAULT false,
+ ADD CONSTRAINT pedagogical_domain_gates_require_assignments CHECK (
+   NOT (pedagogical_students_enabled OR pedagogical_attendance_enabled OR pedagogical_lessons_enabled OR pedagogical_academic_close_enabled OR pedagogical_reports_enabled OR pedagogical_calendar_read_enabled OR pedagogical_calendar_manage_enabled OR pedagogical_preferences_enabled OR pedagogical_teacher_workload_enabled OR pedagogical_teacher_regimes_enabled OR pedagogical_academic_documents_enabled OR pedagogical_exam_authoring_enabled) OR pedagogical_assignments_enabled),
+ ADD CONSTRAINT pedagogical_calendar_manage_requires_read CHECK (
+   NOT pedagogical_calendar_manage_enabled OR pedagogical_calendar_read_enabled),
+ ADD CONSTRAINT pedagogical_close_requires_evidence_reads CHECK (
+   NOT pedagogical_academic_close_enabled OR (pedagogical_grades_enabled AND pedagogical_attendance_enabled)),
+ ADD CONSTRAINT pedagogical_authoring_requires_exams CHECK (
+   NOT pedagogical_exam_authoring_enabled OR pedagogical_exams_enabled);
+CREATE OR REPLACE FUNCTION klasse_private.institutional_membership_authority(p_school uuid)
+ RETURNS jsonb
+ LANGUAGE plpgsql
+ STABLE SECURITY DEFINER
+ SET search_path TO ''
+AS $function$
+DECLARE
+ v_uid uuid := auth.uid();
+ v_state jsonb;
+ v_role text;
+ v_portal text;
+ v_caps text[];
+BEGIN
+ IF v_uid IS NULL OR p_school IS NULL THEN RETURN NULL; END IF;
+ -- This includes the live session generation check after hardening. Check
+ -- the helper explicitly as defence against deploying an older status RPC.
+ IF NOT coalesce(public.klasse_auth_session_live(),false) THEN RETURN NULL; END IF;
+ v_state := public.klasse_password_rotation_status();
+ IF (v_state->>'required') IS DISTINCT FROM 'false'
+    OR (v_state->>'session_stale') IS DISTINCT FROM 'false' THEN RETURN NULL; END IF;
+ SELECT eu.papel INTO v_role
+ FROM public.escola_users eu JOIN public.escolas e ON e.id=eu.escola_id
+ JOIN public.profiles p ON p.user_id=eu.user_id AND p.deleted_at IS NULL
+ WHERE eu.user_id=v_uid AND eu.escola_id=p_school AND eu.tenant_type='k12'
+   AND e.tenant_type='k12' AND e.status='ativa'
+   AND p.role::text <> 'guest'
+   AND NOT EXISTS (SELECT 1 FROM klasse_presence_private.school_staff_suspensions x
+      WHERE x.school_id=p_school AND x.user_id=v_uid);
+ IF NOT FOUND THEN RETURN NULL; END IF;
+ -- Conservative bridge for existing staff. These capabilities are the
+ -- initial presentation ceiling, NOT approval of a legacy API or route.
+ -- Director capabilities are a presentation ceiling. No role assignment or domain grant here.
+ CASE v_role
+ WHEN 'admin','admin_escola','staff_admin' THEN
+   v_portal := 'admin'; v_caps := ARRAY['dashboard.read','academic.summary','finance.summary','staff.summary','operations.summary'];
+ WHEN 'admin_financeiro' THEN
+   v_portal := 'operacoes'; v_caps := ARRAY['dashboard.read','academic.summary','finance.summary','staff.summary','operations.summary'];
+ WHEN 'secretaria','admin_secretaria','admin_secretario' THEN
+   v_portal := 'secretaria'; v_caps := ARRAY['dashboard.read','operations.summary'];
+ WHEN 'secretaria_financeiro' THEN
+   v_portal := 'secretaria'; v_caps := ARRAY['dashboard.read','operations.summary','finance.summary'];
+ WHEN 'financeiro' THEN
+   v_portal := 'financeiro'; v_caps := ARRAY['dashboard.read','finance.summary'];
+ WHEN 'diretor' THEN
+   v_portal := 'admin'; v_caps := ARRAY['dashboard.read','academic.summary','curriculum.read','curriculum.manage'];
+ WHEN 'diretor_pedagogico' THEN
+   IF NOT EXISTS(SELECT 1 FROM klasse_presence_private.institutional_staff_rollout g WHERE g.school_id=p_school AND g.enabled) THEN RETURN NULL; END IF;
+   v_portal := 'operacoes'; v_caps := ARRAY['dashboard.read','academic.summary','curriculum.read','curriculum.manage'];
+   IF EXISTS(SELECT 1 FROM klasse_presence_private.institutional_staff_rollout g
+       WHERE g.school_id=p_school AND g.enabled AND g.pedagogical_exams_enabled) THEN
+     v_caps:=v_caps||ARRAY['exams.read','exams.review','exams.approve'];
+   END IF;
+   IF EXISTS(SELECT 1 FROM klasse_presence_private.institutional_staff_rollout g
+       WHERE g.school_id=p_school AND g.enabled AND g.pedagogical_grades_enabled) THEN
+     v_caps:=v_caps||ARRAY['grades.read'];
+     IF EXISTS(SELECT 1 FROM klasse_presence_private.institutional_staff_rollout g
+         WHERE g.school_id=p_school AND g.pedagogical_reopening_enabled) THEN
+       v_caps:=v_caps||ARRAY['grades.reopen'];
+     END IF;
+   END IF;
+   IF EXISTS(SELECT 1 FROM klasse_presence_private.institutional_staff_rollout g
+       WHERE g.school_id=p_school AND g.enabled AND g.pedagogical_assignments_enabled) THEN
+     v_caps:=v_caps||ARRAY['classes.read','teachers.read','teachers.assign'];
+   END IF;
+   IF EXISTS(SELECT 1 FROM klasse_presence_private.institutional_staff_rollout g
+       WHERE g.school_id=p_school AND g.enabled AND g.pedagogical_assignments_enabled AND g.pedagogical_classes_enabled) THEN
+     v_caps:=v_caps||ARRAY['classes.create','classes.edit'];
+   END IF;
+   IF EXISTS(SELECT 1 FROM klasse_presence_private.institutional_staff_rollout g
+     WHERE g.school_id=p_school AND g.enabled AND g.pedagogical_assignments_enabled AND g.pedagogical_assignment_changes_enabled) THEN
+     v_caps:=v_caps||ARRAY['teachers.replace','teachers.remove'];
+   END IF;
+   IF EXISTS(SELECT 1 FROM klasse_presence_private.institutional_staff_rollout g
+       WHERE g.school_id=p_school AND g.enabled AND g.pedagogical_assignments_enabled AND g.pedagogical_timetables_enabled) THEN
+     v_caps:=v_caps||ARRAY['schedules.read','schedules.publish_initial'];
+   END IF;
+   IF EXISTS(SELECT 1 FROM klasse_presence_private.institutional_staff_rollout g
+     WHERE g.school_id=p_school AND g.enabled AND g.pedagogical_assignments_enabled
+       AND g.pedagogical_assignment_changes_enabled AND g.pedagogical_timetables_enabled AND g.pedagogical_timetable_sync_enabled) THEN
+     v_caps:=v_caps||ARRAY['schedules.sync_assignments'];
+     IF EXISTS(SELECT 1 FROM klasse_presence_private.institutional_staff_rollout g WHERE g.school_id=p_school AND g.pedagogical_timetable_editor_enabled) THEN
+       v_caps:=v_caps||ARRAY['schedules.manage'];
+     END IF;
+   END IF;
+   IF EXISTS (SELECT 1 FROM klasse_presence_private.institutional_staff_rollout g
+       WHERE g.school_id=p_school AND g.enabled AND g.pedagogical_assignments_enabled AND g.pedagogical_students_enabled) THEN
+     v_caps:=v_caps||ARRAY['students.read'];
+   END IF;
+   IF EXISTS (SELECT 1 FROM klasse_presence_private.institutional_staff_rollout g
+       WHERE g.school_id=p_school AND g.enabled AND g.pedagogical_assignments_enabled AND g.pedagogical_attendance_enabled) THEN
+     v_caps:=v_caps||ARRAY['attendance.read'];
+   END IF;
+   IF EXISTS (SELECT 1 FROM klasse_presence_private.institutional_staff_rollout g
+       WHERE g.school_id=p_school AND g.enabled AND g.pedagogical_assignments_enabled AND g.pedagogical_lessons_enabled) THEN
+     v_caps:=v_caps||ARRAY['lessons.review'];
+   END IF;
+   IF EXISTS (SELECT 1 FROM klasse_presence_private.institutional_staff_rollout g
+       WHERE g.school_id=p_school AND g.enabled AND g.pedagogical_assignments_enabled AND g.pedagogical_academic_close_enabled AND g.pedagogical_grades_enabled AND g.pedagogical_attendance_enabled) THEN
+     v_caps:=v_caps||ARRAY['academic.close'];
+   END IF;
+   IF EXISTS (SELECT 1 FROM klasse_presence_private.institutional_staff_rollout g
+       WHERE g.school_id=p_school AND g.enabled AND g.pedagogical_assignments_enabled AND g.pedagogical_reports_enabled) THEN
+     v_caps:=v_caps||ARRAY['reports.academic'];
+   END IF;
+   IF EXISTS (SELECT 1 FROM klasse_presence_private.institutional_staff_rollout g
+       WHERE g.school_id=p_school AND g.enabled AND g.pedagogical_assignments_enabled AND g.pedagogical_calendar_read_enabled) THEN
+     v_caps:=v_caps||ARRAY['calendar.read'];
+   END IF;
+   IF EXISTS (SELECT 1 FROM klasse_presence_private.institutional_staff_rollout g
+       WHERE g.school_id=p_school AND g.enabled AND g.pedagogical_assignments_enabled AND g.pedagogical_calendar_manage_enabled AND g.pedagogical_calendar_read_enabled) THEN
+     v_caps:=v_caps||ARRAY['calendar.manage'];
+   END IF;
+   IF EXISTS (SELECT 1 FROM klasse_presence_private.institutional_staff_rollout g
+       WHERE g.school_id=p_school AND g.enabled AND g.pedagogical_assignments_enabled AND g.pedagogical_preferences_enabled) THEN
+     v_caps:=v_caps||ARRAY['academic.settings.manage'];
+   END IF;
+   IF EXISTS (SELECT 1 FROM klasse_presence_private.institutional_staff_rollout g
+       WHERE g.school_id=p_school AND g.enabled AND g.pedagogical_assignments_enabled AND g.pedagogical_teacher_workload_enabled) THEN
+     v_caps:=v_caps||ARRAY['teachers.workload.manage'];
+   END IF;
+   IF EXISTS (SELECT 1 FROM klasse_presence_private.institutional_staff_rollout g
+       WHERE g.school_id=p_school AND g.enabled AND g.pedagogical_assignments_enabled AND g.pedagogical_teacher_regimes_enabled) THEN
+     v_caps:=v_caps||ARRAY['teachers.regime.manage'];
+   END IF;
+   IF EXISTS (SELECT 1 FROM klasse_presence_private.institutional_staff_rollout g
+       WHERE g.school_id=p_school AND g.enabled AND g.pedagogical_assignments_enabled AND g.pedagogical_academic_documents_enabled) THEN
+     v_caps:=v_caps||ARRAY['documents.academic.read','documents.academic.issue'];
+   END IF;
+   IF EXISTS (SELECT 1 FROM klasse_presence_private.institutional_staff_rollout g
+       WHERE g.school_id=p_school AND g.enabled AND g.pedagogical_assignments_enabled AND g.pedagogical_exam_authoring_enabled AND g.pedagogical_exams_enabled) THEN
+     v_caps:=v_caps||ARRAY['exams.author','exams.distribute','exams.print'];
+   END IF;
+ ELSE RETURN NULL;
+ END CASE;
+ RETURN jsonb_build_object('user_id',v_uid,'school_id',p_school,'membership_role',v_role,
+   'portal',v_portal,'capabilities',to_jsonb(v_caps),'approved_route_templates','[]'::jsonb);
+END $function$;
+-- CREATE OR REPLACE preserves the existing owner/ACL.
+-- No policy, table grant, gate row, role alias, or business data is changed.
+NOTIFY pgrst,'reload schema';
+COMMIT;
```

## Risco

É uma mudança do contrato SQL privado: acrescenta colunas e competências ao payload.
Habilitar um gate antes da reconciliação do parser/guard/leitor/escritor pode negar
o portal (parser fechado) ou expor uma operação que ainda não tenha sido homologada.
Os defaults false impedem expansão automática, mas não substituem testes por domínio.
As policies de evidência e fences existentes não devem ser removidas para resolver
erros de autorização; cada escritor mantém o seu contexto canónico.

## Motivo da aprovação

AGENTS.md, Agent 3: "Mudança de contrato SQL (nomes de colunas, tipos)" exige
PENDING_APPROVAL.md com diff e commit APPROVE. Os doze campos novos alteram o
contrato da tabela privada de rollout. A aprovação anterior a2f761e4 cobriu somente
as quinze fences. A pausa foi levantada com APPROVE deste run, commit a94c22838.

A aprovação permite preparar/testar este candidato e reconciliar o parser/guards
no escopo já solicitado. Não autoriza aplicação em produção, habilitar gates,
alterar dados reais, merge ou deploy. Novas alterações de RLS exigem os seus diffs.

## Validação obrigatória antes de promoção

- Defaults false: a autoridade antiga permanece exactamente igual; gates novos
  nunca acrescentam competências a outro cargo ou escola.
- Falha de sessão, rotação, suspensão, vínculo, tenant/polo/ano e gate off: negar.
- Cada gate activo em fixture delega só o seu conjunto; dependências de gate rejeitadas.
- RPC/HTTP autenticados com dois tenants; sem campo financeiro/credencial/contrato de RH.
- Writers canónicos, auditoria, concorrência e regressão de cada fluxo legado.
- Parser e catálogo reconciliados, sem conceder privilégio através de presets.
- SQL incremental sem replay; owner/ACL e políticas anteriores preservados.
- Listas p95 <=500ms; dashboard <200ms por derivados, medidos em homologação.

## O que já foi implementado neste turno

Ver docs/security/pedagogical-canonical-backend-662.md: autoridade fresca e actor
exacto; projecção académica docente; guards do currículo e horários; candidato do
leitor de disciplinas com isolamento. Oito testes de execução novos, oitenta
regressões dirigidas e bateria PG17 local passaram. Typecheck integral limitado
por dependências locais ausentes de Provas. Nada aplicado remotamente.

## Como aprovar

Commit com mensagem: `APPROVE: c6620000-0000-4000-8000-000000000001`

## Como rejeitar

Commit com mensagem: `REJECT: c6620000-0000-4000-8000-000000000001 [motivo]`

---

## Registos anteriores preservados

# Aprovação recebida — Agent 3
run_id:    a2f761e4-83a9-4c6d-b290-5d25e9037a81
timestamp: 2026-12-11
base:      cea23b2fcad1043ceae6362e51f4e24ffce03e1f
PR:        https://github.com/moxi-edtech/moxi-edtech/pull/662
estado:    APROVADO; candidato testado apenas em PostgreSQL local sintético
aprovacao_commit: 215efa170

Autorização explícita recebida nesta conversa e registada antes da aplicação.
SQL idêntico ao diff aprovado; bateria PG17 local concluída com sucesso.
Catálogos de homologação e produção consultados; nenhuma aplicação remota.
Evidências: docs/security/pedagogical-direct-write-containment-662.md.

## Acção proposta

Primeiro incremento de contenção: adicionar quinze políticas RESTRICTIVE de INSERT,
UPDATE e DELETE em planos_aula, configuracoes_escola, configuracoes_pedagogicas,
pautas_lote_jobs e pautas_lote_itens. Bloquear DML directo do principal pedagógico
na escola restrita usando os helpers privados existentes. Não conceder competências,
não mudar memberships nem gates, não modificar SELECT ou políticas permissivas.
O ficheiro proposto é candidato fora do ledger. A aprovação permite preparar e
homologar este incremento, não aplicar SQL em produção nem fazer merge/deploy.

## Motivo da pausa

AGENTS.md, Agent 3, "Exige aprovação antes de executar":
"Alteração de política RLS" exige PENDING_APPROVAL.md e commit APPROVE com run_id.
P0_CHECKLIST.md no HEAD indicado tem todos os itens marcados; não há FAIL explícito.
A pausa decorre da alteração de RLS, não de um FAIL presumido ou da skill Supabase.

## Diff

```diff
diff --git a/supabase/ops/candidates/pedagogical_direct_write_containment.sql b/supabase/ops/candidates/pedagogical_direct_write_containment.sql
new file mode 100644
--- /dev/null
+++ b/supabase/ops/candidates/pedagogical_direct_write_containment.sql
@@ -0,0 +1,78 @@
+-- PR #662: containment only; no new pedagogical grants.
+-- Candidate, not a ledger migration. Requires approval and local homologation.
+BEGIN;
+SET LOCAL lock_timeout = '5s';
+SET LOCAL statement_timeout = '30s';
+
+DO $preflight$
+DECLARE rel text;
+BEGIN
+  IF to_regprocedure('klasse_private.is_pedagogical_principal()') IS NULL
+     OR to_regprocedure('klasse_private.pedagogical_domain_restricted(uuid)') IS NULL
+  THEN RAISE EXCEPTION 'PEDAGOGICAL_DIRECT_WRITE_PREREQUISITES_MISSING'; END IF;
+  FOREACH rel IN ARRAY ARRAY[
+    'planos_aula', 'configuracoes_escola', 'configuracoes_pedagogicas',
+    'pautas_lote_jobs', 'pautas_lote_itens'
+  ] LOOP
+    IF NOT EXISTS (
+      SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
+      WHERE n.nspname = 'public' AND c.relname = rel AND c.relrowsecurity
+    ) THEN RAISE EXCEPTION 'PEDAGOGICAL_DIRECT_WRITE_REQUIRES_RLS: %', rel; END IF;
+  END LOOP;
+END $preflight$;
+
+-- Restrictive policies intersect existing permissive policies; they grant nothing.
+-- Authenticated DP must use reviewed canonical writers, never raw table DML.
+-- Live helper preserves the existing multi-membership semantics.
+DO $fences$
+DECLARE rel text; predicate text;
+BEGIN
+  FOREACH rel IN ARRAY ARRAY[
+    'planos_aula', 'configuracoes_escola', 'configuracoes_pedagogicas',
+    'pautas_lote_jobs'
+  ] LOOP
+    predicate := 'CASE WHEN (SELECT klasse_private.is_pedagogical_principal())
+      THEN NOT coalesce(klasse_private.pedagogical_domain_restricted(escola_id), true)
+      ELSE true END';
+    EXECUTE format(
+      'CREATE POLICY pedagogical_direct_insert_fence ON public.%I AS RESTRICTIVE
+       FOR INSERT TO authenticated WITH CHECK (%s)', rel, predicate);
+    EXECUTE format(
+      'CREATE POLICY pedagogical_direct_update_fence ON public.%I AS RESTRICTIVE
+       FOR UPDATE TO authenticated USING (%s) WITH CHECK (%s)', rel, predicate, predicate);
+    EXECUTE format(
+      'CREATE POLICY pedagogical_direct_delete_fence ON public.%I AS RESTRICTIVE
+       FOR DELETE TO authenticated USING (%s)', rel, predicate);
+  END LOOP;
+END $fences$;
+
+-- Items carry no escola_id: resolve their school from the existing parent job.
+CREATE POLICY pedagogical_direct_insert_fence ON public.pautas_lote_itens
+AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK (
+  CASE WHEN (SELECT klasse_private.is_pedagogical_principal()) THEN EXISTS (
+    SELECT 1 FROM public.pautas_lote_jobs j WHERE j.id = job_id
+      AND NOT coalesce(klasse_private.pedagogical_domain_restricted(j.escola_id), true)
+  ) ELSE true END
+);
+CREATE POLICY pedagogical_direct_update_fence ON public.pautas_lote_itens
+AS RESTRICTIVE FOR UPDATE TO authenticated USING (
+  CASE WHEN (SELECT klasse_private.is_pedagogical_principal()) THEN EXISTS (
+    SELECT 1 FROM public.pautas_lote_jobs j WHERE j.id = job_id
+      AND NOT coalesce(klasse_private.pedagogical_domain_restricted(j.escola_id), true)
+  ) ELSE true END
+) WITH CHECK (
+  CASE WHEN (SELECT klasse_private.is_pedagogical_principal()) THEN EXISTS (
+    SELECT 1 FROM public.pautas_lote_jobs j WHERE j.id = job_id
+      AND NOT coalesce(klasse_private.pedagogical_domain_restricted(j.escola_id), true)
+  ) ELSE true END
+);
+CREATE POLICY pedagogical_direct_delete_fence ON public.pautas_lote_itens
+AS RESTRICTIVE FOR DELETE TO authenticated USING (
+  CASE WHEN (SELECT klasse_private.is_pedagogical_principal()) THEN EXISTS (
+    SELECT 1 FROM public.pautas_lote_jobs j WHERE j.id = job_id
+      AND NOT coalesce(klasse_private.pedagogical_domain_restricted(j.escola_id), true)
+  ) ELSE true END
+);
+
+NOTIFY pgrst, 'reload schema';
+COMMIT;
```

## Risco

O Director Pedagógico deixa de poder usar caminhos de escrita directa nessas tabelas.
Os escritores SECURITY DEFINER não são protegidos por estas policies quando o seu
owner ignora RLS: precisam de guard próprio e testes independentes.
Os outros perfis conservam as políticas actuais, incluindo riscos que possam existir
nelas. Portanto este incremento contém o DP; não resolve toda a autorização legada.
A semântica multi-vínculo é a do helper instalado, sem a redefinir.
Adicionar configuracoes_pedagogicas evita proteger só metade das escritas do
klasse_save_academic_preferences_v1; a existência/RLS da tabela é pré-condição.
CREATE POLICY falha se o mesmo incremento já estiver instalado, em vez de substituir
silenciosamente uma política desconhecida; a transacção faz rollback.

## Evidência usada

- Relatório da PR: https://github.com/moxi-edtech/moxi-edtech/pull/662#issuecomment-7632943157
- apps/web/src/lib/escola/disciplinas.ts: cache de autorização de cinco minutos.
- supabase/migrations/20260813133000_planos_aula_professor.sql: UPDATE baseado no tenant.
- supabase/migrations/20260127020139_remote_schema.sql: config_escola_unificado_v3.
- supabase/migrations/20261128067000_create_pautas_lote_jobs.sql: INSERT/UPDATE por tenant/job.
- supabase/migrations/20261207023345_academic_preferences_atomic_v1.sql: escritor validado,
  que escreve configuracoes_escola e configuracoes_pedagogicas.
- supabase/ops/candidates/pedagogical_domain_fence.sql: semântica dos helpers existentes.

Código consultado no HEAD fixado; catálogo de produção não relido neste run.
O conector GitHub falhou (Unknown tool); leitura da PR realizada com gh.
O conector Supabase não forneceu acesso utilizável; não houve escrita ou teste remoto.
Remote Desktop Commander respondeu a pwd no dispositivo autorizado; isto comprova
execução remota, não homologação do backend.

## Validação exigida após aprovação

1. Num banco sintético, instalar somente o delta sobre os predecessores correctos;
   verificar quinze policies restritivas e respectivos comandos USING/WITH CHECK.
2. JWT real de DP: INSERT/UPDATE/DELETE directo negados nas cinco tabelas, incluindo
   troca de escola/job; distinguir zero linhas afectadas de erro SQL.
3. Regressão de professor, Director-Geral, Secretaria e worker com fixtures: caminhos
   legítimos continuam funcionais e auditoria persiste. DP multi-vínculo conserva
   apenas a autoridade do vínculo legítimo na escola correspondente.
4. Sessão revogada, gate off e senha temporária negados também nos escritores.
   Verificar planos, preferências e jobs via RPC e Data API separadamente.
5. Reconciliar catálogo/ACL/owner de cada escritor em homologação antes de rollout.
   Testar rollback de migration e concorrência; nenhum teste com dados reais.
6. Leituras operacionais p95 <=500ms; dashboards <200ms via derivados. Medir overhead
   das policies com EXPLAIN em fixtures; nenhuma meta é declarada como medida aqui.

## Backend completo ainda pendente

| Domínio | Implementação necessária |
|---|---|
| Autoridade | Remover cache legado; actor/sessão/vínculo vivos; competência por acção e parser SQL/TS coerente. |
| Alunos | Projecção académica paginada no serviço existente; sem consultas financeiras ou credenciais. |
| Turmas/currículo | Reconciliar leitores e sobrecargas/RPCs, escolhas de coorte e publicação canónica. |
| Professores | Separar identidade/RH de competência, workload, regime, titularidade e atribuição; reutilizar locks/RPCs. |
| Horários | Reconciliar overview/auto/cargas/slots com os writers de quadro e sincronização existentes. |
| Planos | Escritor de revisão atómico com actor, transição esperada e motivo; preservar autoria do professor. |
| Notas/provas | Competências distintas para consultar, reabrir, escrever, criar, distribuir e imprimir. |
| Frequência/fecho | Leitor por turma/ano/polo e fechos canónicos com sessão, RAA e auditoria. |
| Calendários | Separar consulta, gestão e publicação, usando os escritores existentes. |
| Pautas/documentos | Separar leitura/impressão/publicação/cancelamento/reprocessamento; worker e idempotência. |
| Relatórios | Escopo de período/ano/polo/turma, projecção académica e guard da RPC. |
| Preferências | Capacidade estreita no escritor existente e protecção de todos os stores alterados. |
| Homologação | JWT real, isolamento, regressão legada, concorrência e testes dos caminhos directos/RPC. |

Este documento não é o diff completo da paridade; é o primeiro incremento bloqueado
pela regra de aprovação. Nenhum domínio acima é declarado concluído ou homologado.
Alterações de RLS posteriores terão os seus próprios diffs para aprovação conforme
o contrato, salvo alteração explícita desse procedimento pelo responsável.

## Como aprovar

Commit com mensagem: `APPROVE: a2f761e4-83a9-4c6d-b290-5d25e9037a81`

## Como rejeitar

Commit com mensagem: `REJECT: a2f761e4-83a9-4c6d-b290-5d25e9037a81 [motivo]`

---

## Registo anterior preservado (AppyPay, já aplicado; fora do escopo da #662)

# Aprovação aplicada — Agent 3
run_id: cf8dc48d-6b39-47d3-af87-410afcf95ddb
timestamp: 2026-10-29T12:02:40.057637+00:00

## Acção proposta
Instalar o domínio adicional de referências AppyPay para serviços/emolumentos e a função atômica de confirmação restrita a service_role. O endpoint humano usa a sessão do aluno/encarregado e um broker de máquina assinado; não recebe chave privilegiada nem permissão para confirmar pagamento diretamente.

A solicitação atual autoriza publicar e ativar o fluxo na Escola KLASSE. Falta a aprovação específica deste SQL exigida pelo contrato para a estrutura financeira/RLS; não é uma nova solicitação de autorização geral de deploy.

## Diff
```diff
--- /dev/null
+++ b/docs/financeiro/appypay-portal-services.proposed.sql
@@ -0,0 +1,103 @@
+-- Proposed additive service domain. Apply only after the recorded approval.
+BEGIN;
+CREATE TABLE public.appypay_service_references (
+  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
+  school_id uuid NOT NULL REFERENCES public.escolas(id) ON DELETE RESTRICT,
+  obligation_id uuid NOT NULL REFERENCES public.servico_pedidos(id) ON DELETE RESTRICT,
+  intent_id uuid NOT NULL REFERENCES public.pagamento_intents(id) ON DELETE RESTRICT,
+  provider_id uuid NOT NULL REFERENCES public.school_payment_providers(id) ON DELETE RESTRICT,
+  provider_reference_id text NOT NULL,
+  entity text NOT NULL,
+  reference text NOT NULL,
+  amount numeric(14,2) NOT NULL CHECK (amount > 0),
+  currency text NOT NULL DEFAULT 'AOA' CHECK (currency = 'AOA'),
+  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','active','paid','expired','cancelled','failed')),
+  expires_at timestamptz NOT NULL,
+  provider_payload jsonb NOT NULL DEFAULT '{}'::jsonb,
+  created_at timestamptz NOT NULL DEFAULT now(),
+  updated_at timestamptz NOT NULL DEFAULT now(),
+  paid_at timestamptz,
+  UNIQUE(provider_id, provider_reference_id),
+  UNIQUE(provider_id, reference)
+);
+CREATE UNIQUE INDEX ux_appypay_service_reference_obligation
+  ON public.appypay_service_references(school_id, obligation_id) WHERE status IN ('pending','active','paid');
+CREATE INDEX ix_appypay_service_reference_status ON public.appypay_service_references(school_id,status,created_at DESC);
+ALTER TABLE public.appypay_service_references ENABLE ROW LEVEL SECURITY;
+REVOKE ALL ON public.appypay_service_references FROM PUBLIC, anon, authenticated;
+GRANT SELECT,INSERT,UPDATE ON public.appypay_service_references TO service_role;
+-- No student/staff policies: only the signed, authenticated portal broker can operate this table.
+CREATE FUNCTION public.appypay_confirm_service_payment(p_reference_id uuid, p_charge_id text)
+RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp
+AS $function$
+DECLARE
+  v_ref public.appypay_service_references;
+  v_int public.pagamento_intents;
+  v_order public.servico_pedidos;
+  v_approval boolean;
+BEGIN
+  IF coalesce(auth.role(),'') <> 'service_role' AND session_user <> 'service_role' THEN
+    RAISE EXCEPTION 'APPYPAY_FORBIDDEN';
+  END IF;
+  SELECT * INTO v_ref FROM public.appypay_service_references WHERE id=p_reference_id FOR UPDATE;
+  IF NOT FOUND OR v_ref.provider_reference_id IS DISTINCT FROM p_charge_id THEN RAISE EXCEPTION 'APPYPAY_REFERENCE_INVALID'; END IF;
+  IF NOT EXISTS (SELECT 1 FROM public.school_payment_providers p WHERE p.id=v_ref.provider_id
+    AND p.school_id=v_ref.school_id AND p.provider_type='appypay' AND p.status='active') THEN
+    RAISE EXCEPTION 'APPYPAY_PROVIDER_INVALID';
+  END IF;
+  -- A verified event is persisted by the worker only after its authenticated AppyPay GET.
+  IF NOT EXISTS (SELECT 1 FROM public.payment_provider_events e WHERE e.provider_id=v_ref.provider_id
+    AND e.school_id=v_ref.school_id AND e.idempotency_key='appypay:' || p_charge_id
+    AND e.payload->>'id'=p_charge_id
+    AND (e.payload->>'amount')::numeric=v_ref.amount
+    AND e.payload->>'merchantTransactionId'=v_ref.provider_payload->>'merchant_id'
+    AND e.payload->'responseStatus'->>'source'='REF'
+    AND e.payload->'responseStatus'->>'successful'='true'
+    AND e.payload->'responseStatus'->>'status'='Success'
+    AND e.payload->'responseStatus'->>'code'='100') THEN RAISE EXCEPTION 'APPYPAY_EVENT_INVALID'; END IF;
+  SELECT * INTO v_int FROM public.pagamento_intents WHERE id=v_ref.intent_id AND escola_id=v_ref.school_id FOR UPDATE;
+  IF NOT FOUND THEN RAISE EXCEPTION 'APPYPAY_INTENT_INVALID'; END IF;
+  SELECT * INTO v_order FROM public.servico_pedidos WHERE id=v_ref.obligation_id
+    AND escola_id=v_ref.school_id AND aluno_id=v_int.aluno_id FOR UPDATE;
+  IF NOT FOUND OR v_int.servico_pedido_id IS DISTINCT FROM v_order.id THEN RAISE EXCEPTION 'APPYPAY_ORDER_INVALID'; END IF;
+  IF NOT (v_int.status='settled' AND v_int.meta->>'appypay_charge_id'=p_charge_id) THEN
+    IF v_ref.status NOT IN ('pending','active') OR v_int.status NOT IN ('draft','pending')
+      OR v_order.status <> 'pending_payment' OR v_ref.currency <> 'AOA' OR v_int.currency <> 'AOA'
+      OR v_int.amount <> v_ref.amount OR v_order.valor_cobrado <> v_ref.amount THEN
+      UPDATE public.payment_provider_events SET status='manual_review',error_message='Serviço alterado ou liquidado por outro meio'
+        WHERE school_id=v_ref.school_id AND provider_id=v_ref.provider_id AND idempotency_key='appypay:' || p_charge_id;
+      RETURN jsonb_build_object('status','manual_review');
+    END IF;
+    -- Preserve existing document transition guards: draft -> pending -> settled, within this transaction.
+    IF v_int.status='draft' THEN UPDATE public.pagamento_intents SET status='pending' WHERE id=v_int.id AND escola_id=v_ref.school_id; END IF;
+    UPDATE public.pagamento_intents SET status='settled',method='mcx',reference=v_ref.reference,terminal_id=p_charge_id,
+      settled_at=now(),meta=meta || jsonb_build_object('provider','appypay','appypay_charge_id',p_charge_id,
+        'entity',v_ref.entity,'servico_codigo',v_order.servico_codigo,
+        'itens_pagamento',jsonb_build_array(jsonb_build_object('tipo','servico','nome',v_order.servico_nome,'preco',v_ref.amount)))
+      WHERE id=v_int.id AND escola_id=v_ref.school_id;
+    -- Existing materialization/audit triggers create the canonical pagamentos record once.
+    SELECT exige_aprovacao INTO v_approval FROM public.servicos_escola WHERE id=v_order.servico_escola_id AND escola_id=v_ref.school_id;
+    IF coalesce(v_approval,true) THEN
+      UPDATE public.servico_pedidos SET status='blocked',reason_code='APPYPAY_APPROVAL_REQUIRED'
+        WHERE id=v_order.id AND escola_id=v_ref.school_id;
+    ELSE
+      BEGIN
+        UPDATE public.servico_pedidos SET status='granted' WHERE id=v_order.id AND escola_id=v_ref.school_id;
+      EXCEPTION WHEN check_violation THEN
+        -- A rematriculation eligibility guard must not discard an already received payment.
+        IF SQLERRM NOT LIKE '%REMATRICULA_DEBT_REQUIRED%' THEN RAISE; END IF;
+        UPDATE public.servico_pedidos SET status='blocked',reason_code='APPYPAY_ELIGIBILITY_REVIEW'
+          WHERE id=v_order.id AND escola_id=v_ref.school_id;
+      END;
+    END IF;
+  END IF;
+  UPDATE public.appypay_service_references SET status='paid',paid_at=coalesce(paid_at,now()),updated_at=now()
+    WHERE id=v_ref.id AND school_id=v_ref.school_id AND status <> 'paid';
+  UPDATE public.payment_provider_events SET status='processed',processed_at=coalesce(processed_at,now()),error_message=null
+    WHERE school_id=v_ref.school_id AND provider_id=v_ref.provider_id AND idempotency_key='appypay:' || p_charge_id;
+  RETURN jsonb_build_object('status','reconciled');
+END;
+$function$;
+REVOKE ALL ON FUNCTION public.appypay_confirm_service_payment(uuid,text) FROM PUBLIC, anon, authenticated;
+GRANT EXECUTE ON FUNCTION public.appypay_confirm_service_payment(uuid,text) TO service_role;
+COMMIT;
```

## Risco
O SQL passa a registrar pagamentos e liberar pedidos quando a AppyPay confirma a cobrança. Um erro pode afetar a baixa ou a liberação do serviço; por isso ele é privado, valida vínculo/valor/evento, bloqueia linhas e respeita as aprovações existentes. Os testes locais não substituem o teste publicado autorizado.

Não altera tabelas, políticas ou funções financeiras existentes. Cria uma tabela nova com RLS e sem grants de acesso para alunos/anon, dois índices e uma função SECURITY INVOKER executável apenas pelo worker de serviço. Os gatilhos existentes materializam o pagamento canônico. Em produção, a instalação não liquida qualquer débito por si só.

SHA256 do SQL aprovado: 989e97331e2ddcb0aaf89723af731d5cbbf6ffcb95362ac525e39ae948bbc60a

## Como aprovar
Commit com mensagem: `APPROVE: cf8dc48d-6b39-47d3-af87-410afcf95ddb`
Conforme as aprovações anteriores nesta conversa, o proprietário pode responder com essa mensagem para registrar o commit de aprovação antes da aplicação.

## Como rejeitar
Commit com mensagem: `REJECT: cf8dc48d-6b39-47d3-af87-410afcf95ddb [motivo]`

## Após aprovação
Criar migration pelo CLI com o texto SQL exato, verificar instalação/permissões sem baixar dados reais, concluir o gate de release, publicar e registrar o webhook REF. Só habilitar o provedor/flag da Escola KLASSE após o endpoint estar alcançável. Um pagamento real de validação exige finalidade, valor e pagador expressamente definidos; não foi iniciado.

## Aplicação verificada
Aprovação explícita recebida do proprietário nesta conversa e registada no commit 5914e1c46. Migration aplicada no Supabase como 20261029121743_appypay_portal_services; ficheiro local alinhado ao histórico remoto sem mudar o SQL. SHA256 da proposta permanece 989e97331e2ddcb0aaf89723af731d5cbbf6ffcb95362ac525e39ae948bbc60a. Corpo da função MD5 64672e0d92eeed6513c2266ce996d1b0, igual ao aprovado. RLS ativo; anon/authenticated sem SELECT na tabela e sem EXECUTE na função; service_role autorizado. Índices presentes; probe de referência inexistente devolveu APPYPAY_REFERENCE_INVALID e a tabela continuou com zero registros. Nenhuma cobrança emitida.


---
# Aprovação necessária — Agent 3 / #662
run_id: e227a587-c1a4-4bed-84e7-fb36afa7abce
timestamp: 2026-12-11T23:30:49.013616+00:00

## Acção proposta
Preparar as três RPCs de leitura/attestation; readers sem EXECUTE cliente e privacy=false até fechar a fronteira de tabelas, views e SECURITY DEFINER. Não altera políticas, gates nem dados. Diferença exacta abaixo; não aplicada.

SHA256: d01af6587b54fbe09994155194ff9030c2c7afc9f591061bb7e66cfde761f176

## Diff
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

## Risco
A concessão futura de EXECUTE sem rever os restantes consumidores deixaria a privacidade incompleta. Validar owner/ACL, tenant/polo/ano, parâmetros, ordenação, paginação, p95 e sessões reais. O contrato devolve false para privacy/students/teachers; não activa leitores no produto. Não instalar em remoto nesta etapa.

## Como aprovar
Commit com mensagem: `APPROVE: e227a587-c1a4-4bed-84e7-fb36afa7abce`

## Como rejeitar
Commit com mensagem: `REJECT: e227a587-c1a4-4bed-84e7-fb36afa7abce [motivo]`


---
# Aprovação necessária — Agent 3 / #662 / leitores mistos
run_id: 2adb3d25-a2a9-4e0c-982f-3e1229aea0b3
timestamp: 2026-12-12T00:11:38.645640+00:00

## Acção proposta
Reconciliar oito assinaturas existentes sem alterar contratos públicos, ACLs ou corpos legados fora do ramo DP. Pesquisa académica e dossier dependem de privacy=true; timeline 360 e pesquisa integral permanecem fechadas ao DP. Facetas de provas conservam nomes docentes de escopo autorizado. Dependência explícita da proposta anterior, sem activação.

SHA256: 1c7b63749d75b10f154d5cd82beddeef84b4cd76ea876161be10332fb2da29f0

## Diff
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

## Risco
Fixtures PG17 confirmam ACLs, isolamento, gate, revogação, projecções e igualdade de resultados legados (incluindo erro preexistente 42702 na sobrecarga de sete argumentos). Topbar ainda deve pedir tipos académicos compatíveis; timeline integral permanece bloqueada. Não é homologação de JWT real ou fronteira integral. Sem instalação antes de aprovação.

## Como aprovar
Commit com mensagem: `APPROVE: 2adb3d25-a2a9-4e0c-982f-3e1229aea0b3`

## Como rejeitar
Commit com mensagem: `REJECT: 2adb3d25-a2a9-4e0c-982f-3e1229aea0b3 [motivo]`


---
# Aprovação necessária — Agent 3 / #662 / pesquisa legada
run_id: ab12b907-1306-4f34-867a-1a6499711d39
timestamp: 2026-12-12T00:27:24.563032+00:00

## Acção proposta
Corrigir referências ambíguas no cursor legado e cast explícito de score para double precision. Após o candidato mixed_read; sem mudança de ACL ou assinatura.

SHA256: 33eee06295f8794e33e61902f05138e4cd5732020c3707b727148a6189ae46e6

## Diff
```diff
diff --git a/supabase/ops/candidates/pedagogical_legacy_search_cursor_fix.sql b/supabase/ops/candidates/pedagogical_legacy_search_cursor_fix.sql
new file mode 100644
--- /dev/null
+++ b/supabase/ops/candidates/pedagogical_legacy_search_cursor_fix.sql
@@ -0,0 +1,102 @@
+-- PROPOSED ONLY: after mixed read reconciliation. No signature or ACL change.
+BEGIN;
+SET LOCAL lock_timeout='5s';
+DO $preflight$
+BEGIN
+ IF (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=to_regprocedure('public.search_alunos_global_min(uuid,text,integer,double precision,timestamp with time zone,timestamp with time zone,uuid)')) IS DISTINCT FROM '0b4a31b6b2a8c7190eff108d5fa7aa26'
+ THEN RAISE EXCEPTION 'PEDAGOGICAL_SEARCH_CURSOR_BASELINE_CHANGED'; END IF;
+END $preflight$;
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
+      )::double precision AS score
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
+    SELECT b.*
+    FROM base b
+    WHERE NOT v_has_cursor
+       OR (b.score, b.updated_at_sort, b.created_at, b.id)
+          < (p_cursor_score, p_cursor_updated_at, p_cursor_created_at, p_cursor_id)
+  ),
+  candidates AS (
+    SELECT f.*
+    FROM filtered f
+    ORDER BY f.score DESC, f.updated_at_sort DESC, f.created_at DESC, f.id DESC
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
+NOTIFY pgrst,'reload schema';
+COMMIT;
```

## Risco
PG17 descartável confirma regressão corrigida, keyset, ACLs e replay rejeitado; ainda sem JWT real.

## Como aprovar
Commit com mensagem: `APPROVE: ab12b907-1306-4f34-867a-1a6499711d39`

## Como rejeitar
Commit com mensagem: `REJECT: ab12b907-1306-4f34-867a-1a6499711d39 [motivo]`


---
# Aprovação necessária — Agent 3 / #662 / views sensíveis
run_id: 11f2308b-a936-45ce-9e1c-aaa54e6f2515
timestamp: 2026-12-12T00:36:15.533731+00:00

## Acção proposta
Fechar quatro views administrativas ao DP, exigir competência e escopo na view de boletins, tornar a view do radar financeiro barreira explícita para funções financeiras legítimas, revogar SELECT directo anon/authenticated no MV e bloquear leitura DP de aggregates_financeiro. Manter owner e ACL das cinco views, preservar service_role no MV. Sem activar privacy.

SHA256: 4e0111ff3fff7e39fc5a948538258f19ea566113578feaf000b283f9bf8e0c08

## Diff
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

## Risco
PG17 descartável com corpos exactos das cinco views, preflight hashes, fixtures DG/Secretaria, escopo/gate/revogação, ACL/owner e negação de leitura MV aprovados. Radar deixa de servir membros sem autoridade financeira/administrativa; confirmar todos consumidores de produção e perfis legítimos, plano de execução e JWT real antes da instalação. O MV tinha SELECT e USAGE para authenticated; isso não comprova exposição HTTP do schema internal. Restantes tabelas/RPCs e Storage ainda não reconciliados.

## Como aprovar
Commit com mensagem: `APPROVE: 11f2308b-a936-45ce-9e1c-aaa54e6f2515`

## Como rejeitar
Commit com mensagem: `REJECT: 11f2308b-a936-45ce-9e1c-aaa54e6f2515 [motivo]`


---
# Aprovação necessária — Agent 3 / #662 / pedagogical_scoped_grade_reader
run_id: b92315a9-a14d-4c8f-8fa1-dd60f9da5e83
timestamp: 2026-12-12T00:53:19.429355+00:00

## Acção proposta
pedagogical_scoped_grade_reader — candidato incremental testado em PG17 descartável. Não instalar nem activar sem revisão de consumidores, JWT real e aprovação.

SHA256: 13d8a55af1d44b5be567d30eb160c65013c08b4832c74be71241073870370e9a

## Diff
```diff
diff --git a/supabase/ops/candidates/pedagogical_scoped_grade_reader.sql b/supabase/ops/candidates/pedagogical_scoped_grade_reader.sql
new file mode 100644
--- /dev/null
+++ b/supabase/ops/candidates/pedagogical_scoped_grade_reader.sql
@@ -0,0 +1,128 @@
+-- Proposal: narrow replacement for direct joins used by shared grade screens.
+-- Existing role grants and canonical grade writers remain unchanged.
+BEGIN;
+SET LOCAL lock_timeout='5s';
+SET LOCAL statement_timeout='30s';
+DO $preflight$
+BEGIN
+ IF to_regprocedure('klasse_private.institutional_membership_authority(uuid)') IS NULL
+ OR to_regprocedure('cc_security.allowed_turma(uuid,uuid,integer)') IS NULL
+ OR to_regprocedure('cc_security.allowed_aluno(uuid,uuid)') IS NULL
+ OR to_regprocedure('public.klasse_pedagogical_grade_read_v1(uuid,text,jsonb)') IS NOT NULL
+ THEN RAISE EXCEPTION 'PEDAGOGICAL_GRADE_READER_BASELINE_CHANGED'; END IF;
+END $preflight$;
+
+CREATE FUNCTION public.klasse_pedagogical_grade_read_v1(p_school uuid,p_mode text,p_filters jsonb)
+RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $reader$
+DECLARE
+ a jsonb; v_turma uuid; v_subject uuid; v_assessment uuid; v_term integer;
+ v_offset integer; v_limit integer; v_q text; v_order text; v_dir text;
+ v_items jsonb; v_more boolean; v_year uuid; v_ano integer; v_active boolean;
+ v_result jsonb;
+BEGIN
+ IF p_school IS NULL OR auth.uid() IS NULL OR p_school IS DISTINCT FROM public.current_tenant_escola_id() THEN
+   RAISE EXCEPTION 'PEDAGOGICAL_GRADE_READ_FORBIDDEN' USING ERRCODE='42501'; END IF;
+ a:=klasse_private.institutional_membership_authority(p_school);
+ IF a->>'user_id' IS DISTINCT FROM auth.uid()::text OR a->>'school_id' IS DISTINCT FROM p_school::text
+ OR a->>'membership_role' IS DISTINCT FROM 'diretor_pedagogico'
+ OR NOT coalesce(a->'capabilities' ? 'grades.read',false) THEN
+   RAISE EXCEPTION 'PEDAGOGICAL_GRADE_READ_FORBIDDEN' USING ERRCODE='42501'; END IF;
+ IF p_mode IS NULL OR p_mode NOT IN ('overview','activity','progress')
+ OR jsonb_typeof(p_filters) IS DISTINCT FROM 'object'
+ OR EXISTS(SELECT 1 FROM jsonb_each(p_filters) f
+   WHERE f.key NOT IN ('turma','subject','assessment','term','offset','limit','q','order','dir')
+   OR CASE WHEN f.key IN ('term','offset','limit') THEN jsonb_typeof(f.value)<>'number'
+       ELSE jsonb_typeof(f.value)<>'string' END)
+ THEN RAISE EXCEPTION 'PEDAGOGICAL_GRADE_FILTER_INVALID' USING ERRCODE='22023'; END IF;
+ v_turma:=(p_filters->>'turma')::uuid; v_subject:=(p_filters->>'subject')::uuid;
+ v_assessment:=(p_filters->>'assessment')::uuid; v_term:=(p_filters->>'term')::integer;
+ v_offset:=coalesce((p_filters->>'offset')::integer,0);v_limit:=coalesce((p_filters->>'limit')::integer,50);
+ v_q:=coalesce(p_filters->>'q','');v_order:=coalesce(p_filters->>'order','recentes');v_dir:=coalesce(p_filters->>'dir','desc');
+ IF v_offset NOT BETWEEN 0 AND 10000000 OR v_limit NOT BETWEEN 1 AND 100
+ OR v_term IS NOT NULL AND v_term NOT BETWEEN 1 AND 3 OR length(v_q)>100
+ OR v_order NOT IN ('recentes','nota') OR v_dir NOT IN ('asc','desc')
+ OR (p_mode IN ('activity','progress') AND (v_turma IS NULL OR v_subject IS NOT NULL OR v_q<>'' OR v_order<>'recentes' OR v_dir<>'desc'))
+ OR (p_mode='progress' AND (v_assessment IS NULL OR v_offset<>0))
+ THEN RAISE EXCEPTION 'PEDAGOGICAL_GRADE_FILTER_INVALID' USING ERRCODE='22023'; END IF;
+ IF v_turma IS NOT NULL THEN
+   SELECT y.id,y.ano,y.ativo INTO v_year,v_ano,v_active
+   FROM public.turmas t JOIN public.anos_letivos y ON y.id=t.session_id AND y.escola_id=t.escola_id
+   WHERE t.id=v_turma AND t.escola_id=p_school AND t.ano_letivo_id=y.id AND t.ano_letivo=y.ano
+   AND cc_security.allowed_turma(p_school,t.id,y.ano);
+   IF NOT FOUND THEN RAISE EXCEPTION 'PEDAGOGICAL_GRADE_SCOPE' USING ERRCODE='42501'; END IF;
+ END IF;
+ IF v_assessment IS NOT NULL AND (v_turma IS NULL OR NOT EXISTS(
+   SELECT 1 FROM public.avaliacoes av JOIN public.turma_disciplinas td ON td.id=av.turma_disciplina_id AND td.escola_id=av.escola_id
+   JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=td.escola_id
+   WHERE av.id=v_assessment AND av.escola_id=p_school AND td.turma_id=v_turma AND av.ano_letivo=v_ano
+   AND (v_subject IS NULL OR cm.disciplina_id=v_subject) AND (v_term IS NULL OR av.trimestre=v_term)))
+ THEN RAISE EXCEPTION 'PEDAGOGICAL_GRADE_SCOPE' USING ERRCODE='42501'; END IF;
+ -- Progress and selected activity use the same roster semantics as the
+ -- existing screens, including zero, exemption and historical statuses.
+ IF p_mode='progress' OR (p_mode='activity' AND v_assessment IS NOT NULL) THEN
+   IF p_mode='progress' THEN
+     SELECT jsonb_build_object('recorded',count(*) FILTER(WHERE n.valor IS NOT NULL AND NOT coalesce(n.is_isento,false)),
+       'exempt',count(*) FILTER(WHERE n.is_isento IS TRUE),
+       'pending',count(*) FILTER(WHERE n.id IS NULL))
+     INTO v_result
+     FROM public.matriculas m JOIN public.alunos al ON al.id=m.aluno_id AND al.escola_id=m.escola_id
+     LEFT JOIN public.notas n ON n.matricula_id=m.id AND n.escola_id=m.escola_id AND n.avaliacao_id=v_assessment
+     WHERE m.escola_id=p_school AND m.turma_id=v_turma AND m.session_id=v_year AND m.ano_letivo=v_ano
+       AND al.deleted_at IS NULL AND cc_security.allowed_aluno(p_school,al.id)
+       AND CASE WHEN v_active THEN m.ativo IS TRUE ELSE m.status IN ('ativo','ativa','active','concluido','reprovado','encerrada','transferido') END;
+     RETURN v_result;
+   END IF;
+   WITH page_rows AS (
+     SELECT m.id AS key,m.id AS matricula_id,al.nome AS aluno,v_assessment AS avaliacao_id,n.valor,n.is_isento,m.numero_chamada
+     FROM public.matriculas m JOIN public.alunos al ON al.id=m.aluno_id AND al.escola_id=m.escola_id
+     LEFT JOIN public.notas n ON n.matricula_id=m.id AND n.escola_id=m.escola_id AND n.avaliacao_id=v_assessment
+     WHERE m.escola_id=p_school AND m.turma_id=v_turma AND m.session_id=v_year AND m.ano_letivo=v_ano
+       AND al.deleted_at IS NULL AND cc_security.allowed_aluno(p_school,al.id)
+       AND m.status IN ('ativo','ativa','active','concluido','reprovado','encerrada','transferido')
+     ORDER BY m.numero_chamada ASC NULLS LAST,m.id LIMIT v_limit+1 OFFSET v_offset
+   ), numbered AS (SELECT *,row_number() OVER(ORDER BY numero_chamada ASC NULLS LAST,key) rn FROM page_rows)
+   SELECT coalesce(jsonb_agg(to_jsonb(r)-ARRAY['rn','numero_chamada'] ORDER BY rn) FILTER(WHERE rn<=v_limit),'[]'::jsonb),count(*)>v_limit
+   INTO v_items,v_more FROM numbered r;
+ ELSE
+   -- General grade list and older activities. Every join matches the same
+   -- tenant, class and year; no mixed-school identifiers or stale scope.
+   WITH rows AS (
+     SELECT n.id AS key,n.matricula_id,n.avaliacao_id,n.valor,n.is_isento,n.created_at,al.nome AS aluno,
+       t.id AS turma_id,t.nome AS turma_nome,t.turno,
+       av.nome AS avaliacao_nome,av.tipo AS avaliacao_tipo,av.nota_max,av.trimestre,
+       dc.nome AS disciplina
+     FROM public.notas n JOIN public.matriculas m ON m.id=n.matricula_id AND m.escola_id=n.escola_id
+     JOIN public.alunos al ON al.id=m.aluno_id AND al.escola_id=m.escola_id
+     JOIN public.turmas t ON t.id=m.turma_id AND t.escola_id=m.escola_id
+     JOIN public.anos_letivos y ON y.id=m.session_id AND y.escola_id=m.escola_id
+     JOIN public.avaliacoes av ON av.id=n.avaliacao_id AND av.escola_id=n.escola_id
+     JOIN public.turma_disciplinas td ON td.id=av.turma_disciplina_id AND td.escola_id=av.escola_id AND td.turma_id=t.id
+     JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=td.escola_id
+     LEFT JOIN public.disciplinas_catalogo dc ON dc.id=cm.disciplina_id AND dc.escola_id=cm.escola_id
+     WHERE n.escola_id=p_school AND al.deleted_at IS NULL AND av.ano_letivo=y.ano AND m.ano_letivo=y.ano
+       AND t.ano_letivo=y.ano AND t.session_id=y.id AND t.ano_letivo_id=y.id
+       AND (v_turma IS NULL OR t.id=v_turma) AND (v_assessment IS NULL OR av.id=v_assessment)
+       AND (v_subject IS NULL OR cm.disciplina_id=v_subject) AND (v_term IS NULL OR av.trimestre=v_term)
+       AND (v_q='' OR strpos(lower(al.nome),lower(v_q))>0)
+       AND cc_security.allowed_turma(p_school,t.id,y.ano) AND cc_security.allowed_aluno(p_school,al.id)
+   ), page_rows AS (
+     SELECT * FROM rows ORDER BY
+       CASE WHEN v_order='nota' AND v_dir='asc' THEN valor END ASC NULLS LAST,
+       CASE WHEN v_order='nota' AND v_dir='desc' THEN valor END DESC NULLS LAST,
+       CASE WHEN v_order='recentes' THEN created_at END DESC NULLS LAST,key
+     LIMIT v_limit+1 OFFSET v_offset
+   ), numbered AS (
+     SELECT *,row_number() OVER(ORDER BY
+       CASE WHEN v_order='nota' AND v_dir='asc' THEN valor END ASC NULLS LAST,
+       CASE WHEN v_order='nota' AND v_dir='desc' THEN valor END DESC NULLS LAST,
+       CASE WHEN v_order='recentes' THEN created_at END DESC NULLS LAST,key) rn FROM page_rows
+   )
+   SELECT coalesce(jsonb_agg(to_jsonb(r)-ARRAY['rn','created_at'] ORDER BY rn) FILTER(WHERE rn<=v_limit),'[]'::jsonb),count(*)>v_limit
+   INTO v_items,v_more FROM numbered r;
+ END IF;
+ RETURN jsonb_build_object('items',v_items,'hasMore',v_more);
+END $reader$;
+REVOKE ALL ON FUNCTION public.klasse_pedagogical_grade_read_v1(uuid,text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
+GRANT EXECUTE ON FUNCTION public.klasse_pedagogical_grade_read_v1(uuid,text,jsonb) TO authenticated;
+NOTIFY pgrst,'reload schema';
+COMMIT;
```

## Risco
RLS limita linhas, não colunas; os leitores canónicos substituem os acessos directos. Guard de storage limita novas assinaturas, não invalida URLs pré-existentes. Preservar legado, worker, multi-vínculo e avaliar regressões em autorização/joins indirectos. Não activar privacy=true.

## Como aprovar
Commit com mensagem: `APPROVE: b92315a9-a14d-4c8f-8fa1-dd60f9da5e83`

## Como rejeitar
Commit com mensagem: `REJECT: b92315a9-a14d-4c8f-8fa1-dd60f9da5e83 [motivo]`


---
# Aprovação necessária — Agent 3 / #662 / pedagogical_scoped_teacher_turns
run_id: 8d585e3a-c423-4d83-b133-f8f62664ad4f
timestamp: 2026-12-12T00:53:19.431511+00:00

## Acção proposta
pedagogical_scoped_teacher_turns — candidato incremental testado em PG17 descartável. Não instalar nem activar sem revisão de consumidores, JWT real e aprovação.

SHA256: f51f3bc1aaf0832d5d89779fb712929643e0992a4616c26eae1d95499f3917c8

## Diff
```diff
diff --git a/supabase/ops/candidates/pedagogical_scoped_teacher_turns.sql b/supabase/ops/candidates/pedagogical_scoped_teacher_turns.sql
new file mode 100644
--- /dev/null
+++ b/supabase/ops/candidates/pedagogical_scoped_teacher_turns.sql
@@ -0,0 +1,40 @@
+-- Proposed, forward-only reader. Return only academic scheduling fields.
+BEGIN;
+SET LOCAL lock_timeout='5s';
+DO $preflight$
+BEGIN
+ IF to_regprocedure('public.klasse_pedagogical_teacher_turns_v1(uuid,uuid,uuid[])') IS NOT NULL
+ OR to_regprocedure('klasse_private.institutional_membership_authority(uuid)') IS NULL
+ THEN RAISE EXCEPTION 'PEDAGOGICAL_TEACHER_TURNS_BASELINE_CHANGED'; END IF;
+END $preflight$;
+CREATE FUNCTION public.klasse_pedagogical_teacher_turns_v1(p_school uuid,p_turma uuid,p_professors uuid[])
+RETURNS TABLE(professor_id uuid,profile_id uuid,turnos_disponiveis text[])
+LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $reader$
+DECLARE a jsonb;
+BEGIN
+ IF auth.uid() IS NULL OR p_school IS NULL OR p_school IS DISTINCT FROM public.current_tenant_escola_id()
+ OR p_turma IS NULL OR p_professors IS NULL OR cardinality(p_professors)>200
+ OR array_position(p_professors,NULL) IS NOT NULL THEN
+   RAISE EXCEPTION 'PEDAGOGICAL_SCHEDULE_SCOPE' USING ERRCODE='42501'; END IF;
+ a:=klasse_private.institutional_membership_authority(p_school);
+ IF a->>'user_id' IS DISTINCT FROM auth.uid()::text OR a->>'school_id' IS DISTINCT FROM p_school::text
+ OR a->>'membership_role' IS DISTINCT FROM 'diretor_pedagogico'
+ OR NOT coalesce(a->'capabilities' ? 'schedules.manage',false)
+ OR NOT EXISTS(SELECT 1 FROM public.turmas t JOIN public.anos_letivos y ON y.id=t.session_id AND y.escola_id=t.escola_id
+ WHERE t.id=p_turma AND t.escola_id=p_school AND t.ano_letivo_id=y.id AND t.ano_letivo=y.ano
+ AND y.ativo AND y.arquivado_em IS NULL AND cc_security.allowed_turma(p_school,t.id,y.ano))
+ THEN RAISE EXCEPTION 'PEDAGOGICAL_SCHEDULE_SCOPE' USING ERRCODE='42501'; END IF;
+ RETURN QUERY SELECT pr.id,pr.profile_id,coalesce(te.turnos_disponiveis,ARRAY[]::text[])
+ FROM public.professores pr JOIN public.profiles pf ON pf.user_id=pr.profile_id AND pf.deleted_at IS NULL
+ JOIN public.teachers te ON te.escola_id=pr.escola_id AND te.profile_id=pr.profile_id
+ WHERE pr.escola_id=p_school AND pr.id=ANY(p_professors)
+ AND EXISTS(SELECT 1 FROM public.escola_users eu WHERE eu.escola_id=p_school AND eu.user_id=pr.profile_id AND eu.tenant_type='k12' AND eu.papel='professor')
+ AND (EXISTS(SELECT 1 FROM public.turma_disciplinas_professores tdp WHERE tdp.escola_id=p_school AND tdp.turma_id=p_turma AND tdp.professor_id=pr.id)
+ OR EXISTS(SELECT 1 FROM public.turma_disciplinas td WHERE td.escola_id=p_school AND td.turma_id=p_turma AND td.professor_id=pr.id)
+ OR EXISTS(SELECT 1 FROM public.turmas t WHERE t.escola_id=p_school AND t.id=p_turma AND t.professor_titular_id=pr.id))
+ ORDER BY pr.id;
+END $reader$;
+REVOKE ALL ON FUNCTION public.klasse_pedagogical_teacher_turns_v1(uuid,uuid,uuid[]) FROM PUBLIC,anon,authenticated,service_role;
+GRANT EXECUTE ON FUNCTION public.klasse_pedagogical_teacher_turns_v1(uuid,uuid,uuid[]) TO authenticated;
+NOTIFY pgrst,'reload schema';
+COMMIT;
```

## Risco
RLS limita linhas, não colunas; os leitores canónicos substituem os acessos directos. Guard de storage limita novas assinaturas, não invalida URLs pré-existentes. Preservar legado, worker, multi-vínculo e avaliar regressões em autorização/joins indirectos. Não activar privacy=true.

## Como aprovar
Commit com mensagem: `APPROVE: 8d585e3a-c423-4d83-b133-f8f62664ad4f`

## Como rejeitar
Commit com mensagem: `REJECT: 8d585e3a-c423-4d83-b133-f8f62664ad4f [motivo]`


---
# Aprovação necessária — Agent 3 / #662 / pedagogical_reopening_profile_names
run_id: f15430c2-28ba-4f73-a0c7-ceb39025632a
timestamp: 2026-12-12T00:53:19.434113+00:00

## Acção proposta
pedagogical_reopening_profile_names — candidato incremental testado em PG17 descartável. Não instalar nem activar sem revisão de consumidores, JWT real e aprovação.

SHA256: a0a6f7bb1d30d69730525747b90305a57cf0e9dddeb3c6400d789d6b77fc671b

## Diff
```diff
diff --git a/supabase/ops/candidates/pedagogical_reopening_profile_names.sql b/supabase/ops/candidates/pedagogical_reopening_profile_names.sql
new file mode 100644
--- /dev/null
+++ b/supabase/ops/candidates/pedagogical_reopening_profile_names.sql
@@ -0,0 +1,61 @@
+-- Proposed follow-up to mixed reader reconciliation; same ACL and signature.
+BEGIN;
+SET LOCAL lock_timeout='5s';
+DO $preflight$
+BEGIN
+ IF (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=to_regprocedure('public.tenant_profiles_by_ids(uuid[])')) IS DISTINCT FROM 'ee71d61505875dbe4d85877cc6ec3fdf'
+ THEN RAISE EXCEPTION 'PEDAGOGICAL_REOPENING_PROFILE_BASELINE_CHANGED'; END IF;
+END $preflight$;
+CREATE OR REPLACE FUNCTION public.tenant_profiles_by_ids(p_user_ids uuid[])
+ RETURNS TABLE(user_id uuid, nome text, email text, telefone text, role text, numero_processo_login text, escola_id uuid, current_escola_id uuid, created_at timestamp with time zone, last_login timestamp with time zone)
+ LANGUAGE plpgsql
+ SECURITY DEFINER
+ SET search_path TO ''
+AS $function$
+DECLARE v_escola_id uuid:=public.current_tenant_escola_id();
+ v_authority jsonb;
+ v_global boolean:=public.check_super_admin_role(); v_service boolean:=COALESCE(auth.role()='service_role',false);
+BEGIN
+  IF NOT v_service AND klasse_private.pedagogical_domain_restricted(v_escola_id) THEN
+   IF v_escola_id IS NULL OR coalesce(cardinality(p_user_ids),0)>100
+   THEN RAISE EXCEPTION 'PEDAGOGICAL_PROFILE_SCOPE' USING ERRCODE='42501'; END IF;
+   v_authority:=klasse_private.institutional_membership_authority(v_escola_id);
+   IF v_authority->>'user_id' IS DISTINCT FROM auth.uid()::text
+   OR v_authority->>'school_id' IS DISTINCT FROM v_escola_id::text
+   OR v_authority->>'membership_role' IS DISTINCT FROM 'diretor_pedagogico'
+   OR NOT coalesce((v_authority->'capabilities' ? 'teachers.read')
+      OR ((v_authority->'capabilities' ? 'exams.review') AND (v_authority->'capabilities' ? 'exams.approve'))
+      OR (v_authority->'capabilities' ? 'grades.reopen'),false)
+   THEN RAISE EXCEPTION 'PEDAGOGICAL_PROFILE_FORBIDDEN' USING ERRCODE='42501'; END IF;
+   RETURN QUERY SELECT p.user_id,p.nome,NULL::text,NULL::text,NULL::text,NULL::text,NULL::uuid,NULL::uuid,NULL::timestamptz,NULL::timestamptz
+   FROM public.profiles p
+   WHERE p.user_id=ANY(p_user_ids) AND p.deleted_at IS NULL
+     AND EXISTS(SELECT 1 FROM public.escola_users eu WHERE eu.escola_id=v_escola_id AND eu.user_id=p.user_id AND eu.tenant_type='k12' AND eu.papel='professor')
+     AND (((v_authority->'capabilities' ? 'teachers.read') OR ((v_authority->'capabilities' ? 'exams.review') AND (v_authority->'capabilities' ? 'exams.approve')))
+      AND EXISTS(SELECT 1 FROM public.professores pr WHERE pr.escola_id=v_escola_id AND pr.profile_id=p.user_id
+       AND (NOT cc_security.is_enforced(v_escola_id) OR EXISTS(
+         SELECT 1 FROM public.turmas t JOIN public.anos_letivos y ON y.id=t.session_id AND y.escola_id=t.escola_id
+         WHERE t.escola_id=v_escola_id AND t.ano_letivo_id=y.id AND t.ano_letivo=y.ano
+           AND cc_security.allowed_turma(v_escola_id,t.id,y.ano)
+           AND (t.professor_titular_id=pr.id OR EXISTS(SELECT 1 FROM public.turma_disciplinas td WHERE td.escola_id=t.escola_id AND td.turma_id=t.id AND td.professor_id=pr.id)
+             OR EXISTS(SELECT 1 FROM public.turma_disciplinas_professores tdp WHERE tdp.escola_id=t.escola_id AND tdp.turma_id=t.id AND tdp.professor_id=pr.id))))))
+     OR ((v_authority->'capabilities' ? 'grades.reopen') AND EXISTS(
+       SELECT 1 FROM public.excecoes_pauta e JOIN public.turmas t ON t.id=e.turma_id AND t.escola_id=e.escola_id
+       JOIN public.anos_letivos y ON y.id=t.session_id AND y.escola_id=t.escola_id
+       WHERE e.escola_id=v_escola_id AND e.user_id=p.user_id AND e.ano_letivo_id=y.id
+       AND t.ano_letivo_id=y.id AND t.ano_letivo=y.ano AND cc_security.allowed_turma(v_escola_id,t.id,y.ano)))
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

## Risco
RLS limita linhas, não colunas; os leitores canónicos substituem os acessos directos. Guard de storage limita novas assinaturas, não invalida URLs pré-existentes. Preservar legado, worker, multi-vínculo e avaliar regressões em autorização/joins indirectos. Não activar privacy=true.

## Como aprovar
Commit com mensagem: `APPROVE: f15430c2-28ba-4f73-a0c7-ceb39025632a`

## Como rejeitar
Commit com mensagem: `REJECT: f15430c2-28ba-4f73-a0c7-ceb39025632a [motivo]`


---
# Aprovação necessária — Agent 3 / #662 / pedagogical_raw_read_and_artifact_boundary
run_id: e582e56b-728f-4a1c-a99c-881011c5d92a
timestamp: 2026-12-12T00:53:19.435656+00:00

## Acção proposta
pedagogical_raw_read_and_artifact_boundary — candidato incremental testado em PG17 descartável. Não instalar nem activar sem revisão de consumidores, JWT real e aprovação.

SHA256: 7468b4f26a23f0d1024a99133ed2720d2e63e219cb38c1f3d4d329a811ab1cb5

## Diff
```diff
diff --git a/supabase/ops/candidates/pedagogical_raw_read_and_artifact_boundary.sql b/supabase/ops/candidates/pedagogical_raw_read_and_artifact_boundary.sql
new file mode 100644
--- /dev/null
+++ b/supabase/ops/candidates/pedagogical_raw_read_and_artifact_boundary.sql
@@ -0,0 +1,88 @@
+-- Proposed forward-only boundary. Do not install before consumer and HTTP validation.
+BEGIN;
+SET LOCAL lock_timeout='5s';
+SET LOCAL statement_timeout='30s';
+DO $preflight$
+DECLARE rel text;
+BEGIN
+ IF to_regprocedure('klasse_private.pedagogical_academic_job_read(uuid,uuid)') IS NULL
+ OR to_regprocedure('public.klasse_pedagogical_grade_read_v1(uuid,text,jsonb)') IS NULL
+ OR to_regprocedure('public.klasse_pedagogical_teacher_turns_v1(uuid,uuid,uuid[])') IS NULL
+ OR to_regprocedure('public.klasse_pedagogical_job_metadata_v1(uuid,uuid,integer)') IS NOT NULL
+ OR EXISTS(SELECT 1 FROM storage.buckets WHERE id IN ('pautas_zip','pautas_oficiais_fechadas') AND public)
+ THEN RAISE EXCEPTION 'PEDAGOGICAL_RAW_READ_BASELINE_CHANGED'; END IF;
+ FOREACH rel IN ARRAY ARRAY['public.alunos','public.matriculas','public.teachers','public.profiles','public.pautas_lote_jobs','public.pautas_lote_itens','storage.objects'] LOOP
+  IF NOT EXISTS(SELECT 1 FROM pg_class WHERE oid=to_regclass(rel) AND relrowsecurity)
+  THEN RAISE EXCEPTION 'PEDAGOGICAL_RAW_READ_REQUIRES_RLS: %',rel; END IF;
+ END LOOP;
+END $preflight$;
+
+-- Metadata only. Reuse the installed school/year/all-items scope predicate.
+CREATE FUNCTION public.klasse_pedagogical_job_metadata_v1(p_school uuid,p_job uuid DEFAULT NULL,p_offset integer DEFAULT 0)
+RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $reader$
+DECLARE a jsonb; result jsonb; job jsonb; items jsonb; more boolean;
+BEGIN
+ a:=klasse_private.institutional_membership_authority(p_school);
+ IF auth.uid() IS NULL OR p_school IS NULL OR p_school IS DISTINCT FROM public.current_tenant_escola_id()
+ OR a->>'user_id' IS DISTINCT FROM auth.uid()::text OR a->>'school_id' IS DISTINCT FROM p_school::text
+ OR a->>'membership_role' IS DISTINCT FROM 'diretor_pedagogico'
+ OR NOT coalesce(a->'capabilities' ? 'documents.academic.read',false)
+ THEN RAISE EXCEPTION 'PEDAGOGICAL_JOB_FORBIDDEN' USING ERRCODE='42501'; END IF;
+ IF p_offset IS NULL OR p_offset NOT BETWEEN 0 AND 499950 OR (p_job IS NULL AND p_offset<>0)
+ THEN RAISE EXCEPTION 'PEDAGOGICAL_JOB_FILTER_INVALID' USING ERRCODE='22023'; END IF;
+ IF p_job IS NULL THEN
+  SELECT coalesce(jsonb_agg(jsonb_build_object('id',j.id,'tipo',j.tipo,'documento_tipo',j.documento_tipo,
+   'ano_letivo_id',j.ano_letivo_id,'periodo_letivo_id',j.periodo_letivo_id,'status',j.status,
+   'total_turmas',j.total_turmas,'processed',j.processed,'success_count',j.success_count,
+   'failed_count',j.failed_count,'created_at',j.created_at,'download_url',NULL,'itens',coalesce((
+    SELECT jsonb_agg(jsonb_build_object('turma_id',i.turma_id,'status',i.status) ORDER BY i.id)
+    FROM (SELECT id,turma_id,status FROM public.pautas_lote_itens WHERE job_id=j.id ORDER BY id LIMIT 50) i
+   ),'[]'::jsonb)) ORDER BY j.created_at DESC,j.id),'[]'::jsonb) INTO result
+   FROM (SELECT * FROM public.pautas_lote_jobs q WHERE q.escola_id=p_school
+    AND klasse_private.pedagogical_academic_job_read(p_school,q.id) ORDER BY q.created_at DESC,q.id LIMIT 20) j;
+  RETURN jsonb_build_object('items',result);
+ END IF;
+ SELECT jsonb_build_object('id',j.id,'tipo',j.tipo,'documento_tipo',j.documento_tipo,'ano_letivo_id',j.ano_letivo_id,
+ 'periodo_letivo_id',j.periodo_letivo_id,'status',j.status,'total_turmas',j.total_turmas,'processed',j.processed,
+ 'success_count',j.success_count,'failed_count',j.failed_count,'created_at',j.created_at,'updated_at',j.updated_at)
+ INTO job FROM public.pautas_lote_jobs j WHERE j.id=p_job AND j.escola_id=p_school
+ AND klasse_private.pedagogical_academic_job_read(p_school,j.id);
+ IF job IS NULL THEN RETURN NULL; END IF;
+ WITH rows AS (SELECT i.id,i.turma_id,i.status,i.retry_count,i.updated_at FROM public.pautas_lote_itens i
+ WHERE i.job_id=p_job ORDER BY i.updated_at DESC,i.id LIMIT 51 OFFSET p_offset),
+ numbered AS (SELECT *,row_number() OVER(ORDER BY updated_at DESC,id) rn FROM rows)
+ SELECT coalesce(jsonb_agg(to_jsonb(n)-'rn' ORDER BY rn) FILTER(WHERE rn<=50),'[]'::jsonb),count(*)>50 INTO items,more FROM numbered n;
+ RETURN jsonb_build_object('job',job||jsonb_build_object('itens',items),'page',jsonb_build_object('offset',p_offset,'limit',50,'nextOffset',CASE WHEN more THEN p_offset+50 END));
+END $reader$;
+REVOKE ALL ON FUNCTION public.klasse_pedagogical_job_metadata_v1(uuid,uuid,integer) FROM PUBLIC,anon,authenticated,service_role;
+GRANT EXECUTE ON FUNCTION public.klasse_pedagogical_job_metadata_v1(uuid,uuid,integer) TO authenticated;
+
+-- RLS is row-level: a projection at the HTTP layer cannot hide columns
+-- from the same authenticated principal. Deny direct reads for DP in scope.
+DO $fences$
+DECLARE rel text;
+BEGIN
+ FOREACH rel IN ARRAY ARRAY['alunos','matriculas','teachers','pautas_lote_jobs'] LOOP
+  EXECUTE format('CREATE POLICY pedagogical_private_raw_read_fence ON public.%I AS RESTRICTIVE FOR SELECT TO authenticated USING (CASE WHEN (SELECT klasse_private.is_pedagogical_principal()) THEN NOT klasse_private.pedagogical_domain_restricted(escola_id) ELSE true END)',rel);
+ END LOOP;
+END $fences$;
+CREATE POLICY pedagogical_private_raw_read_fence ON public.profiles AS RESTRICTIVE FOR SELECT TO authenticated
+ USING (user_id=auth.uid() OR CASE WHEN (SELECT klasse_private.is_pedagogical_principal())
+ THEN NOT klasse_private.pedagogical_domain_restricted(public.current_tenant_escola_id())
+ AND NOT klasse_private.pedagogical_domain_restricted(escola_id) ELSE true END);
+CREATE POLICY pedagogical_private_raw_read_fence ON public.pautas_lote_itens AS RESTRICTIVE FOR SELECT TO authenticated
+ USING (CASE WHEN (SELECT klasse_private.is_pedagogical_principal()) THEN EXISTS(
+ SELECT 1 FROM public.pautas_lote_jobs j WHERE j.id=job_id
+ AND NOT klasse_private.pedagogical_domain_restricted(j.escola_id)) ELSE true END);
+
+-- Keep existing storage permissions, immutability, and worker bypass.
+-- Deny DP all direct object operations including minting new signed URLs.
+CREATE POLICY pedagogical_official_artifact_fence ON storage.objects AS RESTRICTIVE FOR ALL TO authenticated
+ USING (CASE WHEN bucket_id IN ('pautas_zip','pautas_oficiais_fechadas') AND (SELECT klasse_private.is_pedagogical_principal())
+ THEN CASE WHEN split_part(name,'/',1) ~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
+ THEN NOT klasse_private.pedagogical_domain_restricted(split_part(name,'/',1)::uuid) ELSE false END ELSE true END)
+ WITH CHECK (CASE WHEN bucket_id IN ('pautas_zip','pautas_oficiais_fechadas') AND (SELECT klasse_private.is_pedagogical_principal())
+ THEN CASE WHEN split_part(name,'/',1) ~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
+ THEN NOT klasse_private.pedagogical_domain_restricted(split_part(name,'/',1)::uuid) ELSE false END ELSE true END);
+NOTIFY pgrst,'reload schema';
+COMMIT;
```

## Risco
RLS limita linhas, não colunas; os leitores canónicos substituem os acessos directos. Guard de storage limita novas assinaturas, não invalida URLs pré-existentes. Preservar legado, worker, multi-vínculo e avaliar regressões em autorização/joins indirectos. Não activar privacy=true.

## Como aprovar
Commit com mensagem: `APPROVE: e582e56b-728f-4a1c-a99c-881011c5d92a`

## Como rejeitar
Commit com mensagem: `REJECT: e582e56b-728f-4a1c-a99c-881011c5d92a [motivo]`

---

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


---

# Arquivo académico — extensão de leitura de Storage proposta

run_id: f8670000-0000-4000-8000-000000000001
Base: aa68e1005a66d7b7751e4d581db588250b840113.
Estado: proposta; não aplicada nem executada em fixture.

A fronteira aprovada a867/d667 admite artefactos associados aos jobs pedagógicos verificados. O percurso canónico do Arquivo também abre pautas antigas publicadas fora desses jobs. A API legada usa createSignedUrl, operação que a fronteira pedagógica recusa deliberadamente. A integração deverá utilizar download autenticado, nunca conceder assinatura de URLs.

O diff abaixo altera duas políticas SELECT de storage.objects. Acrescenta apenas pautas publicadas de ano anterior, caminho da escola/turma/período, hash, âmbito institucional e polo válidos. Não abre ZIPs legados, metadados pessoais, escrita, buckets públicos ou outras escolas. Mantém os perfis legados e as fences de PII e DML.

Os fingerprints da fronteira anterior foram obtidos executando exclusivamente as fixtures/candidatos já aprovados de a867/d667 no PG17 descartável; não foram deduzidos por nomes de políticas. A instalação recusa deriva e depende dos incrementos anteriores. Os testes de Storage com JWT real e negação de assinatura/uploads continuam obrigatórios após aprovação.

## Diff exacto

```diff
+-- PROPOSED ONLY: APPROVE f8670000-0000-4000-8000-000000000001.
+-- Requires the already-approved a867/d667 Storage boundary; no historical replay.
+BEGIN;
+SET LOCAL lock_timeout='5s';
+SET LOCAL search_path='';
+DO $preflight$ BEGIN
+ IF klasse_private.pedagogical_read_boundary_ready() IS DISTINCT FROM true
+ OR (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=to_regprocedure('klasse_private.pedagogical_read_boundary_ready()')) IS DISTINCT FROM 'cee7c8dfc92c1698708e78af0bbec186'
+ OR NOT EXISTS(SELECT 1 FROM pg_policy WHERE polrelid='storage.objects'::regclass AND polname='pedagogical_artifact_read_fence'
+   AND NOT polpermissive AND polcmd='r' AND md5(pg_get_expr(polqual,polrelid))='364ab65436cb4d207437f7a8d7ae4d9e')
+ OR NOT EXISTS(SELECT 1 FROM pg_policy WHERE polrelid='storage.objects'::regclass AND polname='pedagogical_artifact_scoped_read'
+   AND polpermissive AND polcmd='r' AND md5(pg_get_expr(polqual,polrelid))='114cddda22c8b1d94f36c9053ca4e0ae')
+ OR to_regprocedure('klasse_private.pedagogical_archive_storage_scope(text,text)') IS NOT NULL
+ THEN RAISE EXCEPTION 'PEDAGOGICAL_ARCHIVE_STORAGE_BASELINE_CHANGED'; END IF;
+END $preflight$;
+
+CREATE FUNCTION klasse_private.pedagogical_archive_storage_scope(p_bucket text,p_name text)
+RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $archive$
+ SELECT coalesce(p_bucket='pautas_oficiais_fechadas'
+ AND p_name IS NOT NULL AND split_part(p_name,'/',1)=public.current_tenant_escola_id()::text
+ AND klasse_private.has_academic_capability(public.current_tenant_escola_id(),'documents.academic.read')
+ AND EXISTS(
+   SELECT 1 FROM public.pautas_oficiais p
+   JOIN public.periodos_letivos period ON period.id=p.periodo_letivo_id AND period.escola_id=p.escola_id
+   JOIN public.anos_letivos y ON y.id=period.ano_letivo_id AND y.escola_id=p.escola_id
+   JOIN public.turmas t ON t.id=p.turma_id AND t.escola_id=p.escola_id AND t.session_id=y.id
+   WHERE p.escola_id=public.current_tenant_escola_id() AND p.pdf_path=p_name AND p.status='SUCCESS'
+    AND p.tipo IN ('trimestral','anual') AND p.hash ~ '^[0-9a-f]{64}$'
+    AND y.ativo IS FALSE AND y.data_inicio<=(clock_timestamp() AT TIME ZONE 'Africa/Luanda')::date
+    AND p_name LIKE p.escola_id::text||'/'||p.turma_id::text||'/'||p.periodo_letivo_id::text||'/%'
+    AND klasse_private.pedagogical_document_turma_scope(p.escola_id,y.id,p.turma_id,'documents.academic.read',false)
+ ),false)
+$archive$;
+REVOKE ALL ON FUNCTION klasse_private.pedagogical_archive_storage_scope(text,text) FROM PUBLIC, anon, service_role;
+GRANT EXECUTE ON FUNCTION klasse_private.pedagogical_archive_storage_scope(text,text) TO authenticated;
+
+ALTER POLICY pedagogical_artifact_read_fence ON storage.objects
+ USING(bucket_id NOT IN ('pautas_zip','pautas_oficiais_fechadas')
+ OR NOT klasse_private.is_pedagogical_principal()
+ OR (storage.allow_any_operation(ARRAY['object.get_authenticated','object.get_authenticated_info']::text[])
+     AND (klasse_private.pedagogical_document_storage_scope(bucket_id,name)
+       OR klasse_private.pedagogical_archive_storage_scope(bucket_id,name))));
+ALTER POLICY pedagogical_artifact_scoped_read ON storage.objects
+ USING(klasse_private.is_pedagogical_principal() AND
+   (klasse_private.pedagogical_document_storage_scope(bucket_id,name)
+     OR klasse_private.pedagogical_archive_storage_scope(bucket_id,name)));
+
+-- Pin only these exact new expressions and the new helper. Existing raw-PII,
+-- INSERT/UPDATE/DELETE fences, operation checks and existing helper pins remain.
+DO $attest$
+DECLARE def text; policy_row record; old_hash text; new_hash text;
+BEGIN
+ SELECT pg_get_functiondef('klasse_private.pedagogical_read_boundary_ready()'::regprocedure) INTO def;
+ PERFORM set_config('search_path','',true);
+ FOR policy_row IN SELECT * FROM (VALUES
+   ('pedagogical_artifact_read_fence','364ab65436cb4d207437f7a8d7ae4d9e'),
+   ('pedagogical_artifact_scoped_read','114cddda22c8b1d94f36c9053ca4e0ae')) x(policy,old_fingerprint)
+ LOOP
+  old_hash:=policy_row.old_fingerprint;
+  IF (length(def)-length(replace(def,old_hash,'')))/length(old_hash)<>1
+   THEN RAISE EXCEPTION 'PEDAGOGICAL_ARCHIVE_ATTESTATION_CHANGED'; END IF;
+  SELECT md5(pg_get_expr(polqual,polrelid)) INTO new_hash FROM pg_policy
+   WHERE polrelid='storage.objects'::regclass AND polname=policy_row.policy;
+  def:=replace(def,old_hash,new_hash);
+ END LOOP;
+ IF (length(def)-length(replace(def,'AND NOT EXISTS(SELECT 1 FROM storage.buckets','')))/length('AND NOT EXISTS(SELECT 1 FROM storage.buckets')<>1
+ THEN RAISE EXCEPTION 'PEDAGOGICAL_ARCHIVE_ATTESTATION_CHANGED'; END IF;
+ def:=replace(def,'AND NOT EXISTS(SELECT 1 FROM storage.buckets',
+   format('AND (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=%L::regprocedure)=%L AND NOT EXISTS(SELECT 1 FROM storage.buckets',
+     'klasse_private.pedagogical_archive_storage_scope(text,text)',
+     (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid='klasse_private.pedagogical_archive_storage_scope(text,text)'::regprocedure)));
+ EXECUTE def;
+ IF klasse_private.pedagogical_read_boundary_ready() IS DISTINCT FROM true
+ THEN RAISE EXCEPTION 'PEDAGOGICAL_ARCHIVE_ATTESTATION_FAILED'; END IF;
+END $attest$;
+NOTIFY pgrst,'reload schema';
+COMMIT;
+
```

## Risco e recuperação

Um predicado incorrecto pode permitir descarga fora do âmbito. A instalação é transaccional, valida fingerprints e a atestação final, sem activar flags. O rollback aprovado deverá repor os dois predicados e a atestação anteriores; não executar DROP nem alterar dados reais.

## Aprovação exigida

AGENTS.md, Agent 3: “Alteração de política RLS | Impacto de segurança” exige PENDING_APPROVAL com o diff e APPROVE antes da execução. Esta extensão de arquivo não está coberta pela aprovação a867 dos jobs.

Aprovar: `APPROVE: f8670000-0000-4000-8000-000000000001`.


## Aprovação f867 recebida
Mensagem exacta do utilizador: APPROVE: f8670000-0000-4000-8000-000000000001. Autoriza exclusivamente o diff do arquivo acima; não constitui aplicação, activação, homologação, merge ou deploy.


# Aprovação necessária — Agent 3
run_id: 9fd6d41b-8c53-438d-b0be-7f37c4d0296d
timestamp: 2026-12-14T01:55:43.833Z

## Acção proposta
M05 · Proposta para homologação isolada. Criar uma vista de leitura dos finalistas pendentes com proprietário sem login e sem bypass de RLS. Validar ownership, privilégios efectivos, isolamento dos dois polos, revogação, matrícula e plano de execução antes da activação. Não autoriza resolver, arquivar, matricular ou publicar em produção.

## Diff
```diff
--- /dev/null
+++ b/supabase/ops/candidates/pedagogical_finalists_pending.sql
@@ -0,0 +1,47 @@
+BEGIN;
+SET LOCAL lock_timeout='3s';
+CREATE ROLE klasse_finalists_reader NOLOGIN NOINHERIT NOBYPASSRLS;
+GRANT USAGE ON SCHEMA public TO klasse_finalists_reader;
+GRANT SELECT (id,escola_id,ano,ativo,data_inicio,data_fim,arquivado_em)
+ ON public.anos_letivos TO klasse_finalists_reader;
+GRANT SELECT (id,escola_id,matricula_id,aluno_id,origem_turma_id,destino_turma_id,
+ origem_session_id,destino_session_id,tipo,status)
+ ON public.matricula_reclassificacoes TO klasse_finalists_reader;
+CREATE POLICY finalist_year_scope_v1 ON public.anos_letivos
+ FOR SELECT TO klasse_finalists_reader
+ USING (escola_id=public.current_tenant_escola_id() AND public.klasse_auth_session_live());
+CREATE POLICY finalist_pending_scope_v1 ON public.matricula_reclassificacoes
+ FOR SELECT TO klasse_finalists_reader USING (
+   escola_id=public.current_tenant_escola_id() AND public.klasse_auth_session_live()
+   AND status='aguardando_destino'
+   AND cc_security.allowed_aluno(escola_id,aluno_id)
+   AND public.klasse_institutional_membership_authority(escola_id) @>
+     jsonb_build_object('membership_role','diretor_pedagogico','school_id',escola_id,
+       'user_id',auth.uid(),'capabilities',jsonb_build_array('students.read','classes.read','grades.read'))
+   AND public.klasse_pedagogical_backend_contract_v1(escola_id) @>
+     jsonb_build_object('version',1,'school_id',escola_id,'actor_id',auth.uid(),
+       'worker',false,'privacy',true,'students',true)
+ );
+CREATE VIEW public.vw_pedagogical_finalists_pending_v1 WITH (security_barrier=true) AS
+ SELECT r.id,r.escola_id,r.matricula_id,r.aluno_id,r.origem_turma_id AS turma_id,
+        r.origem_session_id,r.destino_session_id,r.tipo
+ FROM public.matricula_reclassificacoes r
+ JOIN public.anos_letivos y ON y.escola_id=r.escola_id AND y.id=r.destino_session_id
+ JOIN public.anos_letivos p ON p.escola_id=y.escola_id AND p.id=r.origem_session_id
+ WHERE y.ativo AND y.arquivado_em IS NULL AND y.data_inicio <= (now() AT TIME ZONE 'Africa/Luanda')::date
+   AND NOT EXISTS (SELECT FROM public.anos_letivos a WHERE a.escola_id=y.escola_id
+     AND a.ativo AND a.arquivado_em IS NULL AND a.id<>y.id)
+   AND p.id=(SELECT a.id FROM public.anos_letivos a WHERE a.escola_id=y.escola_id
+     AND NOT a.ativo AND a.ano<y.ano AND a.data_fim<=y.data_inicio
+     AND a.data_fim<(now() AT TIME ZONE 'Africa/Luanda')::date
+     ORDER BY a.ano DESC,a.id LIMIT 1)
+   AND r.origem_turma_id IS NOT NULL AND r.destino_turma_id IS NOT NULL
+   AND cc_security.allowed_turma(r.escola_id,r.origem_turma_id,p.ano)
+   AND cc_security.allowed_turma(r.escola_id,r.destino_turma_id,y.ano);
+REVOKE ALL ON public.vw_pedagogical_finalists_pending_v1 FROM PUBLIC,anon,authenticated,service_role;
+GRANT SELECT ON public.vw_pedagogical_finalists_pending_v1 TO authenticated;
+GRANT CREATE ON SCHEMA public TO klasse_finalists_reader;
+ALTER VIEW public.vw_pedagogical_finalists_pending_v1 OWNER TO klasse_finalists_reader;
+REVOKE CREATE ON SCHEMA public FROM klasse_finalists_reader;
+NOTIFY pgrst,'reload schema';
+COMMIT;
```

## Risco
Uma política inadequada pode expor vínculos de matrícula de outra escola ou polo. Verificar as políticas existentes, o papel proprietário sem membros operacionais e os privilégios de execução das funções. Não activar se a sessão sem vínculo obtiver linhas ou se a sessão autorizada receber uma lista vazia indevida.

## Como aprovar
Commit com mensagem `APPROVE: 9fd6d41b-8c53-438d-b0be-7f37c4d0296d`

## Como rejeitar
Commit com mensagem `REJECT: 9fd6d41b-8c53-438d-b0be-7f37c4d0296d [motivo]`

## Resultado da aprovação 9fd6d41b-8c53-438d-b0be-7f37c4d0296d

Aprovação recebida do utilizador. No Supabase de homologação, o ensaio transaccional do SQL aprovado falhou com `42501: must be able to SET ROLE "klasse_finalists_reader"`. O catálogo confirmou a ausência do papel e da vista depois do rollback. A auditoria de ACL confirmou também que o proprietário precisa de privilégios específicos para executar as funções usadas pelas políticas.

# Aprovação necessária — Agent 3
run_id: b75156fb-cd4e-43d1-9838-c0e4ac4295be
timestamp: 2026-12-14T08:41:24.879Z

## Acção proposta
Aplicar em homologação o incremento de leitura M05 com transferência de ownership e privilégios limitados do papel da vista. O ensaio no PostgreSQL 17.12 completou o DDL, confirmou SELECT para authenticated, ausência de escrita para authenticated, ausência de leitura para anon e service_role, remoção da permissão de SET ROLE para postgres e zero linhas numa consulta sem sessão válida. O ensaio terminou em rollback. A homologação tem zero sessões e zero registos de finalistas. O teste de isolamento por escola e polo com sessões reais e dados sintéticos continua pendente.

## Diff
```diff
--- /dev/null
+++ b/supabase/ops/candidates/pedagogical_finalists_pending.sql
@@ -0,0 +1,56 @@
+BEGIN;
+SET LOCAL lock_timeout='3s';
+CREATE ROLE klasse_finalists_reader NOLOGIN NOINHERIT NOBYPASSRLS;
+GRANT USAGE ON SCHEMA public, auth, cc_security, klasse_private TO klasse_finalists_reader;
+GRANT EXECUTE ON FUNCTION auth.uid(),
+ cc_security.allowed_aluno(uuid,uuid), cc_security.allowed_turma(uuid,uuid,integer),
+ public.current_tenant_escola_id(), public.klasse_auth_session_live(),
+ public.klasse_institutional_membership_authority(uuid),
+ klasse_private.institutional_membership_authority(uuid),
+ public.klasse_pedagogical_backend_contract_v1(uuid)
+ TO klasse_finalists_reader;
+GRANT SELECT (id,escola_id,ano,ativo,data_inicio,data_fim,arquivado_em)
+ ON public.anos_letivos TO klasse_finalists_reader;
+GRANT SELECT (id,escola_id,matricula_id,aluno_id,origem_turma_id,destino_turma_id,
+ origem_session_id,destino_session_id,tipo,status)
+ ON public.matricula_reclassificacoes TO klasse_finalists_reader;
+CREATE POLICY finalist_year_scope_v1 ON public.anos_letivos
+ FOR SELECT TO klasse_finalists_reader
+ USING (escola_id=public.current_tenant_escola_id() AND public.klasse_auth_session_live());
+CREATE POLICY finalist_pending_scope_v1 ON public.matricula_reclassificacoes
+ FOR SELECT TO klasse_finalists_reader USING (
+   escola_id=public.current_tenant_escola_id() AND public.klasse_auth_session_live()
+   AND status='aguardando_destino'
+   AND cc_security.allowed_aluno(escola_id,aluno_id)
+   AND public.klasse_institutional_membership_authority(escola_id) @>
+     jsonb_build_object('membership_role','diretor_pedagogico','school_id',escola_id,
+       'user_id',auth.uid(),'capabilities',jsonb_build_array('students.read','classes.read','grades.read'))
+   AND public.klasse_pedagogical_backend_contract_v1(escola_id) @>
+     jsonb_build_object('version',1,'school_id',escola_id,'actor_id',auth.uid(),
+       'worker',false,'privacy',true,'students',true)
+ );
+CREATE VIEW public.vw_pedagogical_finalists_pending_v1 WITH (security_barrier=true) AS
+ SELECT r.id,r.escola_id,r.matricula_id,r.aluno_id,r.origem_turma_id AS turma_id,
+        r.origem_session_id,r.destino_session_id,r.tipo
+ FROM public.matricula_reclassificacoes r
+ JOIN public.anos_letivos y ON y.escola_id=r.escola_id AND y.id=r.destino_session_id
+ JOIN public.anos_letivos p ON p.escola_id=y.escola_id AND p.id=r.origem_session_id
+ WHERE y.ativo AND y.arquivado_em IS NULL AND y.data_inicio <= (now() AT TIME ZONE 'Africa/Luanda')::date
+   AND NOT EXISTS (SELECT FROM public.anos_letivos a WHERE a.escola_id=y.escola_id
+     AND a.ativo AND a.arquivado_em IS NULL AND a.id<>y.id)
+   AND p.id=(SELECT a.id FROM public.anos_letivos a WHERE a.escola_id=y.escola_id
+     AND NOT a.ativo AND a.ano<y.ano AND a.data_fim<=y.data_inicio
+     AND a.data_fim<(now() AT TIME ZONE 'Africa/Luanda')::date
+     ORDER BY a.ano DESC,a.id LIMIT 1)
+   AND r.origem_turma_id IS NOT NULL AND r.destino_turma_id IS NOT NULL
+   AND cc_security.allowed_turma(r.escola_id,r.origem_turma_id,p.ano)
+   AND cc_security.allowed_turma(r.escola_id,r.destino_turma_id,y.ano);
+REVOKE ALL ON public.vw_pedagogical_finalists_pending_v1 FROM PUBLIC,anon,authenticated,service_role;
+GRANT SELECT ON public.vw_pedagogical_finalists_pending_v1 TO authenticated;
+GRANT CREATE ON SCHEMA public TO klasse_finalists_reader;
+GRANT klasse_finalists_reader TO postgres WITH INHERIT FALSE, SET TRUE;
+ALTER VIEW public.vw_pedagogical_finalists_pending_v1 OWNER TO klasse_finalists_reader;
+REVOKE SET OPTION FOR klasse_finalists_reader FROM postgres;
+REVOKE CREATE ON SCHEMA public FROM klasse_finalists_reader;
+NOTIFY pgrst,'reload schema';
+COMMIT;
```

## Risco
O papel novo recebe acesso a funções de autorização e a colunas específicas das tabelas base. As políticas verificam a sessão, escola, competências e âmbito. O ensaio confirmou a remoção da capacidade temporária de assumir o papel. Validar a leitura positiva, o isolamento e o plano de execução antes de activar o menu.

## Como aprovar
Commit com mensagem `APPROVE: b75156fb-cd4e-43d1-9838-c0e4ac4295be`

## Como rejeitar
Commit com mensagem `REJECT: b75156fb-cd4e-43d1-9838-c0e4ac4295be [motivo]`
