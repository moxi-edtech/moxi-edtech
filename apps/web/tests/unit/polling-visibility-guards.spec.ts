import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

// Polling de rede não corre com o separador escondido (classe Zinga, 2026-12-20).
const guarded: Array<[string, string]> = [
  ["src/app/escola/[id]/(portal)/admin/comunicacao/whatsapp/page.tsx", "if (!document.hidden) loadMessages(selectedThread.id)"],
  ["src/app/escola/[id]/(portal)/operacoes/aulas/[aulaId]/page.tsx", "if (!document.hidden) void load()"],
  ["src/app/escola/[id]/(portal)/admin/configuracoes/comunicacao/page.tsx", "if (!document.hidden) loadQr()"],
  ["src/components/academico/AcademicClosingWorkspace.tsx", "if (!document.hidden) void poll()"],
  ["src/components/fiscal/FiscalPendingReprocessCard.tsx", "if (!document.hidden) void loadStatus()"],
  ["src/components/fiscal/FiscalSaftHistory.tsx", "if (!document.hidden) void loadHistory()"],
  ["src/components/secretaria/QuickDocHub.tsx", "if (!document.hidden) void loadJobs()"],
  ["src/components/secretaria/virada-ano/FreezeStep.tsx", "!document.hidden && activeJob?.status"],
  ["src/hooks/useOfflineSync.ts", "if (!document.hidden) runSync()"],
];

test("pollings de rede suspensos com separador escondido", () => {
  for (const [path, needle] of guarded) {
    const source = readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");
    assert.ok(source.includes(needle), `${path} sem guarda de visibilidade`);
  }
});
