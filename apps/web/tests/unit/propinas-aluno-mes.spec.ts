import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { folhaDaTurma, mesCurto, mesesDe, nomeDaFolha, propinasPorAluno, situacaoDoAluno } from "../../src/lib/financeiro/propinas-aluno-mes";

const ler = (caminho: string) => readFileSync(new URL(`../../src/${caminho}`, import.meta.url), "utf8");
const linha = (aluno_id: string, mes: string, status: string, extra: Record<string, unknown> = {}) => {
  const [ano, numero] = mes.split("-").map(Number);
  return { aluno_id, status, valor: 1000, valor_previsto: 1000, valor_pago_total: 0, data_vencimento: `${mes}-15`, mes_referencia: numero!, ano_referencia: ano!, ...extra };
};
const HOJE = "2027-01-02";

test("cada mês diz se está pago, em atraso, por vencer ou isento", () => {
  const ana = propinasPorAluno([
    linha("ana", "2027-01", "pendente"),
    linha("ana", "2026-09", "pago", { valor_pago_total: 1250 }),
    linha("ana", "2026-10", "pendente"),
    linha("ana", "2026-11", "isento", { valor: 0, valor_previsto: 0 }),
    linha("ana", "2026-12", "cancelado"),
  ], HOJE).get("ana")!;
  assert.deepEqual(ana.meses.map(({ mes, estado, pago, falta }) => [mes, estado, pago, falta]), [
    ["2026-09", "pago", 1250, 0], ["2026-10", "atraso", 0, 1000], ["2026-11", "isento", 0, 0], ["2027-01", "aberto", 0, 1000],
  ]);
  assert.deepEqual([ana.emAtraso, ana.emAberto], [1000, 2000]);
});

test("uma propina paga em parte só deve o que falta, e o total é a soma dos meses em atraso", () => {
  const rui = propinasPorAluno([
    linha("rui", "2026-09", "pago_parcial", { valor_pago_total: 400 }),
    linha("rui", "2026-10", "pendente"),
  ], HOJE).get("rui")!;
  assert.deepEqual(rui.meses.map(({ pago, falta }) => [pago, falta]), [[400, 600], [0, 1000]]);
  assert.equal(rui.emAtraso, 1600);
  assert.equal(rui.emAtraso, rui.meses.filter((m) => m.estado === "atraso").reduce((total, m) => total + m.falta, 0));
});

test("no dia do vencimento ainda não há atraso", () => {
  const dia = (hoje: string) => propinasPorAluno([linha("a", "2026-09", "pendente")], hoje).get("a")!;
  assert.deepEqual([dia("2026-09-15").meses[0]!.estado, dia("2026-09-15").emAtraso], ["aberto", 0]);
  assert.deepEqual([dia("2026-09-16").meses[0]!.estado, dia("2026-09-16").emAtraso], ["atraso", 1000]);
});

test("só isentas ou canceladas não é dívida", () => {
  const alunos = propinasPorAluno([linha("a", "2026-09", "isento", { valor: 0, valor_previsto: 0 }), linha("b", "2026-09", "cancelado")], HOJE);
  assert.equal(alunos.get("a")!.emAberto, 0);
  assert.equal(alunos.has("b"), false);
});

test("o Excel segue o mapa da escola: valor pago em cada mês e totais certos", () => {
  const propinas = propinasPorAluno([
    linha("ana", "2026-09", "pago", { valor_pago_total: 1250.1 }), linha("ana", "2026-10", "pendente"),
    linha("rui", "2026-09", "pago", { valor_pago_total: 1000.2 }), linha("rui", "2026-10", "pago_parcial", { valor_pago_total: 300 }), linha("rui", "2027-02", "pendente"),
  ], HOJE);
  const aluno = (id: string, nome: string) => ({ nome, numeroEstudante: id === "ana" ? "003843" : null, valorEmDivida: propinas.get(id)!.emAtraso, meses: propinas.get(id)!.meses });
  assert.deepEqual(folhaDaTurma("10.ª A", [aluno("ana", "Ana"), aluno("rui", "Rui")]), [
    ["10.ª A"], [],
    ["Nº", "Nome completo", "Nº de processo", "Set", "Out", "Fev", "Em dívida"],
    [1, "Ana", "003843", 1250.1, "Em atraso", "", 1000],
    [2, "Rui", "", 1000.2, 300, "", 700],
    ["", "Total", "", 2250.3, 300, 0, 1700],
  ]);
});

test("os meses passam de ano por ordem e as folhas têm nomes que o Excel aceita", () => {
  assert.deepEqual(mesesDe([{ meses: propinasPorAluno([linha("a", "2027-01", "pendente"), linha("a", "2026-12", "pendente")], HOJE).get("a")!.meses }]), ["2026-12", "2027-01"]);
  assert.deepEqual(["2026-09", "2026-12", "2027-03"].map(mesCurto), ["Set", "Dez", "Mar"]);
  const usados = new Set<string>();
  assert.equal(nomeDaFolha("10/A: [Manhã]?", usados), "10-A- -Manhã--");
  const longo = "Ciências Económicas e Jurídicas 10.ª";
  const nomes = [nomeDaFolha(longo, usados), nomeDaFolha(longo, usados), nomeDaFolha(longo.toUpperCase(), usados)];
  assert.equal(new Set(nomes.map((nome) => nome.toLowerCase())).size, 3);
  assert.ok(nomes.every((nome) => nome.length <= 31));
});

test("nenhuma leitura de propinas passa do limite de linhas da base", () => {
  const rota = ler("app/api/financeiro/alunos/route.ts");
  const lote = Number(rota.match(/MENSALIDADES_BATCH_SIZE = (\d+)/)![1]);
  const maximo = Number(readFileSync(new URL("../../../../supabase/config.toml", import.meta.url), "utf8").match(/max_rows = (\d+)/)![1]);
  assert.ok(lote * 12 <= maximo);
});

test("em dia é não ter nenhum atraso, mesmo com meses por vencer", () => {
  const alunos = propinasPorAluno([
    linha("pagou-ate-hoje", "2026-12", "pago", { valor_pago_total: 1000 }), linha("pagou-ate-hoje", "2027-01", "pendente"),
    linha("nada-vencido", "2027-02", "pendente"),
    linha("isento", "2026-09", "isento", { valor: 0, valor_previsto: 0 }),
    linha("deve", "2026-12", "pendente"),
    linha("deve-parte", "2026-12", "pago_parcial", { valor_pago_total: 999 }),
    linha("cancelado", "2026-12", "cancelado"),
  ], HOJE);
  const situacao = (id: string) => situacaoDoAluno(alunos.get(id));
  assert.deepEqual(["pagou-ate-hoje", "nada-vencido", "isento"].map(situacao), ["em-dia", "em-dia", "em-dia"]);
  assert.deepEqual(["deve", "deve-parte"].map(situacao), ["em-atraso", "em-atraso"]);
  assert.deepEqual(["cancelado", "nunca-teve"].map(situacao), ["sem-propinas", "sem-propinas"]);
});
