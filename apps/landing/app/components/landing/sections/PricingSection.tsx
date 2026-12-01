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

const MIN_STUDENTS = 100
const MAX_STUDENTS = 2000
const format = (value: number) => String(value).replace(/\B(?=(\d{3})+(?!\d))/g, '.')
const planKeys = { basic: 'essencial', pro: 'profissional', enterprise: 'premium' } as const

function resolveHref(appUrl: string, plan: PricingPlan, students: number | null) {
  const href = plan.ctaHref
  if (href.startsWith('http') || href.startsWith('#')) return href
  const base = appUrl.replace(/\/$/, '')
  const normalized = href.startsWith('/') ? href : '/' + href
  if (normalized !== '/onboarding') return base + normalized
  const params = new URLSearchParams({ plano: planKeys[plan.slug] })
  if (students !== null) params.set('alunos', String(students))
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

function PricingPlanCard({ plan, appUrl, billing, recommended, students }: {
  plan: PricingPlan
  appUrl: string
  billing: Billing
  recommended: boolean
  students: number | null
}) {
  const annual = billing === 'annual' && plan.price !== null && plan.annualPaidMonths !== null
  const annualTotal = plan.price !== null && plan.annualPaidMonths !== null ? plan.price * plan.annualPaidMonths : null
  const monthlyEquivalent = annual && annualTotal !== null ? Math.round(annualTotal / 12) : plan.price
  const planHref = resolveHref(appUrl, plan, students)

  return (
    <article className={styles.plan + (recommended ? ' ' + styles.recommended : '')}>
      <div className={styles.planHeader}>
        <h3>{plan.name}</h3>
        {recommended && <span className={styles.recommendationBadge}>Recomendado</span>}
      </div>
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
      <dl className={styles.capacity}>
        <div><dt>Alunos</dt><dd>{plan.capacity.alunos === null ? 'Ilimitado' : 'Até ' + format(plan.capacity.alunos)}</dd></div>
        <div><dt>Utilizadores</dt><dd>{plan.capacity.utilizadores}</dd></div>
        <div><dt>Armazenamento</dt><dd>{plan.capacity.storage}</dd></div>
      </dl>
      <ul className={styles.features}>
        {plan.features.map(feature => <li key={feature}>{feature}</li>)}
      </ul>
      <a href={planHref} className={styles.cta} onClick={() => track('pricing_click', {
        section: 'pricing', plan: plan.slug, target: 'cta', billing,
      })}>{plan.cta}</a>
    </article>
  )
}

export function PricingSection({ intro, note, appUrl }: PricingSectionProps) {
  const [billing, setBilling] = useState<Billing>('monthly')
  const [students, setStudents] = useState(450)
  const [hasSelectedStudents, setHasSelectedStudents] = useState(false)
  const recommended = pricingPlans.find(plan => plan.capacity.alunos !== null && students <= plan.capacity.alunos)
    ?? pricingPlans.find(plan => plan.capacity.alunos === null)
  const progress = (students - MIN_STUDENTS) / (MAX_STUDENTS - MIN_STUDENTS)

  return (
    <section className={'precos z ' + styles.section} id="precos" aria-labelledby="pricing-title">
      <div className="container">
        <header className={styles.header}>
          <div className="sec-eyebrow">Planos transparentes</div>
          <h2 className="sec-title" id="pricing-title">Preços para a nossa realidade.</h2>
          <p>{intro}</p>
        </header>
        <div className={styles.controls}>
          <fieldset className={styles.billing}>
            <legend>Facturação</legend>
            <div className={styles.toggle}>
              <label><input type="radio" name="pricing-billing" checked={billing === 'monthly'} onChange={() => setBilling('monthly')} /><span>Mensal</span></label>
              <label><input type="radio" name="pricing-billing" checked={billing === 'annual'} onChange={() => setBilling('annual')} /><span>Anual</span></label>
            </div>
            <p>{pricingPlans.filter(plan => plan.annualPaidMonths !== null).map(plan => 12 - (plan.annualPaidMonths ?? 12)).every(months => months === 2) ? '2 meses grátis no anual' : 'Condições anuais por plano'}</p>
          </fieldset>
          <div className={styles.sliderPanel}>
            <div className={styles.sliderHeading}>
              <label htmlFor="pricing-students">Quantos alunos tem a sua escola?</label>
              <output htmlFor="pricing-students" className={styles.studentCount}>{format(students)} <small>alunos</small></output>
            </div>
            <div className={styles.bars} aria-hidden="true">
              {Array.from({ length: 40 }, (_, i) => (
                <span key={i} data-filled={i / 39 <= progress} style={{ height: (24 + i * 1.9) + '%' }} />
              ))}
            </div>
            <input id="pricing-students" className={styles.range} type="range" min={MIN_STUDENTS} max={MAX_STUDENTS} step={1}
              value={students} aria-valuetext={format(students) + ' alunos'} onChange={event => {
                setStudents(Number(event.currentTarget.value))
                setHasSelectedStudents(true)
              }} />
            <div className={styles.rangeLabels}><span>{format(MIN_STUDENTS)}</span><span>{format(MAX_STUDENTS)}</span></div>
            <p className={styles.suggestion} aria-live="polite">Plano sugerido pela dimensão: <strong>{recommended?.name}</strong></p>
          </div>
        </div>
        <div className={styles.plans}>
          {pricingPlans.map(plan => <PricingPlanCard key={plan.slug} plan={plan} appUrl={appUrl} billing={billing}
            recommended={plan.slug === recommended?.slug} students={hasSelectedStudents ? students : null} />)}
        </div>
        <p className={styles.note}>{note}</p>
      </div>
    </section>
  )
}
