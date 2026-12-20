import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";
import { createClient } from "@supabase/supabase-js";
import { randomUUID } from "node:crypto";

const modulePath = process.env.PLAYWRIGHT_MODULE;
if (!modulePath) throw new Error("PLAYWRIGHT_MODULE must refer to the isolated pinned Playwright install.");
const { chromium } = await import(pathToFileURL(modulePath).href);

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
  const key = process.env.WARP_SWR_LOCAL_SERVICE_ROLE_KEY ?? "";
  if (new URL(url).hostname !== "127.0.0.1" || !key) throw new Error("Expected isolated loopback GoTrue.");
  const admin = createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } });
  const email = `warp-swr-${randomUUID()}@fixture.invalid`;
  const password = randomUUID();
  const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (error || !data.user) throw new Error("Could not create disposable GoTrue actor.");
  const initialUser = data.user.id;

  const browser = await chromium.launch();
  const page = await browser.newPage();
  const base = "http://127.0.0.1:4797";
  page.setDefaultTimeout(8000);
  const expectText = async (label, value) => {
    await page.waitForFunction(([label, value]) => document.querySelector(`[aria-label="${label}"]`)?.textContent === value, [label, value]);
  };
  const waitUntil = async (condition, description) => {
    for (let n = 0; n < 80; n++) {
      if (condition()) return;
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    throw new Error(description);
  };
  let requests = 0;
  let releaseFirst = () => {};
  const firstHeld = new Promise(resolve => { releaseFirst = resolve; });
  const verified = [];
  const failures = [];
  page.on("requestfailed", request => {
    if (request.url().includes("/api/warp-swr/read")) failures.push(request.failure()?.errorText ?? "unknown");
  });
  await page.route("**/api/warp-swr/read?*", async route => {
    const attempt = ++requests;
    const proof = await route.fetch();
    if (proof.ok() && (await proof.json()).authenticated === true) verified.push(attempt);
    else { await route.fulfill({ status: 401, json: { error: "not authenticated" } }); return; }
    if (attempt === 1) await firstHeld;
    const response = attempt === 3
      ? { status: 403, json: { label: "must-not-render" } }
      : { status: 200, json: { label: `read-${attempt}` } };
    try { await route.fulfill(response); }
    catch (e) { if (attempt !== 1) throw e; } // The old request may already have been aborted by the browser.
  });

  try {
    await page.goto(base);
    await expectText("Auth state", "signed out");
    assert.equal((await page.request.get(base + "/api/warp-swr/read?student=a")).status(), 401);
    assert.equal(requests, 0);

    const signIn = () => page.evaluate(async ({ email, password }) => window.fixtureAuth.signIn(email, password), { email, password });
    assert.deepEqual(await signIn(), { userId: initialUser, newSession: true });
    await waitUntil(() => verified.length === 1, "first signed session confirmed by GoTrue");

    // New signed session of the SAME user is the important distinction.
    assert.deepEqual(await signIn(), { userId: initialUser, newSession: true });
    await expectText("Cache payload", "read-2");
    await waitUntil(() => failures.some(value => value.includes("ABORTED")), "first request aborted");
    releaseFirst();
    await expectText("Cache payload", "read-2");
    assert.deepEqual(verified, [1, 2]);

    await page.getByRole("button", { name: "Refresh twice" }).click();
    await page.getByLabel("Cache error").filter({ hasText: "403" }).waitFor();
    await expectText("Cache payload", "read-2");
    assert.equal(requests, 3);

    await page.getByRole("button", { name: "Refresh twice" }).click();
    await expectText("Cache payload", "read-4");
    await page.getByRole("button", { name: "Switch student" }).click();
    await expectText("Cache payload", "read-5");
    assert.deepEqual(verified, [1, 2, 3, 4, 5]);

    await page.evaluate(() => window.fixtureAuth.signOut());
    await expectText("Auth state", "signed out");
    await page.getByLabel("Cache payload").waitFor({ state: "detached" });
    assert.equal((await page.request.get(base + "/api/warp-swr/read?student=a")).status(), 401);
  } finally {
    releaseFirst();
    await page.unrouteAll({ behavior: "wait" });
    await browser.close();
    const cleanup = await admin.auth.admin.deleteUser(initialUser);
    if (cleanup.error) throw new Error("Could not delete disposable GoTrue actor.");
  }
console.log("Mounted SWR with signed GoTrue sessions: cache epoch, aborted old response, 403 retry, student switch and logout passed.");
