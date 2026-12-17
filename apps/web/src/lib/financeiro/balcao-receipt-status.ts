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

/** Use the committed payment identity, never a student or an arbitrary cart item. */
export function getBalcaoReceiptPaymentId(payload: unknown): string | null {
  if (typeof payload !== "object" || payload === null || !("data" in payload)) return null;
  const payment = payload.data;
  if (typeof payment !== "object" || payment === null || !("id" in payment)) return null;
  return typeof payment.id === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(payment.id)
    ? payment.id : null;
}
