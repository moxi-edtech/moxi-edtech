// Read-only synthetic production availability check. Never use a real school account.
import { chromium } from "playwright";
import assert from "node:assert/strict";
const origin = "https://app.klasse.ao";
const authOrigin = "https://auth.klasse.ao";
const school = process.env.KLASSE_PROBE_SCHOOL;
const identifier = process.env.KLASSE_PROBE_IDENTIFIER;
const password = process.env.KLASSE_PROBE_PASSWORD;
const limit = 15_000;
assert.ok(school === "escola-klasse" && identifier && password, "Missing dedicated synthetic professor fixture");
const target = origin + "/escola/" + school + "/professor";
let stage = "public-health";
let browser;
try {
  const start = Date.now();
  const health = await fetch(origin + "/api/health", { redirect:"error", signal:AbortSignal.timeout(limit), cache:"no-store" });
  assert.equal(health.status, 200);
  console.log(stage + " ok " + (Date.now()-start) + "ms");
  stage = "central-auth";
  browser = await chromium.launch({headless:true});
  const context = await browser.newContext();
  const page = await context.newPage();
  page.setDefaultTimeout(limit);
  const loginStart = Date.now();
  await page.goto(origin + "/login", {waitUntil:"domcontentloaded",timeout:limit});
  await page.waitForURL(u => u.origin === authOrigin && u.pathname === "/login", {timeout:limit});
  await page.locator('input[name="identifier"]').fill(identifier);
  await page.locator('input[name="password"]').fill(password);
  await page.locator('button[type="submit"]').click();
  await page.waitForURL(u => u.origin === origin && u.pathname.startsWith("/escola/"+school+"/"), {timeout:30_000});
  console.log(stage + " ok " + (Date.now()-loginStart) + "ms");
  stage = "authenticated-page";
  const pageStart = Date.now();
  const response = await page.goto(target,{waitUntil:"domcontentloaded",timeout:limit});
  assert.equal(response?.status(),200);
  assert.equal(new URL(page.url()).origin,origin);
  assert.equal(new URL(page.url()).pathname,new URL(target).pathname);
  assert.ok(!await page.locator('input[name="password"]').count());
  console.log(stage + " ok " + (Date.now()-pageStart) + "ms");
  stage = "authenticated-api";
  const apiStart = Date.now();
  const api = await context.request.get(origin + "/api/professor/notas/reabertura", {maxRedirects:0,timeout:limit});
  assert.equal(api.status(),200);
  assert.match(api.headers()["content-type"] ?? "", /application\/json/);
  console.log(stage + " ok " + (Date.now()-apiStart) + "ms");
  await context.close();
} catch {
  // Never print exception details, browser screenshots, HTML, cookies or credentials.
  console.error("KLASSE availability probe failed: " + stage);
  process.exitCode = 1;
} finally {
  await browser?.close();
}
