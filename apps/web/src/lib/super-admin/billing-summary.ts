export type BillingSummary = { mrrKz: number | null; activeContracts: number; pendingContracts: number; overdueContracts: number | null; invalidActiveContracts: number; duplicateActiveSchools: number };
type Row = { escola_id: string; status: string; ciclo: string; valor_kz: number; data_inicio: string; data_renovacao: string };
/** Contracted subscription values, not receipts or cash revenue. No plan-price estimates. */
export function summarizeBilling(rows: readonly Row[] | null, count: number | null, now: number): BillingSummary | null {
  if (!rows || count === null || !Number.isSafeInteger(count) || count < 0 || rows.length !== count || !Number.isFinite(now)) return null;
  let activeContracts = 0, pendingContracts = 0, overdue = 0, invalidActiveContracts = 0, annualized = 0;
  let invalidRenewal = false;
  const schools = new Map<string, number>();
  for (const row of rows) {
    if (row.status === "pendente") { pendingContracts++; continue; }
    if (row.status !== "activa") return null;
    activeContracts++;
    if (typeof row.escola_id !== "string" || !row.escola_id) { invalidActiveContracts++; continue; }
    schools.set(row.escola_id, (schools.get(row.escola_id) ?? 0) + 1);
    const start = Date.parse(row.data_inicio);
    const renewal = Date.parse(row.data_renovacao);
    if (!Number.isFinite(renewal)) invalidRenewal = true;
    else if (renewal < now) overdue++;
    if (!Number.isSafeInteger(row.valor_kz) || row.valor_kz <= 0 ||
      (row.ciclo !== "mensal" && row.ciclo !== "anual") ||
      !Number.isFinite(start) || start > now || !Number.isFinite(renewal) || renewal < start) {
      invalidActiveContracts++; continue;
    }
    annualized += row.valor_kz * (row.ciclo === "mensal" ? 12 : 1);
  }
  const duplicateActiveSchools = [...schools.values()].filter(n => n > 1).length;
  return { mrrKz: invalidActiveContracts || duplicateActiveSchools || !Number.isSafeInteger(annualized) ? null : annualized / 12,
    activeContracts, pendingContracts, overdueContracts: invalidRenewal ? null : overdue, invalidActiveContracts, duplicateActiveSchools };
}
