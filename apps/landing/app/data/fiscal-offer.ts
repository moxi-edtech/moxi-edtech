/** Commercial information only. No fiscal activation or checkout. */
import { FISCAL_MONTHLY_KZ } from '../../../../packages/commercial-pricing.mjs'
export { FISCAL_MONTHLY_KZ }
export const FISCAL_PRICE_LABEL = String(FISCAL_MONTHLY_KZ).replace(/\B(?=(\d{3})+(?!\d))/g, '.') + ' Kz'
export const FISCAL_CONTACT_HREF = 'https://wa.me/244933349106?text=' + encodeURIComponent('Olá, quero saber mais sobre a Facturação Electrónica do KLASSE.')

/** The existing annual discount applies to the school plan only; fiscal remains 10.000 Kz/month. */
export function planQuote(baseMonthly: number, annualPaidMonths: number, annual: boolean, includeFiscal: boolean) {
  const fiscalMonthly = includeFiscal ? FISCAL_MONTHLY_KZ : 0
  const monthlyTotal = baseMonthly + fiscalMonthly
  const annualTotal = baseMonthly * annualPaidMonths + fiscalMonthly * 12
  return { monthlyTotal, annualTotal, displayedMonthly: annual ? Math.round(annualTotal / 12) : monthlyTotal, annualSavings: monthlyTotal * 12 - annualTotal }
}

export function fiscalPlanContact(planName: string, annual: boolean, annualTotal: number, monthlyTotal: number, students?: number) {
  const capacity = students === undefined ? '' : ' (' + students + ' alunos)'
  const price = String(annual ? annualTotal : monthlyTotal).replace(/\B(?=(\d{3})+(?!\d))/g, '.')
  const message = 'Olá, gostaria de saber mais sobre o plano ' + planName + capacity + ' com facturação electrónica. Valor indicado: ' + price + ' Kz/' + (annual ? 'ano' : 'mês') + '. Podem confirmar a disponibilidade?'
  return 'https://wa.me/244933349106?text=' + encodeURIComponent(message)
}
