import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  encodeVerifiedIdentityHeader,
  resolveVerifiedIdentitySecret,
  resolveVerifiedUser,
  tokenFingerprint,
  VERIFIED_IDENTITY_HEADER,
} from "../../../../packages/auth-middleware/src/index";

const SECRET = "test-secret";
const NOW = 1_800_000_000;
const tokenFor = (sub: string) =>
  `h.${Buffer.from(JSON.stringify({ sub, email: `${sub}@example.test` })).toString("base64url")}.sig-${sub}`;

async function headerFor(userId: string, token: string, tenantId: string | null = "esc-1", now = NOW) {
  return encodeVerifiedIdentityHeader({
    userId,
    email: `${userId}@example.test`,
    tenantId,
    role: "diretor",
    tokenFingerprint: await tokenFingerprint(token),
  }, SECRET, now);
}

function mockClient(opts: { sessionToken?: string | null; getUserId?: string | null; calls: string[] }) {
  return {
    auth: {
      getSession: async () => ({
        data: { session: opts.sessionToken ? { access_token: opts.sessionToken } : null },
        error: null,
      }),
      getUser: async () => {
        opts.calls.push("getUser");
        return { data: { user: opts.getUserId ? { id: opts.getUserId, email: "real@example.test" } : null }, error: null };
      },
    },
  } as never;
}

test("valid signed header bound to the session token replaces getUser", async () => {
  const calls: string[] = [];
  const token = tokenFor("u1");
  const result = await resolveVerifiedUser(
    mockClient({ sessionToken: token, getUserId: "u1", calls }),
    { headerValue: await headerFor("u1", token), secret: SECRET, nowSeconds: NOW + 10 },
  );
  assert.equal(result.source, "middleware");
  assert.equal(result.user.id, "u1");
  assert.equal(result.user.app_metadata.escola_id, "esc-1");
  assert.deepEqual(calls, []);
});

test("forged header is refused and falls back to getUser", async () => {
  const calls: string[] = [];
  const token = tokenFor("attacker");
  const forged = await encodeVerifiedIdentityHeader({
    userId: "victim", email: null, tenantId: "esc-1", role: "diretor",
    tokenFingerprint: await tokenFingerprint(token),
  }, "wrong-secret", NOW);
  const result = await resolveVerifiedUser(
    mockClient({ sessionToken: token, getUserId: "attacker", calls }),
    { headerValue: forged, secret: SECRET, nowSeconds: NOW + 10 },
  );
  assert.equal(result.source, "getUser");
  assert.equal(result.user.id, "attacker");
  assert.deepEqual(calls, ["getUser"]);
});

test("expired header falls back to getUser", async () => {
  const calls: string[] = [];
  const token = tokenFor("u1");
  const result = await resolveVerifiedUser(
    mockClient({ sessionToken: token, getUserId: "u1", calls }),
    { headerValue: await headerFor("u1", token, "esc-1", NOW - 3600), secret: SECRET, nowSeconds: NOW },
  );
  assert.equal(result.source, "getUser");
  assert.deepEqual(calls, ["getUser"]);
});

test("header bound to another user's token never impersonates (cross-user/tenant)", async () => {
  const calls: string[] = [];
  const victimToken = tokenFor("victim");
  const attackerToken = tokenFor("attacker");
  // Even a correctly signed header for the victim is useless with the
  // attacker's session: fingerprint binding forces the getUser path.
  const result = await resolveVerifiedUser(
    mockClient({ sessionToken: attackerToken, getUserId: "attacker", calls }),
    { headerValue: await headerFor("victim", victimToken, "esc-victim"), secret: SECRET, nowSeconds: NOW + 10 },
  );
  assert.equal(result.source, "getUser");
  assert.equal(result.user.id, "attacker");
  assert.deepEqual(calls, ["getUser"]);
});

test("absent header and missing production secret both fall back", async () => {
  const calls: string[] = [];
  const token = tokenFor("u1");
  const absent = await resolveVerifiedUser(
    mockClient({ sessionToken: token, getUserId: "u1", calls }),
    { headerValue: null, secret: SECRET, nowSeconds: NOW },
  );
  assert.equal(absent.source, "getUser");
  assert.equal(resolveVerifiedIdentitySecret({ NODE_ENV: "production" }), null);
  const noSecret = await resolveVerifiedUser(
    mockClient({ sessionToken: token, getUserId: "u1", calls }),
    { headerValue: await headerFor("u1", token), secret: null, nowSeconds: NOW + 10 },
  );
  assert.equal(noSecret.source, "getUser");
  assert.deepEqual(calls, ["getUser", "getUser"]);
});

test("bearer-bound header works without a session cookie", async () => {
  const calls: string[] = [];
  const token = tokenFor("u9");
  const result = await resolveVerifiedUser(
    mockClient({ sessionToken: null, getUserId: "u9", calls }),
    {
      headerValue: await headerFor("u9", token),
      secret: SECRET,
      authorization: `Bearer ${token}`,
      nowSeconds: NOW + 10,
    },
  );
  assert.equal(result.source, "middleware");
  assert.equal(result.user.id, "u9");
  assert.deepEqual(calls, []);
});

test("middleware always overwrites the inbound identity header (guard)", () => {
  const source = readFileSync(new URL("../../src/middleware.ts", import.meta.url), "utf8");
  // Inbound value stripped before any handler can see it.
  assert.match(source, /sanitizedHeaders\.delete\(VERIFIED_IDENTITY_HEADER\)/);
  // Pass-through rebuilds headers and deletes before setting the signed one.
  assert.match(source, /headers\.delete\(VERIFIED_IDENTITY_HEADER\)[\s\S]*headers\.set\(VERIFIED_IDENTITY_HEADER, encoded\)/);
  // Identity comes only from the rotation-validated scope, never the request.
  assert.match(source, /scope\.verifiedIdentity = state\?\.verifiedIdentity/);
  assert.doesNotMatch(source, /request\.headers\.get\(VERIFIED_IDENTITY_HEADER\)/);
  assert.equal(VERIFIED_IDENTITY_HEADER, "x-klasse-verified-identity");
});
