export type BalcaoReceiptStatus =
  | { state: "available"; url: string }
  | { state: "unavailable"; url: null };

export function resolveBalcaoReceipt(receipt: unknown): BalcaoReceiptStatus {
  if (typeof receipt === "object" && receipt !== null && "ok" in receipt && receipt.ok === true &&
      "print_url" in receipt && typeof receipt.print_url === "string" &&
      /^\/secretaria\/documentos\/[a-z0-9_-]+\/recibo\/print$/i.test(receipt.print_url)) {
    return { state: "available", url: receipt.print_url };
  }
  return { state: "unavailable", url: null };
}
