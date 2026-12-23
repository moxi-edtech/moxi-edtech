import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as XLSX from "xlsx";
import { aplicarDecisoes, lerData, lerExtracto, lerValor, planearImportacao } from "../../src/lib/financeiro/extracto-bancario";
import { resumoImportacao } from "../../src/lib/financeiro/resumo-importacao";

const csv = (t: string) => lerExtracto(new TextEncoder().encode(t), "csv");
const movimentos = (r: ReturnType<typeof lerExtracto>) => {
  assert.ok(r.ok, JSON.stringify(r));
  return r.movimentos.map((m) => [m.data, m.descricao, m.referencia, m.valor, m.tipo]);
};

test("lê valores em formato angolano e internacional", () => {
  const casos: Array<[string | number, number | null]> = [
    ["25.000,00", 25000], ["25 000,00", 25000], ["25\u00a0000,50 Kz", 25000.5], ["25,000.00", 25000], ["25.000", 25000],
    ["1.250.000,75", 1250000.75], ["25000.5", 25000.5], ["-500,00", -500], ["500,00-", -500], ["(500,00)", -500], [25000, 25000],
    ["abc", null], ["1.2.3", null], ["", null], ["12,3456", null], ["AOA 1.000,00", 1000],
  ];
  for (const [entrada, esperado] of casos) assert.equal(lerValor(entrada), esperado, String(entrada));
});

test("lê o dia antes do mês e recusa datas impossíveis", () => {
  assert.equal(lerData("10/12/2026"), "2026-12-10");
  assert.equal(lerData("25-12-26"), "2026-12-25");
  assert.equal(lerData("2026-12-10T10:00:00"), "2026-12-10");
  assert.equal(lerData("10/12/2026 14:30"), "2026-12-10");
  assert.equal(lerData("31/02/2026"), null);
  assert.equal(lerData("12/25/2026"), null);
  assert.equal(lerData(46366), "2026-12-10");
});

test("CSV com preâmbulo, ponto e vírgula, saldo e rodapé", () => {
  const r = csv("Extracto de conta;;;;\nConta;0001;;;\n\nData Mov.;Descrição;N.º Doc;Valor (Kz);Saldo\n10/12/2026;TRF PROPINA;R-1;25.000,00;125.000,00\n11/12/2026;COMISSÃO;;-500,00;124.500,00\n;Saldo final;;;124.500,00\n");
  assert.deepEqual(movimentos(r), [["2026-12-10", "TRF PROPINA", "R-1", 25000, "credito"], ["2026-12-11", "COMISSÃO", "", -500, "debito"]]);
  assert.deepEqual(r.ok && r.linhasNaoLidas, []);
});

test("CSV com vírgulas não troca o dia com o mês", () => {
  assert.deepEqual(movimentos(csv('data,descricao,referencia,valor\n10/12/2026,TRF,00123,"25.000,00"\n')), [["2026-12-10", "TRF", "00123", 25000, "credito"]]);
});

test("CSV em Windows-1252 mantém os acentos", () => {
  const bytes = Uint8Array.from(Buffer.from("Data;Descrição;Valor\n10/12/2026;Pagamento João;100,00\n", "latin1"));
  assert.equal(movimentos(lerExtracto(bytes, "csv"))[0][1], "Pagamento João");
});

test("colunas separadas de crédito e débito", () => {
  const r = csv("Data;Histórico;Débito;Crédito\n10/12/2026;A;;1.000,00\n11/12/2026;B;200,00;0,00\n12/12/2026;C;5,00;5,00\n");
  assert.deepEqual(movimentos(r).map((m) => [m[3], m[4]]), [[1000, "credito"], [-200, "debito"]]);
  assert.deepEqual(r.ok && r.linhasNaoLidas, [4]);
});

test("uma linha com valor que não se lê é indicada, nunca ignorada em silêncio", () => {
  const r = csv("Data;Descricao;Valor\n10/12/2026;A;1,00\n99/99/2026;B;2,00\n12/12/2026;C;abc\n");
  assert.deepEqual(r.ok && [r.movimentos.length, r.linhasNaoLidas], [1, [3, 4]]);
});

test("Excel com datas e números verdadeiros", () => {
  for (const tipo of ["xlsx", "biff8"] as const) {
    const ws = XLSX.utils.aoa_to_sheet([["Banco"], ["Data", "Descrição", "Referência", "Valor"], [46366, "TRF", 123, 25000], ["11/12/2026", "TRF 2", "x", "1.000,00"]]);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "F");
    const r = lerExtracto(new Uint8Array(XLSX.write(wb, { type: "array", bookType: tipo })), tipo === "xlsx" ? "xlsx" : "xls");
    assert.deepEqual(movimentos(r), [["2026-12-10", "TRF", "123", 25000, "credito"], ["2026-12-11", "TRF 2", "x", 1000, "credito"]]);
  }
});

test("ficheiro sem colunas conhecidas é recusado", () => {
  assert.equal(csv("a;b\n1;2\n").ok, false);
});

