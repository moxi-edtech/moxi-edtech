import assert from "node:assert/strict";
import { test } from "node:test";
import { resolveInternalOrigin } from "../../src/lib/internal-origin.ts";

test("configured origin wins over a forged request Host", () => {
  assert.equal(
    resolveInternalOrigin("https://evil.example/api", { INTERNAL_APP_ORIGIN: "https://app.klasse.ao" }),
    "https://app.klasse.ao",
  );
  assert.equal(
    resolveInternalOrigin("https://evil.example/api", { NEXT_PUBLIC_APP_URL: "https://app.klasse.ao/path" }),
    "https://app.klasse.ao",
  );
});

test("unconfigured deployments only trust loopback, Vercel or an explicit allowlist", () => {
  assert.equal(resolveInternalOrigin("http://localhost:3000/api", {}), "http://localhost:3000");
  assert.equal(resolveInternalOrigin("http://127.0.0.1:3000/api", {}), "http://127.0.0.1:3000");
  assert.equal(
    resolveInternalOrigin("https://my-app.vercel.app/api", { VERCEL_URL: "my-app.vercel.app" }),
    "https://my-app.vercel.app",
  );
  assert.equal(
    resolveInternalOrigin("https://app.klasse.ao/api", {
      KLASSE_INTERNAL_ORIGINS: "https://admin.klasse.ao, https://app.klasse.ao",
    }),
    "https://app.klasse.ao",
  );
  assert.throws(() => resolveInternalOrigin("https://evil.example/api", {}), /INTERNAL_ORIGIN_UNTRUSTED/);
});

test("invalid or insecure configured origins fail closed", () => {
  assert.throws(
    () => resolveInternalOrigin("https://evil.example/api", { NEXT_PUBLIC_APP_URL: "http://evil.example" }),
    /INTERNAL_ORIGIN_INVALID/,
  );
  assert.throws(
    () => resolveInternalOrigin("https://evil.example/api", { INTERNAL_APP_ORIGIN: "not-a-url" }),
    /INTERNAL_ORIGIN_INVALID/,
  );
  assert.throws(
    () => resolveInternalOrigin("not-a-url", {}),
    /INTERNAL_ORIGIN_INVALID/,
  );
});
