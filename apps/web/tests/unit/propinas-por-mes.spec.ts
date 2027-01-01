import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { aplicarFiltroPagamentos, filtrarPeriodoPagamentos, lerFiltroPagamentos, somarRecebidoFiltrado } from "../../src/lib/financeiro/periodo-pagamentos";
import { escolherMes, linhasPropinasMes, nomeDoMes, somarTurmas, type TurmaDoMes } from "../../src/lib/financeiro/propinas-mes";

const ler = (caminho: string) => readFileSync(new URL(`../../${caminho}`, import.meta.url), "utf8");
const turma = (nome: string, previsto: number, pago: number, emAtraso: number): TurmaDoMes =>
  ({ id: nome, nome, classe: null, alunos: 2, alunosEmAtraso: emAtraso > 0 ? 1 : 0, previsto, pago, emAtraso });

test("os totais são a soma das turmas, sem erro de arredondamento", () => {
  const turmas = [turma("A", 0.1, 0.1, 0), turma("B", 0.2, 0, 0.2)];
  const total = somarTurmas(turmas);
  assert.deepEqual(total, { alunos: 4, alunosEmAtraso: 1, previsto: 0.3, pago: 0.1, emAtraso: 0.2 });
  assert.deepEqual(linhasPropinasMes(turmas, total).at(-1), ["Total", "", 4, 1, 0.3, 0.1, 0.2]);
});

test("abre no mês actual; fora do ano lectivo, no último que já começou", () => {
  const meses = ["2026-09", "2026-10", "2026-12", "2027-01"];
  assert.equal(escolherMes(meses, "2026-12"), "2026-12");
  assert.equal(escolherMes(meses, "2026-11"), "2026-10");
  assert.equal(escolherMes(meses, "2028-05"), "2027-01");
  assert.equal(escolherMes(meses, "2026-01"), "2026-09");
  assert.equal(escolherMes([], "2026-01"), null);
  assert.equal(nomeDoMes("2026-12"), "Dezembro de 2026");
});

test("os pagamentos do mês usam a data do pagamento e só os confirmados, como o cartão", () => {
  const passos: unknown[][] = [];
  const consulta: any = new Proxy({}, { get: (_, metodo) => (...args: unknown[]) => { passos.push([metodo, ...args]); return consulta; } });
  filtrarPeriodoPagamentos(consulta, "mes", "2026-12-31");
  assert.deepEqual(passos, [
    ["gte", "data_pagamento", "2026-12-01"],
    ["in", "status", ["pago", "concluido", "settled", "liquidado"]],
    ["lt", "data_pagamento", "2027-01-01"],
  ]);
  passos.length = 0;
  filtrarPeriodoPagamentos(consulta, "2026-02", "2026-12-31");
  assert.deepEqual([passos[0], passos[2]], [["gte", "data_pagamento", "2026-02-01"], ["lt", "data_pagamento", "2026-03-01"]]);
  passos.length = 0;
  aplicarFiltroPagamentos(consulta, lerFiltroPagamentos(new URLSearchParams("metodo=dinheiro&tipo=propinas")));
  aplicarFiltroPagamentos(consulta, lerFiltroPagamentos(new URLSearchParams("tipo=outros")));
  aplicarFiltroPagamentos(consulta, lerFiltroPagamentos(new URLSearchParams("metodo=inventado&tipo=x")));
  assert.deepEqual(passos, [["in", "metodo", ["cash", "dinheiro"]], ["not", "mensalidade_id", "is", null], ["is", "mensalidade_id", null]]);
  passos.length = 0;
  filtrarPeriodoPagamentos(consulta, "all", "2026-12-31");
  assert.deepEqual(passos, [["gte", "created_at", "1970-01-01"]]);
  for (const rota of ["src/app/api/financeiro/pagamentos/route.ts", "src/app/escola/[id]/(portal)/financeiro/pagamentos/export/route.ts"]) {
    assert.match(ler(rota), /filtrarPeriodoPagamentos\(/, rota);
  }
});

test("o total por forma de pagamento lê todas as páginas e não esconde falhas", async () => {
  const paginas = [Array.from({ length: 1000 }, () => ({ valor_pago: 0.1 })), [{ valor_pago: "5" }]];
  const cliente = (resposta: () => unknown): any => new Proxy({}, { get: (_, m) => m === "then" ? undefined : m === "range" ? async () => resposta() : () => cliente(resposta) });
  assert.deepEqual(await somarRecebidoFiltrado(cliente(() => ({ data: paginas.shift(), error: null })), "e", "2026-12", { metodo: "tpa", tipo: null }), { total: 105, quantidade: 1001 });
  await assert.rejects(somarRecebidoFiltrado(cliente(() => ({ data: null, error: new Error("falhou") })), "e", "2026-12", { metodo: "tpa", tipo: null }), /falhou/);
});

test("a leitura por turma tem as regras do painel e respeita o cargo", () => {
  const sql = ler("../../supabase/migrations/20280326000870_propinas_do_mes_por_turma.sql");
  assert.match(sql, /public\.pode_consultar_financeiro\(p_escola_id\)/);
  assert.match(sql, /me\.escola_id = p_escola_id/);
  assert.match(sql, /m\.session_id = p_ano_letivo_id/);
  assert.match(sql, /me\.status <> 'cancelado'/);
  assert.match(sql, /REVOKE ALL ON FUNCTION [^;]+ FROM PUBLIC, anon/);
  const rota = ler("src/app/api/financeiro/relatorios/propinas-mes/route.ts");
  assert.match(rota, /await requireRoleInSchool\(/);
  assert.doesNotMatch(rota, /service_role|supabaseAdmin/i);
});

test("o relatório antigo saiu dos três portais", () => {
  assert.equal(existsSync(new URL("../../src/components/secretaria/RelatorioMensalidadesClient.tsx", import.meta.url)), false);
  for (const portal of ["financeiro", "secretaria/(portal-secretaria)"]) {
    assert.match(ler(`src/app/escola/[id]/(portal)/${portal}/relatorios/mensal-escolar/page.tsx`), /<PropinasPorMes/);
  }
  assert.match(ler("src/components/financeiro/FinanceiroDashboard.tsx"), /label="Recebido no mês"[^\n]+abre\("recebido-no-mes"\)/);
});
