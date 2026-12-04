import test from "node:test";
import assert from "node:assert/strict";
import { onboardingCoursesSchema } from "../../src/lib/crm/onboarding-courses";

const course = { nome: "Informática", preset_id: "tec_informatica" };
const base = { classe: "10ª Classe", disciplinas: ["Programação"] };
const m = { turma: "A", turno: "M", sala: "Sala 12" };
const t = { turma: "A", turno: "T", sala: "Sala 12" };
const payload = (turmas: unknown[]) => [{ ...course, classes: [{ ...base, turmas }] }];

test("the same room and group label can be reused on different shifts", () => {
  assert.deepEqual(onboardingCoursesSchema.parse(payload([m, t])), payload([m, t]));
});

test("duplicate group labels in the same class and shift are rejected", () => {
  assert.equal(onboardingCoursesSchema.safeParse(payload([m, { ...m, turma: " a ", sala: "Sala 15" }])).success, false);
});

test("a listed group requires its room and shift, but listing groups is optional", () => {
  assert.equal(onboardingCoursesSchema.safeParse(payload([{ ...m, sala: "" }])).success, false);
  assert.equal(onboardingCoursesSchema.safeParse(payload([{ ...m, turno: "" }])).success, false);
  assert.equal(onboardingCoursesSchema.safeParse([{ ...course, classes: [base] }]).success, true);
});
