import assert from "node:assert/strict";
import test from "node:test";
import { createDrawerReadCache } from "../../src/components/portal/ui/drawerReadCache";

test("drawer GETs coalesce, normalize query order and return independent response bodies", async () => {
  let calls = 0;
  const cache = createDrawerReadCache({ fetcher: async () => Response.json({ ok: true, calls: ++calls }) });
  const [a, b] = await Promise.all([cache.read("/api/fixture?b=2&a=1"), cache.read("/api/fixture?a=1&b=2")]);
  assert.deepEqual(await a.json(), { ok: true, calls: 1 });
  assert.deepEqual(await b.json(), { ok: true, calls: 1 });
  assert.equal(calls, 1);
  assert.equal((await (await cache.read("/api/fixture?a=2&b=2")).json()).calls, 2);
});

test("drawer GETs are isolated by instance and expire, invalidate and retry explicitly", async () => {
  let now = 0, calls = 0;
  const fetcher = async () => Response.json({ ok: true, calls: ++calls });
  const a = createDrawerReadCache({ fetcher, now: () => now, ttlMs: 30 });
  const b = createDrawerReadCache({ fetcher, now: () => now, ttlMs: 30 });
  await a.read("/api/fixture"); await a.read("/api/fixture");
  assert.equal(calls, 1);
  await b.read("/api/fixture"); assert.equal(calls, 2);
  now = 30; await a.read("/api/fixture"); assert.equal(calls, 3);
  a.invalidate(); await a.read("/api/fixture"); assert.equal(calls, 4);
  await a.read("/api/fixture", { fresh: true }); assert.equal(calls, 5);
});

test("authorization and application errors are never reusable", async () => {
  let calls = 0;
  const cache = createDrawerReadCache({ fetcher: async () => {
    calls++;
    if (calls === 1) return Response.json({ ok: false }, { status: 403 });
    if (calls === 2) return Response.json({ ok: false });
    return Response.json({ ok: true });
  } });
  assert.equal((await cache.read("/api/fixture")).status, 403);
  assert.equal((await (await cache.read("/api/fixture")).json()).ok, false);
  await cache.read("/api/fixture"); await cache.read("/api/fixture");
  assert.equal(calls, 3);
  await assert.rejects(cache.read("https://example.com/api/fixture"));
});

test("aborting one consumer does not cancel another; invalidation cannot republish a stale request", async () => {
  let calls = 0;
  let release!: (response: Response) => void;
  const cache = createDrawerReadCache({ fetcher: async () => {
    calls++;
    if (calls === 1) return new Promise<Response>(resolve => { release = resolve; });
    return Response.json({ ok: true, version: 2 });
  } });
  const abort = new AbortController();
  const abandoned = cache.read("/api/fixture", { signal: abort.signal });
  const remaining = cache.read("/api/fixture");
  abort.abort();
  await assert.rejects(abandoned);
  cache.invalidate();
  const latest = await cache.read("/api/fixture");
  release(Response.json({ ok: true, version: 1 }));
  const original = await remaining;
  assert.equal((await original.json()).version, 1);
  assert.equal((await latest.json()).version, 2);
  assert.equal((await (await cache.read("/api/fixture")).json()).version, 2);
  assert.equal(calls, 2);
});

test("pauta arrays preserve revision headers; unrelated array responses and rejected reads are not cached", async () => {
  let calls = 0;
  const cache = createDrawerReadCache({ fetcher: async () => {
    calls++;
    return Response.json([{ aluno_id: "fixture", versions: { MAC: { id: "v1" } } }], { headers: { "x-klasse-grade-max": "20", "x-klasse-grade-components": "MAC,NPT" } });
  } });
  const first = await cache.read("/api/professor/pauta?trimestre=1&disciplinaId=d");
  const second = await cache.read("/api/professor/pauta?disciplinaId=d&trimestre=1");
  assert.equal(calls, 1);
  assert.equal(second.headers.get("x-klasse-grade-max"), "20");
  assert.deepEqual(await first.json(), await second.json());
  await cache.read("/api/professor/pauta?disciplinaId=d&trimestre=2");
  assert.equal(calls, 2);
  await cache.read("/api/fixture");
  await cache.read("/api/fixture");
  assert.equal(calls, 4);
  cache.invalidate();
  await cache.read("/api/professor/pauta?disciplinaId=d&trimestre=1");
  assert.equal(calls, 5);
});

test("selective resource invalidation does not evict unrelated reads and notifies retained panels", async () => {
  let calls = 0, notifications = 0;
  const cache = createDrawerReadCache({ fetcher: async () => Response.json({ ok: true, calls: ++calls }) });
  const unsubscribe = cache.subscribe(() => { notifications++; });
  await cache.read("/api/professor/planos-aula?turma=1");
  await cache.read("/api/professor/materiais-pedagogicos");
  cache.invalidate(["/api/professor/planos-aula"]);
  assert.equal(cache.getRevision("/api/professor/planos-aula"), 1);
  assert.equal(cache.getRevision("/api/professor/materiais-pedagogicos"), 0);
  assert.equal(notifications, 1);
  assert.equal((await (await cache.read("/api/professor/materiais-pedagogicos")).json()).calls, 2);
  assert.equal((await (await cache.read("/api/professor/planos-aula?turma=1")).json()).calls, 3);
  unsubscribe();
  cache.invalidate();
  assert.equal(notifications, 1);
  assert.equal(cache.getRevision("/api/professor/materiais-pedagogicos"), 2);
});

test("abandoned shared GET cancels its transport only after the last consumer leaves", async () => {
  let transport: AbortSignal | null = null;
  const cache = createDrawerReadCache({ fetcher: async (_url, init) => {
    const signal = init?.signal as AbortSignal;
    transport = signal;
    return new Promise<Response>((_resolve, reject) => signal.addEventListener("abort", () => reject(signal.reason), { once: true }));
  } });
  const a = new AbortController(), b = new AbortController();
  const first = cache.read("/api/fixture", { signal: a.signal });
  const second = cache.read("/api/fixture", { signal: b.signal });
  a.abort(); await assert.rejects(first);
  assert.equal((transport as AbortSignal | null)?.aborted, false);
  b.abort(); await assert.rejects(second);
  assert.equal((transport as AbortSignal | null)?.aborted, true);
});

test("closing a drawer aborts all in-flight reads, including invalidated entries", async () => {
  const cache = createDrawerReadCache({ fetcher: async (_url, init) => {
    const signal = init?.signal as AbortSignal;
    return new Promise<Response>((_resolve, reject) => signal.addEventListener("abort", () => reject(signal.reason), { once: true }));
  } });
  const release = cache.retain();
  const first = cache.read("/api/fixture");
  cache.invalidate(["/api/fixture"]);
  const second = cache.read("/api/fixture");
  const finished = Promise.all([assert.rejects(first), assert.rejects(second)]);
  release();
  await finished;
});

test("cache keys and session ownership isolate tenant, actor, turma, discipline and academic year", async () => {
  let calls = 0;
  const fetcher = async () => Response.json({ ok: true, calls: ++calls });
  const a = createDrawerReadCache({ fetcher }), b = createDrawerReadCache({ fetcher }), c = createDrawerReadCache({ fetcher });
  const url = "/api/professor/pauta?turmaId=t1&disciplinaId=d1&anoLetivoId=y1";
  await a.read(url); await a.read(url); assert.equal(calls, 1);
  await b.read(url); await c.read(url); assert.equal(calls, 3);
  await a.read(url.replace("t1", "t2")); await a.read(url.replace("d1", "d2")); await a.read(url.replace("y1", "y2"));
  assert.equal(calls, 6);
});
