import assert from "node:assert/strict";
import { test } from "node:test";
import { chooseFinanceEnrollment, financeRosterPages } from "../../src/lib/financeiro/roster-pagination.ts";

test("roster advances past server cap and keeps >1,000 stable ordered IDs", async () => {
  const rows = Array.from({ length: 1461 }, (_, i) => ({ id: String(i).padStart(5, "0") }));
  const read = async (after?: string) => ({ data: rows.filter(r => after === undefined || r.id > after).slice(0, 700), error: null });
  const lengths = [];
  const actual = [];
  for await (const page of financeRosterPages(read, new AbortController().signal)) {
    lengths.push(page.length);
    actual.push(...page);
  }
  assert.deepEqual(lengths, [700, 700, 61]);
  assert.deepEqual(actual, rows);
});

test("roster fails closed on mid-stream failure, abort and repeated cursor", async () => {
  const controller = new AbortController();
  const stream = financeRosterPages(async (after) => after ? { data: null, error: new Error("page failure") } : { data: [{ id: "a" }], error: null }, controller.signal);
  await stream.next();
  await assert.rejects(stream.next(), /page failure/);
  const repeated = financeRosterPages(async () => ({ data: [{ id: "a" }], error: null }), controller.signal);
  await repeated.next();
  await assert.rejects(repeated.next(), /fora de ordem/);
  const aborted = financeRosterPages(async () => {
    controller.abort();
    return { data: [{ id: "a" }], error: null };
  }, controller.signal);
  await assert.rejects(aborted.next(), { name: "AbortError" });
});

test("exact session beats legacy, ties are stable, a different session never leaks through", () => {
  const base = { ano_letivo: 2026, status: "ativa" };
  const legacy = { ...base, id: "000", session_id: null };
  const other = { ...base, id: "001", session_id: "other" };
  const exact = { ...base, id: "002", session_id: "target" };
  const historical = { ...exact, id: "001", status: "concluida" };
  const tied = { ...exact, id: "003" };
  assert.equal(chooseFinanceEnrollment([other, legacy, historical, tied, exact], "target", 2026), exact);
  assert.equal(chooseFinanceEnrollment([exact, tied, historical, legacy, other], "target", 2026), exact);
  assert.equal(chooseFinanceEnrollment([legacy, historical, other], "target", 2026), historical);
  assert.equal(chooseFinanceEnrollment([other], "target", 2026), undefined);
  assert.equal(chooseFinanceEnrollment([legacy, other], "target", 2026), legacy);
});
