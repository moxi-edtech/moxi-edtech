import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { shouldPollReopenRequests, reopenPollDelayMs } from "../../src/lib/professor/reopen-polling";

test("reabertura: sem polling quando pode editar e não há pedido pendente", () => {
  assert.equal(shouldPollReopenRequests({ canEdit: true, currentStatus: null }), false);
  assert.equal(shouldPollReopenRequests({ canEdit: true, currentStatus: "APROVADO" }), false);
  assert.equal(shouldPollReopenRequests({ canEdit: false, currentStatus: null }), true);
  assert.equal(shouldPollReopenRequests({ canEdit: true, currentStatus: "PENDENTE" }), true);
});

test("reabertura: backoff 30s para 300s", () => {
  assert.equal(reopenPollDelayMs(0), 30_000);
  assert.equal(reopenPollDelayMs(1), 60_000);
  assert.equal(reopenPollDelayMs(10), 300_000);
});

test("guarda: polling de aulas suspenso com drawer aberto; notas sem consultas decorativas", () => {
  const page = readFileSync(new URL("../../src/app/professor/page.tsx", import.meta.url), "utf8");
  assert.match(page, /drawerOpen/);
  const notas = readFileSync(new URL("../../src/app/api/professor/notas/route.ts", import.meta.url), "utf8");
  assert.ok(!notas.includes("turmaRow") && !notas.includes("disciplinaRow"));
  const workspace = readFileSync(new URL("../../src/components/professor/ProfessorGradesWorkspace.tsx", import.meta.url), "utf8");
  assert.ok(!workspace.includes("setInterval(() => void loadReopenRequests"));
});
