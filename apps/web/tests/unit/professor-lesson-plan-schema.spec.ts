import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PlanSchema } from "../../src/lib/professor/lesson-plan-schema";

const base = { turma_id: "a0000000-0000-4000-8000-000000000001", disciplina_id: "a0000000-0000-4000-8000-000000000002", data: "2026-12-11", tema: "Equações" };
test("blank optional attachment never blocks a draft or submission", () => {
  for (const status of ["rascunho", "enviado"] as const) {
    for (const arquivo_url of ["", "  ", null, undefined]) {
      const result = PlanSchema.parse({ ...base, status, arquivo_url });
      assert.equal(result.status, status);
      assert.equal(result.arquivo_url, arquivo_url === undefined ? undefined : null);
    }
  }
});
test("optional valid attachment is preserved and trimmed", () => {
  assert.equal(PlanSchema.parse({ ...base, arquivo_url: " https://example.org/material.pdf " }).arquivo_url, "https://example.org/material.pdf");
});
test("invalid attachments identify the offending field", () => {
  for (const arquivo_url of ["not-a-url", 123, {}, "https://example.org/" + "a".repeat(2000)]) {
    const result = PlanSchema.safeParse({ ...base, arquivo_url });
    assert.equal(result.success, false);
    if (!result.success) assert.ok(result.error.flatten().fieldErrors.arquivo_url?.length);
  }
});
test("mandatory fields and allowed states remain strict", () => {
  for (const patch of [{ tema: " " }, { tema: "a" }, { turma_id: "" }, { disciplina_id: "" }, { data: "" }, { status: "aprovado" }, { id: "invalid" }]) {
    assert.equal(PlanSchema.safeParse({ ...base, ...patch }).success, false);
  }
  assert.equal(PlanSchema.parse(base).status, "rascunho");
});
test("optional text retains existing contract and unknown authority fields are stripped", () => {
  const result = PlanSchema.parse({ ...base, objetivos: "", escola_id: "untrusted", professor_id: "untrusted", created_by: "untrusted" });
  assert.equal(result.objetivos, "");
  assert.equal("escola_id" in result, false);
  assert.equal("professor_id" in result, false);
  assert.equal("created_by" in result, false);
});
test("route and form share validation; server still resolves scope and professor assignment", () => {
  const route = readFileSync(new URL("../../src/app/api/professor/planos-aula/route.ts", import.meta.url), "utf8");
  const ui = readFileSync(new URL("../../src/components/professor/ProfessorPlanosWorkspace.tsx", import.meta.url), "utf8");
  assert.ok(route.includes("PlanSchema.safeParse"));
  assert.ok(route.includes("resolveProfessorAcademicContext"));
  assert.ok(route.includes("requireActiveYear: true"));
  assert.ok(route.includes('.eq("escola_id", escolaId).eq("professor_id", professorId)'));
  assert.ok(route.includes("parsed.error.flatten().fieldErrors"));
  assert.ok(ui.includes("PlanSchema.safeParse"));
  assert.ok(ui.includes("JSON.stringify(parsed.data)"));
  assert.ok(ui.includes("aria-invalid"));
  assert.ok(ui.includes("setFieldErrors(payload.fieldErrors)"));
  assert.ok(ui.includes('role={messageIsError ? "alert" : "status"}'));
  assert.ok(ui.indexOf("setForm(newEmptyForm())") > ui.indexOf("if (!response.ok || !payload?.ok)"));
});
