/** Acções de servidor do Financeiro simuladas: dois pedidos de matrícula, sem rede nem base de dados. */
const pedido = (n: number) => ({
  pagamento_id: `00000000-0000-4000-8000-0000000007${n}0`, escola_id: "00000000-0000-4000-8000-000000000402", mensalidade_id: "", aluno_id: `aluno-${n}`,
  aluno_nome: `Aluno Sintético ${n}`, turma_codigo: "8A", valor_esperado: 15000, valor_enviado: 15000, comprovante_url: null, mensagem_aluno: null,
  reference: null, metodo: "transferencia", tipo_entidade: "mensalidade", servico_codigo: null, servico_nome: null,
  created_at: "2026-10-01T09:00:00.000Z", estado_operacional: "pendente", idade_horas: 1, prioridade: "normal",
});
let fila = [pedido(1), pedido(2)];
const espera = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const registo = window as unknown as { __fila: unknown[] };
registo.__fila = [];
export async function getUnifiedReceivingQueue(_escolaId: string, opcoes: unknown) {
  registo.__fila.push(opcoes);
  await espera(150);
  return { rows: fila, total: fila.length, summary: fila.length ? [{ tipo_entidade: "mensalidade", quantidade: fila.length, total: 15000 * fila.length }] : [] };
}
export async function validarPagamentoAction(id: string) {
  fila = fila.filter((item) => item.pagamento_id !== id);
  return { success: true };
}
export async function getPagamentosPendentes() { return []; }
export async function getManualReceivingCount() { return fila.length; }
export async function registrarPagamentoAction() { return { success: false, error: "Simulado" }; }
export async function getReceivingHistory() { return { rows: [], total: 0 }; }
