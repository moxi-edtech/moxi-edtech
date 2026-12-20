import assert from "node:assert/strict";
import test from "node:test";
import { parseClientAudit, membershipAllowsPortal } from "../../src/lib/audit/client-event";
const school = "00000000-0000-4000-8000-000000000001";
const base = { portal: "secretaria", acao: "PAGE_VIEW", entity: "turmas_list", escolaId: school };
test("client cannot manufacture authoritative operations or actor fields", () => {
  assert.equal(parseClientAudit({ ...base, acao: "PAGAMENTO_REGISTRADO" }), null);
  assert.deepEqual(parseClientAudit({ ...base, actor_id: "synthetic", details: { secret: "synthetic" }, entityId: school }), {
    portal: "secretaria", action: "PAGE_VIEW", entity: "turmas_list", escolaId: school,
  });
  assert.equal(parseClientAudit({ ...base, entity: "arbitrary_user_supplied_text" })?.entity, "page");
  assert.equal(parseClientAudit({ ...base, escolaId: "not-a-uuid" }), null);
  assert.equal(parseClientAudit(null), null);
  assert.equal(parseClientAudit([]), null);
});
test("password browser event is explicitly unverified", () => {
  assert.deepEqual(parseClientAudit({ portal: "outro", acao: "SENHA_ALTERADA", entity: "usuario" }), {
    portal: "outro", action: "CLIENT_REPORTED_PASSWORD_CHANGE", entity: "usuario", escolaId: null,
  });
  assert.equal(parseClientAudit({ portal: "outro", acao: "SENHA_ALTERADA", entity: "usuario", escolaId: school }), null);
});
test("portal role checks reject unrelated and global impersonation", () => {
  assert.equal(membershipAllowsPortal("secretaria", "secretaria"), true);
  assert.equal(membershipAllowsPortal("financeiro", "admin_financeiro"), true);
  assert.equal(membershipAllowsPortal("super_admin", "secretaria"), false);
  assert.equal(membershipAllowsPortal("financeiro", "aluno"), false);
  assert.equal(membershipAllowsPortal("secretaria", "professor"), false);
  assert.equal(membershipAllowsPortal("aluno", "aluno"), true);
});
