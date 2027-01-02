import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";

import { findIssuedOperationalReceipt, findIssuedOperationalReceiptByPayment } from "../../src/lib/financeiro/recover-receipt-after-payment";
import { candidateReceiptBatchIds } from "../../src/lib/financeiro/receipt-batch-lookup";

const source = (path: string) =>
  readFileSync(new URL("../../src/" + path, import.meta.url), "utf8");

test("delayed operational receipt resolves by GET only, without additional payment", async () => {
  const calls: string[] = [];
  let attempts = 0;
  const fetcher: typeof fetch = async (url, options) => {
    calls.push(options?.method ?? "GET");
    assert.match(String(url), /\/api\/secretaria\/recibos\/consultar\?mensalidade_id=/);
    attempts += 1;
    return new Response(JSON.stringify(attempts < 3
      ? { ok: true, status: "pending" }
      : { ok: true, status: "ready", print_url: "/secretaria/documentos/issued-uuid/recibo/print" }), {
      status: attempts < 3 ? 202 : 200,
      headers: { "content-type": "application/json" },
    });
  };
  const url = await findIssuedOperationalReceipt("monthly-uuid", {
    fetcher, pause: async () => undefined, attempts: 5,
  });
  assert.equal(url, "/secretaria/documentos/issued-uuid/recibo/print");
  assert.deepEqual(calls, ["GET", "GET", "GET"]);
});

test("pending outbox never triggers an automatic second payment or receipt emission", async () => {
  const methods: string[] = [];
  const fetcher: typeof fetch = async (_url, init) => {
    methods.push(init?.method ?? "GET");
    return new Response(JSON.stringify({ ok: true, status: "pending" }), {
      status: 202, headers: { "content-type": "application/json" },
    });
  };
  const url = await findIssuedOperationalReceipt("monthly-uuid", {
    fetcher, pause: async () => undefined, attempts: 2,
  });
  assert.equal(url, null);
  assert.deepEqual(methods, ["GET", "GET"]);
});

test("untrusted print destinations cannot replace authenticated document routes", async () => {
  const fetcher: typeof fetch = async () => new Response(JSON.stringify({
    ok: true, status: "ready", print_url: "https://other-domain.example/receipt",
  }));
  const url = await findIssuedOperationalReceipt("monthly-uuid", {
    fetcher, pause: async () => undefined, attempts: 1,
  });
  assert.equal(url, null);
});

