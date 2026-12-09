import assert from "node:assert/strict";
import { test } from "node:test";
import { parseIdentityPreview, identityPortalCandidates, compareIdentityPreview } from "../../src/lib/institutional-access/identity-core.ts";

const reply = { version: 1, subject_id: "actor", school_id: "school", capability: "grades.read", turma_id: null, turma_disciplina_id: null, mode: "shadow", candidate_allowed: true, authoritative: false };
test("comparison rejects mismatched identities, capability and authority escalation", () => {
  assert.ok(parseIdentityPreview(reply,"actor","school","grades.read"));
  for (const change of [{subject_id:"other"},{school_id:"other"},{capability:"finance.read"},{turma_id:"other"},{turma_disciplina_id:"other"},{authoritative:true},{mode:"enforced"},{candidate_allowed:"true"},{version:2},{mode:"legacy"}]) {
    assert.equal(parseIdentityPreview({...reply,...change},"actor","school","grades.read"),null);
  }
});
test("one person can compose general, pedagogical and finance workspaces", () => {
  assert.deepEqual(identityPortalCandidates(new Set(["academic.summary","finance.summary","curriculum.manage","finance.read"])),["operacoes","admin","financeiro"]);
  assert.deepEqual(identityPortalCandidates(new Set(["grades.read"])),[]);
  assert.deepEqual(identityPortalCandidates(new Set()),[]);
});

test("shadow comparison never authorizes and requires actual legacy decision", () => {
 const yes=parseIdentityPreview(reply,"actor","school","grades.read");
 const no=parseIdentityPreview({...reply,candidate_allowed:false},"actor","school","grades.read");
 assert.equal(compareIdentityPreview(yes,true),"allow_equivalent");
 assert.equal(compareIdentityPreview(no,false),"deny_equivalent");
 assert.equal(compareIdentityPreview(yes,false),"unexpected_grant");
 assert.equal(compareIdentityPreview(no,true),"regression");
 assert.equal(compareIdentityPreview(yes,null),"not_comparable");
 assert.equal(compareIdentityPreview(null,true),"not_comparable");
});
