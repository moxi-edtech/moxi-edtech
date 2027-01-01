import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { FINANCEIRO_BALCAO_ACTION_IDS, getBalcaoWorkspaceActions } from "../../src/lib/balcao/action-registry";
import { lerExtratoPropinas } from "../../src/lib/financeiro/extrato-propinas";

const src = (path: string) => readFileSync(new URL("../../src/" + path, import.meta.url), "utf8");

function base(tabelas: Record<string, { data: unknown; error: unknown }>) {
  const filtros: string[] = [];
  const s = { from(tabela: string) {
    const c: any = { then: (ok: any, ko: any) => Promise.resolve(tabelas[tabela]).then(ok, ko) };
    for (const m of ["select", "in", "order", "maybeSingle"]) c[m] = () => c;
    c.eq = (coluna: string, valor: string) => { filtros.push(`${tabela}.${coluna}=${valor}`); return c; };
    return c;
  } };
  return { s: s as never, filtros };
}
const propina = (id: string, status: string, extra = {}) => ({ id, status, mes_referencia: 9, ano_referencia: 2020, data_vencimento: "2020-09-05", valor: 100, valor_previsto: null, valor_pago_total: 0, ...extra });

test("o balcão do Financeiro só tem Pagar e Extracto; o da Secretaria não ganha separadores", () => {
  assert.deepEqual(getBalcaoWorkspaceActions(FINANCEIRO_BALCAO_ACTION_IDS).map((a) => a.shortLabel), ["Pagar", "Extracto"]);
  assert.ok(!getBalcaoWorkspaceActions().some((a) => a.id === "statement"));
  assert.match(src("components/financeiro/FinanceiroDashboard.tsx"), /<BuscaBalcaoRapido inline area="financeiro" userScope=\{userId\}/);
  assert.match(src("components/secretaria/BalcaoWorkspace.tsx"), /accoes && !accoes\.includes\(next\)/);
});

test("extracto: estados, saldo e escola em todas as leituras", async () => {
  const { s, filtros } = base({
    alunos: { data: { nome_completo: "Aluno Exemplo" }, error: null },
    mensalidades: { data: [propina("a", "pago"), propina("b", "pendente", { valor_pago_total: 40 }), propina("c", "pendente", { data_vencimento: "2099-01-05" }), propina("d", "isento"), propina("e", "anulado")], error: null },
    pagamentos: { data: [{ id: "p1", mensalidade_id: "a" }], error: null },
  });
  const extrato = await lerExtratoPropinas(s, "escola", "aluno");
  assert.ok(extrato && extrato !== "inexistente");
  assert.deepEqual(extrato.propinas.map((p) => [p.estado, p.saldo, p.pagamentoId]), [["pago", 100, "p1"], ["atraso", 60, null], ["aberto", 100, null], ["isento", 100, null], ["cancelado", 100, null]]);
  for (const tabela of ["alunos", "mensalidades", "pagamentos"]) assert.ok(filtros.includes(`${tabela}.escola_id=escola`));
});

test("extracto: falha e aluno de outra escola não são um extracto vazio", async () => {
  const erro = { message: "x" };
  assert.equal(await lerExtratoPropinas(base({ alunos: { data: { nome: "A" }, error: null }, mensalidades: { data: null, error: erro } }).s, "e", "a"), null);
  assert.equal(await lerExtratoPropinas(base({ alunos: { data: { nome: "A" }, error: null }, mensalidades: { data: [propina("a", "pago")], error: null }, pagamentos: { data: null, error: erro } }).s, "e", "a"), null);
  assert.equal(await lerExtratoPropinas(base({ alunos: { data: null, error: null }, mensalidades: { data: [], error: null } }).s, "e", "a"), "inexistente");
  const rota = src("app/api/financeiro/alunos/[id]/extrato/route.ts");
  assert.match(rota, /K12_FINANCEIRO_OPERACIONAL_ROLE_GROUP/);
  assert.match(rota, /private, no-store/);
});

test("pesquisa: usa a escola aberta, limpa o texto e não afirma 'em dia' sem ler a dívida", () => {
  const rota = src("app/api/secretaria/balcao/alunos/search/route.ts");
  assert.match(rota, /resolveEscolaIdForUser\(supabase, user\.id, new URL\(request\.url\)\.searchParams\.get\("escola_id"\)\)/);
  assert.match(rota, /limparPesquisa\(searchParams\.get\("query"\)\)/);
  assert.match(rota, /dividaPorAluno = null/);
  for (const ecra of ["BuscaBalcaoRapido.tsx", "BalcaoAtendimento.tsx", "command-center/CommandCenterStudentPicker.tsx"]) {
    const codigo = src(`components/secretaria/${ecra}`);
    assert.match(codigo, /usePesquisaAlunos\(escolaId\)/);
    assert.doesNotMatch(codigo, /balcao\/alunos\/search/);
  }
});
