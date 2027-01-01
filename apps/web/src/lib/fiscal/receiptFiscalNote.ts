export type ReceiptFiscalDocument = {
  document_type: string; document_number: string | null; simulated: boolean;
  state: "issued" | "pending" | "not_issued"; credited: boolean;
};

/**
 * One line for the operational receipt. It names the fiscal document of the
 * payment, never the module or the provider behind it. null = nothing to say, the receipt is unchanged.
 */
export function receiptFiscalNote(documents: readonly ReceiptFiscalDocument[]): string | null {
  if (documents.length === 0) return null;
  const parts: string[] = [];
  const issued = documents.filter(d => d.state === "issued");
  if (issued.length > 0) {
    const shown = issued.slice(0, 3).map(d => `${d.document_number}${d.credited ? " (anulado por nota de crédito)" : ""}`);
    const rest = issued.length - shown.length;
    parts.push(`${issued.some(d => d.simulated) ? "Sem valor fiscal (teste). " : ""}Documento fiscal: ${shown.join("; ")}${rest > 0 ? ` e mais ${rest}` : ""}`);
  }
  // A failed request is for the operator to solve; the family only needs to know it is not issued yet.
  if (issued.length < documents.length) parts.push("Documento fiscal ainda por emitir");
  return `${parts.join(". ")}.`;
}
