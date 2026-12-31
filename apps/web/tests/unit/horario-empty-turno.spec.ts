import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { pedagogicalSchedulerAdapter } from "../../src/lib/horarios/pedagogical-scheduler-adapter";
const editor = readFileSync(new URL("../../src/components/institutional-access/DirectorTimetableEditor.tsx", import.meta.url), "utf8");
test("a class without slots is readable and offers its times in place", () => {
  assert.match(editor, /!snapshot\.slots\.length&&[^\n]*Este turno ainda não tem tempos\.[^\n]*setupTimes\(\)[^\n]*Definir tempos/);
  assert.match(editor, /shiftOpen&&homeTurno&&<ShiftSlotsQuickEditor/);
});
test("no synthetic timetable slots or edits before configuration", () => {
  const board = pedagogicalSchedulerAdapter([], []);
  assert.deepEqual([board.tempos, board.slotLookup, board.grid], [[], {}, {}]);
  assert.match(editor, /const canEdit=[^\n]*snapshot\.slots\.length>0&&snapshot\.subjects\.length>0&&!stale&&!unavailable/);
});
test("an invalid editor response is an error, not an empty success", () => {
  const contract = readFileSync(new URL("../../src/lib/horarios/timetable-editor-contract.ts", import.meta.url), "utf8");
  assert.match(contract, /!Array\.isArray\([^)]*slots\)/);
  assert.match(editor, /catch\(e\)\{setStale\(true\);setFailed\(true\)/);
});
