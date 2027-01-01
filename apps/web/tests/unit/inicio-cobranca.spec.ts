import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { aFazerAgora } from "../../src/lib/financeiro/a-fazer-agora";
import { inicioParaData, lerInicioCobranca, mesDeInicioSchema, mesesEntre, podeDefinirInicio } from "../../src/lib/financeiro/inicio-cobranca";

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
  assert.deepEqual(lerInicioCobranca({ inicio: null, de: "2026-09-01", ate: "2026-10-01" }), { inicio: null, meses: ["2026-09", "2026-10"], podeEsperar: false, conta: null });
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
  assert.match(rota, /GET[\s\S]*?mes\.data, false\)/);
  assert.match(rota, /PUT[\s\S]*?mes\.data, true\)/);
  assert.match(rota, /p_escola_id: acesso\.escolaId/);
  assert.doesNotMatch(rota, /service_role|supabaseAdmin/);
});
