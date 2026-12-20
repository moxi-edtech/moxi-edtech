import test from "node:test";
import assert from "node:assert/strict";
import { catalogCourseIdSchema, onboardingCoursesSchema } from "../../src/lib/crm/onboarding-courses";

const base = { nome: "Técnico de Informática", preset_id: "tec_informatica", classes: [{ classe: "10ª Classe", disciplinas: ["Matemática", "Programação"] }] };
const custom = { nome: "Turismo", preset_id: null, classes: [{ classe: "11ª Classe", disciplinas: ["Geografia"] }] };

test("accepts multiple courses, catalogue slugs and custom disciplines, without workload", () => {
  assert.deepEqual(onboardingCoursesSchema.parse([base, custom]), [base, custom]);
  assert.deepEqual(onboardingCoursesSchema.parse([]), []);
  assert.equal(catalogCourseIdSchema.safeParse("https://example.com").success, false);
});

test("rejects duplicate courses, incomplete class lists and additional hour fields", () => {
  assert.equal(onboardingCoursesSchema.safeParse([base, { ...base, nome: "Outro nome" }]).success, false);
  assert.equal(onboardingCoursesSchema.safeParse([{ ...base, classes: [] }]).success, false);
  assert.equal(onboardingCoursesSchema.safeParse([{ ...custom, carga_horaria: 8 }]).success, false);
  assert.equal(onboardingCoursesSchema.safeParse([{ ...custom, classes: [...custom.classes, ...custom.classes] }]).success, false);
});
