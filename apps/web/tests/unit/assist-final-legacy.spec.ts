import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";

// Fecho definitivo, frente B: redundâncias legadas removidas só com paridade
// comprovada. Estes testes são estáticos (padrão já usado no repo para
// superfícies de apresentação): garantem que nada fica pendurado e que as
// superfícies canónicas continuam ligadas.

const src = (relative: string) =>
  readFileSync(new URL("../../src/" + relative, import.meta.url), "utf8");
const exists = (relative: string) =>
  existsSync(new URL("../../src/" + relative, import.meta.url));

const ESTADO =
  "app/escola/[id]/(portal)/admin/configuracoes/_components/SistemaStatusContent.tsx";

test("superfícies legadas sem consumidores foram removidas", () => {
  assert.equal(
    exists(
      "app/escola/[id]/(portal)/admin/configuracoes/_components/SistemaStatusModal.tsx",
    ),
    false,
  );
  assert.equal(
    exists(
      "app/escola/[id]/(portal)/admin/configuracoes/_components/ContextualResolution.tsx",
    ),
    false,
  );
  assert.equal(exists("components/escola/NeedsAcademicSetupBanner.tsx"), false);
});

test("Estado da escola usa o resolvedor partilhado e o host/fila canónicos", () => {
  const estado = src(ESTADO);
  assert.match(
    estado,
    /from "@\/components\/escola\/settings\/ContextualResolution"/,
  );
  assert.doesNotMatch(estado, /from "\.\/ContextualResolution"/);
  assert.doesNotMatch(estado, /SistemaStatusModal|embedded/);
  // Fila e abertura no lugar continuam pelo host existente.
  assert.match(estado, /contextualQueueCodes\(state\?\?undefined\)/);
  assert.match(estado, /host\.open\(\[blocker\.code\]\)/);
  assert.match(estado, /host\?\.open\(queueCodes,\{queue:true\}\)/);
});

test("painel de preços: adiamento persistente partilhado e marcador anti-duplicação", () => {
  const painel = src("components/financeiro/MissingPricingAlert.tsx");
  assert.match(painel, /readAssistDeferral/);
  assert.match(painel, /writeAssistDeferral/);
  assert.match(painel, /nextAssistDeferral/);
  assert.match(painel, /data-assist-pricing-panel/);
  // Continua a abrir o mesmo host com os mesmos códigos; sem novo escritor.
  assert.match(painel, /"FINANCE_PRICING_MISSING","FINANCE_ZERO_PRICE_REVIEW"/);
  assert.match(painel, /host\.open\(codes\)/);
});

test("painel do Financeiro resolve preços no próprio preçário, sem o estado geral da escola", () => {
  const aviso = src("components/financeiro/MissingPricingAlert.tsx");
  assert.ok(aviso.indexOf("!readOnly && onResolver ?") > 0);
  assert.ok(aviso.indexOf("!readOnly && onResolver ?") < aviso.indexOf("!readOnly && host?.available ? <button"));
  const painel = src("components/financeiro/FinanceiroDashboard.tsx");
  assert.match(painel, /modais\.abrir\("tabelas-mensalidade", foco\)/);
  assert.match(painel, /podeGerirPrecos === false/);
});

test("ambiente não duplica a pendência de preços já visível no painel", () => {
  const ambiente = src("components/escola/settings/AmbientOperationalAssist.tsx");
  assert.match(ambiente, /data-assist-pricing-panel/);
  assert.match(ambiente, /FINANCE_PRICING_MISSING/);
  assert.match(ambiente, /FINANCE_ZERO_PRICE_REVIEW/);
  // Sem painel, a sugestão ambiente continua a existir (rede de segurança).
  assert.match(ambiente, /ambientResolutionCandidate/);
});

test("host expõe o âmbito de adiamento existente, sem nova autoridade", () => {
  const host = src("components/escola/settings/OperationalResolutionHost.tsx");
  assert.match(host, /deferralScope/);
  assert.match(host, /AmbientOperationalAssist/);
});

test("sem paridade, mantém-se: FinanceiroAlerts e mapa de fallback", () => {
  // Tabela legada `notifications` tem escritores activos e não é o sino
  // (`notificacoes`): a apresentação fica até à migração de dados (ChatGPT).
  const alertas = src("components/financeiro/FinanceiroAlerts.tsx");
  assert.match(alertas, /from\("notifications"\)/);
  // O mapa já delega nas disposições; o resto é fallback sem host/wizard.
  const cliente = src("lib/setupStateClient.ts");
  assert.match(cliente, /setupFindingDisposition\(blocker\.code\)/);
  assert.match(cliente, /getOperationalBlockerLink/);
});
