// Authenticated staging smoke. Deliberately fails without explicit fixtures;
// never logs cookies or stores screenshots containing student data.
import assert from "node:assert/strict";
const env = process.env;
for (const key of ["PLAYWRIGHT_MODULE","KLASSE_ROUTE_TEST_BASE_URL","KLASSE_ROUTE_TEST_STORAGE_STATE","KLASSE_ROUTE_TEST_SCHOOL","KLASSE_ROUTE_TEST_ACTIVITY_ID","KLASSE_ROUTE_TEST_TURMA_ID"]) {
  assert.ok(env[key], "Missing " + key);
}
const origin = new URL(env.KLASSE_ROUTE_TEST_BASE_URL);
assert.notEqual(origin.hostname, "app.klasse.ao", "Run on a protected staging deployment, not production");
assert.equal(origin.pathname, "/");
const school = env.KLASSE_ROUTE_TEST_SCHOOL;
assert.match(school,/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/);
const { chromium } = await import(env.PLAYWRIGHT_MODULE);
const pages = [
  "", "/atividades", "/calendario", "/fluxos", "/frequencias", "/intervencoes",
  "/materiais", "/notas", "/perfil", "/planos-aula", "/provas",
  "/atividades/" + env.KLASSE_ROUTE_TEST_ACTIVITY_ID, "/turmas/" + env.KLASSE_ROUTE_TEST_TURMA_ID + "/horario"
];
const browser = await chromium.launch({headless:true});
try {
  for (const [name, viewport] of [["desktop",{width:1440,height:900}],["mobile",{width:390,height:844}]]) {
    const context = await browser.newContext({viewport,storageState:env.KLASSE_ROUTE_TEST_STORAGE_STATE,isMobile:name==="mobile",hasTouch:name==="mobile"});
    const page = await context.newPage();
    const invalid = [];
    page.on("request", req => { const url = new URL(req.url()); if (url.origin === origin.origin && /\/undefined(?:\/|$)/.test(url.pathname)) invalid.push(url.pathname); });
    try {
      for (const suffix of pages) {
        const canonical = "/escola/" + school + "/professor" + suffix;
        for (const entry of ["/professor" + suffix,canonical]) {
          const url = new URL(entry + "?route_smoke=1",origin);
          const response = await page.goto(url.toString(),{waitUntil:"domcontentloaded"});
          assert.ok(response?.ok(), name + " " + entry + " status " + response?.status());
          await page.waitForURL(u => u.pathname === canonical && u.searchParams.get("route_smoke") === "1");
          const reload = await page.reload({waitUntil:"domcontentloaded"});
          assert.ok(reload?.ok(), name + " reload " + canonical);
          assert.equal(new URL(page.url()).pathname, canonical);
          assert.equal(new URL(page.url()).searchParams.get("route_smoke"), "1");
        }
      }
      assert.deepEqual(invalid, [], name + " undefined request");
      const missing = await page.goto(new URL("/escola/"+school+"/professor/route-smoke-nonexistent",origin).toString());
      assert.equal(missing?.status(),404);
      const endpoint = await context.request.get(new URL("/api/professor/route-smoke-nonexistent",origin).toString());
      assert.equal(endpoint.status(),404);
      assert.equal((await endpoint.json()).code,"ENDPOINT_NOT_FOUND");
      const missingActivity = await context.request.get(new URL("/api/professor/atividades/00000000-0000-4000-8000-000000000000",origin).toString());
      assert.equal(missingActivity.status(),404);
      assert.ok(missingActivity.headers()["x-correlation-id"]);
      console.log(name + ": " + pages.length + " routes × legacy/canonical/reload + 404 classifications");
    } finally { await context.close(); }
  }
} finally { await browser.close(); }
