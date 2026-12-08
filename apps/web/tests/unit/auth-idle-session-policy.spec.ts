import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { IDLE_TIMEOUT_OPTIONS, normalizeIdleTimeout, getAutoLockMs } from "../../src/lib/auth/session-idle-policy";

test("unset, disabled and malformed user preferences never arm automatic locking", () => {
  for (const value of [undefined, null, 0, false, "", "15", -5, 1, 999, NaN, Infinity, {}]) {
    assert.equal(normalizeIdleTimeout(value), 0);
    assert.equal(getAutoLockMs(value), null);
  }
});

test("all existing explicitly configured timeouts remain supported", () => {
  assert.equal(IDLE_TIMEOUT_OPTIONS[0].value, 0);
  for (const minutes of [5, 15, 30, 60, 240]) {
    assert.equal(normalizeIdleTimeout(minutes), minutes);
    assert.equal(getAutoLockMs(minutes), minutes * 60_000);
  }
});

test("provider disables only automatic timer, retains manual lock, presence and persisted settings", () => {
  const source = readFileSync(new URL("../../src/components/session/SessionLockProvider.tsx", import.meta.url), "utf8");
  assert.equal((source.match(/normalizeIdleTimeout\(metadata\.idle_timeout\)/g) || []).length, 2);
  assert.match(source, /autoLockMs === null \? null : window\.setInterval/);
  assert.match(source, /if \(interval !== null\) window\.clearInterval\(interval\)/);
  assert.match(source, /if \(autoLockMs === null\) setWarningVisible\(false\)/);
  assert.match(source, /data: \{ idle_timeout: minutes \}/);
  assert.equal((source.match(/IDLE_TIMEOUT_OPTIONS\.map/g) || []).length, 2);
  assert.match(source, /lockRef\.current\(\)/);
  assert.match(source, /supabase\.rpc\("klasse_touch_presence"\)/);
  assert.match(source, /if \(excluded \|\| !user \|\| locked\) return;/);
});
