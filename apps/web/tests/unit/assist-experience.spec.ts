import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import {
  assistCountLabel,
  assistErrorMessage,
  assistMoneyLabel,
  assistQueueLabel,
  assistQueueOrder,
  assistQueueProgress,
  assistRemainingLabel,
} from "../../src/lib/assist-experience";

const read = (path: string) =>
  readFileSync(new URL("../../src/" + path, import.meta.url), "utf8");

test("queue presentation starts at the chosen finding and keeps contract order", () => {
  assert.deepEqual(assistQueueOrder(["A", "B", "C", "B"], "B"), ["B", "C", "A"]);
  assert.deepEqual(assistQueueOrder(["A", "B"]), ["A", "B"]);
  assert.deepEqual(assistQueueOrder(["A", "B"], "missing"), ["A", "B"]);
  assert.equal(assistQueueLabel({ position: 3, total: 7, resolved: 2 }), "3 de 7");
  assert.equal(assistQueueLabel({ position: 99, total: 7, resolved: 0 }), "7 de 7");
  assert.equal(assistQueueProgress({ position: 3, total: 7, resolved: 2 }), 29);
  assert.equal(assistRemainingLabel(0), "Não resta nenhuma pendência desta lista.");
  assert.equal(assistRemainingLabel(1), "Ainda falta resolver 1 pendência desta lista.");
  assert.match(assistRemainingLabel(4), /4 pendências/);
});

test("operational copy uses classes and courses, with factual money labels", () => {
  assert.equal(assistCountLabel(1, "classe", "classes"), "1 classe");
  assert.equal(assistCountLabel(11, "classe", "classes"), "11 classes");
  assert.match(assistMoneyLabel(15000), /^15\s000 Kz$/);
  assert.equal(assistMoneyLabel(0), "0 Kz");
  assert.equal(assistMoneyLabel(null), "Não definido");
});

test("technical errors never reach the school; domain messages are kept", () => {
  const fallback = "Não foi possível guardar. Tente novamente.";
  assert.equal(assistErrorMessage(new Error("Indique a propina mensal."), fallback), "Indique a propina mensal.");
  assert.equal(assistErrorMessage(new Error("RPC FINANCE_PRICING_MISSING failed: null"), fallback), fallback);
  assert.equal(assistErrorMessage(new Error("x".repeat(300)), fallback), fallback);
  assert.equal(assistErrorMessage(null, fallback), fallback);
});

test("experience components keep accessibility and language guarantees", () => {
  const components = read("components/assist/AssistExperience.tsx");
  assert.match(components, /Ver detalhes/);
  assert.match(components, /aria-live="polite"/);
  assert.match(components, /role="progressbar"/);
  assert.match(components, /event\.key !== "Escape"/);
  assert.match(components, /triggerRef\.current\?\.focus/);
  assert.match(components, /min-h-11/);
  assert.match(components, /motion-reduce:transition-none/);
  assert.doesNotMatch(components, /ofertas/i);

  const host = read("components/escola/settings/OperationalResolutionHost.tsx");
  assert.match(host, /AssistQueueHeader/);
  assert.match(host, /AssistConfirmation/);
  assert.match(host, /Alt|altKey/);
  assert.doesNotMatch(host, /ofertas/i);

  const prices = read("components/financeiro/PendingPriceResolution.tsx");
  assert.match(prices, /AssistImpactPreview/);
  assert.match(prices, /AssistEvidence/);
  assert.match(prices, /AssistPopover/);
  assert.doesNotMatch(prices, /ofertas/i);

  const inline = read("components/financeiro/InlineServicePriceResolution.tsx");
  assert.match(inline, /classes sem taxa própria/);
  assert.match(inline, /aria-invalid/);
  assert.doesNotMatch(inline, /ofertas/i);
});
