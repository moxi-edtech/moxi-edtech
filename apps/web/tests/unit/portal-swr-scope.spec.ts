import assert from "node:assert/strict";
import { test } from "node:test";
import { createPortalReadScope } from "../../src/components/aluno/portal-swr-scope.ts";

const forced = { force: true, gap: 0 };
test("joins in-flight within epoch; aborts and never shares across reset", async () => {
  const calls: { cancel?: AbortSignal | null; done: (r: Response) => void }[] = [];
  const reads = createPortalReadScope((_, init) => new Promise(resolve => calls.push({ cancel: init?.signal, done: resolve })));
  const first = reads.acquire("same", "/same", forced)!;
  assert.equal(reads.acquire("same", "/same", forced), first);
  reads.reset();
  assert.equal(calls[0].cancel?.aborted, true);
  const second = reads.acquire("same", "/same", forced)!;
  assert.notEqual(second, first);
  calls[0].done(Response.json("old"));
  await first.promise;
  assert.equal(reads.acquire("same", "/same", forced), second);
  calls[1].done(Response.json("new"));
  assert.equal(await second.promise, "new");
});

test("HTTP error does not deliver data or suppress immediate recovery", async () => {
  let calls = 0;
  const scope = createPortalReadScope(async () => ++calls === 1 ? Response.json({ error: "denied" }, { status: 403 }) : Response.json({ ok: true }));
  const opts = { force: false, gap: 10_000 };
  await assert.rejects(scope.acquire("a", "/a", opts)!.promise, /403/);
  assert.deepEqual(await scope.acquire("a", "/a", opts)!.promise, { ok: true });
  assert.equal(scope.acquire("a", "/a", opts), undefined);
});

test("last consumer aborts a normal flight, not another consumer's work", async () => {
  const scope = createPortalReadScope(async (_, init) => new Promise((_, reject) => init?.signal?.addEventListener("abort", () => reject(init.signal?.reason), { once: true })));
  const flight = scope.acquire("a", "/a", forced)!;
  const one = Symbol(), two = Symbol();
  flight.users.add(one);
  flight.users.add(two);
  scope.release("a", flight, one);
  assert.equal(flight.controller.signal.aborted, false);
  scope.release("a", flight, two);
  assert.equal(flight.controller.signal.aborted, true);
  await assert.rejects(flight.promise, { name: "AbortError" });
});
