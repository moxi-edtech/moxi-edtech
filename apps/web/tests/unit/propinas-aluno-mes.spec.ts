import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import * as XLSX from "xlsx";
import { criarExcel, letraDaColuna, partesDoLivro } from "../../src/lib/excel/livro";
import { folhasDePropinas, mesCurto, mesesDe, nomeDaFolha, propinasPorAluno, situacaoDoAluno } from "../../src/lib/financeiro/propinas-aluno-mes";

const ler = (caminho: string) => readFileSync(new URL(`../../src/${caminho}`, import.meta.url), "utf8");
const linha = (aluno_id: string, mes: string, status: string, extra: Record<string, unknown> = {}) => {
  const [ano, numero] = mes.split("-").map(Number);
  return { aluno_id, status, valor: 1000, valor_previsto: 1000, valor_pago_total: 0, data_vencimento: `${mes}-15`, mes_referencia: numero!, ano_referencia: ano!, ...extra };
};
const { read, utils } = XLSX;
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

const turmaDeTeste = (nomeDoAluno = "Ana") => {
  const propinas = propinasPorAluno([
    linha("ana", "2026-09", "pago", { valor_pago_total: 1250.1 }), linha("ana", "2026-10", "pendente"),
    linha("rui", "2026-09", "pago", { valor_pago_total: 1000.2 }), linha("rui", "2026-10", "pago_parcial", { valor_pago_total: 300 }), linha("rui", "2027-02", "pendente"),
  ], HOJE);
  const aluno = (id: string, nome: string) => ({ nome, numeroEstudante: id === "ana" ? "003843" : null, valorEmDivida: propinas.get(id)!.emAtraso, meses: propinas.get(id)!.meses, situacao: situacaoDoAluno(propinas.get(id)) });
  return { nome: "10.ª A", titulo: "10.ª Classe A", alunos: [aluno("ana", nomeDoAluno), aluno("rui", "Rui")] };
};
const CABECALHO = { escola: "Escola & Filhos", anoLetivo: "2026/2027", data: HOJE };

test("o Excel segue o mapa da escola: valor pago em cada mês e totais certos", async () => {
  const livro = read(await criarExcel(folhasDePropinas(CABECALHO, [turmaDeTeste()])), { cellFormula: true });
  assert.deepEqual(livro.SheetNames, ["10.ª A"]);
  const folha = livro.Sheets["10.ª A"]!;
  assert.deepEqual(utils.sheet_to_json(folha, { header: 1, defval: "" }).slice(0, 8), [
    ["Escola & Filhos", "", "", "", "", "", ""],
    ["10.ª Classe A", "", "", "", "", "", ""],
    ["Ano lectivo 2026/2027 · Situação em 02/01/2027 · Valores em Kz", "", "", "", "", "", ""],
    ["", "", "", "", "", "", ""],
    ["Nº", "Nome completo", "Processo", "Set", "Out", "Fev", "Em dívida"],
    [1, "Ana", "003843", 1250.1, "Em atraso", "", 1000],
    [2, "Rui", "", 1000.2, 300, "", 700],
    ["", "Total", "", 2250.3, 300, 0, 1700],
  ]);
  assert.equal(folha.D8.f, "SUM(D6:D7)");
  assert.equal(folha.G8.f, "SUM(G6:G7)");
});

test("com várias turmas abre num resumo que soma todas", async () => {
  const livro = read(await criarExcel(folhasDePropinas(CABECALHO, [turmaDeTeste(), turmaDeTeste()])));
  assert.deepEqual(livro.SheetNames, ["Resumo", "10.ª A", "10.ª A 2"]);
  assert.deepEqual((utils.sheet_to_json(livro.Sheets.Resumo!, { header: 1 }) as unknown[][]).slice(4), [
    ["Turma", "Alunos", "Em dia", "Em atraso", "Pago", "Em dívida"],
    ["10.ª Classe A", 2, 0, 2, 2550.3, 1700], ["10.ª Classe A", 2, 0, 2, 2550.3, 1700],
    ["Total", 4, 0, 4, 5100.6, 3400],
  ]);
});

test("um nome nunca vira fórmula nem estraga o ficheiro", async () => {
  const nome = '=HYPERLINK("http://x")<b>&\u0001';
  const partes = partesDoLivro(folhasDePropinas(CABECALHO, [turmaDeTeste(nome)]));
  assert.doesNotMatch(partes["xl/worksheets/sheet1.xml"]!, /<f>=|<b>|\u0001/);
  const celula = read(await criarExcel(folhasDePropinas(CABECALHO, [turmaDeTeste(nome)])), { cellFormula: true }).Sheets["10.ª A"]!.B6;
  assert.deepEqual([celula.t, celula.v, celula.f], ["s", '=HYPERLINK("http://x")<b>&', undefined]);
  assert.deepEqual([1, 26, 27, 52, 53].map(letraDaColuna), ["A", "Z", "AA", "AZ", "BA"]);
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
  // Os alunos lêem-se até ao fim, e a escola inteira cabe na lista de turmas.
  assert.equal(Number(rota.match(/ALUNOS_POR_LEITURA = (\d+)/)![1]), maximo);
  assert.match(rota, /offset: alunos\.length/);
  assert.match(ler("app/api/financeiro/turmas/route.ts"), /\.limit\(1000\)/);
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

test("as listas do Financeiro confirmam o perfil antes de ler alunos ou turmas", () => {
  for (const nome of ["alunos", "turmas"]) {
    const rota = ler(`app/api/financeiro/${nome}/route.ts`);
    const acesso = rota.indexOf("if (acesso.error) return acesso.error");
    assert.ok(acesso > rota.indexOf("roles: [...K12_FINANCEIRO_OPERACIONAL_ROLE_GROUP]"));
    assert.ok(acesso > 0 && acesso < rota.indexOf(`.from('${nome}')`));
  }
});
