import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PDFDocument } from "pdf-lib";
import { linhasDoRecibo, pdfRecibosSalario, type ReciboSalario } from "../../src/lib/financeiro/recibo-salario";

const src = (path: string) => readFileSync(new URL("../../src/" + path, import.meta.url), "utf8");
const ana: ReciboSalario = { id: "00000000-0000-4000-8000-000000000001", nome: "Ana Professora", funcao: null, papel: "professor", pago: 106250, horas: 42.5, dia: "2027-01-01", metodo: "transfer", tipo: "hora", valor: 2500 };

test("o recibo diz o que foi pago, e só mostra o que existe", () => {
  const linhas = Object.fromEntries(linhasDoRecibo(ana, "2026-12"));
  assert.equal(linhas["Função"], "Professor");
  assert.equal(linhas["Mês"], "Dezembro de 2026");
  assert.match(linhas["Salário"]!, /^2\s500,00 Kz por hora$/);
  assert.equal(linhas["Horas"], "42,5");
  assert.equal(linhas["Pago com"], "Transferência");
  assert.equal(linhas["Data do pagamento"], "01/01/2027");
  const semDados = linhasDoRecibo({ ...ana, papel: null, horas: null, tipo: null, valor: null }, "2026-12").map(([rotulo]) => rotulo);
  assert.deepEqual(semDados, ["Funcionário", "Mês", "Pago com", "Data do pagamento"]);
});

test("uma página por pessoa, mesmo com nomes compridos ou letras fora do comum", async () => {
  const nomes = ["Ana", "Ngola Kilu\u0101nje \u{1F600}", "N".repeat(160), "Maria dos Santos ".repeat(9)];
  const pdf = await pdfRecibosSalario({ recibos: nomes.map((nome) => ({ ...ana, nome })), mes: "2026-12", escola: { name: "Complexo Escolar Sintético" } });
  assert.equal((await PDFDocument.load(pdf)).getPageCount(), nomes.length);
});

test("só saem recibos pela função da base, na escola de quem pede e sem cache", () => {
  const rota = src("app/api/financeiro/funcionarios/recibos/route.ts");
  assert.match(rota, /expedienteAccess/);
  assert.match(rota, /rpc\("salarios_recibos"/);
  assert.match(rota, /private, no-store/);
  assert.match(rota, /42501/);
  assert.doesNotMatch(rota, /service_?role/i);
  const sql = readFileSync(new URL("../../../../supabase/migrations/20280326000874_recibos_salario.sql", import.meta.url), "utf8");
  assert.match(sql, /salarios_acesso\(p_escola_id\) IS NULL/);
  assert.match(sql, /REVOKE ALL ON FUNCTION public\.salarios_recibos[^;]+FROM PUBLIC,anon,service_role/);
});
