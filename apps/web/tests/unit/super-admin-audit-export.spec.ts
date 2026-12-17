import assert from "node:assert/strict";
import { test } from "node:test";
import { safeAuditExport, parseAuditExportFilters, csvAuditCell } from "../../src/lib/super-admin/audit-export";
const row = { id:1, created_at:"2026-11-28T00:00:00Z", escola_id:"00000000-0000-4000-8000-000000000001", portal:"secretaria", action:"=synthetic-private", entity:"synthetic-private", command_center_source:null };
test("legacy free text and private target identifiers never reach exports", () => {
  assert.deepEqual(safeAuditExport({...row, portal:"synthetic-private"}),{id:1, created_at:row.created_at, escola_id:row.escola_id, portal:"por_classificar", source:"legacy_unverified", action:"LEGACY_UNVERIFIED",entity:null});
  assert.equal(safeAuditExport({...row, action:"PAGE_VIEW", entity:"home", command_center_source:"portal_report"}).entity,"home");
  assert.equal(safeAuditExport({...row, action:"PAGE_VIEW", entity:"synthetic-private", command_center_source:"portal_report"}).entity,"page");
  assert.equal(safeAuditExport({...row, portal:"super_admin", action:"BILLING_RECEIPT_CONFIRMED",entity:"assinaturas",command_center_source:"server_operation"}).action,"BILLING_RECEIPT_CONFIRMED");
  assert.equal(csvAuditCell("=1+1"),"\"'=1+1\"");
});
test("audit export filters enforce bounded pages and windows", () => {
  assert.equal(parseAuditExportFilters(new URLSearchParams("offset=500&days=7"))?.offset,500);
  for(const query of ["days=0","days=91","offset=1","offset=100500","portal=arbitrary","format=xml","days=7&days=30"]) assert.equal(parseAuditExportFilters(new URLSearchParams(query)),null);
});
