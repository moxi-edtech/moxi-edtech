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
  const writes = [];
  await mobile.route("**/fixture/grade-save", route => { writes.push(route); });
  await mobile.goto((process.env.STORYBOOK_BASE_URL || "http://127.0.0.1:6006") + "/grade-concurrency.html");
  const progress = mobile.getByRole("progressbar", {name:"Alunos com notas guardadas"});
  const waitForWrite = async count => {
    for(let i=0; writes.length<count && i<100;i++) await mobile.waitForTimeout(50);
    assert.equal(writes.length,count);
  };
  await mobile.getByRole("button", { name: "Editar MAC de Aluno A" }).tap();
  const field = mobile.getByRole("textbox",{name:"Nota em edição"});
  await field.fill("23");
  await field.press("Enter");
  await mobile.getByRole("alert").filter({hasText:"Nota entre 0 e 20."}).waitFor();
  assert.equal(writes.length,0);
  await field.fill("12");
  await field.press("Enter");
  await mobile.getByText("Aluno A · NPT",{exact:true}).waitFor();
  const handle = await field.elementHandle();
  await waitForWrite(1);
  await writes[0].fulfill({status:200,body:"{}"});
  assert.equal(await progress.getAttribute("aria-valuenow"),"0","a partial student is not complete");
  await field.fill("14");
  const beforeNext = await field.boundingBox();
  assert.ok(beforeNext, "editor is visible before advancing");
  await field.evaluate(input=>{
    input.dataset.stableKeyboard = "true";
    const scrollPoints = () => {
      const values = [window.scrollY];
      for (let parent=input.parentElement; parent; parent=parent.parentElement) values.push(parent.scrollTop);
      return values;
    };
    input.dataset.beforeNextScroll = JSON.stringify(scrollPoints());
  });
  await mobile.getByRole("button",{name:"Seguinte",exact:true}).tap();
  await mobile.getByText("Aluno B · MAC",{exact:true}).waitFor();
  const afterNext = await field.boundingBox();
  assert.ok(afterNext && Math.abs(afterNext.y - beforeNext.y) <= 1, "the numeric field must not move between students");
  assert.equal(await field.evaluate(input=>{
    const values = [window.scrollY];
    for (let parent=input.parentElement; parent; parent=parent.parentElement) values.push(parent.scrollTop);
    return input.dataset.stableKeyboard==="true" && input.dataset.beforeNextScroll===JSON.stringify(values) && document.activeElement===input;
  }),true,"no page/drawer scroll, input remount or focus loss on Seguinte");
  assert.equal(await mobile.getByText("No servidor",{exact:true}).count(),0);
  assert.equal(await field.evaluate((node, previous)=>node === previous && document.activeElement === node,handle),true,"the same field keeps focus");
  await waitForWrite(2);
  assert.deepEqual(writes[1].request().postDataJSON().map(row=>[row.id,row.mac1,row.npt1]),[["A",12,14]]);
  assert.equal(await progress.getAttribute("aria-valuenow"),"0","an in-flight grade does not complete the student");
  await writes[1].fulfill({status:200,body:"{}"});
  await mobile.waitForFunction(()=>document.querySelector('[role="progressbar"]')?.getAttribute("aria-valuenow")==="1");
  await mobile.close();
} finally { await browser.close(); }
