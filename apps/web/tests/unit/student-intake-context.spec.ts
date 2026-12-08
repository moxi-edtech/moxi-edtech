import assert from "node:assert/strict";
import { test } from "node:test";
import { intakeContextChanges, intakeContextFromSource, intakeContextSchema, readIntakeContext, studentIntakeProjectionSchema } from "../../src/lib/student-records/intake-context";
import { intakeStudentRecord, registrationRows, reviewIntakeRows, suggestIntakeMapping } from "../../src/lib/crm/student-intake";

test("declared academic context accepts only the allowed source fields", () => {
  const r = intakeContextFromSource({ escola_proveniencia: " Escola A ", dependencias_declaradas: "Def. 1 disciplina" });
  assert.equal(r.success, true);
  if (r.success) assert.deepEqual(r.data, { escola_proveniencia: "Escola A", dependencias_declaradas: "Def. 1 disciplina" });
  assert.equal(intakeContextSchema.safeParse({ status: "ativo" }).success, false);
  assert.equal(intakeContextSchema.safeParse({ disciplina_opcional: "x".repeat(161) }).success, false);
  const before = readIntakeContext({ situacao_classe: "Repete" });
  assert.deepEqual(intakeContextChanges({ ...before, situacao_classe: "" }, before), { situacao_classe: null });
});
test("CRM maps civil metadata and keeps source declarations separate", () => {
  const headers = ["Nome do aluno","Nº Aluno","Nascimento","Género","Turma","Naturalidade","Data de emissão do BI","Validade do BI","Profissão do encarregado","Deficiências","Nesta classe"];
  const mapping = suggestIntakeMapping(headers);
  assert.equal(mapping.documento_data_emissao, 6);
  assert.equal(mapping.dependencias_declaradas, 9);
  const cells = ["Aluno Sintético","0001","15/04/2010","F","ESG-7-M-A","Benguela","01/02/2024","01/02/2034","Docente","Def. 1 disciplina","Repete"];
  const rows = reviewIntakeRows([{ line: 6, cells }], mapping, "alunos");
  assert.deepEqual(rows[0].issues, []);
  const [record] = registrationRows(rows);
  assert.equal(record.raw_data.student_record_v1.documento_data_emissao, "2024-02-01");
  assert.equal(record.raw_data.intake_context_v1.dependencias_declaradas, "Def. 1 disciplina");
  assert.equal(record.raw_data.intake_context_v1.situacao_classe, "Repete");
  assert.equal(record.raw_data.naturalidade, "Benguela");
  assert.equal(intakeStudentRecord({ documento_data_emissao: "31/02/2024" }).success, false);
});

test("protected projection never serializes raw extensions and fails closed on invalid metadata", () => {
  const valid = { ano_letivo: 2026, student_record: { documento_data_emissao: "2024-02-01" }, declaration: { situacao_classe: "Repete" } };
  assert.deepEqual(studentIntakeProjectionSchema.parse({ ...valid, campos_extras: { secret: true }, raw_data: { secret: true } }), valid);
  assert.equal(studentIntakeProjectionSchema.safeParse(null).success, false);
  assert.equal(studentIntakeProjectionSchema.safeParse({ ...valid, student_record: { extra_secret: "x" } }).success, false);
  assert.equal(studentIntakeProjectionSchema.safeParse({ ...valid, student_record: { documento_data_emissao: "2025-02-29" } }).success, false);
  assert.equal(studentIntakeProjectionSchema.safeParse({ ...valid, declaration: { status: "ativo" } }).success, false);
  assert.deepEqual(studentIntakeProjectionSchema.parse({ ...valid, source: "conflito", conflict: true }).declaration, {});
  assert.deepEqual(studentIntakeProjectionSchema.parse({ ano_letivo: null, student_record: {}, declaration: {} }), { ano_letivo: null, student_record: {}, declaration: {} });
});
