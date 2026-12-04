import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";
import { contrastRatio } from "./color-contrast.mjs";
const mod = process.env.PLAYWRIGHT_MODULE || "playwright";
const { chromium } = await import(mod.startsWith("/") ? pathToFileURL(mod).href : mod);
const browser = await chromium.launch({ headless: true });
const base = process.env.STORYBOOK_BASE_URL || "http://127.0.0.1:6006";
const year = Number(new Intl.DateTimeFormat("en", { year: "numeric", timeZone: "Africa/Luanda" }).format(new Date()));
const money = new Intl.NumberFormat("pt-AO", { style: "currency", currency: "AOA", maximumFractionDigits: 0 });
const fixture = {
  ok: true, movimentos: [], servicos: [],
  resumo: { saldo_consolidado: 15500, total_pago: 138500, total_pendente: 15500, em_dia: false },
  comprovativo_status: { pendentes: 2, ultimo_envio_em: "2026-12-03T22:51:00Z" },
  mensalidades: [
    { id: "review1", competencia: year + "-11", valor: 2000, status: "em_verificacao" },
    { id: "review2", competencia: year + "-12", valor: 2000, status: "em_verificacao" },
    { id: "next", competencia: (year + 1) + "-01", valor: 2000, status: "pendente", vencimento: (year + 1) + "-01-31" },
  ],
};
async function assertContrast(locator) {
  const pair = await locator.evaluate(el => {
    let surface = el;
    while (surface && getComputedStyle(surface).backgroundColor === "rgba(0, 0, 0, 0)") surface = surface.parentElement;
    return [getComputedStyle(el).color, getComputedStyle(surface || document.body).backgroundColor];
  });
  assert.ok(contrastRatio(...pair) >= 4.5, pair.join(" on "));
}
try {
  for (const width of [320, 390, 1280]) {
    const page = await browser.newPage({ viewport: { width, height: 844 } });
    let payload = fixture;
    await page.route("**/api/aluno/financeiro?*", route => route.fulfill({ json: payload }));
    await page.goto(base + "/?story=portal-finance-context");
    const summary = page.getByRole("region", { name: "Resumo financeiro" });
    await summary.getByText("Por pagar", { exact: true }).waitFor();
    assert.equal(await summary.count(), 1);
    assert.equal(await summary.locator("dt").count(), 2);
    assert.equal(await summary.locator("dd").first().textContent(), money.format(15500));
    assert.equal(await summary.locator("dd").last().textContent(), money.format(138500));
    const notice = page.getByRole("status", { name: "Comprovativos em verificação" });
    await notice.waitFor();
    assert.match(await notice.textContent(), /Último envio:/);
    assert.ok((await summary.boundingBox()).height < 155, "summary too tall");
    assert.ok((await notice.boundingBox()).height < 130, "notice too tall");
    assert.ok(await page.getByText("Próxima propina a pagar", { exact: true }).isVisible());
    assert.ok(await page.getByRole("button", { name: "Pagar propina", exact: true }).isVisible());
    for (const dark of [false, true]) {
      await page.evaluate(dark => document.documentElement.classList.toggle("dark", dark), dark);
      for (const loc of [summary.locator("dt").first(), summary.locator("dd").first(), notice.locator("p").first(), notice.locator("p").last()]) await assertContrast(loc);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), "horizontal overflow");
    }
    payload = { ...fixture, resumo: { saldo_consolidado: -500, total_pago: 2000, total_pendente: 0, em_dia: true }, comprovativo_status: { pendentes: 0, ultimo_envio_em: null } };
    await page.getByRole("button", { name: "Atualizar", exact: true }).click();
    await summary.getByText("Saldo a favor", { exact: true }).waitFor();
    assert.equal(await summary.locator("dd").last().textContent(), money.format(500));
    assert.equal(await notice.count(), 0);
    payload = { ...fixture, resumo: null, comprovativo_status: { pendentes: 1, ultimo_envio_em: null } };
    await page.getByRole("button", { name: "Atualizar", exact: true }).click();
    await summary.getByText("Dados indisponíveis", { exact: true }).waitFor();
    assert.equal(await summary.locator("dd").count(), 0);
    await notice.waitFor();
    assert.doesNotMatch(await notice.textContent(), /Último envio:/);
    await page.close();
  }
  console.log("FINANCE_SUMMARY_PASS — 320/390/1280 px, light/dark, positive/credit/missing summary, proof status");
} finally { await browser.close(); }
