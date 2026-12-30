import test from "node:test";
import assert from "node:assert/strict";
import { buildPublishedPdfGrid } from "../../src/lib/horarios/published-pdf-grid";

const slot = (id: string, dia_semana: number, inicio: string, fim: string) => ({ id, dia_semana, inicio, fim });
const subjects = new Map([["math", "MAT"], ["sport", "EDF"]]);

test("published and archived timetable PDFs keep original slot times after template revision", () => {
  const slots = [slot("old",1,"08:00:00","08:45:00"), slot("active",1,"08:10","08:55"), slot("unrelated",1,"07:30","08:15")];
  const original = buildPublishedPdfGrid(slots,[{slot_id:"old",disciplina_id:"math"}],subjects);
  const replacement = buildPublishedPdfGrid(slots,[{slot_id:"active",disciplina_id:"math"}],subjects);
  assert.deepEqual(original.tempos,["08:00 - 08:45"]);
  assert.deepEqual(replacement.tempos,["08:10 - 08:55"]);
  assert.equal(original.grid[0][0],"MAT");
});

test("different weekday times and Saturday stay visible in their real columns", () => {
  const slots = [slot("tue",2,"08:10","08:55"),slot("mon",1,"08:00","08:45"),slot("sat",6,"09:00","09:45")];
  const grid = buildPublishedPdfGrid(slots,slots.map(s => ({slot_id:s.id,disciplina_id:s.id==="sat"?"sport":"math"})),subjects);
  assert.equal(grid.dias[5],"Sábado");
  assert.deepEqual(grid.tempos,["08:00 - 08:45","08:10 - 08:55","09:00 - 09:45"]);
  assert.deepEqual([grid.grid[0][0],grid.grid[0][1],grid.grid[1][1],grid.grid[2][5]],["MAT","","MAT","EDF"]);
});

test("published PDF refuses incomplete slots rather than silently omitting lessons", () => {
  assert.throws(() => buildPublishedPdfGrid([],[{slot_id:"missing",disciplina_id:"math"}],subjects),/confirmar todos os tempos/);
});
