import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { sortProfessorStudentRoster } from "../../src/lib/professor/sort-student-roster";

test("sorts names in Portuguese, preserves identities and leaves unnamed students last", () => {
  const input = [
    { matricula_id: "6", id: "student-z", nome: "Zeca" },
    { matricula_id: "4", id: "student-2", nome: "ana" },
    { matricula_id: "2", id: "student-1", nome: "Ana" },
    { matricula_id: "3", id: "student-a", nome: "Álvaro" },
    { matricula_id: "1", id: "student-unknown", nome: null },
    { matricula_id: "7", id: "student-e", nome: "Érica" },
    { matricula_id: "8", id: "student-blank", nome: "  " },
  ];
  const expected = ["3", "2", "4", "7", "6", "1", "8"];
  assert.deepEqual(sortProfessorStudentRoster(input).map(row => row.matricula_id), expected);
  assert.deepEqual(sortProfessorStudentRoster([...input].reverse()).map(row => row.matricula_id), expected);
  assert.equal(input[0].matricula_id, "6");
  assert.deepEqual(sortProfessorStudentRoster(input).find(row => row.matricula_id === "2"), input[2]);
  assert.deepEqual(sortProfessorStudentRoster([]), []);
});

test("shared class roster endpoint applies alphabetical ordering", () => {
  const source = readFileSync(new URL("../../src/app/api/professor/turmas/[id]/alunos/route.ts", import.meta.url), "utf8");
  assert.match(source, /items: sortProfessorStudentRoster\(items\)/);
});
