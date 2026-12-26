'use client'

import { useCallback, useEffect, useRef, useState } from 'react'

import type { PricingPlan } from '../../../data/landing'
import { pricingPlans } from '../../../data/landing'
import { PREMIUM_INCLUDED_STUDENTS, PREMIUM_EXTRA_STUDENT_KZ, MAX_QUOTE_STUDENTS, parseQuoteStudents, premiumMonthlyQuote } from '../../../../../../packages/commercial-pricing'
import styles from './PricingSection.module.css'

type Billing = 'monthly' | 'annual'

interface PricingSectionProps {
  intro: string
  note: string
  appUrl: string
}

const format = (value: number) => String(value).replace(/\B(?=(\d{3})+(?!\d))/g, '.')
const planKeys = { basic: 'essencial', pro: 'profissional', enterprise: 'premium' } as const

function resolveHref(appUrl: string, plan: PricingPlan, students?: number) {
  const href = plan.ctaHref
  if (href.startsWith('http') || href.startsWith('#')) return href
  const base = appUrl.replace(/\/$/, '')
  const normalized = href.startsWith('/') ? href : '/' + href
  if (normalized !== '/onboarding') return base + normalized
  const params = new URLSearchParams({ plano: planKeys[plan.slug] })
  if (students !== undefined) params.set('alunos', String(students))
  return base + normalized + '?' + params.toString()
}

function RollingPrice({ value }: { value: number }) {
  const label = format(value)
  return (
    <span className={styles.rollingPrice}>
      <span className={styles.srOnly}>{label}</span>
      <span aria-hidden="true" className={styles.digits}>
        {label.split('').map((char, index) => char === '.' ? (
          <span key={label.length - index}>.</span>
        ) : (
          <span className={styles.digit} key={label.length - index}>
            <span className={styles.digitStrip} style={{ transform: 'translateY(-' + Number(char) * 10 + '%)' }}>
              {Array.from({ length: 10 }, (_, digit) => <span key={digit}>{digit}</span>)}
            </span>
          </span>
        ))}
      </span>
    </span>
  )
}

function PricingPlanCard({ plan, appUrl, billing }: {
  plan: PricingPlan
  appUrl: string
  billing: Billing
}) {
  const [studentInput, setStudentInput] = useState(String(PREMIUM_INCLUDED_STUDENTS))
  const premium = plan.slug === 'enterprise'
  const students = parseQuoteStudents(studentInput)
  const quoteStudents = students ?? PREMIUM_INCLUDED_STUDENTS
  const monthlyPrice = premium ? premiumMonthlyQuote(quoteStudents) : plan.price
  const annual = billing === 'annual'
  const annualTotal = monthlyPrice * plan.annualPaidMonths
  const monthlyEquivalent = annual ? Math.round(annualTotal / 12) : monthlyPrice
  const planHref = resolveHref(appUrl, plan, premium ? students ?? undefined : undefined)

  return (
    <article className={styles.plan + (plan.featured ? ' ' + styles.featured : '')}>
      {plan.featured && annual && plan.annualPaidMonths !== null && (
        <span className={styles.offerBadge}>{12 - plan.annualPaidMonths} meses grátis</span>
      )}
      <h3>{plan.name}</h3>
      <p className={styles.description}>{plan.description}</p>
      <div className={styles.priceBlock}>
        <div className={styles.priceRow} data-long={monthlyEquivalent >= 1000000}>
          {annual && <span className={styles.approx}>≈</span>}
          <RollingPrice value={monthlyEquivalent} />
          <span className={styles.unit}>Kz/mês</span>
        </div>
        <div className={styles.billingNote}>
          {annual ? format(annualTotal) + ' Kz facturados por ano' : plan.priceNote}
        </div>
        <div className={styles.saving}>
          {annual ? 'Poupe ' + format(monthlyPrice * 12 - annualTotal) + ' Kz/ano' : (12 - plan.annualPaidMonths) + ' meses grátis no anual'}
        </div>
      </div>
      {premium && (
        <div className={styles.premiumCalculator}>
          <label htmlFor="premium-students">Número de alunos</label>
          <input id="premium-students" type="number" inputMode="numeric" min={1} max={MAX_QUOTE_STUDENTS} step={1}
            value={studentInput} onChange={e => setStudentInput(e.currentTarget.value)}
            aria-invalid={students === null} aria-describedby="premium-rate" />
          <input aria-label="Ajustar alunos Premium" type="range" min={PREMIUM_INCLUDED_STUDENTS}
            max={Math.max(10000, quoteStudents)} step={1} value={Math.max(PREMIUM_INCLUDED_STUDENTS, quoteStudents)}
            onChange={e => setStudentInput(e.currentTarget.value)} />
          <p id="premium-rate">Base do Profissional até {format(PREMIUM_INCLUDED_STUDENTS)} alunos · +{PREMIUM_EXTRA_STUDENT_KZ} Kz/mês por aluno adicional.</p>
          {students === null && <p role="alert">Introduza um número inteiro entre 1 e {format(MAX_QUOTE_STUDENTS)}.</p>}
        </div>
      )}
      {premium && students === null ? <button type="button" disabled className={styles.cta}>{plan.cta}</button> : (
        <a href={planHref} className={styles.cta}>{plan.cta}</a>
      )}
      <ul className={styles.features}>
        <li>{plan.capacity.alunos === null ? 'Escala acima de ' + format(PREMIUM_INCLUDED_STUDENTS) + ' alunos' : 'Até ' + format(plan.capacity.alunos) + ' alunos'}</li>
        <li>{plan.capacity.utilizadores === 'Ilimitado' ? 'Utilizadores ilimitados' : plan.capacity.utilizadores + ' utilizadores'}</li>
        <li>{plan.capacity.storage} de armazenamento</li>
        {plan.features.map(feature => <li key={feature}>{feature}</li>)}
      </ul>
    </article>
  )
}

