// Public K12 quote, not a recurring billing or entitlement rule.
export const ESSENTIAL_BASE_KZ = 80_000
export const ESSENTIAL_INCLUDED_STUDENTS = 600
export const K12_ANNUAL_PAID_MONTHS = 10
export const FISCAL_MONTHLY_KZ = 10_000
export const PROFESSIONAL_BASE_KZ = 140_000
export const PROFESSIONAL_INCLUDED_STUDENTS = 1_500
export const PREMIUM_BASE_KZ = PROFESSIONAL_BASE_KZ
export const PREMIUM_INCLUDED_STUDENTS = PROFESSIONAL_INCLUDED_STUDENTS
export const PREMIUM_EXTRA_STUDENT_KZ = 90
export const PREMIUM_ANNUAL_PAID_MONTHS = K12_ANNUAL_PAID_MONTHS
export const MAX_QUOTE_STUDENTS = 999_999

export function parseQuoteStudents(value: unknown): number | null {
  if (typeof value !== 'string' && typeof value !== 'number') return null
  if (typeof value === 'string' && !/^[1-9][0-9]{0,5}$/.test(value)) return null
  const count = Number(value)
  return Number.isSafeInteger(count) && count >= 1 && count <= MAX_QUOTE_STUDENTS ? count : null
}

export function premiumMonthlyQuote(students: number): number {
  if (parseQuoteStudents(students) === null) throw new RangeError('Invalid student count')
  return PREMIUM_BASE_KZ + Math.max(0, students - PREMIUM_INCLUDED_STUDENTS) * PREMIUM_EXTRA_STUDENT_KZ
}

// A proposta pública apresentada no site e na Central, não o valor de
// mensalidades antigas contratadas nem uma ordem de cobrança.
const moeda = (n: number) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, '.') + ' Kz'
const anual = (n: number) => moeda(n * K12_ANNUAL_PAID_MONTHS) + '/ano'

export function publicK12PlanDetails() {
  const f = FISCAL_MONTHLY_KZ
  return {
    essencial: `${moeda(ESSENTIAL_BASE_KZ)}/mês · ${anual(ESSENTIAL_BASE_KZ)}.\nAté ${ESSENTIAL_INCLUDED_STUDENTS} alunos · 10 utilizadores de gestão.\nMatrículas, notas, presenças, propinas, recibos, horários e documentos. Apoio por e-mail.`,
    profissional: `${moeda(PROFESSIONAL_BASE_KZ)}/mês · ${anual(PROFESSIONAL_BASE_KZ)}.\nAté 1.500 alunos · 30 utilizadores de gestão.\nTudo do Essencial, mais partilha de documentos e histórico escolar. Apoio por e-mail e conversa.`,
    premium: `Desde ${moeda(PREMIUM_BASE_KZ)}/mês · ${moeda(PREMIUM_EXTRA_STUDENT_KZ)}/mês por aluno adicional acima de 1.500.\n2.000 alunos = ${moeda(premiumMonthlyQuote(2000))}/mês · ${anual(premiumMonthlyQuote(2000))}.\nUtilizadores de gestão ilimitados, várias unidades e apoio dedicado.`,
    fiscal: `Facturação electrónica: +${moeda(f)}/mês em qualquer plano.\nEssencial com fiscal: ${moeda(ESSENTIAL_BASE_KZ+f)}/mês · Profissional: ${moeda(PROFESSIONAL_BASE_KZ+f)}/mês.\nPagamento anual: 10 meses de gestão + 12 de fiscal.\nA equipa confirma a activação.`,
  }
}

export type PublicK12Plan = 'essencial' | 'profissional' | 'premium'
export const PUBLIC_K12_PLANS = ['essencial', 'profissional', 'premium'] as const

/** Single public quote calculation for the website and WhatsApp. */
export function commercialPlanQuote(baseMonthly: number, annualPaidMonths: number, annualBilling: boolean, includeFiscal: boolean) {
  const fiscalMonthly = includeFiscal ? FISCAL_MONTHLY_KZ : 0
  const monthlyTotal = baseMonthly + fiscalMonthly
  const annualTotal = baseMonthly * annualPaidMonths + fiscalMonthly * 12
  return { monthlyTotal, annualTotal, displayedMonthly: annualBilling ? Math.round(annualTotal / 12) : monthlyTotal, annualSavings: monthlyTotal * 12 - annualTotal }
}

export function quotePublicK12(plan: unknown, studentsInput: unknown, cycle: unknown, fiscal: unknown) {
  if (!PUBLIC_K12_PLANS.includes(plan as PublicK12Plan) || (cycle !== 'mensal' && cycle !== 'anual') || (fiscal !== 'sim' && fiscal !== 'nao')) return null
  const students = parseQuoteStudents(studentsInput)
  if (students === null) return null
  const requestedPlan = plan as PublicK12Plan
  const recommendedPlan: PublicK12Plan =
    requestedPlan === 'essencial' && students > ESSENTIAL_INCLUDED_STUDENTS
      ? students <= PROFESSIONAL_INCLUDED_STUDENTS ? 'profissional' : 'premium'
      : requestedPlan === 'profissional' && students > PROFESSIONAL_INCLUDED_STUDENTS
      ? 'premium' : requestedPlan
  const base = recommendedPlan === 'essencial' ? ESSENTIAL_BASE_KZ : recommendedPlan === 'profissional' ? PROFESSIONAL_BASE_KZ : premiumMonthlyQuote(students)
  return { requestedPlan, plan: recommendedPlan, students, annual: cycle === 'anual', includeFiscal: fiscal === 'sim', ...commercialPlanQuote(base, K12_ANNUAL_PAID_MONTHS, cycle === 'anual', fiscal === 'sim') }
}

export const formatPublicKz = moeda
