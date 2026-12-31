export const emptySale = {
  item_id: "", quantidade: "1", desconto: "0", metodo: "cash" as "cash" | "tpa" | "transfer" | "",
  reference: "", evidence_url: "", descricao: "",
};
export type SaleForm = typeof emptySale;
type CatalogItem = { id: string; preco: number | string };

const cents = (value: number | string) => Math.round(Number(value || 0) * 100);

/** What the operator is shown; the database recomputes it from the catalogue and refuses a difference. */
export function saleTotal(item: CatalogItem | null, sale: SaleForm): number | null {
  const quantity = Number(sale.quantidade);
  const total = item ? cents(item.preco) * quantity - cents(sale.desconto) : NaN;
  return Number.isInteger(quantity) && quantity > 0 && cents(sale.desconto) >= 0 && Number.isFinite(total) && total > 0 ? total / 100 : null;
}

/** The exact body the sale screen sends to /api/financeiro/itens/venda. */
export function buildSaleRequest(alunoId: string, item: CatalogItem | null, sale: SaleForm) {
  const total = saleTotal(item, sale);
  if (!item || total === null) return null;
  return {
    aluno_id: alunoId, item_id: item.id, quantidade: Number(sale.quantidade), desconto: cents(sale.desconto) / 100, total_esperado: total,
    metodo: sale.metodo || null, reference: sale.metodo === "tpa" ? sale.reference.trim() : null,
    evidence_url: sale.metodo === "transfer" ? sale.evidence_url.trim() : null, descricao: sale.descricao.trim() || null,
  };
}
