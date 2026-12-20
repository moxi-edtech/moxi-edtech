import test from "node:test";
import assert from "node:assert/strict";
import { readMissingCourse } from "../../src/lib/crm/missing-course";

test("accepts a new course with exactly the class names and subjects requested", () => {
  assert.deepEqual(readMissingCourse({
    nome: "  Turismo  ",
    classes: [{ classe: "10.ª Classe", disciplinas: ["  Geografia ", "Técnicas de Turismo"] }],
  }), { nome: "Turismo", classes: [{ classe: "10.ª Classe", disciplinas: ["Geografia", "Técnicas de Turismo"] }] });
});

test("course intake remains optional and ignores invalid or extra data", () => {
  assert.equal(readMissingCourse(undefined), null);
  assert.equal(readMissingCourse({ nome: "Turismo", classes: [] }), null);
  assert.equal(readMissingCourse({ nome: "Turismo", classes: [{ classe: "10.ª Classe", disciplinas: [" "], carga_horaria: 3 }] }), null);
});
