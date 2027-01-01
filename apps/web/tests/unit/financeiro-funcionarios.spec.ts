import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { aPagar, contasDoSalario, fichaSchema, funcaoDe, pagamentoSchema, podeVerSalarios } from "../../src/lib/financeiro/funcionarios";
import { ecraDoLink } from "../../src/lib/financeiro/ecras-modais";

const src = (path: string) => readFileSync(new URL("../../src/" + path, import.meta.url), "utf8");
const sql = readFileSync(new URL("../../../../supabase/migrations/20280326000872_funcionarios_salario.sql", import.meta.url), "utf8");
const valida = { escolaId: "escola-x", id: "00000000-0000-4000-8000-000000000001", userId: null, versao: 0, nome: " Guarda Nocturno ", funcao: "", entrada: "2026-01-10", saida: null, nif: "", inss: " 006227998 ", descontaInss: true, alimentacao: "1800", transporte: "", salario: { tipo: "mes", valor: "80000.50", desde: "2026-01", corrige: null } };

test("a ficha só passa com nome, datas e salário reais", () => {
  const ficha = fichaSchema.parse(valida);
  assert.equal(ficha.nome, "Guarda Nocturno");
  assert.equal(ficha.funcao, null);
  assert.deepEqual(ficha.salario, { tipo: "mes", valor: 80000.5, desde: "2026-01-01", corrige: null });
  assert.deepEqual([ficha.nif, ficha.inss, ficha.alimentacao, ficha.transporte], [null, "006227998", 1800, null]);
  assert.equal(fichaSchema.safeParse({ ...valida, salario: null }).success, true);
  for (const errado of [{ nome: "A" }, { entrada: "2026-02-30" }, { saida: "2026-01-09" }, { versao: -1 }, { nif: "12-3" }, { alimentacao: "0" }, { transporte: "-5" }, { salario: { ...valida.salario, valor: "0" } }, { salario: { ...valida.salario, valor: "1e9" } }, { salario: { ...valida.salario, desde: "2026-13" } }, { salario: { ...valida.salario, tipo: "dia" } }])
    assert.equal(fichaSchema.safeParse({ ...valida, ...errado }).success, false, JSON.stringify(errado));
  assert.equal(fichaSchema.safeParse({ ...valida, nome: "", userId: valida.id }).success, true, "o nome de quem tem conta vem da conta");
});

test("a função escrita vale mais do que o cargo da conta", () => {
  assert.equal(funcaoDe({ funcao: "Coordenação", papel: "professor" }), "Coordenação");
  assert.equal(funcaoDe({ funcao: null, papel: "professor" }), "Professor");
  assert.equal(funcaoDe({ funcao: null, papel: null }), null);
});

test("sem resposta da base o cartão não aparece", async () => {
  const cliente = (resposta: unknown) => ({ rpc: async () => resposta }) as never;
  assert.equal(await podeVerSalarios(cliente({ data: "ver", error: null }), "e"), true);
  assert.equal(await podeVerSalarios(cliente({ data: null, error: null }), "e"), false);
  assert.equal(await podeVerSalarios(cliente({ data: null, error: { code: "PGRST202" } }), "e"), false);
});

test("os salários só saem pelas funções e nunca entram na auditoria", () => {
  assert.match(sql, /REVOKE ALL ON public\.escola_funcionarios,public\.escola_funcionario_salarios FROM PUBLIC,anon,authenticated,service_role/);
  assert.doesNotMatch(sql, /GRANT (SELECT|INSERT|UPDATE|DELETE|ALL)/);
  for (const linha of sql.split("\n").filter((item) => item.includes("audit_logs"))) assert.match(linha, /'\{\}'::jsonb\)/);
  for (const rota of ["route.ts", "pagar/route.ts"]) {
    const codigo = src(`app/api/financeiro/funcionarios/${rota}`);
    assert.match(codigo, /expedienteAccess\(/);
    assert.match(codigo, /no-store/);
    assert.doesNotMatch(codigo, /service_role|SERVICE_ROLE|supabaseAdmin|console\./);
  }
});

