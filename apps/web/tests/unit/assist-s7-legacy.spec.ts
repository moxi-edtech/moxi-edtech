import assert from "node:assert/strict";
import test from "node:test";
import {
  assistNotificationHref,
  parseAssistDeepLink,
  parseAssistNotification,
  stripAssistDeepLink,
} from "../../src/lib/notificacoes/assistNotificationLink";

const ESCOLA = "11111111-2222-4333-8444-555555555555";
const ANO = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
const OUTRO_ANO = "99999999-8888-4777-8666-555555555555";

const notificacao = (overrides: Record<string, unknown> = {}) => ({
  tipo: "A",
  modal_id: "assist:FINANCE_PRICING_MISSING",
  agrupamento_chave: `assist:${ESCOLA}:${ANO}:FINANCE_PRICING_MISSING:financeiro`,
  action_url: `/escola/${ESCOLA}/admin/configuracoes`,
  ...overrides,
});

test("metadata do dispatch chega para abrir o host: code, escola, ano e target cruzados", () => {
  assert.deepEqual(parseAssistNotification(notificacao()), {
    code: "FINANCE_PRICING_MISSING",
    escolaId: ESCOLA,
    anoLetivoId: ANO,
    target: "financeiro",
    actionUrl: `/escola/${ESCOLA}/admin/configuracoes`,
  });
  // Ano ausente no dispatch (anoLetivoId null) continua válido: o host
  // revalida contra o ano activo do snapshot autorizado.
  const semAno = parseAssistNotification(notificacao({
    agrupamento_chave: `assist:${ESCOLA}::FINANCE_PRICING_MISSING:financeiro`,
  }));
  assert.equal(semAno?.anoLetivoId, null);
});

test("valores inventados ou divergentes são rejeitados e caem no fluxo anterior", () => {
  const rejeitadas = [
    notificacao({ tipo: "I" }),
    notificacao({ modal_id: "assist:CODIGO_INVENTADO" }),
    // Code conhecido mas sem resolvedor contextual (só disposição).
    notificacao({
      modal_id: "assist:SCHOOL_STATUS_BLOCKED",
      agrupamento_chave: `assist:${ESCOLA}:${ANO}:SCHOOL_STATUS_BLOCKED:direcao`,
    }),
    // modal_id e agrupamento divergem.
    notificacao({ modal_id: "assist:FINANCE_IBAN_MISSING" }),
    // Target que o code não implica.
    notificacao({ agrupamento_chave: `assist:${ESCOLA}:${ANO}:FINANCE_PRICING_MISSING:secretaria` }),
    // Escola/ano que não são UUID.
    notificacao({ agrupamento_chave: `assist:escola-x:${ANO}:FINANCE_PRICING_MISSING:financeiro` }),
    notificacao({ agrupamento_chave: `assist:${ESCOLA}:2026:FINANCE_PRICING_MISSING:financeiro` }),
    // action_url de outra escola, externo ou protocol-relative.
    notificacao({ action_url: `/escola/${ANO}/admin/configuracoes` }),
    notificacao({ action_url: "https://exemplo.invalid/admin/configuracoes" }),
    notificacao({ action_url: `//exemplo.invalid/escola/${ESCOLA}/admin/configuracoes` }),
    notificacao({ agrupamento_chave: null }),
    notificacao({ modal_id: null }),
    notificacao({ action_url: null }),
  ];
  for (const item of rejeitadas) assert.equal(parseAssistNotification(item), null);
});

test("no mesmo portal/escola/ano o clique fica no lugar e preserva o resto da query", () => {
  const link = parseAssistNotification(notificacao())!;
  const destino = assistNotificationHref(link, {
    pathname: `/escola/${ESCOLA}/financeiro/recebimentos`,
    search: `?ano_letivo_id=${ANO}&polo_id=polo-1`,
    escolaId: ESCOLA,
  });
  assert.equal(destino.inPlace, true);
  const url = new URL(destino.href, "https://klasse.invalid");
  assert.equal(url.pathname, `/escola/${ESCOLA}/financeiro/recebimentos`);
  assert.equal(url.searchParams.get("assist"), "FINANCE_PRICING_MISSING");
  assert.equal(url.searchParams.get("ano_letivo_id"), ANO);
  assert.equal(url.searchParams.get("polo_id"), "polo-1");
});

test("ano diferente, outra escola ou portal sem host usam o fallback do servidor", () => {
  const link = parseAssistNotification(notificacao())!;
  for (const current of [
    { pathname: `/escola/${ESCOLA}/financeiro`, search: `?ano_letivo_id=${OUTRO_ANO}`, escolaId: ESCOLA },
    { pathname: `/escola/${ANO}/financeiro`, search: `?ano_letivo_id=${ANO}`, escolaId: ANO },
    { pathname: `/escola/${ESCOLA}/aluno`, search: `?ano_letivo_id=${ANO}`, escolaId: ESCOLA },
    { pathname: null, search: "", escolaId: null },
  ]) {
    const destino = assistNotificationHref(link, current);
    assert.equal(destino.inPlace, false);
    assert.equal(
      destino.href,
      `/escola/${ESCOLA}/admin/configuracoes?assist=FINANCE_PRICING_MISSING&ano_letivo_id=${ANO}`,
    );
  }
});

test("lado do host: deep-link estrito e remoção só do parâmetro assist", () => {
  assert.deepEqual(parseAssistDeepLink("?assist=FINANCE_IBAN_MISSING"), { code: "FINANCE_IBAN_MISSING" });
  assert.equal(parseAssistDeepLink("?assist=inventado"), null);
  assert.equal(parseAssistDeepLink("?assist=SCHOOL_STATUS_BLOCKED"), null);
  assert.equal(parseAssistDeepLink(""), null);
  assert.equal(
    stripAssistDeepLink(`?assist=FINANCE_IBAN_MISSING&ano_letivo_id=${ANO}&polo_id=p1`),
    `?ano_letivo_id=${ANO}&polo_id=p1`,
  );
  assert.equal(stripAssistDeepLink("?assist=FINANCE_IBAN_MISSING"), "");
});
