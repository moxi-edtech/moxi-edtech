// Operational receipts are persisted and reconciled by the authorized RPC.
 // Never enrich an issued financial snapshot from request input or service_role.
export type OperationalReceiptResult =
  | { ok: true; doc_id: string; public_id: string | null; emitido_em: string | null; print_url: string }
  | { ok: false; error: string };

function field(record: Record<string, unknown>, key: string): string | null {
  return typeof record[key] === "string" && (record[key] as string).trim()
    ? record[key] as string : null;
}
const uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export function parseOperationalReceiptResult(data: unknown, rpcError?: { message?: string } | null): OperationalReceiptResult {
  if (rpcError) return { ok: false, error: rpcError.message || "Falha ao emitir recibo" };
  const record = data && typeof data === "object" && !Array.isArray(data) ? data as Record<string, unknown> : {};
  if (record.ok !== true) return { ok: false, error: field(record, "erro") || "Falha ao emitir recibo" };
  const id=field(record,"doc_id");
  if (record.snapshot_complete !== true || !id || !uuid.test(id)) {
    return {ok:false,error:"Pagamento registado, mas o recibo precisa de confirmação."};
  }
  return {ok:true,doc_id:id,public_id:field(record,"public_id"),emitido_em:field(record,"emitido_em"),
    print_url:`/secretaria/documentos/${id}/recibo/print`};
}
