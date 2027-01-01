import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { activationBlocker, manualStepActions } from "../../src/lib/crm/activation-steps";
import { whatsappUrl } from "../../src/lib/crm/whatsapp";

const read = (path: string) => readFileSync(new URL("../../src/" + path, import.meta.url), "utf8");
const steps = (done: number) => ["diagnostico", "planilhas", "validacao", "config", "treinamento", "live"]
  .map((step_code, index) => ({ id: step_code, step_code, title: step_code, status: index < done ? "concluido" : "pendente" }));
const reviewed = { structureRequired: true, structureReviewed: true };

test("manual steps are completed in order and reopened in reverse", () => {
  assert.deepEqual(manualStepActions(steps(3)), { complete: "config", reopen: null });
  assert.deepEqual(manualStepActions(steps(4)), { complete: "treinamento", reopen: "config" });
  assert.deepEqual(manualStepActions(steps(6)), { complete: null, reopen: "live" });
  assert.deepEqual(manualStepActions([]), { complete: null, reopen: null });
});
test("the school can only be prepared with every step and the structure confirmed", () => {
  assert.match(activationBlocker({ steps: [], ...reviewed })!, /ainda não estão disponíveis/);
  assert.match(activationBlocker({ steps: steps(1), ...reviewed })!, /documentos/);
  assert.match(activationBlocker({ steps: steps(4), ...reviewed })!, /treinamento, live/);
  assert.match(activationBlocker({ steps: steps(6), structureRequired: true, structureReviewed: false })!, /estrutura/);
  assert.equal(activationBlocker({ steps: steps(6), ...reviewed }), null);
});
test("WhatsApp links accept Angolan and explicit international numbers only", () => {
  for (const phone of ["923 000 000", "+244 923-000-000", "244923000000", "00244923000000"]) assert.match(whatsappUrl(phone)!, /^https:\/\/wa\.me\/244923000000\?text=/);
  assert.match(whatsappUrl("+351 912 345 678")!, /wa\.me\/351912345678/);
  for (const phone of [null, "", "123", "222 000 000", "+244 222 000 000", "923000000 / 924000000"]) assert.equal(whatsappUrl(phone), null);
});
test("the steps use the administrator boundary and one preparation form is shared", () => {
  const route = read("app/api/super-admin/onboarding/[id]/etapas/route.ts");
  assert.match(route, /await requireCrmRoute\(\)/);
  assert.match(route, /auth\.area !== "admin"/);
  assert.match(route, /rpc\("crm_set_onboarding_step"/);
  for (const path of ["app/super-admin/onboarding/page.tsx", "components/super-admin/SchoolActivation.tsx"]) {
    assert.match(read(path), /<ProvisionSchool/);
    assert.doesNotMatch(read(path), /create-and-provision/);
  }
});
