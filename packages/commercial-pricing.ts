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
    essencial: `${moeda(ESSENTIAL_BASE_KZ)}/mês · ${anual(ESSENTIAL_BASE_KZ)}.\nAté ${ESSENTIAL_INCLUDED_STUDENTS} alunos e 10 utilizadores de gestão. Matrículas, notas, presenças, propinas, recibos, horários e documentos escolares. Apoio por e-mail.`,
    profissional: `${moeda(PROFESSIONAL_BASE_KZ)}/mês · ${anual(PROFESSIONAL_BASE_KZ)}.\nAté 1.500 alunos e 30 utilizadores de gestão. Tudo do Essencial, partilha de documentos, histórico escolar e apoio por e-mail e conversa.`,
    premium: `Desde ${moeda(PREMIUM_BASE_KZ)}/mês até 1.500 alunos; mais ${moeda(PREMIUM_EXTRA_STUDENT_KZ)}/mês por aluno adicional. Exemplo: 2.000 alunos = ${moeda(premiumMonthlyQuote(2000))}/mês ou ${anual(premiumMonthlyQuote(2000))}. Utilizadores de gestão ilimitados, várias unidades escolares e apoio dedicado.`,
    fiscal: `Facturação electrónica da escola: +${moeda(f)}/mês em qualquer plano. Essencial com fiscal: ${moeda(ESSENTIAL_BASE_KZ+f)}/mês; Profissional com fiscal: ${moeda(PROFESSIONAL_BASE_KZ+f)}/mês. Premium: soma-se o mesmo valor à mensalidade calculada. No plano anual, pagam-se 10 meses da gestão escolar e 12 meses da facturação electrónica. A equipa confirma a disponibilidade e a activação fiscal.`,
  }
}
