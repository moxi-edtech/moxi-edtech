import { test, expect, type BrowserContext, type Page, type TestInfo } from "@playwright/test";
import { randomUUID } from "node:crypto";

// Deliberately separate from the ordinary fixture/visual suite. Run on an
// isolated portal backed by a disposable Supabase containing ONLY synthetic
// data and the exact enforced identity/finance candidates. No request mocks.
const env = (key: string) => {
  const value = process.env[key];
  if (!value) throw new Error("Missing isolated E2E configuration: " + key);
  return value;
};

test("real browser: TPA rematrícula, independent approval, resume and both prints", async ({ browser }, info) => {
  test.setTimeout(180_000);
  if (env("KLASSE_FINANCE_ISOLATED") !== "1") throw new Error("Explicit isolated-test opt-in required");
  const base = new URL(env("KLASSE_FINANCE_BASE_URL"));
  const database = new URL(env("NEXT_PUBLIC_SUPABASE_URL"));
  const loopback = ["localhost", "127.0.0.1", "[::1]"];
  if (!loopback.includes(base.hostname) || !loopback.includes(database.hostname)) {
    throw new Error("This write test accepts only a local disposable portal and Supabase.");
  }
  const school = env("KLASSE_FINANCE_SCHOOL");
  const student = env("KLASSE_FINANCE_STUDENT");
  const source = env("KLASSE_FINANCE_SOURCE");
  const year = env("KLASSE_FINANCE_YEAR");
  const destination = env("KLASSE_FINANCE_DESTINATION");
  const name = env("KLASSE_FINANCE_STUDENT_NAME");
  expect(name).toMatch(/^TESTE /);
  const roles = ["SECRETARY", "REVIEWER", "FOREIGN"] as const;
  const credentials = roles.map(role => ({email: env("KLASSE_FINANCE_" + role + "_EMAIL"), password: env("KLASSE_FINANCE_" + role + "_PASSWORD")}));
  expect(new Set(credentials.map(c => c.email.toLowerCase())).size).toBe(3);
  const contexts: BrowserContext[] = [];
  async function login(account: typeof credentials[number]) {
    const context = await browser.newContext({baseURL: base.origin, viewport: {width: 1440, height: 1000}});
    contexts.push(context);
    // Capture the OS print boundary only. All application print logic, audit
    // requests and the subsequent Chromium PDF rendering are real.
    await context.addInitScript(() => {
      (window as any).__klassePrintCalls = 0;
      window.print = () => { (window as any).__klassePrintCalls++; };
    });
    const page = await context.newPage();
    await page.goto("/login");
    await page.locator("#email").fill(account.email);
    await page.locator("#senha").fill(account.password);
    await page.locator('button[type="submit"]').click();
    await page.waitForURL(url => url.origin === base.origin && /^\/(redirect|escola\/|secretaria|admin|operacoes)/.test(url.pathname));
    return page;
  }
  const params = new URLSearchParams({aluno_id: student, matricula_id: source, ano_letivo_id: year, destino_turma_id: destination});
  const statusPath = "/api/secretaria/balcao/rematriculas/status?" + params;
  const balcaoPath = "/escola/" + encodeURIComponent(school) + "/secretaria/balcao?" + new URLSearchParams({alunoId: student, action: "reenrollment", ano_letivo_id: year});
  const reconcile = "/api/secretaria/balcao/rematriculas/reconcile";
  const reference = "FIX-TPA-" + randomUUID();
  async function status(page: Page) {
    const r = await page.request.get(statusPath);
    expect(r.status()).toBe(200);
    return r.json();
  }
  async function pdf(page: Page, path: string, kind: "recibo" | "comprovativo", info: TestInfo) {
    // Never follow a returned link outside the isolated portal.
    const url = new URL(path, base.origin);
    expect(url.origin).toBe(base.origin);
    const response = await page.goto(url.href);
    expect(response?.status()).toBe(200);
    await expect(page.getByText(name, {exact: true}).first()).toBeVisible();
    const print = page.getByRole("button", {name: kind === "recibo" ? "Imprimir recibo" : "Imprimir documento", exact: true});
    await expect(print).toBeVisible();
    if (kind === "comprovativo") {
      await expect(page.getByRole("heading", {name: "Comprovativo de Rematrícula"})).toBeVisible();
      await expect(page.getByText("Pagamentos Liquidados no Balcão", {exact: true})).toBeVisible();
    }
    const attempt = kind === "recibo" ? page.waitForResponse(r => new URL(r.url()).pathname === "/api/documentos/recibo/print-attempt" && r.request().method() === "POST") : null;
    await print.click();
    if (attempt) {
      const r = await attempt;
      expect(r.status()).toBe(200);
      expect((await r.json()).print_count).toBeGreaterThan(0);
    }
    await expect.poll(() => page.evaluate(() => (window as any).__klassePrintCalls)).toBe(1);
    await page.emulateMedia({media: "print"});
    const rendered = await page.pdf({format: "A4", printBackground: true, preferCSSPageSize: true});
    expect(rendered.subarray(0, 4).toString()).toBe("%PDF");
    expect(rendered.length).toBeGreaterThan(5000);
    await info.attach(kind + ".pdf", {body: rendered, contentType: "application/pdf"});
  }
  try {
    const secretary = await login(credentials[0]!);
    const reviewer = await login(credentials[1]!);
    const foreign = await login(credentials[2]!);
    const before = await status(secretary);
    expect(before.status).toBe("READY");
    expect(before.ano_letivo.id).toBe(year);
    expect(before.pedido).toBeNull();
    await secretary.goto(balcaoPath);
    await expect(secretary.getByText(name, {exact: true}).first()).toBeVisible();
    await secretary.getByRole("button", {name: "Continuar rematrícula", exact: true}).click();
    const wizard = secretary.locator("#balcao-rematricula-wizard");
    await expect(wizard).toBeVisible();
    await wizard.locator("#rematricula-contacto-encarregado").fill(env("KLASSE_FINANCE_SYNTHETIC_CONTACT"));
    await wizard.locator("#rematricula-turma-select").selectOption(destination);
    await wizard.getByRole("button", {name: "Rever cobrança", exact: true}).click();
    await wizard.getByRole("button", {name: "Continuar", exact: true}).click();
    await wizard.getByRole("button", {name: "TPA", exact: true}).click();
    await wizard.locator("#rematricula-ref-tpa").fill(reference);
    const submit = secretary.waitForResponse(r => new URL(r.url()).pathname === "/api/secretaria/balcao/rematriculas" && r.request().method() === "POST");
    await wizard.getByRole("button", {name: /^Confirmar rematrícula ·/}).click();
    const submitted = await submit;
    expect(submitted.status()).toBe(202);
    const pending = await submitted.json();
    expect(pending.code).toBe("PAYMENT_SETTLEMENT_REQUIRED");
    expect(pending.pedido_id).toMatch(/^[0-9a-f-]{36}$/);
    const complete = {pedido_id: pending.pedido_id, action: "complete"};
    const premature = await secretary.request.post(reconcile, {data: complete});
    expect(premature.status()).toBe(409);
    expect((await premature.json()).code).toBe("PAYMENT_NOT_SETTLED");
    const foreignAttempt = await foreign.request.post(reconcile, {data: complete});
    expect([403,404]).toContain(foreignAttempt.status());
    await reviewer.goto("/escola/" + encodeURIComponent(school) + "/financeiro/recebimentos");
    const row = reviewer.getByRole("row").filter({hasText: reference});
    await expect(row).toBeVisible();
    await expect(row).toContainText(name);
    await row.getByRole("button", {name: /Rever pedido|Ver comprovativo/}).click();
    await reviewer.getByRole("button", {name: "Validar e rever rematrícula", exact: true}).click();
    await expect.poll(async () => (await status(secretary)).reconciliation?.can_resume_paid_checkout, {timeout: 30_000}).toBe(true);
    await secretary.goto(balcaoPath);
    const resumed = secretary.waitForResponse(r => new URL(r.url()).pathname === reconcile && r.request().method() === "POST");
    await secretary.getByRole("button", {name: "Concluir matrícula já paga", exact: true}).click();
    const result = await resumed;
    expect(result.status()).toBe(200);
    const completed = await result.json();
    expect(completed.ok).toBe(true);
    expect(completed.pedido_id).toBe(pending.pedido_id);
    expect(completed.rematricula.turma_id).toBe(destination);
    expect(completed.rematricula.ano_letivo_id).toBe(year);
    expect(completed.recibo.ok).toBe(true);
    expect(completed.comprovante.ok).toBe(true);
    const again = await secretary.request.post(reconcile, {data: complete});
    expect(again.status()).toBe(200);
    const retry = await again.json();
    expect(retry.rematricula.matricula_id).toBe(completed.rematricula.matricula_id);
    expect(retry.recibo.doc_id).toBe(completed.recibo.doc_id);
    expect(retry.comprovante.docId).toBe(completed.comprovante.docId);
    await pdf(secretary, completed.recibo.print_url, "recibo", info);
    await pdf(secretary, completed.comprovante.printUrl, "comprovativo", info);
    for (const path of [completed.recibo.print_url, completed.comprovante.printUrl]) {
      const url = new URL(path, base.origin);
      expect(url.origin).toBe(base.origin);
      await foreign.goto(url.href);
      await expect(foreign.getByText(name, {exact: true})).toHaveCount(0);
      await expect(foreign.getByRole("button", {name: /Imprimir (recibo|documento)/})).toHaveCount(0);
    }
  } finally {
    await Promise.all(contexts.map(context => context.close()));
  }
});
