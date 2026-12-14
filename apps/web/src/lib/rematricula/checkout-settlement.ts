type CheckoutOrder = { id: string; valor_cobrado: number | string | null; contexto?: Record<string, unknown> | null; reason_code?: string | null };
type CheckoutPayment = {
  id: string; status: string; valor_pago: number | string | null; mensalidade_id?: string | null;
  metodo?: string | null; created_by?: string | null; settled_by?: string | null;
  settled_at?: string | null; meta?: Record<string, unknown> | null;
};

export function isDeferredBalcaoCheckout(order: CheckoutOrder): boolean {
  return order.contexto?.origem === "rematricula_balcao" &&
    (order.contexto?.payment_confirmation_mode === "segregated" ||
      ["PAYMENT_SETTLEMENT_REQUIRED", "RECEIPT_PENDING"].includes(order.reason_code ?? ""));
}

// The canonical batch-receipt RPC remains the transactional authority. This
// reader only determines whether the existing order is ready for recovery.
export function inspectSettledRematriculaCheckout(order: CheckoutOrder, rows: CheckoutPayment[]) {
  const batchKey = order.contexto?.idempotency_key;
  const fail = { ready: false as const, terminalId: null };
  if (typeof batchKey !== "string" || !batchKey || rows.length < 1 || rows.length > 50) return fail;
  const terminal = rows.find(row => row.meta?.emitir_recibo === true && row.mensalidade_id === null);
  const items = terminal?.meta?.itens;
  if (!terminal || !Array.isArray(items) || items.length !== rows.length ||
    !terminal.meta?.batch_fingerprint || rows.filter(row => row.meta?.emitir_recibo === true).length !== 1) return fail;
  const indices = new Set<number>();
  const ids = new Set<string>();
  const money = (value: unknown) => {
    if (value === null || value === undefined || value === "") return NaN;
    const n = Number(value);
    const cents = Math.round(n * 100);
    return Number.isSafeInteger(cents) && Math.abs(n * 100 - cents) < 0.00001 ? cents : NaN;
  };
  let total = 0;
  for (const row of rows) {
    const meta = row.meta;
    const rawIndex = meta?.batch_index;
    const index = typeof rawIndex === "number" || (typeof rawIndex === "string" && /^(0|[1-9]\d*)$/.test(rawIndex)) ? Number(rawIndex) : NaN;
    const amount = money(row.valor_pago);
    if (!row.id || ids.has(row.id) || !meta || meta.batch_idempotency_key !== batchKey ||
      meta.batch_fingerprint !== terminal.meta?.batch_fingerprint ||
      (meta.pedido_id !== order.id && meta.servico_pedido_id !== order.id) ||
      (meta.pedido_id != null && meta.pedido_id !== order.id) ||
      (meta.servico_pedido_id != null && meta.servico_pedido_id !== order.id) ||
      !Number.isInteger(index) || index < 0 || index >= items.length || indices.has(index) ||
      row.status !== "settled" || !row.settled_at || !row.created_by || !row.settled_by ||
      (row.metodo !== "cash" && row.created_by === row.settled_by) ||
      !Number.isFinite(amount) || amount <= 0 || amount !== money(items[index]?.preco) ||
      !["mensalidade", "servico"].includes(items[index]?.tipo) ||
      (items[index]?.tipo === "mensalidade" ? row.mensalidade_id !== items[index]?.id : row.mensalidade_id !== null)) return fail;
    indices.add(index);
    ids.add(row.id);
    total += amount;
    if (!Number.isSafeInteger(total)) return fail;
  }
  if (total <= 0 || total !== money(order.valor_cobrado) || Number(terminal.meta?.batch_index) !== items.length - 1) return fail;
  const itensPagos = items.map(item => ({
    descricao: typeof item.nome === "string" && item.nome.trim() ? item.nome.trim() : item.tipo === "mensalidade" ? "Propina" : "Serviço de rematrícula",
    valor: money(item.preco) / 100,
    tipo: item.tipo as "mensalidade" | "servico",
  }));
  return { ready: true as const, terminalId: terminal.id, itensPagos };
}
