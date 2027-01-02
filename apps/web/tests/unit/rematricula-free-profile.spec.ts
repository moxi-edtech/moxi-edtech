import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { deriveSchoolFinanceCapabilities } from "../../src/lib/school-profile/finance-capabilities";
import { PRIVATE_DEFAULT_PROFILE, MISSING_PROFILE } from "../../src/lib/school-profile/types";

const privateProfile = PRIVATE_DEFAULT_PROFILE("private");
const budgetProfile = { ...privateProfile, schoolSector: "public" as const, financeModel: "budget" as const };
const file = (path: string) => readFileSync(new URL("../../src/" + path, import.meta.url), "utf8");

test("a gratuitidade vem do perfil efectivo e não do sector isoladamente", () => {
  assert.equal(deriveSchoolFinanceCapabilities(privateProfile).emoluments, true);
  assert.equal(deriveSchoolFinanceCapabilities(budgetProfile).emoluments, false);
  assert.equal(deriveSchoolFinanceCapabilities({ ...budgetProfile, emolumentsAuthorized: true }).emoluments, true);
  assert.equal(deriveSchoolFinanceCapabilities(budgetProfile).financialSuspension, false);
  assert.equal(MISSING_PROFILE("missing").missing, true);
});

test("o balcão usa o escritor académico canónico sem dados de cobrança", () => {
  const route = file("app/api/secretaria/balcao/rematriculas/route.ts");
  assert.match(route, /bypassCache: true/);
  assert.match(route, /freeRenewal && hasPaymentInput/);
  const free = route.slice(route.indexOf("if (freeRenewal) {"), route.indexOf("const { data: service, error: serviceError }"));
  assert.match(free, /rpc\("finalizar_rematricula_balcao"/);
  assert.match(free, /p_pedido_id: null/);
  assert.match(free, /emitirComprovanteMatricula/);
  assert.doesNotMatch(free, /servico_pedidos|processRematriculaPayment|garantirVinculoFinanceiro/);
});

test("o catálogo não é condição para a acção académica gratuita", () => {
  const status = file("app/api/secretaria/balcao/rematriculas/status/route.ts");
  assert.match(status, /!freeRenewal && \(!service/);
  assert.match(status, /id: null, nome: "Rematrícula", valor_base: 0/);
  const desk = file("components/secretaria/BalcaoAtendimento.tsx");
  assert.match(desk, /rematricula\.service\?\.id === null \|\| servicos\.some/);
  const portal = file("lib/rematricula/resolve-eligibility-server.ts");
  assert.match(portal, /payment_required: !freeRenewal/);
  assert.match(portal, /!freeRenewal && \(!rematriculaService/);
  assert.match(file("components/aluno/home/RematriculaBanner.tsx"), /Não é necessário pagar\./);
});
