import assert from "node:assert/strict";
import test from "node:test";
import { nativeProcessorNetworkAllowed, nativeProcessorRequest, NativeProcessorError } from "../../src/lib/runtime/native-processor-client";

test("production cannot call an external native processor even with configuration present", async () => {
  const old = { ...process.env };
  const previousFetch = globalThis.fetch;
  let calls = 0;
  try {
    Object.assign(process.env, { NODE_ENV: "production", KLASSE_NATIVE_PROCESSOR_URL: "https://example.invalid", KLASSE_NATIVE_PROCESSOR_TOKEN: "synthetic-test-secret-".repeat(3) });
    globalThis.fetch = async () => { calls++; throw Error("unexpected network"); };
    await assert.rejects(nativeProcessorRequest("saft", "<test/>", "application/xml", 4096), (e: unknown) => e instanceof NativeProcessorError && e.status === 503);
    assert.equal(calls, 0);
    assert.equal(nativeProcessorNetworkAllowed("http://127.0.0.1:8080"), false);
    process.env.NODE_ENV = "test";
    assert.equal(nativeProcessorNetworkAllowed("http://127.0.0.1:8080"), true);
    for (const url of ["https://example.invalid", "http://localhost:8080", "http://127.0.0.1:8080/path", "http://user@127.0.0.1:8080", "bad"]) assert.equal(nativeProcessorNetworkAllowed(url), false);
  } finally {
    globalThis.fetch = previousFetch;
    for (const name of ["NODE_ENV","KLASSE_NATIVE_PROCESSOR_URL","KLASSE_NATIVE_PROCESSOR_TOKEN"]) {
      if (old[name] === undefined) delete process.env[name]; else process.env[name] = old[name];
    }
  }
});
