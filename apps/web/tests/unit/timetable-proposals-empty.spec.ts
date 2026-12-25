import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

// Estado vazio da preparação em lote: 0 turmas elegíveis não pode parecer
// falha nem esconder os rascunhos preservados; o editor continua abaixo
// (PendingTimetableResolution monta HorarioEditor depois das propostas).
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const proposals = read("../../src/components/escola/horarios/SchoolTimetableProposals.tsx");
const pending = read("../../src/components/escola/horarios/PendingTimetableResolution.tsx");

test("0 elegíveis nomeia rascunhos preservados e o editor abaixo", () => {
  assert.match(proposals, /plan\.classes\.length===0/);
  assert.match(proposals, /Nenhuma turma elegível para proposta em lote/);
  assert.match(proposals, /plan\.protectedCount>0/);
  assert.match(proposals, /rascunho existente foram preservadas sem alterações/);
  assert.match(proposals, /Continue no editor de horários abaixo/);
  // A grelha de propostas só aparece com turmas elegíveis.
  assert.match(proposals, /plan\.classes\.length>0&&<div/);
});

test("editor monta abaixo das propostas e rascunhos não são tocados", () => {
  assert.ok(pending.indexOf("<SchoolTimetableProposals") < pending.indexOf("<HorarioEditor"));
  assert.doesNotMatch(proposals, /method:\s*"(POST|PUT|PATCH|DELETE)"/);
});
