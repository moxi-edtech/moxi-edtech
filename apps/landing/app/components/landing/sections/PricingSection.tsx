'use client'

import { useState } from 'react'
import { track } from '@vercel/analytics'

import type { PricingPlan } from '../../../data/landing'
import { pricingPlans } from '../../../data/landing'
import styles from './PricingSection.module.css'

type Billing = 'monthly' | 'annual'

interface PricingSectionProps {
  intro: string
  note: string
  appUrl: string
}

const format = (value: number) => String(value).replace(/\B(?=(\d{3})+(?!\d))/g, '.')
const planKeys = { basic: 'essencial', pro: 'profissional', enterprise: 'premium' } as const

function resolveHref(appUrl: string, plan: PricingPlan) {
  const href = plan.ctaHref
  if (href.startsWith('http') || href.startsWith('#')) return href
  const base = appUrl.replace(/\/$/, '')
  const normalized = href.startsWith('/') ? href : '/' + href
  if (normalized !== '/onboarding') return base + normalized
  return base + normalized + '?' + new URLSearchParams({ plano: planKeys[plan.slug] }).toString()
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
  const annual = billing === 'annual' && plan.price !== null && plan.annualPaidMonths !== null
  const annualTotal = plan.price !== null && plan.annualPaidMonths !== null ? plan.price * plan.annualPaidMonths : null
  const monthlyEquivalent = annual && annualTotal !== null ? Math.round(annualTotal / 12) : plan.price
  const planHref = resolveHref(appUrl, plan)

  return (
    <article className={styles.plan + (plan.featured ? ' ' + styles.featured : '')}>
      {plan.featured && annual && plan.annualPaidMonths !== null && (
        <span className={styles.offerBadge}>{12 - plan.annualPaidMonths} meses grátis</span>
      )}
      <h3>{plan.name}</h3>
      <p className={styles.description}>{plan.description}</p>
      <div className={styles.priceBlock}>
        {monthlyEquivalent !== null ? (
          <>
            <div className={styles.priceRow}>
              {annual && <span className={styles.approx}>≈</span>}
              <RollingPrice value={monthlyEquivalent} />
              <span className={styles.unit}>Kz/mês</span>
            </div>
            <div className={styles.billingNote}>
              {annual && annualTotal !== null ? format(annualTotal) + ' Kz facturados por ano' : plan.priceNote}
            </div>
            <div className={styles.saving}>
              {annual && annualTotal !== null && plan.price !== null
                ? 'Poupe ' + format(plan.price * 12 - annualTotal) + ' Kz/ano'
                : plan.annualPaidMonths !== null ? (12 - plan.annualPaidMonths) + ' meses grátis no anual' : ''}
            </div>
          </>
        ) : (
          <><div className={styles.customPrice}>{plan.priceNote}</div><p className={styles.billingNote}>Proposta personalizada</p></>
        )}
      </div>
      <a href={planHref} className={styles.cta} onClick={() => track('pricing_click', {
        section: 'pricing', plan: plan.slug, target: 'cta', billing,
      })}>{plan.cta}</a>
      <ul className={styles.features}>
        <li>{plan.capacity.alunos === null ? 'Alunos ilimitados' : 'Até ' + format(plan.capacity.alunos) + ' alunos'}</li>
        <li>{plan.capacity.utilizadores === 'Ilimitado' ? 'Utilizadores ilimitados' : plan.capacity.utilizadores + ' utilizadores'}</li>
        <li>{plan.capacity.storage} de armazenamento</li>
        {plan.features.map(feature => <li key={feature}>{feature}</li>)}
      </ul>
    </article>
  )
}

export function PricingSection({ intro, note, appUrl }: PricingSectionProps) {
  const [billing, setBilling] = useState<Billing>('monthly')

  return (
    <section className={styles.section} id="precos" aria-labelledby="pricing-title">
      <div className="container">
        <header className={styles.header}>
          <p className={styles.eyebrow}>{intro}</p>
          <h2 className={styles.title} id="pricing-title">Planos</h2>
          <fieldset className={styles.billing}>
            <legend className={styles.srOnly}>Facturação</legend>
            <div className={styles.toggle} data-billing={billing}>
              <label><input type="radio" name="pricing-billing" checked={billing === 'monthly'} onChange={() => setBilling('monthly')} /><span>Mensal</span></label>
              <label><input type="radio" name="pricing-billing" checked={billing === 'annual'} onChange={() => setBilling('annual')} /><span>Anual</span></label>
            </div>
          </fieldset>
        </header>
        <div className={styles.plans}>
          {pricingPlans.map(plan => <PricingPlanCard key={plan.slug} plan={plan} appUrl={appUrl} billing={billing} />)}
        </div>
        <p className={styles.note}>{note}</p>
      </div>
    </section>
  )
}
