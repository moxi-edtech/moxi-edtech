import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { timetablePublicationState, timetableStateLabels } from "../../src/lib/horarios/timetable-publication-state";

test("os três estados dependem da versão existente, não de uma atribuição docente", () => {
  assert.equal(timetablePublicationState([]), "sem_horario");
  assert.equal(timetablePublicationState([{ id:"draft-a", status:"draft" }]), "rascunho");
  assert.equal(timetablePublicationState([
    { id:"draft-a", status:"draft" },
    { id:"pub-b", status:"publicada" },
  ]), "publicado");
  assert.match(timetableStateLabels.rascunho, /não publicado/);
});

test("a publicação aceita professor nulo e não infere atribuição no editor", () => {
  const route = readFileSync(resolve(process.cwd(), "src/app/api/escolas/[id]/horarios/quadro/route.ts"), "utf8");
  const page = readFileSync(resolve(process.cwd(), "src/components/institutional-access/DirectorTimetableEditor.tsx"), "utf8");
  const modal = readFileSync(resolve(process.cwd(), "src/components/secretaria/TurmaHorarioModal.tsx"), "utf8");
  assert.match(route, /professor_id: z\.string\(\)\.uuid\(\)\.nullable\(\)\.optional\(\)/);
  assert.match(readFileSync(resolve(process.cwd(), "src/lib/horarios/pedagogical-scheduler-adapter.ts"), "utf8"), /professor_id:subject\.professor_id/);
  // N3: o resumo usa a linha única de publicação (estado + data quando existe)
  assert.match(page, /version=\{timetablePublicationLine\(\{status:snapshot\.official_id\?"publicado"/);
  assert.match(modal, /<TimetableWorkspace/);
  assert.doesNotMatch(readFileSync(resolve(process.cwd(), "src/components/escola/horarios/SchedulerBoard.tsx"), "utf8"), /Professor não indicado/);
});
