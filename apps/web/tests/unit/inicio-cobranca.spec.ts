import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { aFazerAgora } from "../../src/lib/financeiro/a-fazer-agora";
import { diaDeVencimentoSchema, inicioParaData, lerDecisaoDaEscola, lerInicioCobranca, lerUltimoMesExame, mesDeInicioSchema, mesesEntre, podeDefinirInicio, ultimoMesSchema } from "../../src/lib/financeiro/inicio-cobranca";
import { buildOnboardingFinancePayload } from "../../src/lib/financeiro/onboarding-due";

const ler = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const base = { hoje: "2027-01-01", caixa: { porCorrigir: [], porAprovar: [], porFechar: ["2026-12-31"] }, porValidar: 0, porConciliar: 0, divida: { total: 31243074, alunos: 782 } };

test("sem início definido, o primeiro trabalho é defini-lo e não cobrar", () => {
  assert.deepEqual(aFazerAgora({ ...base, inicioPorDefinir: true }).tarefas.map((tarefa) => tarefa.chave), ["inicio-cobrancas", "fechar-anterior"]);
  assert.deepEqual(aFazerAgora(base).tarefas.map((tarefa) => tarefa.chave), ["fechar-anterior", "cobrar"]);
});

test("os meses vão do primeiro ao último permitido, passando o ano civil", () => {
  assert.deepEqual(mesesEntre("2026-11-01", "2027-02-01"), ["2026-11", "2026-12", "2027-01", "2027-02"]);
  assert.deepEqual(mesesEntre("2026-09-01", "2026-09-01"), ["2026-09"]);
  for (const mes of ["2027-13", "2027-2", "2027-02-01", "", null]) assert.equal(mesDeInicioSchema.safeParse(mes).success, false, String(mes));
});

test("a resposta da base chega ao ecrã sem inventar valores", () => {
  assert.deepEqual(lerInicioCobranca({ inicio: null, de: "2026-09-01", ate: "2026-10-01" }), { inicio: null, meses: ["2026-09", "2026-10"], podeEsperar: false, conta: null, dias: [], podeMudarDia: false, contaDia: null, ultimo: null, ultimos: [], contaUltimo: null });
  assert.deepEqual(lerInicioCobranca({ inicio: "2026-09-01", de: "2026-09-01", ate: "2026-09-01", escolhido: "2026-09-01", deixam: 2, deixam_valor: "15000.50", voltam: 1, mantidas: 0 }).conta,
    { mes: "2026-09", deixam: 2, deixamValor: 15000.5, voltam: 1, mantidas: 0 });
});

test("a escola pode ainda não ter começado", () => {
  assert.equal(mesDeInicioSchema.safeParse("por-comecar").success, true);
  assert.equal(inicioParaData("por-comecar"), "infinity");
  assert.equal(inicioParaData("2027-02"), "2027-02-01");
  const lido = lerInicioCobranca({ inicio: "infinity", de: "2026-09-01", ate: "2026-10-01", pode_esperar: true, escolhido: "infinity", deixam: 3, deixam_valor: 10, voltam: 0, mantidas: 0 });
  assert.deepEqual([lido.inicio, lido.podeEsperar, lido.conta?.mes], ["por-comecar", true, "por-comecar"]);
});

