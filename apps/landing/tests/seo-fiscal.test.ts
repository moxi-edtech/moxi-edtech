import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { test } from 'node:test'
import { pageMetadata, publicPages, SITE_URL } from '../app/data/seo'
import { FISCAL_MONTHLY_KZ, FISCAL_PRICE_LABEL, fiscalPlanContact, planQuote } from '../app/data/fiscal-offer'
import { STUDENT_BANDS } from '../app/lib/lead-profile'
import sitemap from '../app/sitemap'
import robots from '../app/robots'
import { registerHooks, stripTypeScriptTypes } from 'node:module'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

// Node 24 CI executes TypeScript directly. The landing is ESM while the
// shared pricing file is outside its package scope, and Node has no CSS
// module loader. Adapt those two imports only; the actual component and
// price calculation remain real code.
const hooks = registerHooks({
  load(url, context, nextLoad) {
    if (url.endsWith('/PricingSection.module.css')) {
      return { format: 'module', source: 'export default new Proxy({}, { get: (_, key) => String(key) })', shortCircuit: true }
    }
    if (url.endsWith('/packages/commercial-pricing.ts')) {
      const source = stripTypeScriptTypes(readFileSync(new URL(url), 'utf8'), { mode: 'strip' })
      return { format: 'module', source, shortCircuit: true }
    }
    return nextLoad(url, context)
  },
})
const { pricingPlans } = await import('../app/data/landing')
const { premiumMonthlyQuote } = await import('../../../packages/commercial-pricing')
const { PricingPlanCard, PricingSection } = await import('../app/components/landing/sections/PricingSection')
hooks.deregister()

test('sitemap and every public metadata entry use the same unique canonical URLs', () => {
  const pages = sitemap()
  assert.equal(pages.length, 17)
  assert.equal(new Set(pages.map(p => p.url)).size, pages.length)
  for (const path of Object.keys(publicPages) as (keyof typeof publicPages)[]) {
    const metadata = pageMetadata(path)
    const url = new URL(path, SITE_URL).href
    const file = path === '/' ? '../app/(home)/page.tsx' : path.startsWith('/ebook') ? '../app' + path + '/page.tsx' : '../app/(site)' + path + '/page.tsx'
    assert.ok(existsSync(new URL(file, import.meta.url)), path)
    assert.equal(metadata.alternates?.canonical, url)
    assert.equal((metadata.openGraph as { url?: string }).url, url)
    assert.equal(metadata.twitter?.title, metadata.title)
    assert.ok(pages.some(p => p.url === url && p.lastModified === undefined))
  }
  assert.ok(!pages.some(p => new URL(p.url).pathname.startsWith('/obrigado') || new URL(p.url).pathname === '/login'))
  assert.equal(robots().sitemap, SITE_URL + '/sitemap.xml')
  for (const route of ['','/demonstracao','/diagnostico']) assert.match(readFileSync(new URL('../app/obrigado'+route+'/page.tsx', import.meta.url), 'utf8'), /index:\s*false/)
})

test('all fiscal selections add the advertised 10,000 Kz each month without discounting fiscal', () => {
  assert.equal(FISCAL_MONTHLY_KZ, 10000)
  assert.equal(FISCAL_PRICE_LABEL, '10.000 Kz')
  for (const plan of pricingPlans) {
    const monthly = planQuote(plan.price, plan.annualPaidMonths, false, false)
    const fiscal = planQuote(plan.price, plan.annualPaidMonths, false, true)
    const annual = planQuote(plan.price, plan.annualPaidMonths, true, false)
    const annualFiscal = planQuote(plan.price, plan.annualPaidMonths, true, true)
    assert.equal(fiscal.displayedMonthly - monthly.displayedMonthly, 10000, plan.name)
    assert.equal(annualFiscal.annualTotal - annual.annualTotal, 120000, plan.name)
    assert.equal(annualFiscal.displayedMonthly - annual.displayedMonthly, 10000, plan.name)
    assert.equal(annualFiscal.annualSavings, annual.annualSavings, plan.name)
  }
  const base = premiumMonthlyQuote(1750)
  assert.equal(planQuote(base, 10, false, true).displayedMonthly, base + 10000)
  assert.equal(planQuote(80000, 10, true, true).annualTotal, 920000)
})

test('fiscal interest URL is a contact, not checkout or fiscal activation', () => {
  const selected = new URL(fiscalPlanContact('Essencial', false, 920000, 90000))
  assert.equal(selected.hostname, 'wa.me')
  assert.equal(selected.pathname, '/244933349106')
  assert.match(selected.searchParams.get('text')!, /Essencial com facturação electrónica.*90\.000 Kz\/mês/)
  const annual = new URL(fiscalPlanContact('Premium', true, 1730000, 171000, 1750))
  assert.match(annual.searchParams.get('text')!, /Premium \(1750 alunos\).*1\.730\.000 Kz\/ano/)
})

