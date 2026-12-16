import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { processRematriculaPayment } from "../../src/lib/rematricula/process-payment";

const request = () => new Request("https://school.example/api/secretaria/balcao/rematriculas", {
  method: "POST", headers: { cookie: "session=synthetic", "content-length": "1" }, body: "{}",
});

test("dispatches exactly once to canonical processor with the same session and idempotency key", async () => {
  let calls = 0;
  const payload = { pedido_id: "synthetic", itens: [{ tipo: "servico", preco: 18100 }] };
  const result = await processRematriculaPayment(async (inner) => {
    calls++;
    assert.equal(new URL(inner.url).pathname, "/api/secretaria/pagamentos/processar");
    assert.equal(inner.headers.get("cookie"), "session=synthetic");
    assert.equal(inner.headers.get("idempotency-key"), "checkout-key");
    assert.equal(inner.headers.get("content-length"), null);
    assert.deepEqual(await inner.json(), payload);
    return Response.json({ ok: true, data: { id: "payment", status: "settled" } });
  }, request(), "checkout-key", payload);
  assert.equal(calls, 1);
  assert.equal(result.kind, "accepted");
});

test("unknown processing outcomes do not become definitive rejections", async () => {
  const responses = [
    () => new Response("<html>worker error</html>", { status: 403 }),
    () => Response.json({ ok: false }, { status: 409 }),
    () => Response.json({ ok: false, pg: { code: "PGRST003" } }, { status: 400 }),
    () => Response.json({ ok: false }, { status: 500 }),
    () => Response.json({ ok: true, data: {} }),
    () => { throw new Error("transport failed"); },
  ];
  for (const run of responses) {
    assert.deepEqual(await processRematriculaPayment(async () => run(), request(), "key", {}),
      { kind: "uncertain" });
  }
});

test("a structured validation rejection is definitive", async () => {
  const result = await processRematriculaPayment(async () => Response.json(
    { ok: false, field: "itens" }, { status: 400 },
  ), request(), "key", {});
  assert.deepEqual(result, { kind: "rejected", status: 400 });
});

test("Balcão marks the order in flight before processing and keeps uncertain orders pending", () => {
  const route = readFileSync(new URL("../../src/app/api/secretaria/balcao/rematriculas/route.ts", import.meta.url), "utf8");
  assert.match(route, /reason_code: paymentRequired \? "PAYMENT_IN_PROGRESS" : null,[\s\S]*?await processRematriculaPayment/);
  assert.match(route, /status: uncertain \? "pending_payment" : "canceled"/);
  assert.doesNotMatch(route, /fetch\(paymentUrl/);
});
