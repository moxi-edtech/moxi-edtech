import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { financeiroPolicyChanges } from "../../src/lib/config/financeiroPolicyPreview";
import { distribuirRecebido } from "../../src/components/secretaria/ModalPagamentoRapido";
import { estadoPropina, lerDividaActual, somarDivida } from "../../src/lib/financeiro/divida-actual";

const src = (path: string) => readFileSync(new URL("../../src/" + path, import.meta.url), "utf8");
const hoje = new Date("2027-01-01T00:00:00Z");
const antes = new Date("2026-08-01T00:00:00Z");
const depois = new Date("2027-02-01T00:00:00Z");

test("uma propina isenta já vencida não aparece por pagar", () => {
  assert.equal(estadoPropina("isento", antes, hoje), "isenta");
  assert.equal(estadoPropina("pendente", antes, hoje), "atrasada");
  assert.equal(estadoPropina("pago_parcial", antes, hoje), "atrasada");
  assert.equal(estadoPropina("pendente", depois, hoje), "pendente");
  assert.equal(estadoPropina("atrasado", depois, hoje), "pendente");
  assert.equal(estadoPropina("pago", antes, hoje), "paga");
  assert.equal(estadoPropina("cancelado", antes, hoje), "cancelada");
  assert.equal(estadoPropina(null, null, hoje), "pendente");
  assert.match(src("app/api/financeiro/mensalidades/route.ts"), /estadoPropina\(m\.status, dataVencimento, today\)/);
});

const p = (aluno_id: string, status: string, valor: number, data_vencimento: string, valor_pago_total = 0) => ({ aluno_id, status, valor, valor_previsto: valor, valor_pago_total, data_vencimento });

test("a dívida do momento conta só o que falta pagar", () => {
  const d = somarDivida([
    p("a", "pago", 24000, "2026-12-01", 24000), p("a", "isento", 0, "2026-08-01"),
    p("b", "pendente", 24000, "2026-12-22"), p("b", "pago_parcial", 24000, "2026-12-30", 4000), p("b", "pendente", 24000, "2027-02-01"),
    p("c", "pendente", 24000, "2027-01-01"),
  ], "2027-01-01");
  assert.deepEqual(d.get("a"), { emAtraso: 0, emAberto: 0, atrasadas: 0, dias: 0 });
  assert.deepEqual(d.get("b"), { emAtraso: 44000, emAberto: 68000, atrasadas: 2, dias: 10 });
  assert.equal(d.get("c")?.emAtraso, 0);
  assert.equal(d.has("nao-lido"), false);
});

test("a leitura fica na escola e no ano, e uma falha não passa por dívida zero", async () => {
  const filtros: unknown[][] = [];
  const cliente = (error: unknown) => {
    const q: Record<string, unknown> = {};
    for (const m of ["select", "eq", "in", "order"]) q[m] = (...a: unknown[]) => { filtros.push([m, ...a]); return q; };
    q.limit = async () => ({ data: error ? null : [], error });
    return { from: () => q } as never;
  };
  assert.equal((await lerDividaActual(cliente(null), "escola", 2026, ["a"], "2027-01-01")).size, 0);
  assert.ok(filtros.some((f) => f[1] === "escola_id" && f[2] === "escola"));
  assert.ok(filtros.some((f) => f[1] === "ano_letivo" && f[2] === "2026"));
  await assert.rejects(lerDividaActual(cliente(new Error("x")), "escola", 2026, ["a"], "2027-01-01"));
});

test("o dinheiro recebido paga primeiro o mês mais antigo e nunca passa do que se deve", () => {
  const m = (mes: number, ano: number, valor: number) => ({ id: `${ano}-${mes}`, mes, ano, valor, status: "pendente" });
  const meses = [m(1, 2027, 24000), m(11, 2026, 24000), m(12, 2026, 9000.5)];
  const ver = (recebido: number) => distribuirRecebido(meses, recebido).map((x) => [x.mensalidade.id, x.valor]);
  assert.deepEqual(ver(10000), [["2026-11", 10000]]);
  assert.deepEqual(ver(40000), [["2026-11", 24000], ["2026-12", 9000.5], ["2027-1", 6999.5]]);
  assert.deepEqual(ver(33000.5), [["2026-11", 24000], ["2026-12", 9000.5]]);
  assert.deepEqual(ver(99999).at(-1), ["2027-1", 24000], "o que sobra é troco");
  assert.deepEqual(ver(0), []);
});

test("um mês pago em partes continua por pagar pelo que falta", () => {
  assert.match(src("app/api/financeiro/mensalidades/route.ts"), /m\.valor_previsto \?\? m\.valor \?\? 0\) - Number\(m\.valor_pago_total/);
  assert.match(src("app/api/aluno/dashboard/route.ts"), /\['pendente', 'atrasado', 'pago_parcial'\]/);
  assert.match(src("app/api/cron/financeiro/propinas-alertas/route.ts"), /\["pendente", "pago_parcial"\]/);
  for (const rota of ["balcao/pagamentos", "pagamentos/processar"]) {
    assert.match(src(`app/api/secretaria/${rota}/route.ts`), /=== "settled"/, "um pagamento por confirmar não traz recibo");
  }
});

test("receber em partes é uma opção da escola, desligada enquanto não se souber", () => {
  assert.match(src("app/api/financeiro/pagamentos/route.ts"), /aceita_parcial: regras\?\.data\?\.aceita_pagamento_parcial === true/);
  const janela = src("components/secretaria/ModalPagamentoRapido.tsx");
  assert.match(janela, /\[aceitaParcial, setAceitaParcial\] = useState\(false\)/);
  assert.match(janela, /if \(canConfirm\) submit\(\)/, "a tecla Enter segue a mesma regra do botão");
  const config = src("app/api/escola/[id]/admin/configuracoes/financeiro/route.ts");
  assert.match(config, /aceita_pagamento_parcial === undefined \? \{\}/, "quem não envia a opção não a altera");
  const base = { multa_atraso_percent: 10, juros_diarios_percent: 0, bloquear_inadimplentes: false, desconto_familiar_2_filhos: 0, desconto_familiar_3_filhos: 0 };
  assert.deepEqual(financeiroPolicyChanges(base, { ...base, aceita_pagamento_parcial: false }), []);
  assert.equal(financeiroPolicyChanges(base, { ...base, aceita_pagamento_parcial: true })[0].after, "Sim");
});

test("quem pagou entretanto sai do filtro pedido e da contagem, sem perder páginas", () => {
  const rota = src("app/api/financeiro/carteira/route.ts");
  assert.ok(rota.indexOf("lerDividaActual(") < rota.indexOf("actuais.filter("));
  assert.match(rota, /linha\.status_financeiro === status/);
  assert.match(rota, /\(count \?\? 0\) - \(linhas\.length - items\.length\)/);
  assert.match(rota, /Math\.ceil\(\(count \?\? 0\) \/ limit\)/);
});