test('commercial SEO pages use the canonical demo form and app URL', () => {
  for (const path of ['/sistema-de-gestao-escolar','/gestao-de-propinas','/matriculas-escolares','/notas-escolares','/presencas-escolares','/secretaria-escolar','/financeiro-escolar']) {
    const source = readFileSync(new URL('../app/(site)' + path + '/page.tsx', import.meta.url), 'utf8')
    assert.ok(source.includes('href="/demonstracao"'), path)
    assert.ok(!source.includes('href="/#contacto"'), path)
    assert.ok(!source.includes('href="/login"'), path)
    assert.ok(!source.includes('Intenção de pesquisa'), path)
  }
})


test('actual pricing cards render the fiscal quote and only a contact CTA when selected', () => {
  const plan = pricingPlans[0]
  const base = renderToStaticMarkup(createElement(PricingPlanCard, { plan, appUrl: 'https://app.klasse.ao', billing: 'monthly', includeFiscal: false, onToggleFiscal: () => {} }))
  const withFiscal = renderToStaticMarkup(createElement(PricingPlanCard, { plan, appUrl: 'https://app.klasse.ao', billing: 'monthly', includeFiscal: true, onToggleFiscal: () => {} }))
  const annual = renderToStaticMarkup(createElement(PricingPlanCard, { plan, appUrl: 'https://app.klasse.ao', billing: 'annual', includeFiscal: true, onToggleFiscal: () => {} }))
  assert.match(base, /80\.000<\/span>/)
  assert.match(base, /app\.klasse\.ao\/onboarding\?plano=essencial/)
  assert.match(withFiscal, /90\.000<\/span>/)
  assert.match(withFiscal, /Facturação electrónica<\/span><strong>✓ Incluída<\/strong>/)
  assert.match(withFiscal, /aria-pressed="true"/)
  assert.match(base, /aria-pressed="false"/)
  assert.match(withFiscal, /wa\.me\/244933349106/)
  assert.doesNotMatch(withFiscal, /app\.klasse\.ao\/onboarding/)
  assert.match(annual, /920\.000 Kz facturados por ano/)
  assert.match(annual, /Poupe 160\.000 Kz\/ano/)
  const section = renderToStaticMarkup(createElement(PricingSection, { intro: 'Planos', note: 'Nota', appUrl: 'https://app.klasse.ao' }))
  assert.equal((section.match(/Incluir facturação electrónica/g) || []).length, 3)
  assert.equal((section.match(/aria-pressed="false"/g) || []).length, 3)
  for (const name of ['Essencial', 'Profissional', 'Premium']) {
    assert.ok(section.includes('aria-label="Facturação electrónica no plano ' + name + '"'))
  }
  assert.match(section, /10\.000 Kz/)
  assert.equal((section.match(/<article /g) || []).length, 3)
  assert.doesNotMatch(section, /Módulo complementar|sob consulta/)
})


test('fiscal selection changes only the selected card, not the other plans', () => {
  const selected = pricingPlans.map(plan => renderToStaticMarkup(createElement(PricingPlanCard, {
    plan, appUrl: 'https://app.klasse.ao', billing: 'monthly',
    includeFiscal: plan.slug === 'pro', onToggleFiscal: () => {},
  })))
  assert.match(selected[0], /80\.000<\/span>/)
  assert.match(selected[0], /app\.klasse\.ao\/onboarding\?plano=essencial/)
  assert.match(selected[1], /150\.000<\/span>/)
  assert.match(selected[1], /wa\.me\/244933349106/)
  assert.match(selected[2], /140\.000<\/span>/)
  assert.match(selected[2], /app\.klasse\.ao\/onboarding\?plano=premium/)
  assert.equal(selected.filter(card => card.includes('aria-pressed="true"')).length, 1)
})


test('hero removes the eyebrow without losing the product positioning', () => {
  const hero = readFileSync(new URL('../app/components/landing/sections/HeroSection.tsx', import.meta.url), 'utf8')
  const data = readFileSync(new URL('../app/data/landing.ts', import.meta.url), 'utf8')
  assert.ok(!hero.includes('hero-eyebrow'))
  assert.match(data, /Uma plataforma de gestão escolar, financeira e fiscal para escolas em Angola/)
})

test('student bands in the lead forms follow the capacity of the published plans', () => {
  const [essential, professional, premium] = pricingPlans.map(plan => plan.capacity.alunos)
  assert.equal(premium, null)
  assert.deepEqual(STUDENT_BANDS.map(band => band.value), [essential, professional, professional! + 1])
  assert.deepEqual(STUDENT_BANDS.map(band => band.label), [`Até ${essential}`, `${essential! + 1} a ${professional}`, `Mais de ${professional}`])
})
