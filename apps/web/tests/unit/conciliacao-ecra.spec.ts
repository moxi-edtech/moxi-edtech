import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { motivoBloqueio, ordenarPropinasAbertas } from "../../src/lib/financeiro/conciliacao-propinas";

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
  const page = src("app/escola/[id]/(portal)/financeiro/conciliacao/page.tsx");
  assert.doesNotMatch(page, /conciliacao\/settle|status: "conciliado" as const|processarMatchingAutomatico/);
  assert.match(page, /t\.status === "pendente" && isCredito/);
  const modal = src("components/financeiro/ConciliarTransacaoModal.tsx");
  assert.match(modal, /\/api\/financeiro\/conciliacao\/confirmar/);
  assert.doesNotMatch(modal, /escolaId|user_id/);
});

test("a leitura das propinas exige cargo antes de consultar", () => {
  const route = src("app/api/financeiro/conciliacao/propinas/route.ts");
  assert.ok(route.indexOf("if (roleError) return roleError") < route.indexOf('.from("mensalidades")'));
  assert.match(route, /\.eq\("escola_id", escolaId\)/);
});
