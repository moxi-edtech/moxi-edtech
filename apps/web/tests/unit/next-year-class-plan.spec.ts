import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { canPrepareSchoolClasses, classPlanWrite, mapClassPlanShift } from "../../src/lib/academic-year/class-plan";
import { preserveAcademicContextHref } from "../../src/lib/academic-year/navigation";
import { sidebarConfig } from "../../src/lib/sidebarNav";

const row = { classe_id: "12345678-1234-1234-1234-123456789012", nome: "10.ª A", turno: "Manhã", sala: "12", vagas: 38 };

test("only school and finance administrators have class planning in K12", () => {
  for (const r of ["admin_escola", "admin", "staff_admin", "admin_financeiro"]) assert.equal(canPrepareSchoolClasses(r, "k12"), true);
  for (const r of ["secretaria", "admin_secretaria", "financeiro", "professor", "aluno"]) assert.equal(canPrepareSchoolClasses(r, "k12"), false);
  assert.equal(canPrepareSchoolClasses("admin", "formacao"), false);
  assert.equal(canPrepareSchoolClasses("admin", null), false);
});

test("the two admin portal menus use one shared workspace; no Secretariat menu", () => {
  for (const role of ["admin","operacoes"] as const) {
    const item = sidebarConfig[role]?.flatMap((item) => item.children ?? []).find((item) => item.label === "Preparar turmas");
    assert.equal(item?.href, `/escola/[escolaId]/${role}/turmas/preparar`);
    assert.equal(item?.requiresClassPlanning, true);
    assert.equal(preserveAcademicContextHref(item.href, "ano_letivo_id=old"), item.href);
  }
  assert.ok(!sidebarConfig.secretaria?.flatMap((item) => item.children ?? []).some((item) => item.label === "Preparar turmas"));
  const shared = readFileSync(new URL("../../src/app/escola/[id]/(portal)/operacoes/turmas/preparar/page.tsx", import.meta.url), "utf8");
  assert.match(shared, /admin\/turmas\/preparar\/page/);
});

test("a class draft allows missing room but not invalid capacity, repeated sections or extra data", () => {
  const form = { rev: 0, ano: 2027, turmas: [{ ...row, sala: "" }, { ...row, turno: "Noite" }] };
  assert.equal(classPlanWrite.safeParse(form).success, true);
  for (const invalid of [{ ...row, vagas: 0 }, { ...row, aluno_id: "anything" }, { ...row, turno: "X" }, { ...row, nome: " 10.ª a " }]) {
    assert.equal(classPlanWrite.safeParse({ ...form, turmas: [row, invalid] }).success, false);
  }
  assert.equal(mapClassPlanShift(" N "), "Noite");
  assert.equal(mapClassPlanShift(""), null);
});