test("os meses anteriores ao início não aparecem ao aluno, nos extractos nem nos documentos", () => {
  for (const ficheiro of ["app/api/aluno/financeiro/route.ts", "app/api/financeiro/mensalidades/route.ts", "app/api/financeiro/alunos/route.ts", "app/api/financeiro/extrato/aluno/[alunoId]/pdf/route.ts",
    "app/api/secretaria/documentos/emitir/route.ts", "lib/documentos/emitirComprovanteMatricula.ts", "lib/financeiro/extrato-propinas.ts"]) {
    assert.match(ler(`../../src/${ficheiro}`), /\.eq\(["']antes_do_inicio["'], false\)/, ficheiro);
  }
  assert.match(ler("../../src/app/api/aluno/home/finance-alert/route.ts"), /\(pago,isento,cancelado\)/);
});

test("a Secretaria não define e as listas de papéis são iguais nos dois lados", () => {
  assert.equal(podeDefinirInicio(["secretaria", "secretaria_financeiro"]), false);
  assert.equal(podeDefinirInicio(["secretaria", "admin_financeiro"]), true);
  const papeis = (texto: string, inicio: string) => texto.slice(texto.indexOf(inicio)).match(/\[([^\]]+)\]/)![1]!.replace(/['"\s]/g, "").split(",").sort();
  assert.deepEqual(
    papeis(ler("../../src/lib/financeiro/inicio-cobranca.ts"), "const DEFINEM"),
    papeis(ler("../../../../supabase/migrations/20280326000876_inicio_das_cobrancas.sql"), "OR NOT coalesce(public.user_has_role_in_school"),
  );
});

test("ver nunca grava e ninguém passa por cima das permissões", () => {
  const rota = ler("../../src/app/api/financeiro/inicio-cobranca/route.ts");
  assert.match(rota, /GET[\s\S]*?mes\.data, dia\.data, ultimo\.data, false\)/);
  assert.match(rota, /PUT[\s\S]*?mes\.data, dia\.data, ultimo\.data, true\)/);
  assert.match(rota, /p_escola_id: acesso\.escolaId/);
  assert.doesNotMatch(rota, /service_role|supabaseAdmin/);
});

test("o dia de vencimento vem com a conta do que muda", () => {
  for (const dia of [0, 29, 1.5, NaN, "5"]) assert.equal(diaDeVencimentoSchema.safeParse(dia).success, false, String(dia));
  const lido = lerInicioCobranca({ de: "2026-09-01", ate: "2026-09-01", dias: [5, 15], pode_mudar_dia: true, dia_escolhido: 10, dia_mudam: 40, dia_mantidas: 2 });
  assert.deepEqual([lido.dias, lido.podeMudarDia, lido.contaDia, lido.conta], [[5, 15], true, { dia: 10, mudam: 40, mantidas: 2 }, null]);
});

test("o onboarding leva a escolha da escola e cala-se quando já está definida", () => {
  const base = { idempotencyKey: "k", anoLetivo: 2026, sessionId: "s", prices: [], scopes: [], selection: { mode: "common" as const, commonDay: 15, specificDays: {} }, expectedCommonDay: null, expectedRules: [] };
  assert.equal(buildOnboardingFinancePayload({ ...base, inicio: "por-comecar" }).inicio, "por-comecar");
  assert.equal("inicio" in buildOnboardingFinancePayload({ ...base, inicio: null }), false);
  assert.match(ler("../../src/components/escola/onboarding/AcademicSetupWizard.tsx"), /useState\(POR_COMECAR\)/, "por omissão ninguém fica a dever");
  assert.match(ler("../../src/app/api/escolas/[id]/onboarding/core/finalize/route.ts"), /inicio:finance\?\.inicio\?inicioParaData\(finance\.inicio\):null/);
});

test("a importação segue a escola e não obriga a escolher um mês", async () => {
  const respostas: Record<string, unknown> = { anos_letivos: { id: "a", data_inicio: "2026-09-01", data_fim: "2026-11-30" }, financeiro_inicio_cobranca: { inicio: "infinity" } };
  const filtros: string[] = [];
  const supabase = { from: (tabela: string) => { const q: any = { select: () => q, eq: (coluna: string) => { filtros.push(`${tabela}.${coluna}`); return q; }, maybeSingle: async () => ({ data: respostas[tabela], error: null }) }; return q; } };
  assert.deepEqual(await lerDecisaoDaEscola(supabase, "e", 2026), { inicio: "por-comecar", meses: ["2026-09", "2026-10", "2026-11"] });
  assert.ok(filtros.includes("anos_letivos.escola_id") && filtros.includes("financeiro_inicio_cobranca.escola_id"));
  respostas.financeiro_inicio_cobranca = null;
  assert.equal((await lerDecisaoDaEscola(supabase, "e", 2026)).inicio, null);
  assert.doesNotMatch(ler("../../src/app/api/migracao/alunos/importar/route.ts"), /Seleccione o início da gestão financeira/);
  assert.doesNotMatch(ler("../../src/app/migracao/alunos/wizard.tsx"), /!dataInicioFinanceiro\)/);
});

test("o último mês das classes de exame é uma só decisão da escola", async () => {
  for (const mes of ["por-comecar", "2027-13", "2027-07-01", ""]) assert.equal(ultimoMesSchema.safeParse(mes).success, false, mes);
  const lido = lerInicioCobranca({ de: "2026-09-01", ate: "2026-09-01", ultimo: "2027-08-01", ultimos: ["2027-07-01", "2027-08-01"], ultimo_escolhido: "2027-07-01", ultimo_deixam: 126, ultimo_deixam_valor: "1623132", ultimo_voltam: 0, ultimo_mantidas: 1 });
  assert.deepEqual([lido.ultimo, lido.ultimos, lido.contaUltimo], ["2027-08", ["2027-07", "2027-08"], { mes: "2027-07", deixam: 126, deixamValor: 1623132, voltam: 0, mantidas: 1 }]);
  const filtros: string[] = [];
  const q: any = { select: () => q, eq: (coluna: string) => { filtros.push(coluna); return q; }, maybeSingle: async () => ({ data: { ultimo: "2027-07-01" }, error: null }) };
  assert.equal(await lerUltimoMesExame({ from: () => q }, "e", "a"), "2027-07");
  assert.deepEqual(filtros, ["escola_id", "ano_letivo_id"]);
  // Nenhum outro ecrã volta a decidir o período por turma.
  for (const ficheiro of ["components/financeiro/CalendarioCobrancaClient.tsx", "components/secretaria/TurmaForm.tsx", "components/secretaria/BalcaoAtendimento.tsx", "features/turmas/actions.ts"]) {
    assert.doesNotMatch(ler(`../../src/${ficheiro}`), /janela-cobranca|turma_janelas_cobranca|Ajustar período/, ficheiro);
  }
  for (const rota of ["mensalidades/gerar", "orcamento/matricula"]) assert.match(ler(`../../src/app/api/financeiro/${rota}/route.ts`), /lerUltimoMesExame\(/, rota);
});
