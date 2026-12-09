import assert from "node:assert/strict";
import { test } from "node:test";
import { parseIdentityPreview, identityPortalCandidates } from "../../src/lib/institutional-access/identity-core.ts";

const reply = { version: 1, subject_id: "actor", school_id: "school", capability: "grades.read", mode: "shadow", candidate_allowed: true, authoritative: false };
test("comparison rejects mismatched identities, capability and authority escalation", () => {
  assert.ok(parseIdentityPreview(reply,"actor","school","grades.read"));
  for (const change of [{subject_id:"other"},{school_id:"other"},{capability:"finance.read"},{authoritative:true},{mode:"enforced"},{candidate_allowed:"true"},{version:2},{mode:"legacy"}]) {
    assert.equal(parseIdentityPreview({...reply,...change},"actor","school","grades.read"),null);
  }
});
test("one person can compose general, pedagogical and finance workspaces", () => {
  assert.deepEqual(identityPortalCandidates(new Set(["academic.summary","finance.summary","curriculum.manage","finance.read"])),["operacoes","admin","financeiro"]);
  assert.deepEqual(identityPortalCandidates(new Set(["grades.read"])),[]);
  assert.deepEqual(identityPortalCandidates(new Set()),[]);
});