export function PricingSection({ intro, note, appUrl }: PricingSectionProps) {
  const [billing, setBilling] = useState<Billing>('monthly')
  const [active, setActive] = useState(1)
  const activeRef = useRef(1)
  const railRef = useRef<HTMLDivElement>(null)

  const selectPlan = useCallback((index: number, animate = false) => {
    const rail = railRef.current
    const card = rail?.children.item(index) as HTMLElement | null
    if (!rail || !card) return
    activeRef.current = index
    setActive(index)
    const left = card.offsetLeft - (rail.clientWidth - card.offsetWidth) / 2
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    rail.scrollTo({ left, behavior: animate && !reduceMotion ? 'smooth' : 'auto' })
  }, [])

  function syncActive() {
    const rail = railRef.current
    if (!rail || !window.matchMedia('(max-width: 900px)').matches) return
    const center = rail.scrollLeft + rail.clientWidth / 2
    let nearest = 0
    let distance = Infinity
    Array.from(rail.children).forEach((child, index) => {
      const card = child as HTMLElement
      const next = Math.abs(card.offsetLeft + card.offsetWidth / 2 - center)
      if (next < distance) { nearest = index; distance = next }
    })
    if (nearest !== activeRef.current) {
      activeRef.current = nearest
      setActive(nearest)
    }
  }

  useEffect(() => {
    const media = window.matchMedia('(max-width: 900px)')
    const align = () => { if (media.matches) selectPlan(activeRef.current) }
    align()
    media.addEventListener('change', align)
    window.addEventListener('resize', align)
    return () => {
      media.removeEventListener('change', align)
      window.removeEventListener('resize', align)
    }
  }, [selectPlan])

  return (
    <section className={styles.section} id="precos" aria-labelledby="pricing-title">
      <div className="container">
        <header className={styles.header}>
          <p className={styles.eyebrow}>{intro}</p>
          <h2 className={styles.title} id="pricing-title">Planos</h2>
          <fieldset className={styles.billing}>
            <legend className={styles.srOnly}>Periodicidade de pagamento</legend>
            <div className={styles.toggle} data-billing={billing}>
              <label><input type="radio" name="pricing-billing" checked={billing === 'monthly'} onChange={() => setBilling('monthly')} /><span>Mensal</span></label>
              <label><input type="radio" name="pricing-billing" checked={billing === 'annual'} onChange={() => setBilling('annual')} /><span>Anual</span></label>
            </div>
          </fieldset>
        </header>
        <div className={styles.plans} ref={railRef} onScroll={syncActive} aria-label="Planos disponíveis">
          {pricingPlans.map(plan => <PricingPlanCard key={plan.slug} plan={plan} appUrl={appUrl} billing={billing} />)}
        </div>
        <div className={styles.mobileNav}>
          <input type="range" min={0} max={pricingPlans.length - 1} step={1}
            value={active} aria-label="Navegar pelos planos" aria-valuetext={pricingPlans[active].name}
            onChange={e => selectPlan(Number(e.currentTarget.value))} />
          <div className={styles.planLabels}>
            {pricingPlans.map((plan, index) => <button key={plan.slug} type="button" aria-current={active === index ? 'true' : undefined}
              onClick={() => selectPlan(index, true)}>{plan.name}</button>)}
          </div>
        </div>
        <aside className={styles.fiscalAddon} aria-labelledby="fiscal-addon-title">
          <div className={styles.fiscalAddonCopy}>
            <span className={styles.fiscalAddonEyebrow}>Módulo complementar · Qualquer plano</span>
            <h3 id="fiscal-addon-title">Facturação Electrónica</h3>
            <p>Centralize a gestão financeira e fiscal da sua escola num único lugar, com menos trabalho administrativo. Disponibilidade mediante confirmação da nossa equipa.</p>
          </div>
          <div className={styles.fiscalAddonAction}>
            <div className={styles.fiscalAddonPrice}><strong>+10.000 Kz</strong><span>/mês</span></div>
            <a className={styles.fiscalAddonCta} href="https://wa.me/244933349106?text=Ol%C3%A1%2C%20quero%20saber%20mais%20sobre%20a%20Factura%C3%A7%C3%A3o%20Electr%C3%B3nica%20do%20KLASSE.">Saber mais</a>
          </div>
        </aside>
        <p className={styles.note}>{note}</p>
      </div>
    </section>
  )
}
