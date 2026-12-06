import assert from "node:assert/strict";
import { test } from "node:test";
import { readStudentRecord, studentRecordChanges, studentRecordPatch, studentRecordPatchSchema } from "../../src/lib/student-records/contract";

test("student metadata is optional, and only changed keys are sent", () => {
  const before = readStudentRecord({ unrelated: { keep: true }, student_record_v1: { documento_data_emissao: "2024-02-29", encarregado_profissao: "Docente" } });
  assert.deepEqual(studentRecordPatch(before, before), {});
  assert.deepEqual(studentRecordChanges({ ...before, encarregado_profissao: "", documento_local_emissao: " Benguela " }, before), {
    encarregado_profissao: null, documento_local_emissao: "Benguela",
  });
});
test("invalid dates, reversed validity and unrelated keys are rejected", () => {
  for (const value of ["2025-02-29", "2026-13-01", "2026-04-31", "01/01/2026", "1899-01-01"]) {
    assert.equal(studentRecordPatchSchema.safeParse({ documento_data_emissao: value }).success, false);
  }
  assert.equal(studentRecordPatchSchema.safeParse({ documento_data_emissao: "2026-02-01", documento_data_validade: "2026-01-01" }).success, false);
  assert.equal(studentRecordPatchSchema.safeParse({ documento_data_emissao: "2024-02-29", documento_data_validade: "2034-02-28" }).success, true);
  assert.equal(studentRecordPatchSchema.safeParse({ escola_id: "foreign" }).success, false);
  assert.equal(studentRecordPatchSchema.safeParse({ encarregado_profissao: "x".repeat(121) }).success, false);
});
test("legacy malformed metadata cannot crash the reader", () => {
  assert.deepEqual(readStudentRecord({ student_record_v1: [1, 2] }), readStudentRecord(null));
  assert.equal(readStudentRecord({ student_record_v1: { encarregado_profissao: 123 } }).encarregado_profissao, "");
});
