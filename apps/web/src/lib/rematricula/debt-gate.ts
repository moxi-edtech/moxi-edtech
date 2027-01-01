import { resolveSchoolOperatingProfile } from "@/lib/school-profile/resolve-school-profile";
import { deriveSchoolFinanceCapabilities } from "@/lib/school-profile/finance-capabilities";
import {
  summarizeOverdueRematriculaDebt,
  type RematriculaDebtRow,
} from "@/lib/rematricula/debt";

/**
 * Gate financeiro da rematrícula.
 *
 * Só uma escola com `financialSuspension` (modelo `tuition`) pode bloquear por
 * mensalidades vencidas. Em `budget`, `emoluments_only` e `mixed` sem propina
 * não há bloqueio por dívida: mensalidades antigas não devem travar a matrícula.
 * Espelha a regra da base de dados (`school_finance_allows_operation(...,'financial_suspension')`)
 * usada em `prevent_rematricula_grant_with_origin_debt`.
 *
 * Sem perfil ativo, `deriveSchoolFinanceCapabilities` devolve tudo a `false`,
 * e a dívida também não é considerada (mesmo comportamento da base de dados).
 */
export async function resolveRematriculaDebtGate(
  supabase: any,
  escolaId: string,
  rows: RematriculaDebtRow[],
) {
  const profile = await resolveSchoolOperatingProfile(supabase, escolaId);
  const capabilities = deriveSchoolFinanceCapabilities(profile);
  if (!capabilities.financialSuspension) {
    return { count: 0, total: 0, rows: [] as RematriculaDebtRow[], enforced: false as const };
  }
  return { ...summarizeOverdueRematriculaDebt(rows), enforced: true as const };
}
