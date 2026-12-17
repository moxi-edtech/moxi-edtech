import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";

const read = (path: string) => readFileSync(resolve(process.cwd(), `src/${path}`), "utf8");

test("Student, professor and secretaria retrieve course-aware events through one resolver", () => {
  const student = read("app/api/aluno/home/academic-events/route.ts");
  const professor = read("app/api/professor/calendario/route.ts");
  const secretaria = read("app/api/secretaria/calendario/route.ts");
  for (const route of [student, professor, secretaria]) {
    assert.match(route, /readScopedAcademicCalendarEvents/);
    assert.match(route, /ano_letivo_id|anoLetivoId/);
    assert.doesNotMatch(route, /vw_eventos_escola_unificados/);
  }
  assert.match(student, /resolveSelectedStudentId/);
  assert.match(professor, /resolveCalendarOfferingIdsForCourses/);
  assert.match(secretaria, /staffOverview: !selectedCourseId/);
  assert.match(secretaria, /offering_id: event.offering_id/);
});

test("The Copilot never treats course-specific exam events as schoolwide deadlines", () => {
  const copilot = read("lib/assistant/data-copilot/tools/academic-calendar-operations.ts");
  assert.match(copilot, /readScopedAcademicCalendarEvents/);
  assert.match(copilot, /offeringIds: \[\]/);
  assert.doesNotMatch(copilot, /\.from\("calendario_eventos"\)/);
});

