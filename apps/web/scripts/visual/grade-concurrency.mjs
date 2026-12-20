import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";
const moduleName = process.env.PLAYWRIGHT_MODULE || "playwright";
const { chromium } = await import(moduleName.startsWith("/") ? pathToFileURL(moduleName).href : moduleName);
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_EXECUTABLE || undefined });
try {
  for (const max of [10, 20]) {
    const page = await browser.newPage();
    const requests = [];
    await page.route("**/fixture/grade-save", route => { requests.push(route); });
    await page.goto((process.env.STORYBOOK_BASE_URL || "http://127.0.0.1:6006") + "/grade-concurrency.html");
    if (max === 10) await page.getByText("Usar dez valores").click();
    const input = page.locator('input[inputmode="decimal"]').first();
    const save = page.getByText("Guardar agora");
    const waitForCount = async count => {
      for (let i = 0; requests.length < count && i < 100; i++) await page.waitForTimeout(50);
      assert.equal(requests.length, count);
    };
    await input.fill("4");
    await save.click();
    await waitForCount(1);
    await input.fill(String(max));
    await save.click();
    await page.waitForTimeout(900);
    assert.equal(requests.length, 1, "Autosave e Guardar devem partilhar o pedido em curso");
    await requests[0].fulfill({status: 200, body: "{}"});
    await waitForCount(2);
    const batch = requests[1].request().postDataJSON();
    assert.deepEqual(batch.map(row => [row.id, row.mac1]), [["A", max]]);
    await requests[1].fulfill({status: 409, body: "{}"});
    await page.getByText("Falha ao guardar", {exact:true}).first().waitFor();
    await save.click();
    await waitForCount(3);
    assert.equal(requests[2].request().postDataJSON()[0].mac1, max);
    await requests[2].fulfill({status: 200, body: "{}"});
    await page.getByText("Guardado", {exact:true}).first().waitFor();
    assert.equal(await input.inputValue(), String(max));
    await page.close();
    console.log("Autosave, gravação manual e repetição confirmados na escala", max);
  }
  const mobile = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const saved = new Map();
  await mobile.route("**/fixture/grade-save", async route => {
    for (const row of route.request().postDataJSON()) saved.set(row.id, row);
    await route.fulfill({ status: 200, body: "{}" });
  });
  await mobile.goto((process.env.STORYBOOK_BASE_URL || "http://127.0.0.1:6006") + "/grade-concurrency.html");
  const macA = mobile.getByRole("textbox", { name: "MAC de Aluno A" });
  const nptA = mobile.getByRole("textbox", { name: "NPT de Aluno A" });
  const macB = mobile.getByRole("textbox", { name: "MAC de Aluno B" });
  await macA.fill("12");
  await macA.press("Enter");
  assert.equal(await nptA.evaluate(input => document.activeElement === input), true, "Next transfers focus to the next assessment");
  await nptA.fill("14");
  await mobile.getByRole("button", { name: "Próxima nota depois de NPT de Aluno A" }).tap();
  assert.equal(await macB.evaluate(input => document.activeElement === input), true, "Touch transfers focus across students");
  for (let i=0; saved.get("A")?.npt1 !== 14 && i<100; i++) await mobile.waitForTimeout(50);
  assert.deepEqual([saved.get("A")?.mac1, saved.get("A")?.npt1], [12, 14]);
  await mobile.close();
} finally { await browser.close(); }
