// Reabertura de pauta: só vale a pena sondar quando há um pedido pendente
// ou quando a pauta está bloqueada (à espera de autorização). Com can_edit
// e sem pedido pendente, o estado não muda sozinho — sondar de 30 em 30 s
// multiplicava pedidos (middleware + sessão + resolução de atribuição)
// durante todo o lançamento de notas.
export function shouldPollReopenRequests(state: {
  canEdit: boolean | null;
  currentStatus: string | null;
}): boolean {
  if (state.currentStatus === "PENDENTE") return true;
  return state.canEdit === false;
}

export function reopenPollDelayMs(consecutiveFailures: number): number {
  return Math.min(30_000 * 2 ** Math.max(0, consecutiveFailures), 300_000);
}