test("Dry-run, course cloning and closing share the canonical source validation", () => {
  const dryRun = read("app/api/secretaria/operacoes-academicas/virada/dry-run/route.ts");
  const cloning = read("app/api/secretaria/operacoes-academicas/virada/clone-structure/route.ts");
  const closing = read("lib/secretaria/fechamentoAcademicoOrchestrator.ts");
  assert.match(dryRun, /reviewCanonicalCutoverTarget/);
  assert.match(dryRun, /calendarios_oficiais_anos/);
  assert.match(cloning, /readCanonicalCutoverTargetReview/);
  assert.match(cloning, /ACADEMIC_CALENDAR_CUTOVER_NOT_READY/);
  assert.match(closing, /readCanonicalCutoverTargetReview/);
  assert.match(closing, /if \(acao === "fechar_ano"\)/);
  assert.doesNotMatch(closing, /\.from\("periodos_letivos"\)\s*\.update\(/);
  assert.match(closing, /cutover_ano_letivo_v3/);
  const legacyClosing = read("app/api/secretaria/fechamento-academico/route.ts");
  assert.match(legacyClosing, /return await runFechamentoOrchestration\(params\)/);
  assert.doesNotMatch(legacyClosing, /\.from\("periodos_letivos"\)\s*\.update\(/);
  assert.match(legacyClosing, /\.is\("started_at", null\)/);
});

test("Onboarding does not reweight official periods and later binds events to courses", () => {
  const initializer = read("app/api/escolas/[id]/onboarding/core/session/route.ts");
  const finalizer = read("app/api/escolas/[id]/onboarding/core/finalize/route.ts");
  const helper = read("lib/academico/prepare-canonical-calendar.ts");
  assert.match(initializer, /allowEmptyOfferings: true/);
  assert.match(finalizer, /anoParaSetup < 2026 && periodos.length > 0/);
  assert.match(finalizer, /prepareCanonicalMedCalendar/);
  assert.match(helper, /aplicar_calendario_med_canonico_v1/);
  assert.doesNotMatch(helper, /\.from\("calendario_eventos"\)\.upsert\(/);
});

test("All legacy session mutation endpoints are retired without writes", () => {
  const deletion = read("app/api/escolas/[id]/onboarding/session/[sessionId]/route.ts");
  const rotation = read("app/api/escolas/[id]/onboarding/session/rotate/route.ts");
  const repair = read("app/api/escolas/[id]/onboarding/session/repair-names/route.ts");
  const reassign = read("app/api/escolas/[id]/onboarding/session/[sessionId]/reassign/route.ts");
  for (const route of [deletion, rotation, repair, reassign]) {
    assert.match(route, /ACADEMIC_YEAR_CONTROLLED_WRITE_REQUIRED/);
    assert.match(route, /status: 410/);
    assert.doesNotMatch(route, /\.from\(|\.rpc\(/);
  }
});

test("Atomicity is enforced by PostgreSQL with rollback and source tests in CI", () => {
  const migration = readFileSync(resolve(process.cwd(),
    "../../supabase/migrations/20271029235923_apply_canonical_med_calendar_atomic.sql"), "utf8");
  const regression = readFileSync(resolve(process.cwd(),
    "../../supabase/ops/tests/regression_atomic_canonical_med_calendar.sql"), "utf8");
  assert.match(migration, /SECURITY DEFINER/);
  assert.match(migration, /current_tenant_escola_id\(\)/);
  assert.match(migration, /user_has_role_in_school/);
  assert.match(migration, /CALENDAR_COURSE_MAPPING_INCOMPLETE/);
  assert.match(migration, /ACADEMIC_CALENDAR_EXISTING_EVENTS_REVIEW_REQUIRED/);
  assert.match(regression, /TEST_ATOMIC_INJECTED_FAILURE/);
  assert.match(regression, /failed event write left a partial year/);
});

test("Legacy mixed-subsystem reconciliation cannot replace per-course official events", () => {
  const old = readFileSync(resolve(process.cwd(),
    "../../supabase/ops/reconcile_klasse_school_2026_2027_calendar.sql"), "utf8");
  const audit = readFileSync(resolve(process.cwd(),
    "../../supabase/ops/audit_klasse_2026_2027_course_calendars.sql"), "utf8");
  assert.match(old, /COURSE_CALENDAR_RECONCILIATION_REQUIRED/);
  assert.match(old, /o.education_subsystem <> 'REGULAR_ADULTOS'/);
  assert.match(audit, /periodo_sincronizado_med/);
  assert.match(audit, /PERFIL_COMPATIVEL/);
  assert.match(audit, /ev.offering_id/);
  assert.doesNotMatch(audit, /\b(UPDATE|DELETE|INSERT)\s+(?:INTO|FROM|public\.)/i);
});

test("All direct MED trimester endpoints use the same provenance guard and typed 409", () => {
  const endpoints = [
    "app/api/professor/calendario/route.ts",
    "app/api/professor/periodos/route.ts",
    "app/api/secretaria/notas/periodos/route.ts",
    "app/api/escola/[id]/admin/periodos-letivos/route.ts",
    "app/api/escola/[id]/admin/periodos-por-turma/route.ts",
  ];
  for (const endpoint of endpoints) {
    const route = read(endpoint);
    assert.match(route, /verifyCanonicalPeriodsRead/);
    assert.match(route, /CanonicalPeriodReadError/);
    assert.match(route, /source_version/);
    assert.match(route, /source_item_id/);
    assert.match(route, /anoLetivoId: .*anoLetivoId/);
  }
});

test("Indirect calendar consumers use the scoped MED trimester reader", () => {
  const consumers = [
    "app/api/secretaria/turmas/[id]/mini-pauta/route.ts",
    "app/api/secretaria/turmas/[id]/pauta-trimestral/route.ts",
    "app/api/secretaria/turmas/[id]/pauta-geral/route.ts",
    "app/api/secretaria/turmas/[id]/pauta-geral/oficial/route.ts",
    "app/api/secretaria/turmas/[id]/disciplinas/route.ts",
    "app/api/secretaria/relatorios/mapa-aproveitamento/route.ts",
    "app/api/professor/presencas/route.ts",
    "app/api/escola/[id]/admin/frequencias/fechar-periodo/route.ts",
    "app/api/secretaria/operacoes-academicas/virada/gerar-pautas-lote/route.ts",
    "app/api/secretaria/operacoes-academicas/virada/pautas-status/route.ts",
    "app/api/secretaria/fechamento-academico/validacoes/engine.ts",
  ];
  for (const path of consumers) {
    assert.match(read(path), /readVerifiedAcademicTrimesters/, path);
  }
  const attendance = read("app/api/professor/presencas/route.ts");
  assert.match(attendance, /verifiedTrimesterForDate/);
  assert.match(attendance, /mutation_id: idempotencyKey/);
  assert.match(read("app/api/secretaria/operacoes-academicas/virada/gerar-pautas-lote/route.ts"),
    /requireVerifiedTrimester\(verifiedPeriods, \{ numero: 3 \}\)/);
  const report = read("app/api/secretaria/relatorios/mapa-aproveitamento/route.ts");
  assert.match(report, /session_id", academicContext\.anoLetivoId/);
  assert.match(report, /requireVerifiedTrimester\(periodos, \{ id: periodoId \}\)/);
  const annualClose = read("app/api/secretaria/fechamento-academico/validacoes/engine.ts");
  assert.match(annualClose, /requireVerifiedTrimester\(verifiedPeriods/);
});

test("Closure events do not override stored job scope; retry is failed-only and tenant-scoped", () => {
  const worker = read("inngest/functions/fechamento-academico-run.ts");
  const route = read("app/api/secretaria/fechamento-academico/route.ts");
  const orchestration = read("lib/secretaria/fechamentoAcademicoOrchestrator.ts");
  const sanidade = read("app/api/secretaria/fechamento-academico/sanidade/route.ts");
  assert.match(worker, /resolveVerifiedClosureExecution/);
  assert.match(worker, /auth\.getUser\(executor_access_token\)/);
  assert.match(worker, /authorizePedagogicalOperation\(\s*supabase, escola_id, auth.user.id, "academic.close", EXECUTOR_ROLES/);
  assert.match(worker, /const \{ data: job, error: jobError \} = await supabase\s*\.from\("fechamento_academico_jobs"\)/);
  assert.match(worker, /klasse_pedagogical_closure_verify_v1/);
  assert.match(worker, /klasse_trusted_closure_queue_write_v1/);
  assert.match(worker, /queue:trustedQueue/);
  assert.match(worker, /user_has_role_in_school/);
  assert.match(route, /klasse_pedagogical_closure_reserve_v1/);
  assert.match(route, /klasse_pedagogical_closure_retry_v1/);
  assert.doesNotMatch(route, /SUPABASE_SERVICE_ROLE_KEY|supabaseAdmin/);
  assert.match(worker, /\.is\("started_at", null\)/);
  assert.match(worker, /\.eq\("escola_id", escola_id\)\.eq\("run_id", run_id\)/);
  assert.doesNotMatch(worker, /const \{[^}]*\bacao\b[^}]*\} = event\.data/);
  assert.match(route, /approvedClosureCriticalKeys/);
  assert.match(route, /parametros: storedParameters/);
  assert.match(route, /ACADEMIC_CLOSURE_RETRY_NOT_ALLOWED/);
  assert.match(route, /ACADEMIC_CLOSURE_PARTIAL_RECONCILIATION_REQUIRED/);
  assert.match(route, /\.from\("fechamento_academico_job_steps"\)/);
  assert.match(route, /dispatchAcademicClosureOrFail/);
  assert.match(route, /resolveAcademicYearScope/);
  assert.match(worker, /\.neq\("estado", ESTADOS_FECHAMENTO\.DONE\)/);
  assert.match(route, /\.eq\("estado", ESTADOS\.FAILED\)/);
  assert.match(orchestration, /assertAuthorizedClosurePreflight/);
  assert.match(sanidade, /CanonicalPeriodReadError/);
});

test("Academic closure jobs and audit steps require leadership RLS on both write checks", () => {
  const migration = readFileSync(resolve(process.cwd(),
    "../../supabase/migrations/20271029235924_guard_fechamento_academico_jobs_rls.sql"), "utf8");
  assert.match(migration, /CREATE POLICY fechamento_academico_jobs_insert/);
  assert.match(migration, /CREATE POLICY fechamento_academico_jobs_update/);
  assert.match(migration, /CREATE POLICY fechamento_academico_steps_insert/);
  assert.match(migration, /user_has_role_in_school/);
  assert.match(migration, /current_tenant_escola_id\(\)/);
  assert.match(migration, /WITH CHECK/);
  assert.match(migration, /FOR UPDATE TO authenticated[\s\S]*?USING \([\s\S]*?WITH CHECK \(/);
  assert.doesNotMatch(migration, /FOR (UPDATE|INSERT) TO authenticated\s+USING \(escola_id = public\.current_tenant_escola_id\(\)\);/);
});

test("Balcão grade modal recovers year, trimester and pauta inline with the same enrolment", () => {
  const modal = read("components/secretaria/EnrollmentPostActionModal.tsx");
  assert.match(modal, /originAnoLetivoId/);
  assert.match(modal, /setYearRetry\(\(value\) => value \+ 1\)/);
  assert.match(modal, /setPeriodRetry\(\(value\) => value \+ 1\)/);
  assert.match(modal, /setPautaRetry\(\(value\) => value \+ 1\)/);
  assert.match(modal, /Verificar trimestres novamente/);
  assert.match(modal, /Atualizar pauta nesta ficha/);
  assert.match(modal, /anoLetivoId: academicYearId,\s*alunoId,/);
  assert.doesNotMatch(modal, /window\.location|location\.href/);
});

test("Initial academic setup uses the published official calendar without sending editable periods", () => {
  const wizard = read("components/escola/onboarding/AcademicSetupWizard.tsx");
  const step = read("components/escola/onboarding/AcademicStep1.tsx");
  const initializer = read("app/api/escolas/[id]/onboarding/core/session/route.ts");
  assert.match(wizard, /templates\.find\(t => t\.ano_base === anoLetivo && t\.is_oficial && t\.estado === "PUBLICADO"\)/);
  assert.match(wizard, /officialPreviewId !== officialTemplate\.id/);
  assert.match(wizard, /data_inicio: officialTemplate\?\.data_inicio \?\? dataInicio/);
  assert.match(wizard, /\.\.\.\(anoLetivo >= 2026 \? \{\s*templateId: officialTemplate\?\.id,\s*\} : \{[\s\S]*?periodosConfig: periodosConfig\.map/);
  assert.match(step, /anoLetivo < 2026 && <div[\s\S]*?Travar Notas/);
  assert.match(initializer, /\(periodosConfig\?\.length \?\? 0\) > 0/);
});

test("onboarding persists the school period vocabulary accepted by the database", () => {
  const initializer = read("app/api/escolas/[id]/onboarding/core/session/route.ts");
  assert.match(initializer, /escola_id: userEscolaId, periodo_tipo: "trimestre"/);
  assert.doesNotMatch(initializer, /periodo_tipo: ["']trimestral["']/);
  assert.match(initializer, /periodo_tipo: configurationPeriodType/);
  assert.match(initializer, /\? "trimestre" : "semestre"/);
  assert.match(initializer, /UNSUPPORTED_PERIOD_SCHEME[\s\S]*?\/\/ 1\. Create\/Activate the Academic Year/);
  assert.match(initializer, /if \(legacyConfigError\) throw legacyConfigError/);
});

test("onboarding preferences and final finance use scoped atomic database writers", () => {
  const prefs = read("app/api/escola/[id]/admin/configuracoes/avaliacao-frequencia/route.ts");
  const finalizer = read("app/api/escolas/[id]/onboarding/core/finalize/route.ts");
  const wizard = read("components/escola/onboarding/AcademicSetupWizard.tsx");
  assert.match(prefs, /rpc\('klasse_save_academic_preferences_v1'/);
  assert.match(prefs, /permitir_inscricao_condicional \?\? null/);
  assert.doesNotMatch(prefs, /\.upsert\(/);
  assert.match(wizard, /evaluationLoadedContext !== escolaContextId/);
  assert.match(wizard, /preferencesInFlight\.current/);
  assert.match(finalizer, /requiredPermissions: \['configurar_escola'\]/);
  assert.match(finalizer, /rpc\('klasse_onboarding_finalize_v1'/);
  assert.match(finalizer, /stableKey\('curriculum'/);
  assert.match(finalizer, /stableKey\('turmas'/);
  assert.match(finalizer, /if \(errUpdate \|\| !completedSchool\)/);
  assert.doesNotMatch(finalizer, /rpc\('auto_assign_school_teachers_by_specialty'/);
});

test("academic completion atomically commits only after reserved preparation and checks persisted records", () => {
  const route = read("app/api/escolas/[id]/onboarding/core/finalize/route.ts");
  const sql = readFileSync(resolve(process.cwd(),"../../supabase/migrations/20261207024759_onboarding_finalize_guard_actor_and_matrix.sql"),"utf8");
  const begin = route.indexOf("p_action: 'begin'");
  const commit = route.indexOf("p_action:'commit'");
  assert.ok(begin >= 0 && commit > begin);
  assert.match(route, /started\.completed/);
  assert.match(route, /p_action: 'release'/);
  assert.match(route, /finally \{[\s\S]*?await releaseAttempt\(\)/);
  assert.match(sql, /AS RESTRICTIVE FOR ALL TO anon,authenticated/);
  assert.match(sql, /ONBOARDING_BUSY/);
  assert.match(sql, /ONBOARDING_CLASSES_MISSING/);
  assert.match(sql, /internal\.curricular_cohort_matrix_ids_v1/);
  assert.match(sql, /v_fin:=public\.klasse_onboarding_finance_v1[\s\S]*?UPDATE public\.escolas SET onboarding_finalizado=true[\s\S]*?INSERT INTO public\.audit_logs[\s\S]*?UPDATE public\.idempotency_keys SET result=jsonb_build_object\('status','completed'/);
});

test("Pedagogical calendar settings can read MED periods without inheriting admin privileges", () => {
  const page=read("app/escola/[id]/(portal)/admin/configuracoes/calendario/page.tsx");
  const route=read("app/api/escola/[id]/admin/periodos-letivos/route.ts");
  assert.match(page,/fetchPeriodosLetivos\(escolaParam, activeYear\.id\)/);
  assert.match(route,/if \(!userEscolaId\)[\s\S]+authorizePedagogicalOperation\(\s*supabase, userEscolaId, user\.id, "calendar\.read", \[\],/);
  assert.match(route,/if \(!calendar\.pedagogical \|\| !calendar\.allowed\)/);
  assert.match(route,/requestedEscolaId: userEscolaId,\s*operation: "READ"/);
  assert.match(route,/\.eq\('escola_id', userEscolaId\)\s*\.eq\('ano_letivo_id', anoLetivo\.id\)/);
  assert.match(route,/await verifyCanonicalPeriodsRead\(/);
  assert.doesNotMatch(route,/export async function (POST|PATCH|PUT|DELETE)/);
});
