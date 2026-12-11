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
