// Public K12 quote, not a recurring billing or entitlement rule.
export const PROFESSIONAL_BASE_KZ = 140_000
export const PROFESSIONAL_INCLUDED_STUDENTS = 1_500
export const PREMIUM_BASE_KZ = PROFESSIONAL_BASE_KZ
export const PREMIUM_INCLUDED_STUDENTS = PROFESSIONAL_INCLUDED_STUDENTS
export const PREMIUM_EXTRA_STUDENT_KZ = 90
export const PREMIUM_ANNUAL_PAID_MONTHS = 10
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
