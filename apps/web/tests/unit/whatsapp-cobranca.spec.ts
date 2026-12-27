import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  COBRANCA_GENERIC, COBRANCA_PROVIDER_UNAVAILABLE, COBRANCA_REFERENCE_NOTE,
  createHttpReferenceProvider, formatKz, isCobrancaEntryIntent, cobrancaPortalUrl,
  isCobrancaProviderReady, isWhatsappCobrancaReady, mensalidadeScreenData,
  parsePaymentWebhookEvent, routeCobrancaPayload,
  verifyPaymentWebhookSignature,
} from "../../src/lib/server/whatsapp-cobranca";

const READY = {
  WHATSAPP_COBRANCA_ENABLED: "true", WHATSAPP_CLOUD_ENABLED: "true",
  WHATSAPP_CLOUD_TOKEN: "t".repeat(24), WHATSAPP_CLOUD_PHONE_NUMBER_ID: "123",
  WHATSAPP_COBRANCA_FLOW_ID: "789", WHATSAPP_META_APP_SECRET: "a".repeat(32),
  WHATSAPP_WEBHOOK_VERIFY_TOKEN: "v".repeat(24),
  WHATSAPP_FLOW_PRIVATE_KEY_PEM: "-----BEGIN PRIVATE KEY-----\nx\n-----END PRIVATE KEY-----",
};
const PROVIDER = {
  ...READY, WHATSAPP_COBRANCA_PROVIDER_ENABLED: "true",
  WHATSAPP_COBRANCA_PROVIDER_BASE_URL: "https://provider.example",
  WHATSAPP_COBRANCA_PROVIDER_API_KEY: "k".repeat(24),
  WHATSAPP_COBRANCA_ENTIDADE: "12345",
  WHATSAPP_COBRANCA_WEBHOOK_SECRET: "s".repeat(40),
};

test("fail-closed: master, infra e fornecedor sao opt-in separados", () => {
  assert.equal(isWhatsappCobrancaReady(READY), true);
  for (const k of Object.keys(READY)) {
    assert.equal(isWhatsappCobrancaReady({ ...READY, [k]: "" }), false, k);
  }
  // Master ligado nao liga o rail: sem fornecedor nao ha provider.
  assert.equal(isCobrancaProviderReady(READY), false);
  assert.equal(createHttpReferenceProvider(READY), null);
  assert.equal(isCobrancaProviderReady(PROVIDER), true);
  for (const k of ["WHATSAPP_COBRANCA_PROVIDER_ENABLED",
    "WHATSAPP_COBRANCA_PROVIDER_BASE_URL", "WHATSAPP_COBRANCA_PROVIDER_API_KEY",
    "WHATSAPP_COBRANCA_ENTIDADE", "WHATSAPP_COBRANCA_WEBHOOK_SECRET"]) {
    assert.equal(isCobrancaProviderReady({ ...PROVIDER, [k]: "" }), false, k);
  }
  assert.equal(isCobrancaProviderReady(
    { ...PROVIDER, WHATSAPP_COBRANCA_PROVIDER_BASE_URL: "http://provider.example" }), false);
  assert.equal(isCobrancaProviderReady(
    { ...PROVIDER, WHATSAPP_COBRANCA_ENTIDADE: "ABCDE" }), false);
});

test("entrada cobranca nao rouba reset nem Central", () => {
  for (const t of ["mensalidade", "Pagamento", "cobrança", "pagar mensalidade", "mensalidade KLASSE", "pagar KLASSE", "pagamento KLASSE", "pagar mensalidade KLASSE", "facturas KLASSE", "recibos KLASSE"]) {
    assert.equal(isCobrancaEntryIntent(t), true, t);
  }
  for (const t of ["senha", "ajuda", "ola", "pagar", "", null]) {
    assert.equal(isCobrancaEntryIntent(t as any), false, String(t));
  }
});

