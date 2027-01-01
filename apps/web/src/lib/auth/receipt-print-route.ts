/** Standalone receipt print pages are shared by the operational portals. */
export function isFinanceiroReceiptPrintRequest(
  pathname: string,
  method: string,
  role: string | null | undefined,
): boolean {
  if (role !== "financeiro" || (method !== "GET" && method !== "HEAD")) return false;
  return /^\/secretaria\/documentos\/[0-9a-fA-F]{8}(?:-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}\/recibo\/print\/?$/.test(pathname);
}
