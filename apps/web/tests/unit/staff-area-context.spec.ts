import test from "node:test";
import assert from "node:assert/strict";
import { projectStaffAreas, resolveStaffArea, showStaffAreaTabs } from "../../src/lib/institutional-access/staff-area-context.ts";

const scope = {
  subjectId: "10000000-0000-4000-8000-000000000001",
  schoolId: "20000000-0000-4000-8000-000000000001",
  poloId: null,
};
const response = { version: 1, subject_id: scope.subjectId, school_id: scope.schoolId, polo_id: null };

test("multi-area composition reuses existing routes and orders tabs consistently", () => {
  const links = projectStaffAreas({ ...response, areas: ["secretaria", "docencia"] }, scope);
  assert.deepEqual(links, [
    { area: "docencia", href: "/escola/" + scope.schoolId + "/professor" },
    { area: "secretaria", href: "/escola/" + scope.schoolId + "/secretaria" },
  ]);
  assert.equal(showStaffAreaTabs(links!), true);
});

test("one area or no areas has no selector", () => {
  for (const areas of [[], ["docencia"]]) {
    const links = projectStaffAreas({ ...response, areas }, scope);
    assert.ok(links);
    assert.equal(showStaffAreaTabs(links), false);
  }
});

test("cross-subject, cross-tenant, cross-polo and missing scope responses fail closed", () => {
  for (const payload of [
    { ...response, subject_id: scope.schoolId },
    { ...response, school_id: scope.subjectId },
    { ...response, polo_id: scope.subjectId },
    { ...response, polo_id: undefined },
    { ...response, version: 2 },
  ]) assert.equal(projectStaffAreas({ ...payload, areas: ["docencia"] }, scope), null);
  assert.equal(projectStaffAreas({ ...response, areas: ["docencia"] }, { ...scope, poloId: scope.schoolId }), null);
});

test("unknown, repeated or malformed areas do not grant a partial result", () => {
  for (const areas of [null, "docencia", ["docencia", "admin"], ["docencia", "docencia"], ["__proto__"], [{ area: "docencia" }], ["docencia", "../financeiro"]])
    assert.equal(projectStaffAreas({ ...response, areas }, scope), null);
});

test("a revoked area cannot resolve from a fresh presentation response", () => {
  const before = projectStaffAreas({ ...response, areas: ["docencia", "secretaria"] }, scope)!;
  const after = projectStaffAreas({ ...response, areas: ["docencia"] }, scope)!;
  assert.equal(resolveStaffArea(before, "secretaria")?.area, "secretaria");
  assert.equal(resolveStaffArea(after, "secretaria"), null);
  assert.equal(resolveStaffArea(after, undefined), null);
  assert.equal(resolveStaffArea(after, "__proto__"), null);
});

test("route destinations are built locally, never accepted from payload", () => {
  const links = projectStaffAreas({ ...response, areas: ["financeiro"], href: "https://example.invalid" }, scope)!;
  assert.equal(links[0].href, "/escola/" + scope.schoolId + "/financeiro");
  assert.equal(projectStaffAreas({ ...response, areas: ["financeiro"] }, { ...scope, schoolId: "../admin" }), null);
});
