import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { mesSchema, METODOS_SAIDA, motivoSchema, novaSaidaSchema, podeRegistarSaidas, podeVerSaidas, saldoDoMes } from "../../src/lib/financeiro/saidas";

const src = (path: string) => readFileSync(new URL("../../src/" + path, import.meta.url), "utf8");
const sql = readFileSync(new URL("../../../../supabase/migrations/20280326000871_financeiro_saidas.sql", import.meta.url), "utf8");
const valida = { escolaId: "escola-x", pedido: "00000000-0000-4000-8000-000000000001", dia: "2026-10-15", valor: "5000.50", motivo: " Papel ", metodo: "cash" };

test("uma saída só passa com valor, motivo, data e forma reais", () => {
  assert.deepEqual(novaSaidaSchema.parse(valida), { ...valida, valor: 5000.5, motivo: "Papel" });
  for (const errado of [{ valor: "0" }, { valor: "-5" }, { valor: "1.005" }, { valor: "1e9" }, { valor: "5.000,00" }, { valor: undefined }, { dia: "2026-02-30" }, { dia: "15/10/2026" }, { motivo: "  a " }, { metodo: "cheque" }, { pedido: "1" }])
    assert.equal(novaSaidaSchema.safeParse({ ...valida, ...errado }).success, false, JSON.stringify(errado));
  assert.equal(motivoSchema.safeParse("x".repeat(161)).success, false);
  assert.equal(mesSchema.safeParse("2026-13").success, false);
});

test("a Secretaria não vê nem regista saídas; a direcção vê", () => {
  assert.equal(podeVerSaidas(["secretaria"]), false);
  assert.equal(podeVerSaidas(["admin_secretaria"]), false);
  assert.equal(podeVerSaidas(["diretor"]), true);
  assert.equal(podeRegistarSaidas(["diretor"]), false);
  assert.equal(podeRegistarSaidas(["secretaria", "financeiro"]), true);
});

test("os papéis e as formas de pagamento são os da base", () => {
  const registo = sql.slice(sql.indexOf("FUNCTION public.financeiro_saida_registar"));
  const papeis = /ARRAY\[([^\]]+)\]/.exec(registo)![1]!.replaceAll("'", "").split(",");
  for (const papel of papeis) assert.equal(podeRegistarSaidas([papel]), true, papel);
  for (const { id } of METODOS_SAIDA) assert.ok(registo.includes(`'${id}'`), id);
});

test("saldo em cêntimos e indisponível quando falta uma parte", () => {
  assert.equal(saldoDoMes(0.3, 0.1), 0.2);
  assert.equal(saldoDoMes(100, 250), -150);
  assert.equal(saldoDoMes(null, 250), null);
});

test("o fecho desconta só o dinheiro que saiu, nas três funções", () => {
  assert.equal(sql.match(/v_cash:=v_cash-v_saidas;/g)?.length, 3);
  assert.match(sql, /metodo='cash' AND anulada_em IS NULL/);
  assert.match(sql, /REVOKE ALL ON public\.financeiro_saidas FROM PUBLIC,anon,authenticated,service_role/);
});

test("as rotas resolvem a escola, não guardam em cache e não usam chave de serviço", () => {
  for (const rota of ["", "[saidaId]/anular/", "[saidaId]/comprovativo/"]) {
    const codigo = src(`app/api/financeiro/saidas/${rota}route.ts`);
    assert.match(codigo, /expedienteAccess\(/, rota);
    assert.match(codigo, /no-store/, rota);
    assert.match(codigo, /pode(Ver|Registar)Saidas\(acesso\.roles\)/, rota);
    assert.doesNotMatch(codigo, /service_role|SERVICE_ROLE|supabaseAdmin/, rota);
  }
});

test("quem confere o fecho vê quanto saiu do caixa", () => {
  for (const ficheiro of ["components/secretaria/ExpedienteWorkspace.tsx", "app/api/escola/[id]/expediente/pdf/route.ts", "app/api/financeiro/fecho/declarar/route.ts", "lib/secretaria/expediente.ts"])
    assert.match(src(ficheiro), /system_cash_out/, ficheiro);
});

test("ver mais pede a página seguinte à última lida, mesmo com linhas repetidas", () => {
  const ecra = src("components/financeiro/Saidas.tsx");
  assert.match(ecra, /ultimaPagina\.current = pagina;/);
  assert.match(ecra, /carregar\(ultimaPagina\.current \+ 1\)/);
});
