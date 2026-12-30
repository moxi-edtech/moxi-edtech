/**
 * Tax treatment of one native-invoice line. It is always stated by an authority, never inferred
 * from the payment, the description or the fact that the issuer is a school.
 */
export type FiscalTaxClassification =
  | { readonly taxaIva: number; readonly exemptionCode?: undefined; readonly exemptionReason?: undefined }
  | { readonly taxaIva: 0; readonly exemptionCode: string; readonly exemptionReason: string };

export const FISCAL_TAX_CLASSIFICATION_REQUIRED = "FISCAL_TAX_CLASSIFICATION_REQUIRED";
export const FISCAL_TAX_CLASSIFICATION_MESSAGE =
  "Documento fiscal pendente: falta a classificação de IVA deste serviço.";

export class FiscalTaxClassificationError extends Error {
  constructor() {
    super(`${FISCAL_TAX_CLASSIFICATION_REQUIRED}: ${FISCAL_TAX_CLASSIFICATION_MESSAGE}`);
    this.name = "FiscalTaxClassificationError";
  }
}

export function isTaxClassificationError(message: string | null | undefined): boolean {
  return Boolean(message?.startsWith(FISCAL_TAX_CLASSIFICATION_REQUIRED));
}

/** Tax columns of a native document line; throws instead of assuming a rate. */
export function taxColumns(input: FiscalTaxClassification | null | undefined) {
  const rate = input?.taxaIva;
  if (!input || typeof rate !== "number" || !Number.isFinite(rate) || rate < 0 || rate > 100) throw new FiscalTaxClassificationError();
  if (rate > 0) return { taxa_iva: rate };
  const code = input.exemptionCode?.trim();
  const reason = input.exemptionReason?.trim();
  if (!code || !reason) throw new FiscalTaxClassificationError();
  return { taxa_iva: 0, tax_exemption_code: code, tax_exemption_reason: reason };
}