test("o ecrã abre pelo painel, não por um endereço", () => {
  assert.equal(ecraDoLink("/escola/x/financeiro/salarios"), null);
});

test("o Financeiro tem acesso por padrão; a Secretaria não", () => {
  const gere = /IN \(([^)]+)\) THEN 'gere'/.exec(sql)![1]!;
  assert.match(gere, /'financeiro','secretaria_financeiro','admin_financeiro'/);
  assert.doesNotMatch(gere, /'secretaria'|'professor'/);
});

test("o valor a pagar é exacto e espera pelas horas", () => {
  assert.equal(aPagar({ tipo: "mes", valor: 80000.5 }, null), 80000.5);
  assert.equal(aPagar({ tipo: "hora", valor: 2500 }, 42.5), 106250);
  assert.equal(aPagar({ tipo: "hora", valor: 0.1 }, 3), 0.3);
  assert.equal(aPagar({ tipo: "hora", valor: 2500 }, null), null);
});

test("os descontos batem com um recibo real, ao cêntimo", () => {
  const extras = { alimentacao: 1800, transporte: null, descontaInss: true };
  assert.deepEqual(contasDoSalario({ ...extras, salario: 231688, dias: 15, imposto: 19528 }), { ganho: 258688, segurancaSocial: 7760.64, liquido: 231399.36 });
  assert.deepEqual(contasDoSalario({ alimentacao: null, transporte: null, descontaInss: false, salario: 80000.5, dias: 22, imposto: 0 }), { ganho: 80000.5, segurancaSocial: 0, liquido: 80000.5 });
  assert.equal(contasDoSalario({ alimentacao: null, transporte: null, descontaInss: true, salario: 0.5, dias: 0, imposto: 0 }).segurancaSocial, 0.02, "meio cêntimo arredonda como na base");
  assert.match(readFileSync(new URL("../../../../supabase/migrations/20280326000874_recibos_salario.sql", import.meta.url), "utf8"), /\*0\.03,2\)/);
});

test("um pagamento tem pessoas distintas e valores reais", () => {
  const id = "00000000-0000-4000-8000-000000000001";
  const pedido = { escolaId: "e", pedido: id, mes: "2026-12", dia: "2026-12-30", metodo: "transfer", linhas: [{ id, valor: "1000.50", horas: null, salario: "1100.50", dias: 20, imposto: "" }] };
  const linha = pedido.linhas[0]!;
  assert.equal(pagamentoSchema.parse(pedido).mes, "2026-12-01");
  assert.equal(pagamentoSchema.parse(pedido).linhas[0]!.imposto, 0);
  for (const linhas of [[], [pedido.linhas[0], pedido.linhas[0]], [{ ...linha, valor: "0" }], [{ ...linha, valor: "-10" }], [{ ...linha, horas: "745" }], [{ ...linha, horas: "0" }], [{ ...linha, dias: 32 }], [{ ...linha, imposto: "-1" }]])
    assert.equal(pagamentoSchema.safeParse({ ...pedido, linhas }).success, false, JSON.stringify(linhas));
});

test("pagar salários cria uma saída pelo escritor das saídas, sem valores na auditoria", () => {
  const pagar = readFileSync(new URL("../../../../supabase/migrations/20280326000873_pagar_salarios.sql", import.meta.url), "utf8");
  assert.match(pagar, /s:=public\.financeiro_saida_registar\(/);
  assert.equal(pagar.match(/INSERT INTO public\.financeiro_saidas/g)?.length, 1, "só dentro de financeiro_saida_registar");
  for (const linha of pagar.split("\n").filter((item) => item.includes("INSERT INTO public.audit_logs"))) assert.doesNotMatch(linha, /s\.valor|motivo/);
  assert.match(pagar, /REVOKE ALL ON public\.escola_salario_pagamentos FROM PUBLIC,anon,authenticated,service_role/);
});
