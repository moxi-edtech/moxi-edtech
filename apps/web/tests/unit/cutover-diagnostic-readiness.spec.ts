import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";
import { readCompleteCutoverRows } from "../../src/lib/operacoes-academicas/cutover-health";

const data = Array.from({ length: 1201 }, (_, i) => ({ id: String(i).padStart(6, "0") }));

test("readiness consumes every row even when the API cap is below the requested page size", async () => {
  const offsets: number[] = [];
  const result = await readCompleteCutoverRows(async (from, to) => {
    offsets.push(from);
    return { data: data.slice(from, Math.min(to + 1, from + 400)), count: data.length };
  });
  assert.equal(result.error, undefined);
  assert.deepEqual(result.data, data);
  assert.equal(result.count, 1201);
  assert.deepEqual(offsets, [0, 400, 800, 1200]);
});

test("empty data is valid only when the exact count is zero", async () => {
  assert.deepEqual(await readCompleteCutoverRows(async () => ({ data: [], count: 0 })), { data: [], count: 0 });
  for (const count of [null, 1]) {
    const result = await readCompleteCutoverRows(async () => ({ data: [], count }));
    assert.ok(result.error);
    assert.equal(result.data, null);
  }
});

test("changing counts or duplicated identifiers invalidate the entire diagnostic read", async () => {
  const changed = await readCompleteCutoverRows(async (from) => ({
    count: from === 0 ? 2 : 3, data: [{ id: String(from) }],
  }));
  assert.ok(changed.error);
  assert.equal(changed.data, null);
  const duplicate = await readCompleteCutoverRows(async () => ({ count: 2, data: [{ id: "same" }] }));
  assert.ok(duplicate.error);
  assert.equal(duplicate.data, null);
});

test("a failed later page is not returned as partial success", async () => {
  const result = await readCompleteCutoverRows(async (from) => from === 0
    ? { count: 2, data: [{ id: "first" }] }
    : { count: null, data: null, error: { message: "query failed" } });
  assert.equal(result.error?.message, "query failed");
  assert.equal(result.data, null);
});

const route = (name: string) => readFileSync(resolve(process.cwd(),
  `src/app/api/secretaria/operacoes-academicas/virada/${name}/route.ts`), "utf8");

test("cutover checks the selected pair and incomplete reads before invoking either writer", () => {
  const source = route("cutover");
  assert.match(source, /buildCutoverHealthReport\(supabase, escolaId, \{[\s\S]*?from_session_id: parsed.data.from_session_id,[\s\S]*?to_session_id: parsed.data.to_session_id/);
  const guard = source.indexOf("!health.context_valid || !health.data_complete");
  const writer = source.indexOf("await rpcLoose(rpcName");
  assert.ok(guard >= 0 && writer > guard);
});

test("the session repair dry-run returns before calling the writer", () => {
  const source = route("remediate");
  const start = source.indexOf('if (action === "fix_sessions")');
  const writer = source.indexOf('supabase.rpc("fix_academic_session_ids"', start);
  assert.ok(start >= 0 && writer > start);
  const preview = source.slice(start, writer);
  assert.match(preview, /if \(dryRun\)/);
  assert.match(preview, /preview_only: true/);
  assert.match(preview, /dry_run: true/);
  assert.match(preview, /count: "exact"/);
  assert.doesNotMatch(preview, /\.rpc\(|\.update\(|\.insert\(|\.delete\(/);
});
