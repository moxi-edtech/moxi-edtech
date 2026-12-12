import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const read=(p:string)=>readFileSync(new URL(p,import.meta.url),"utf8");
test("only validated page views use the idempotent writer",()=>{
  const route=read("../../src/app/api/audit/route.ts");
  const sql=read("../../../../supabase/ops/candidates/portal_report_idempotent_writer.sql");
  assert.match(route,/membershipAllowsPortal/);
  assert.match(route,/p_actor_id: user.id/);
  assert.match(route,/rpc\("klasse_record_portal_report_v1"/);
  assert.match(route,/skipped: !inserted/);
  assert.match(route,/s.from\("audit_logs"\).insert\(payload\)/);
  assert.match(sql,/SECURITY INVOKER/);
  assert.match(sql,/ON CONFLICT \(actor_id, escola_id, portal, entity,/);
  assert.match(sql,/WHERE command_center_source = 'portal_report'\s+DO NOTHING/);
  assert.match(sql,/FROM PUBLIC, anon, authenticated/);
  assert.match(sql,/TO service_role/);
  assert.doesNotMatch(sql,/ALTER TABLE|DROP INDEX|EXCEPTION WHEN unique_violation/);
});
