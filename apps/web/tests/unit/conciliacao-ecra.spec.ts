import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { motivoBloqueio, ordenarPropinasAbertas } from "../../src/lib/financeiro/conciliacao-propinas";
import { MOVIMENTOS_POR_PAGINA, mesDaPropina, propinaAConciliar, urlMovimentos } from "../../src/lib/financeiro/movimentos-extracto";

const row = (id: string, ano: number | null, mes: number | null, venc: string | null, extra = {}) => ({
  id, ano_referencia: ano, mes_referencia: mes, data_vencimento: venc, created_at: "2026-01-01",
  valor: 25000, valor_previsto: null, valor_pago_total: null, ...extra,
});
const src = (p: string) => readFileSync(new URL(`../../src/${p}`, import.meta.url), "utf8");

test("ordena pela dívida mais antiga e calcula o saldo", () => {
  const r = ordenarPropinasAbertas([
    row("c", 2027, 1, "2027-01-05"),
    row("b", 2026, 10, "2026-10-05", { valor_previsto: "30000", valor_pago_total: 10000 }),
    row("a", null, null, "2026-09-05"),
  ]);
  assert.deepEqual(r.map((p) => [p.id, p.mes, p.ano, p.saldo]), [["a", 9, 2026, 25000], ["b", 10, 2026, 20000], ["c", 1, 2027, 25000]]);
});

test("só a propina mais antiga com saldo igual ao valor pode ser conciliada", () => {
  const p = ordenarPropinasAbertas([row("a", 2026, 9, null), row("b", 2026, 10, null)]);
  assert.equal(motivoBloqueio(p, 0, 25000), null);
  assert.match(motivoBloqueio(p, 0, 24000)!, /diferente/);
  assert.match(motivoBloqueio(p, 1, 25000)!, /mais antiga/);
});

test("o ecrã concilia por /confirmar e nunca marca como conciliado sem o servidor", () => {
  const ecra = src("components/financeiro/ConciliacaoBancaria.tsx");
  assert.doesNotMatch(ecra, /conciliacao\/settle|status: "(conciliado|ignorado)"/);
  const modal = src("components/financeiro/ConciliarTransacaoModal.tsx");
  assert.match(modal, /\/api\/financeiro\/conciliacao\/confirmar/);
  assert.doesNotMatch(modal, /escolaId|user_id/);
});

test("propõe só a propina mais antiga e explica quando o valor não corresponde", () => {
  const p = ordenarPropinasAbertas([row("b", 2026, 10, null), row("a", 2026, 9, null)]);
  const certa = propinaAConciliar(p, 25000);
  assert.deepEqual([certa.propina?.id, certa.impedimento, certa.restantes], ["a", null, 1]);
  assert.equal(mesDaPropina(certa.propina!), "Setembro de 2026");
  assert.match(propinaAConciliar(p, 24999.5).impedimento!, /24.999,50 Kz/, "a diferença de cêntimos tem de se ver");
  assert.match(propinaAConciliar([], 25000).impedimento!, /não tem propinas em aberto/);
});

test("Por conciliar conta o mesmo que o cartão do painel", () => {
  const url = new URL(urlMovimentos("por-conciliar", "", 1), "http://x");
  assert.deepEqual([url.searchParams.get("status"), url.searchParams.get("tipo")], ["pendente", "credito"]);
  assert.match(src("lib/financeiro/painel.ts"), /\.eq\("status", "pendente"\)\.eq\("tipo", "credito"\)/);
});

test("a lista exige cargo, filtra a escola e pagina em ordem estável", () => {
  const route = src("app/api/financeiro/conciliacao/transacoes/route.ts");
  assert.ok(route.indexOf("if (roleError) return roleError") < route.indexOf(".from('financeiro_transacoes_importadas')"));
  assert.match(route, /\.eq\('escola_id', escolaId\)/);
  assert.match(route, /order\('data'.*order\('id'/);
  assert.ok(MOVIMENTOS_POR_PAGINA <= 50);
  assert.match(route, /valor\.in\.\(\$\{valor\},\$\{-valor\}\)/, "as saídas são negativas");
});

test("a leitura das propinas exige cargo antes de consultar", () => {
  const route = src("app/api/financeiro/conciliacao/propinas/route.ts");
  assert.ok(route.indexOf("if (roleError) return roleError") < route.indexOf('.from("mensalidades")'));
  assert.match(route, /\.eq\("escola_id", escolaId\)/);
});
