import assert from "node:assert/strict";
import test from "node:test";
import {
  createRequestTelemetry,
  formatCounters,
  formatServerTiming,
  instrumentSupabaseClient,
  withRequestTelemetry,
} from "../../src/lib/perf/requestTelemetry";

test("telemetry measures named phases and counts Data API calls", async () => {
  const telemetry = createRequestTelemetry("setup/state");
  const result = await telemetry.measure("loader", async () => {
    telemetry.count("rpc");
    telemetry.count("table", 2);
    return 7;
  });
  assert.equal(result, 7);
  assert.deepEqual(telemetry.phases.map((phase) => phase.name), ["loader"]);
  assert.deepEqual(telemetry.counters, { rpc: 1, table: 2, auth: 0 });
  telemetry.setMeta("ano_letivo", 2026);
  assert.equal(telemetry.meta.ano_letivo, 2026);
});

test("Server-Timing names are sanitised and include the total", () => {
  const header = formatServerTiming(
    [{ name: "readiness rpc", ms: 12.34 }, { name: "loader", ms: 20 }],
    42.19,
  );
  assert.equal(header, "readiness_rpc;dur=12.3, loader;dur=20, total;dur=42.2");
  assert.equal(formatCounters({ rpc: 2, table: 4, auth: 1 }), "rpc=2;table=4;auth=1");
});

test("instrumented client counts rpc/from without changing the client", async () => {
  const calls = { rpc: 0, from: 0 };
  const client = {
    rpc(name: string) {
      calls.rpc += 1;
      return Promise.resolve({ name });
    },
    from(table: string) {
      calls.from += 1;
      return { table };
    },
    auth: { getUser: async () => ({ data: { user: { id: "user-1" } } }) },
  };
  const telemetry = createRequestTelemetry("test");
  const instrumented = instrumentSupabaseClient(client, telemetry);

  const rpcResult = await instrumented.rpc("get_setup_state");
  const fromResult = instrumented.from("turmas");
  const authResult = await instrumented.auth.getUser();

  assert.deepEqual(rpcResult, { name: "get_setup_state" });
  assert.deepEqual(fromResult, { table: "turmas" });
  assert.equal(authResult.data.user.id, "user-1");
  assert.deepEqual(calls, { rpc: 1, from: 1 });
  assert.deepEqual(telemetry.counters, { rpc: 1, table: 1, auth: 0 });
});

test("route wrapper adds telemetry headers without altering the response", async () => {
  const previous = process.env.SETUP_PERF_TELEMETRY;
  process.env.SETUP_PERF_TELEMETRY = "1";
  try {
    const handler = withRequestTelemetry<{ params: Promise<{ id: string }> }>(
      "setup/state",
      async (_request, context, telemetry) => {
        await telemetry.measure("loader", async () => {
          telemetry.count("table");
        });
        const { id } = await context.params;
        return new Response(JSON.stringify({ id }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      },
    );

    const response = await handler(
      new Request("http://localhost/api/escola/school/admin/setup/state"),
      { params: Promise.resolve({ id: "school-1" }) },
    );

    assert.equal(response.status, 200);
    assert.equal(await response.json().then((body) => body.id), "school-1");
    assert.match(response.headers.get("Server-Timing") ?? "", /loader;dur=/);
    assert.equal(response.headers.get("X-Setup-Telemetry"), "rpc=0;table=1;auth=0");
  } finally {
    if (previous === undefined) delete process.env.SETUP_PERF_TELEMETRY;
    else process.env.SETUP_PERF_TELEMETRY = previous;
  }
});
