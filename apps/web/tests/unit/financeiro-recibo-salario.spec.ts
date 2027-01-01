import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PDFDocument } from "pdf-lib";
import { contasDoRecibo, dadosDoRecibo, pdfRecibosSalario, type ReciboSalario } from "../../src/lib/financeiro/recibo-salario";

const src = (path: string) => readFileSync(new URL("../../src/" + path, import.meta.url), "utf8");
const ana: ReciboSalario = { id: "00000000-0000-4000-8000-000000000001", nome: "Ana Professora", funcao: null, papel: "professor", nif: null, inss: "006227998", tipo: "hora", valor: 2500, horas: 42.5, dias: 15, dia: "2027-01-01", metodo: "transfer",
  salario: 106250, alimentacao: 27000, transporte: 0, seguranca_social: 3997.5, imposto: 0, pago: 129252.5 };

test("o recibo diz de onde vem o valor, e só mostra o que existe", () => {
  const dados = Object.fromEntries(dadosDoRecibo(ana, "2026-12"));
  assert.equal(dados["Função"], "Professor");
  assert.equal(dados["Mês"], "Dezembro de 2026");
  assert.match(dados["Salário definido"]!, /^2\s500,00 Kz por hora$/);
  assert.equal(dados["Pago com"], "Transferência");
  assert.equal("NIF" in dados, false);
  const contas = contasDoRecibo(ana);
  assert.deepEqual(contas.ganhos.map((linha) => linha.texto), ["Salário (42,5 horas)", "Subsídio de alimentação (15 dias)"]);
  assert.deepEqual(contas.descontos.map((linha) => linha.texto), ["Segurança Social (3%)"]);
  assert.equal(contas.ganho - contas.descontado, ana.pago);
});

test("uma folha por pessoa, mesmo com nomes compridos ou letras fora do comum", async () => {
  const nomes = ["Ana", "Ngola Kilu\u0101nje \u{1F600}", "N".repeat(160), "Maria dos Santos ".repeat(9)];
  const pdf = await pdfRecibosSalario({ recibos: nomes.map((nome) => ({ ...ana, nome })), mes: "2026-12", escola: { nome: "Complexo Escolar Sintético ".repeat(6), logo: "data:image/png;base64,AAAA" } });
  assert.equal((await PDFDocument.load(pdf)).getPageCount(), nomes.length);
});

test("só saem recibos pela função da base, na escola de quem pede e sem cache", () => {
  const rota = src("app/api/financeiro/funcionarios/recibos/route.ts");
  assert.match(rota, /resolveEscolaIdForUser\(/);
  assert.match(rota, /rpc\("salarios_recibos"/);
  assert.match(rota, /private, no-store/);
  assert.match(rota, /42501/);
  assert.doesNotMatch(rota, /service_?role/i);
  const sql = readFileSync(new URL("../../../../supabase/migrations/20280326000874_recibos_salario.sql", import.meta.url), "utf8");
  assert.match(sql, /salarios_acesso\(p_escola_id\) IS NULL/);
  assert.match(sql, /REVOKE ALL ON FUNCTION [^;]+public\.salarios_recibos[^;]+FROM PUBLIC,anon,service_role/);
});