test("o separador vem dos títulos, não das descrições", () => {
  assert.deepEqual(movimentos(csv('data,descricao,referencia,valor\n10/12/2026,"PROPINA; OUTUBRO",R1,1000\n')), [["2026-12-10", "PROPINA; OUTUBRO", "R1", 1000, "credito"]]);
  assert.deepEqual(movimentos(csv('Banco; conta 1\n\ndata,descricao,valor\n10/12/2026,"A;B;C;D","1.000,00"\n')), [["2026-12-10", "A;B;C;D", "", 1000, "credito"]]);
  assert.deepEqual(movimentos(csv("Data;Descricao;Valor\n10/12/2026;A, B, C, D;1.000,00\n")), [["2026-12-10", "A, B, C, D", "", 1000, "credito"]]);
  assert.deepEqual(movimentos(csv("Data\tDescricao\tValor\n10/12/2026\tA; B, C\t1.000,00\n")), [["2026-12-10", "A; B, C", "", 1000, "credito"]]);
});

const ler = (linhas: string[], saldo = true) => {
  const r = csv(`Data;Descricao;Valor${saldo ? ";Saldo" : ""}\n${linhas.join("\n")}\n`);
  assert.ok(r.ok);
  return r.movimentos;
};
const plano = (movs: ReturnType<typeof ler>, existentes: string[] = [], banco = "BAI") => planearImportacao(movs, existentes, banco, "");
const contar = (p: ReturnType<typeof plano>) => [p.novos.length, p.duvidas.length, p.repetidos];
const chaves = (p: ReturnType<typeof plano>) => p.novos.map((m) => m.chave);

test("com saldo, o mesmo movimento é repetido e um saldo diferente é perguntado", () => {
  const a = "10/12/2026;TRF PROPINA;25.000,00;100.000,00";
  const b = "10/12/2026;TRF PROPINA;25.000,00;125.000,00";
  const guardadas = chaves(plano(ler([a])));
  assert.deepEqual(contar(plano(ler([a]), guardadas)), [0, 0, 1]);
  assert.deepEqual(contar(plano(ler([b]), guardadas)), [0, 1, 0]);
  assert.deepEqual(contar(plano(ler([a, b]), guardadas)), [1, 0, 1]);
  assert.deepEqual(contar(plano(ler([b, a]), guardadas)), [1, 0, 1]);
  assert.deepEqual(contar(plano(ler([a]), guardadas, "BFA")), [1, 0, 0]);
});

test("sem saldo, um movimento igual nunca é descartado em silêncio", () => {
  const l = "10/12/2026;TRF PROPINA;25.000,00";
  const guardadas = chaves(plano(ler([l], false)));
  assert.deepEqual(contar(plano(ler([l], false), guardadas)), [0, 1, 0]);
  assert.deepEqual(contar(plano(ler([l, l, l], false), guardadas)), [2, 1, 0]);
  // Um extracto com saldo e outro sem saldo também se comparam.
  assert.deepEqual(contar(plano(ler([l + ";1.000,00"]), guardadas)), [0, 1, 0]);
  assert.deepEqual(contar(plano(ler([l], false), chaves(plano(ler([l + ";1.000,00"]))))), [0, 1, 0]);
});

test("as chaves nunca colidem e a resposta só vale para o estado que a escola viu", () => {
  const l = "10/12/2026;TRF PROPINA;25.000,00";
  const guardadas = chaves(plano(ler([l], false)));
  const p = plano(ler([l, l], false), guardadas);
  const todas = [...guardadas, ...chaves(p), ...p.duvidas.map((d) => d.chave)];
  assert.equal(new Set(todas).size, 3);

  const sim = Object.fromEntries(p.duvidas.map((d) => [d.chave, true]));
  assert.equal(aplicarDecisoes(p.duvidas, sim)?.length, 1);
  assert.deepEqual(aplicarDecisoes(p.duvidas, { [p.duvidas[0].chave]: false }), []);
  for (const invalida of [null, {}, [], "x", { [p.duvidas[0].chave]: "true" }]) assert.equal(aplicarDecisoes(p.duvidas, invalida), null);
  // Repetir o mesmo pedido depois de gravado volta a perguntar em vez de duplicar.
  assert.equal(aplicarDecisoes(plano(ler([l, l], false), todas).duvidas, sim), null);
});

test("mensagem da importação", () => {
  assert.deepEqual(resumoImportacao({ importados: 48, repetidos: 2, linhasNaoLidas: [12] }), { titulo: "48 movimentos importados.", detalhe: "2 já existiam. Linhas não lidas: 12." });
  assert.deepEqual(resumoImportacao({ importados: 0, repetidos: 1 }), { titulo: "Sem movimentos novos.", detalhe: "1 já existia." });
});

test("a rota pergunta antes de guardar e grava tudo num só pedido", () => {
  const rota = readFileSync(new URL("../../src/app/api/financeiro/conciliacao/upload/route.ts", import.meta.url), "utf8");
  assert.ok(rota.indexOf("if (!confirmados)") < rota.indexOf(".upload(filePath"));
  assert.match(rota, /\.from\('financeiro_transacoes_importadas'\)\.insert\(linhas\)/);
  assert.doesNotMatch(rota, /ignoreDuplicates/);
});