test("router allowlist 4.0 ecras proprios; resto recusado", () => {
  assert.deepEqual(routeCobrancaPayload({ version: "4.0", action: "ping" }), { kind: "ping" });
  assert.deepEqual(routeCobrancaPayload({ version: "4.0", action: "INIT" }), { kind: "inicio" });
  assert.deepEqual(routeCobrancaPayload({ version: "4.0", action: "data_exchange",
    screen: "INICIO", data: { acao: "ver_mensalidade" } }), { kind: "ver_mensalidade" });
  assert.deepEqual(routeCobrancaPayload({ version: "4.0", action: "data_exchange",
    screen: "MENSALIDADE", data: { acao: "pagar" } }), { kind: "pagar" });
  assert.deepEqual(routeCobrancaPayload({ version: "4.0", action: "data_exchange",
    screen: "REFERENCIA", data: { acao: "concluir" } }), { kind: "concluir" });
  for (const p of [
    { version: "3.0", action: "INIT" },
    { version: "4.0", action: "data_exchange", screen: "HOME", data: { servico: "suporte" } },
    { version: "4.0", action: "data_exchange", screen: "MENSALIDADE", data: { acao: "confirmar_pago" } },
    { version: "4.0", action: "data_exchange", screen: "MENSALIDADE", data: { acao: "pagar", amount_kz: 1 } },
    null,
  ]) {
    // Nota: amount do cliente e ignorado pelo router/handler (valor vem da BD);
    // ecras/accoes inventados sao recusados.
    const r = routeCobrancaPayload(p as any);
    if ((p as any)?.data?.amount_kz) assert.deepEqual(r, { kind: "pagar" });
    else assert.deepEqual(r, { kind: "reject" });
  }
});

test("mensalidade formatada do runtime; dados invalidos nao renderizam", () => {
  const data = mensalidadeScreenData({
    escola_nome: "Escola Exemplo", due_on: "2027-01-05",
    period_end: "2027-02-04", amount_kz: 140000, estado: "vencida",
  });
  assert.deepEqual(data, {
    escola: "Escola Exemplo", periodo: "janeiro de 2027 (até 04/02/2027)",
    valor: "140.000 Kz", vencimento: "05/01/2027", estado: "Vencida",
  });
  assert.equal(formatKz(0), null);
  assert.equal(formatKz(1.5), null);
  assert.equal(mensalidadeScreenData({
    escola_nome: "X", due_on: "lixo", period_end: "", amount_kz: 10, estado: "aberta",
  }), null);
  assert.equal(mensalidadeScreenData({
    escola_nome: "X", due_on: "2027-01-05", period_end: "",
    amount_kz: 10, estado: "inventado",
  }), null);
});

test("provider HTTP: contrato, idempotencia e resposta validada", async () => {
  const calls: any[] = [];
  const okFetch = async (url: string, init: any) => {
    calls.push({ url, init });
    return { ok: true, status: 200, json: async () => ({
      entidade: "12345", referencia: "123456789",
      expires_at: new Date(Date.now() + 86400000).toISOString(),
      provider_ref: "prov-1",
    }) };
  };
  const provider = createHttpReferenceProvider(PROVIDER, okFetch as any);
  assert.ok(provider);
  const ref = await provider.createReference({
    amountKz: 80000, idempotencyKey: "claim-1", description: "Mensalidade KLASSE",
  });
  assert.equal(ref.referencia, "123456789");
  assert.equal(calls[0].url, "https://provider.example/references");
  assert.equal(calls[0].init.headers["Idempotency-Key"], "claim-1");
  assert.equal(JSON.parse(calls[0].init.body).amount_kz, 80000);

  const badFetch = async () => ({ ok: true, status: 200, json: async () => ({
    entidade: "99999", referencia: "123456789",
    expires_at: new Date(Date.now() + 86400000).toISOString(),
  }) });
  await assert.rejects(
    createHttpReferenceProvider(PROVIDER, badFetch as any)!.createReference({
      amountKz: 80000, idempotencyKey: "claim-2", description: "x",
    }), /RESPONSE_INVALID/);
});

