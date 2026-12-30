import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  anySignal, buildClientErrorReport, createUuid, sanitizeRoute, sanitizeText, shouldSendClientError, timeoutSignal,
} from "../../src/lib/browser-compat";

test("createUuid devolve UUID v4 mesmo sem crypto.randomUUID (Safari < 15.4)", () => {
  const original = globalThis.crypto;
  Object.defineProperty(globalThis, "crypto", { configurable: true, value: { getRandomValues: original.getRandomValues.bind(original) } });
  try {
    assert.match(createUuid(), /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  } finally { Object.defineProperty(globalThis, "crypto", { configurable: true, value: original }); }
});

test("sanitização remove tokens, emails, UUIDs e query strings", () => {
  const dirty = "falha aluno@escola.ao id 123e4567-e89b-42d3-a456-426614174000 https://app.klasse.ao/x?token=segredo123456789012345678901234";
  const clean = sanitizeText(dirty);
  assert.ok(!clean.includes("@") && !clean.includes("123e4567") && !clean.includes("segredo") && !clean.includes("?"));
});

test("rota sanitizada substitui identificadores e corta query", () => {
  assert.equal(sanitizeRoute("/escola/123e4567-e89b-42d3-a456-426614174000/turmas/42?x=1"), "/escola/:id/turmas/:id");
});

test("relatório de erro não transporta dados pessoais", () => {
  const report = buildClientErrorReport(new Error("boom a@b.ao"), { route: "/professor?token=x", userAgent: "Safari/15.6" });
  assert.equal(report.route, "/professor");
  assert.ok(!JSON.stringify(report).includes("a@b.ao"));
  assert.equal(report.userAgent, "Safari/15.6");
});

test("deduplicação: mesmo erro na janela só envia uma vez", () => {
  const report = buildClientErrorReport(new Error("dedupe-unico-802"), { route: "/x" });
  assert.equal(shouldSendClientError(report, 1_000), true);
  assert.equal(shouldSendClientError(report, 2_000), false);
});

test("guarda: clientes conhecidos não chamam crypto.randomUUID directamente", () => {
  for (const file of [
    "src/lib/offline/store.ts", "src/lib/horarios/timetable-draft-journal.ts",
    "src/components/identity-admin/TeachingAccessControls.tsx", "src/services/importacaoService.ts",
    "src/lib/idempotency.ts",
  ]) {
    const source = readFileSync(new URL(`../../${file}`, import.meta.url), "utf8");
    assert.ok(!source.includes("crypto.randomUUID"), file);
    assert.ok(source.includes("createUuid"), file);
  }
});

test("guarda: fallback CSS Safari 15 e baseline browserslist", () => {
  const css = readFileSync(new URL("../../src/app/globals.css", import.meta.url), "utf8");
  assert.ok(css.includes("@supports not (color: oklch(1 0 0))"));
  assert.ok(css.includes("--background: #ffffff"));
  assert.ok(css.indexOf("--sidebar-border: rgba(227,178,60,0.15)") < css.indexOf("--sidebar-border: color-mix("));
  const pkg = JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8"));
  assert.ok(pkg.browserslist.includes("safari >= 15"));
  assert.ok(pkg.browserslist.includes("chrome >= 90"));
  assert.ok(pkg.browserslist.includes("and_chr >= 90"));
  assert.ok(css.includes("@supports not (height: 100dvh)"));
  assert.ok(css.includes("@supports not selector(:has(*))"));
});

test("timeoutSignal/anySignal sem AbortSignal.timeout/any (Chrome 90)", async () => {
  const parent = new AbortController();
  const combined = timeoutSignal(60_000, parent.signal);
  assert.equal(combined.aborted, false);
  parent.abort(new Error("cancelado"));
  assert.equal(combined.aborted, true);
  const fast = timeoutSignal(1);
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(fast.aborted, true);
  assert.equal(anySignal([new AbortController().signal]).aborted, false);
});

test("guarda: clientes Android/Safari antigos sem APIs modernas directas", () => {
  for (const file of [
    "src/components/secretaria/virada-ano/PreparationInputs.tsx",
    "src/components/financeiro/ReverterPagamentoButton.tsx",
    "src/app/secretaria/documentos/_print/ReceiptPrintTrigger.tsx",
    "src/lib/horarios/timetable-draft-session.ts",
    "src/lib/horarios/fetch-all-rooms.ts",
    "src/lib/offline/queue.ts",
    "src/components/ai/AiChatWidget.tsx",
  ]) {
    const source = readFileSync(new URL(`../../${file}`, import.meta.url), "utf8");
    assert.ok(!source.includes("crypto.randomUUID"), file);
    assert.ok(!source.includes("AbortSignal.timeout"), file);
    assert.ok(!source.includes("AbortSignal.any"), file);
    assert.ok(!source.includes("throwIfAborted"), file);
  }
});
