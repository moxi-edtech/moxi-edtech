#!/usr/bin/env node
// Browser contract tests: only synthetic state, no real auth/API calls.
import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";
const modulePath = process.env.PLAYWRIGHT_MODULE || "playwright";
const { chromium } = await import(modulePath.startsWith("/") ? pathToFileURL(modulePath).href : modulePath);
const browser = await chromium.launch({headless:true,...(process.env.PERF_CHROME_PATH?{executablePath:process.env.PERF_CHROME_PATH}:{})});
const page = await browser.newPage({viewport:{width:1366,height:768}});
const base = process.env.PERF_BASE_URL || "http://127.0.0.1:6016";
const nativos = [];
page.on("dialog", dialog => { nativos.push(dialog.type()); void dialog.accept(); });
const responder = nome => page.locator("[data-balcao-saida]").getByRole("button", { name: nome }).click();
try {
  await page.goto(base+"/?story=balcao-retention");
  const go = async action => page.getByTestId("go-"+action).click();
  const draft = action => page.getByTestId("draft-"+action);
  assert.equal(await page.getByTestId("has-unsaved").innerText(),"false", "pristine form must not show a warning");
  await page.getByTestId("programmatic-payment").click();
  await page.waitForFunction(() => document.querySelector('[data-testid="has-unsaved"]')?.textContent === 'true');
  await page.getByTestId("clear-payment").click();
  await page.waitForFunction(() => document.querySelector('[data-testid="has-unsaved"]')?.textContent === 'false');
  // In-flight submission cannot change student or discard the draft.
  await draft("payment").fill("Pendência de teste");
  await page.getByTestId("submitting-payment").click();
  await page.waitForFunction(() => document.querySelector('[data-testid="is-submitting"]')?.textContent === 'true');
  await page.getByTestId("switch-student").click();
  assert.match(await page.getByTestId("actor-context").innerText(),/student-a/);
  await page.getByTestId("failure-payment").click();
  assert.equal(await draft("payment").inputValue(),"Pendência de teste", "error must not clear pending form");
  await page.getByTestId("clear-payment").click();
  await page.waitForFunction(() => document.querySelector('[data-testid="has-unsaved"]')?.textContent === 'false');
  await draft("payment").fill("Seleção de pagamento pendente, sintética");
  await page.getByTestId("file-payment").setInputFiles({name:"comprovativo-fixture.txt",mimeType:"text/plain",buffer:Buffer.from("FICTIONAL RECEIPT")});
  await go("document");
  await draft("document").fill("Declaração sintética");
  await go("enrollment");
  assert.match(await page.getByTestId("target-enrollment").innerText(),/aluno-alvo não selecionado/);
  assert.match(await page.getByTestId("actor-context").innerText(),/student-a/);
  await go("payment");
  assert.equal(await draft("payment").inputValue(),"Seleção de pagamento pendente, sintética");
  assert.equal(await page.getByTestId("file-payment").evaluate(el => el.files?.[0]?.name),"comprovativo-fixture.txt");
  await go("document");
  assert.equal(await draft("document").inputValue(),"Declaração sintética");
  assert.equal(await page.getByTestId("has-unsaved").innerText(),"true");
  await page.getByTestId("server-confirmed-save").click();
  await page.waitForFunction(() => document.querySelector('[data-testid="has-unsaved"]')?.textContent === 'true');
  assert.equal(await draft("document").inputValue(),"Declaração sintética", "successful save must not remount the form");
  await go("payment");
  await page.getByTestId("server-confirmed-save").click();
  await page.waitForFunction(() => document.querySelector('[data-testid="has-unsaved"]')?.textContent === 'false');
  await go("document");
  await draft("document").fill("Novo rascunho não guardado");
  await page.getByTestId("server-confirmed-mutation").click();
  assert.equal(await draft("document").inputValue(),"Novo rascunho não guardado", "background revision must not discard dirty form");
  await page.getByTestId("switch-student").click();
  await responder("Continuar aqui");
  assert.match(await page.getByTestId("actor-context").innerText(),/student-a/, "dismissed confirmation must keep student");
  await page.getByTestId("switch-student").click();
  await responder("Trocar sem guardar");
  await page.getByTestId("actor-context").getByText("student-b").waitFor();
  assert.equal(await draft("payment").inputValue(),"", "old student's draft must not appear for a new student");
  for (const kind of ["switch-polo","switch-school","switch-user"]) {
    await draft("payment").fill("Rascunho anterior, não reutilizar");
    await page.waitForFunction(() => document.querySelector('[data-testid="has-unsaved"]')?.textContent === "true");
    await page.getByTestId(kind).click();
    await responder("Trocar sem guardar");
    await page.waitForFunction(() => document.querySelector('[data-testid="has-unsaved"]')?.textContent === "false");
    assert.equal(await draft("payment").inputValue(),"",kind+" must isolate memory cache");
  }
  await draft("payment").fill("Não perder no unload");
  // React reports controlled state through an effect, not synchronously with fill().
  await page.waitForFunction(() => document.querySelector('[data-testid="has-unsaved"]')?.textContent === 'true');
  assert.equal(await page.getByTestId("has-unsaved").innerText(),"true");
  const avisaAoRecarregar=()=>page.evaluate(()=>{
    const event=new Event("beforeunload",{cancelable:true});
    window.dispatchEvent(event);
    return event.defaultPrevented;
  });
  assert.equal(await avisaAoRecarregar(),false,"a draft alone never opens a browser warning");
  await page.getByTestId("submitting-payment").click();
  await page.waitForFunction(() => document.querySelector('[data-testid="is-submitting"]')?.textContent === 'true');
  assert.equal(await avisaAoRecarregar(),true,"a write in flight keeps the browser warning");
  assert.deepEqual(nativos,[],"questions are drawn in the page");
  console.log("PASS: pristine/reverted state, programmatic change, attachment, submitting lock, failed save retention, confirmed save, identity isolation and unload");
} finally {
  await browser.close();
}