test("webhook: HMAC obrigatorio e payload estrito", () => {
  const secret = "s".repeat(40);
  const raw = JSON.stringify({ event_id: "e1", status: "paid",
    entidade: "12345", referencia: "123 456 789", amount_kz: 80000,
    paid_on: "2027-01-05" });
  const sig = "sha256=" + createHmac("sha256", secret).update(raw).digest("hex");
  assert.equal(verifyPaymentWebhookSignature(raw, sig, secret), true);
  assert.equal(verifyPaymentWebhookSignature(raw, sig, "x".repeat(40)), false);
  assert.equal(verifyPaymentWebhookSignature(raw, null, secret), false);
  assert.equal(verifyPaymentWebhookSignature(raw, sig, "curto"), false);
  assert.deepEqual(parsePaymentWebhookEvent(JSON.parse(raw)), {
    eventId: "e1", entidade: "12345", referencia: "123456789",
    amountKz: 80000, paidOn: "2027-01-05",
  });
  for (const bad of [
    { status: "pending" }, { status: "paid", amount_kz: -1 },
    { status: "paid", event_id: "e", entidade: "12345",
      referencia: "123456789", amount_kz: 1.5, paid_on: "2027-01-05" },
    null,
  ]) assert.equal(parsePaymentWebhookEvent(bad), null);
});

test("copy honesta: sem referencia falsa, confirmacao so pelo banco", () => {
  assert.match(COBRANCA_PROVIDER_UNAVAILABLE, /Não foi gerada nenhuma referência/);
  assert.match(COBRANCA_REFERENCE_NOTE, /fica confirmado pelo banco/);
  assert.match(COBRANCA_REFERENCE_NOTE, /Não precisas de enviar comprovativo/);
  assert.match(COBRANCA_GENERIC, /Se este número estiver ligado/);
});

test("Flow JSON 7.3/4.0 estrutural, zero precos/valores hardcoded", () => {
  const raw = readFileSync(
    new URL("../../src/lib/whatsapp/klasse-cobranca.flow.json", import.meta.url), "utf8");
  const flow = JSON.parse(raw);
  assert.equal(flow.version, "7.3");
  assert.equal(flow.data_api_version, "4.0");
  const ids = flow.screens.map((s: any) => s.id);
  assert.deepEqual(ids, ["INICIO", "MENSALIDADE", "REFERENCIA", "DONE"]);
  for (const [from, tos] of Object.entries(flow.routing_model)) {
    assert.ok(ids.includes(from), from);
    for (const to of tos as string[]) assert.ok(ids.includes(to), to);
  }
  // Tudo o que e valor vem do runtime via ${data.*}.
  for (const field of ["escola", "periodo", "valor", "vencimento", "estado",
    "entidade", "referencia", "validade", "mensagem"]) {
    assert.ok(raw.includes(`\${data.${field}}`), field);
  }
  assert.doesNotMatch(raw, /\b\d{2,3}[.\s]\d{3}\b|\bKz\b|kwanza/i);
  assert.doesNotMatch(raw, /password|TextInput|TextArea/i);
  assert.doesNotMatch(raw, /propina|pauta|matr[ií]cula|assiduidade|\bnotas\b/i);
});

test("histórico e documentos só pelo portal autenticado e ID da escola validado",()=>{
  assert.equal(cobrancaPortalUrl("123e4567-e89b-12d3-a456-426614174000"),"https://app.klasse.ao/escola/123e4567-e89b-12d3-a456-426614174000/operacoes/configuracoes/assinatura");
  assert.equal(cobrancaPortalUrl("https://evil.invalid"),null);
  assert.equal(cobrancaPortalUrl(null),null);
  const flow=JSON.parse(readFileSync(new URL("../../src/lib/whatsapp/klasse-cobranca.flow.json",import.meta.url),"utf8"));
  const link=flow.screens.find((s:any)=>s.id==="INICIO").layout.children.find((c:any)=>c.type==="EmbeddedLink");
  assert.equal(link["on-click-action"].url,"$"+"{data.portal_url}");
});