test("receipt lookup validates user, staff role, school, monthly and issued document", () => {
  const route = source("app/api/secretaria/recibos/consultar/route.ts");
  assert.match(route, /supabaseServerTyped/);
  assert.match(route, /auth\.getUser\(\)/);
  assert.match(route, /requireRoleInSchool/);
  assert.match(route, /resolveEscolaIdForUser/);
  assert.match(route, /\.eq\("escola_id", escolaId\)/);
  assert.match(route, /\.eq\("aluno_id", alunoId\)/);
  assert.match(route, /\.eq\("tipo", "recibo"\)/);
  assert.match(route, /\.is\("revoked_at", null\)/);
  assert.match(route, /status: "pending"/);
  assert.doesNotMatch(route, /\.insert\(|\.update\(|\.upsert\(|\.delete\(|\.rpc\(/);
  assert.doesNotMatch(route, /fiscal_emitir_/);
});

test("consolidated receipt recovery only accepts explicitly suppressed batch members", () => {
  const batches = candidateReceiptBatchIds([
    { meta: { emitir_recibo: false, batch_idempotency_key: "admission-batch-123" } },
    { meta: { emitir_recibo: false, batch_idempotency_key: "admission-batch-123" } },
    { meta: { emitir_recibo: true, batch_idempotency_key: "other-batch-456" } },
    { meta: { emitir_recibo: false, batch_idempotency_key: "admission-batch-789" } },
    { meta: { emitir_recibo: "false", batch_idempotency_key: "wrong-type-456" } },
    { meta: { emitir_recibo: false, batch_idempotency_key: "short" } },
    { meta: null },
  ]);
  assert.deepEqual(batches, ["admission-batch-123", "admission-batch-789"]);
  assert.deepEqual(candidateReceiptBatchIds([{ meta: { emitir_recibo: true, batch_idempotency_key: "batch-123456" } }]), []);
  assert.deepEqual(candidateReceiptBatchIds([{ meta: { emitir_recibo: false } }]), []);
});

test("service or admission receipt lookup retrieves a settled payment using GET only", async () => {
  const calls: string[] = [];
  const fetcher: typeof fetch = async (url, options) => {
    calls.push(options?.method ?? "GET");
    assert.equal(String(url), "/api/secretaria/recibos/consultar?pagamento_id=paid-id");
    return new Response(JSON.stringify({
      ok: true, status: "ready", print_url: "/secretaria/documentos/consolidated-doc/recibo/print",
    }), { status: 200 });
  };
  const url = await findIssuedOperationalReceiptByPayment("paid-id", { fetcher, attempts: 1 });
  assert.equal(url, "/secretaria/documentos/consolidated-doc/recibo/print");
  assert.deepEqual(calls, ["GET"]);
});

test("receipt recovery finds a consolidated service-terminated batch without exposing other tenants", () => {
  const route = source("app/api/secretaria/recibos/consultar/route.ts");
  const admission = source("components/secretaria/AdmissaoWizardClient.tsx");
  const recovery = source("components/secretaria/AdmissionReceiptRecovery.tsx");
  assert.match(route, /loadIssuedMonthlyReceipts\(db,/);
  assert.match(route, /loadIssuedBatchPaymentReceipt\(db,/);
  assert.match(route, /alunoId: payment\.aluno_id, pagamentoId: payment\.id/);
  const resolver = source("lib/financeiro/issued-monthly-receipts.ts");
  assert.match(resolver, /batch_idempotency_key/);
  assert.match(resolver, /batch_fingerprint/);
  assert.match(resolver, /batch_index/);
  assert.match(resolver, /\.eq\("escola_id", escolaId\)\.eq\("aluno_id", alunoId\)/);
  assert.match(resolver, /\.eq\("status", "settled"\)/);
  assert.match(resolver, /\.is\("revoked_at", null\)/);
  assert.doesNotMatch(route, /\.insert\(|\.update\(|\.upsert\(|\.delete\(|\.rpc\(/);
  assert.match(admission, /<AdmissionReceiptRecovery pagamentoId=\{result\.pagamento_id\} escolaId=\{escolaId\} \/>/);
  assert.match(recovery, /findIssuedOperationalReceiptByPayment\(pagamentoId/);
  assert.match(route, /escola_id/);
  assert.match(recovery, /Imprimir recibo/);
  assert.doesNotMatch(recovery, /fetch\(.+method: "POST"/);
});

test("admission preserves its success receipt actions until explicit continue", () => {
  const wizard = source("components/secretaria/AdmissaoWizardClient.tsx");
  const before = wizard.slice(wizard.indexOf("const handleFinalizarMatricula ="), wizard.indexOf("const handleSaveForLater ="));
  assert.match(before, /setResult\(\{[\s\S]*?convertResp\.data/);
  assert.doesNotMatch(before, /onCompleted\?\.\(convertResp\.data\.aluno_id\)/);
  assert.match(wizard, /if \(onCompleted\) onCompleted\(result\.aluno_id\)/);
  assert.match(wizard, /onActionChange\?\.\("desk"\)/);
  assert.match(wizard, /AdmissionReceiptRecovery/);
});

test("intermediate batch payment never returns an unrelated receipt for the same mensalidade", () => {
  const route = source("app/api/secretaria/recibos/consultar/route.ts");
  const start = route.indexOf("if (parsed.data.pagamento_id) {");
  const suppressed = route.indexOf("if (payment.meta?.batch_idempotency_key || payment.meta?.emitir_recibo === false)", start);
  const direct = route.indexOf("const document = await findIssuedDocument(db, escolaId, payment.aluno_id, { paymentId: payment.id })", start);
  assert.ok(start >= 0 && suppressed > start && direct > suppressed);
  assert.match(route.slice(suppressed, direct), /loadIssuedBatchPaymentReceipt\(db,/);
  assert.match(route.slice(suppressed, direct), /pagamentoId: payment\.id/);
  assert.match(route.slice(suppressed, direct), /: pendingReceipt\(\)/);
});

test("rapid checkout hands the receipt to an independent payment-scoped page BEFORE parent callbacks", () => {
  const code = source("components/secretaria/ModalPagamentoRapido.tsx");
  const submit = code.slice(code.indexOf("const submit = useCallback(async () =>"));
  assert.ok(submit.indexOf("reserveReceiptWindow()") >= 0);
  assert.ok(submit.indexOf("reserveReceiptWindow()") < submit.indexOf('await fetch("/api/secretaria/pagamentos/processar"'));
  assert.match(submit, /pendingCheckout\.current\.key/);
  assert.match(submit, /terminalPaymentId = typeof json\.data\?\.id/);
  assert.match(submit, /"\/secretaria\/recibos\/acompanhar\?pagamento_id="/);
  assert.match(submit, /onReceiptStatus\(\{ url: immediateUrl, pagamentoId: terminalPaymentId, pending: !immediateUrl \}\)/);
  assert.ok(submit.indexOf("onConcluido(partes);") > submit.indexOf("showIssuedReceipt(\n          receiptWindow,"));
  assert.ok(submit.indexOf("onConcluido(partes);") < submit.indexOf("if (onSuccess) onSuccess();"));
  assert.doesNotMatch(submit, /findIssuedOperationalReceipt\(lastMonthlyId/);
  assert.doesNotMatch(submit, /await findIssuedOperationalReceipt/);
  assert.match(code, /Pagamento confirmado — recibo em preparação/);
  assert.match(code, /Consultar recibo/);
  assert.match(code, /Pagamento confirmado\. Consulte o recibo no histórico financeiro do aluno\./);
  assert.doesNotMatch(code, /setTimeout\(\(\) => window\.print\(\)/);
});

test("receipt handoff page survives closing the modal and polls only the persisted payment", () => {
  const page = source("app/secretaria/recibos/acompanhar/page.tsx");
  const recovery = source("components/secretaria/AdmissionReceiptRecovery.tsx");
  assert.match(page, /searchParams: Promise<\{ pagamento_id\?: string; escola_id\?: string \}>/);
  assert.match(page, /UUID\.test\(pagamentoId\)/);
  assert.match(page, /<AdmissionReceiptRecovery pagamentoId=\{pagamentoId\} escolaId=\{validEscolaId\} \/>/);
  assert.match(recovery, /findIssuedOperationalReceiptByPayment\(pagamentoId/);
  assert.match(recovery, /Imprimir recibo/);
  assert.doesNotMatch(page + recovery, /\/api\/secretaria\/pagamentos\/processar/);
});

test("batch settlement is never converted to HTTP failure by a thrown receipt RPC", () => {
  const route = source("app/api/secretaria/pagamentos/processar/route.ts");
  const commit = route.indexOf("const batch = asRecord(batchData);");
  const deferred = route.indexOf("let recibo: BatchReceiptResult;", commit);
  const result = route.indexOf("return NextResponse.json({\n    ok: true,", deferred);
  assert.ok(commit >= 0 && deferred > commit && result > deferred);
  assert.match(route.slice(deferred, result), /try \{\s*recibo = await emitBatchReceipt\(/);
  assert.match(route.slice(deferred, result), /catch \(receiptError\)/);
  assert.match(route.slice(deferred, result), /recibo = \{ ok: false, error: "Pagamento confirmado; recibo em processamento\." \}/);
  assert.match(route.slice(result), /data: ultimoPagamento/);
});

test("single-item checkout retains canonical data.id for reversal and follow-up", () => {
  const code = source("components/secretaria/ModalPagamentoRapido.tsx");
  const submit = code.slice(code.indexOf("const submit = useCallback(async () =>"));
  assert.match(submit, /terminalPaymentId = typeof json\.data\?\.id === "string"/);
  assert.match(submit, /partes\.length === 1 \? terminalPaymentId : null/);
  assert.doesNotMatch(submit, /pagamento_id:.*json\.recibo\?\.doc_id/);
  assert.match(submit, /pendingCheckout\.current = null;/);
  assert.match(submit, /paymentCommitted = true;/);
});

test("issued receipt preview requires an explicit, authorized and retry-safe print request", () => {
  const printPage = source("app/secretaria/documentos/_print/ReciboPrintDocument.tsx");
  const trigger = source("app/secretaria/documentos/_print/ReceiptPrintTrigger.tsx");
  const rapidCheckout = source("components/secretaria/ModalPagamentoRapido.tsx");
  assert.match(printPage, /<ReceiptPrintTrigger docId=/);
  assert.doesNotMatch(printPage, /incrementPrintCount/);
  assert.match(trigger, /Imprimir recibo/);
  assert.match(trigger, /onClick=\{\(\) => void requestPrint\(\)\}/);
  assert.match(trigger, /if \(locked.current\) return/);
  assert.match(trigger, /pending.current \?\?= createUuid\(\)/);
  assert.match(trigger, /if \(!response.ok[\s\S]*?window\.print\(\)/);
  assert.doesNotMatch(trigger, /useEffect/);
  assert.match(trigger, /print:hidden/);
  assert.match(trigger, /Promise\.race\(/);
  assert.match(trigger, /document.fonts\?\.ready/);
  assert.match(rapidCheckout, /Imprimir recibo/);
  assert.match(rapidCheckout, /href=\{receiptHandoff\.url\}/);
});

test("current-year enrollment status uses active school year, not historical dossier selection", () => {
  const route = source("app/api/secretaria/alunos/[id]/matricula-corrente/route.ts");
  assert.match(route, /context\(studentId, parsed\.data\.escola_id\)/);
  assert.match(route, /resolveEscolaIdForUser\(db, user\.id, requestedEscolaId\)/);
  assert.match(route, /resolveAnoLetivoScope\(db, escolaId\)/);
  assert.match(route, /\.eq\("ano_letivo", activeYear\.ano\)/);
  assert.match(route, /current\.session_id !== activeYear\.id/);
  assert.match(route, /current\.ativo !== \(canonicalEnrollmentStatus\(current\.status\) === "ativa"\)/);
  assert.match(route, /enrollments\.length > 1/);
  assert.match(route, /requireRoleInSchool/);
  assert.match(route, /\.eq\("escola_id", escolaId\)\.eq\("aluno_id", studentId\)/);
});

test("confirm current enrollment only resumes settled, issued, linked and academically eligible existing reservation", () => {
  const route = source("app/api/secretaria/alunos/[id]/matricula-corrente/route.ts");
  assert.match(route, /confirmationSchema/);
  assert.match(route, /origem_transicao_matricula_id/);
  assert.match(route, /status", "settled"/);
  assert.match(route, /servico_codigo", "SERV_REMATRICULA"/);
  assert.match(route, /await resolveRematriculaDebtGate\(db, escolaId, originMonthly/);
  assert.match(route, /recibo_doc_id/);
  assert.match(route, /receiptPaymentId = snapshot\.pagamento_id/);
  assert.match(route, /receiptIntentId = snapshot\.pagamento_intent_id/);
  assert.match(route, /"ENROLLMENT_RECEIPT_MISMATCH"/);
  assert.match(route, /rpc\("finalizar_rematricula_balcao"/);
  assert.match(route, /"ENROLLMENT_STALE"/);
  assert.match(route, /"ENROLLMENT_RECONCILIATION_REQUIRED"/);
  assert.doesNotMatch(route, /rpc\("confirmar_matricula"/);
  assert.doesNotMatch(route, /\.from\("pagamentos"\)[\s\S]{0,200}\.insert\(/);
  assert.doesNotMatch(route, /fiscal_emitir_/);
});

test("full profile and Command Center share the same class correction and current-year confirmation component", () => {
  const profile = source("components/aluno/AlunoPerfilPage.tsx");
  const commandCenter = source("components/secretaria/command-center/CommandCenterStudentDossier.tsx");
  const panel = source("components/aluno/CurrentYearEnrollmentPanel.tsx");
  // "Perfil" is the default DossierTabs view; the action MUST be visible
  // there, not hidden only behind the "Matrícula" tab.
  assert.match(profile, /slotPerfil=\{\([\s\S]*?<CurrentYearEnrollmentPanel alunoId=\{alunoId\}/);
  assert.match(commandCenter, /slotPerfil=\{\([\s\S]*?<CurrentYearEnrollmentPanel[\s\S]*?alunoId=\{alunoId\}/);
  assert.match(profile, /slotMatricula=\{privateProjection\?[\s\S]*?<AcademicClassOrganization schoolId=\{resolvedEscolaId\} studentId=\{alunoId\}\/>[\s\S]*?:pedagogical\?null:<CurrentYearEnrollmentPanel alunoId=\{alunoId\}/);
  assert.match(panel, /ClassOrganizationHistory schoolId=\{escolaId\} studentId=\{alunoId\}/);
  const action = source("components/aluno/RetificarMatriculaAction.tsx");
  assert.match(panel, /RetificarMatriculaAction/);
  assert.match(panel, /matricula-corrente\?escolaId=/);
  assert.match(panel, /escola_id: escolaId/);
  const correctionForm = source("components/secretaria/TransferForm.tsx");
  assert.match(correctionForm, /useState\(canRectifyClass && defaultRectifyClass\)/);
  assert.match(action, /Corrigir classe/);
  assert.match(action, /defaultRectifyClass=\{canRectifyClass\}/);
  // The correct year ID comes from the authenticated server scope and
  // must reach the modal without an optional secondary session lookup.
  assert.match(panel, /anoLetivoId=\{state\.matricula\.anoLetivoId\}/);
  assert.match(action, /anoLetivoId=\{anoLetivoId \?\? sessionId\}/);
  const tabs = source("components/aluno/DossierTabs.tsx");
  assert.match(tabs, /: "perfil"/);
  assert.match(panel, /canRectifyClass/);
  assert.match(panel, /canConfirm/);
  assert.match(panel, /confirmar: true/);
  assert.match(panel, /matricula-corrente/);
  assert.match(panel, /Iniciar matrícula no Balcão/);
  assert.match(panel, /Abrir rematrícula no Balcão/);
  assert.match(panel, /state\.estado === "sem_matricula" \? "enrollment" : "reenrollment"/);
});

test("class correction stays an audited transactional move, never deletes linked historical data", () => {
  const api = source("app/api/secretaria/matriculas/[matriculaId]/rectify-class/route.ts");
  const migration = readFileSync(
    new URL("../../../../supabase/migrations/20261019104203_retificacao_classe_matricula_20261018.sql", import.meta.url), "utf8",
  );
  assert.match(api, /requireRoleInSchool/);
  assert.match(api, /assertAcademicYearEntity/);
  assert.match(api, /retificar_classe_matricula/);
  assert.match(migration, /FOR UPDATE/);
  assert.match(migration, /v_historico_apos IS DISTINCT FROM v_historico/);
  assert.match(migration, /MATRICULA_CLASSE_RETIFICADA/);
  assert.doesNotMatch(migration, /DELETE FROM public\.(?:notas|pagamentos|mensalidades|documentos_emitidos)/i);
});

test("non-settled payment never masquerades as a deferred operational receipt", () => {
  const route = source("app/api/secretaria/recibos/consultar/route.ts");
  const start = route.indexOf('if (payment.status !== "settled") {');
  const end = route.indexOf("const consolidated = await loadIssuedBatchPaymentReceipt(db,", start);
  assert.ok(start >= 0 && end > start);
  const guard = route.slice(start, end);
  assert.match(guard, /status: "not_settled"/);
  assert.match(guard, /status: 409/);
  assert.doesNotMatch(guard, /return pendingReceipt\(\)/);
  assert.doesNotMatch(guard, /loadIssuedMonthlyReceipts\(db,/);
});
