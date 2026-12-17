export type BillingBankDetails = { banco: string; titular_conta: string; iban: string; numero_conta: string; kwik_chave: string };

export function readBillingBankDetails(row: unknown): BillingBankDetails | null {
  if (!row || typeof row !== "object" || Array.isArray(row)) return null;
  const source = row as Record<string, unknown>;
  const read = (key: keyof BillingBankDetails) => typeof source[key] === "string" ? source[key].trim() : "";
  const bank = { banco: read("banco"), titular_conta: read("titular_conta"), iban: read("iban"), numero_conta: read("numero_conta"), kwik_chave: read("kwik_chave") };
  return bank.banco && bank.titular_conta && (bank.iban || bank.numero_conta || bank.kwik_chave) ? bank : null;
}
