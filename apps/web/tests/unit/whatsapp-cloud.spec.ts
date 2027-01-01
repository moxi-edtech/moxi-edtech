import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  billingWhatsappTemplate,
  buildWhatsappTemplatePayload,
  isWhatsappCloudReady,
  normalizeAngolaWhatsappPhone,
  sendKlasseWhatsappTemplate,
} from "../../src/lib/server/whatsapp-cloud";

const READY = {
  WHATSAPP_CLOUD_ENABLED: "true",
  WHATSAPP_CLOUD_TOKEN: "test-token",
  WHATSAPP_CLOUD_PHONE_NUMBER_ID: "1234567890",
};

test("telefone Angola normaliza e rejeita invalido", () => {
  assert.equal(normalizeAngolaWhatsappPhone("933 349 106"), "244933349106");
  assert.equal(normalizeAngolaWhatsappPhone("+244 933349106"), "244933349106");
  assert.equal(normalizeAngolaWhatsappPhone("00244933349106"), "244933349106");
  assert.equal(normalizeAngolaWhatsappPhone("12345"), null);
  assert.equal(normalizeAngolaWhatsappPhone("244833349106"), null);
  assert.equal(normalizeAngolaWhatsappPhone(null), null);
});

test("payload template exacto pt_PT com parametros", () => {
  const payload = buildWhatsappTemplatePayload({
    to: "933349106",
    template: "mensalidade_vencer",
    params: ["Direcção", "Escola Exemplo", "5"],
  });
  assert.deepEqual(payload, {
    messaging_product: "whatsapp",
    recipient_type: "individual",
    to: "244933349106",
    type: "template",
    template: {
      name: "klasse_mensalidade_vencer",
      language: { code: "pt_PT" },
      components: [
        {
          type: "body",
          parameters: [
            { type: "text", text: "Direcção" },
            { type: "text", text: "Escola Exemplo" },
            { type: "text", text: "5" },
          ],
        },
      ],
    },
  });
  assert.throws(
    () => buildWhatsappTemplatePayload({ to: "933349106", template: "suporte", params: ["x"] }),
    /WHATSAPP_TEMPLATE_PARAMS_INVALID/
  );
});

test("fail-closed: sem enabled/token/phone-id nao faz fetch", async () => {
  let calls = 0;
  const fetchImpl = async () => {
    calls += 1;
    return { ok: true, status: 200, json: async () => ({}) };
  };
  for (const env of [
    {},
    { ...READY, WHATSAPP_CLOUD_ENABLED: "false" },
    { ...READY, WHATSAPP_CLOUD_TOKEN: "" },
    { ...READY, WHATSAPP_CLOUD_PHONE_NUMBER_ID: "" },
    { ...READY, WHATSAPP_CLOUD_PHONE_NUMBER_ID: "abc" },
    { ...READY, WHATSAPP_CLOUD_API_VERSION: "v21.0" },
    { ...READY, WHATSAPP_CLOUD_API_VERSION: "v25.0/invalid" },
  ]) {
    assert.equal(isWhatsappCloudReady(env), false);
    const r = await sendKlasseWhatsappTemplate(
      { to: "933349106", template: "boas_vindas", params: ["Direcção", "Escola Exemplo"] },
      { env, fetchImpl }
    );
    assert.deepEqual(r, { ok: true, skipped: "disabled" });
  }
  assert.equal(calls, 0);
});

test("envio pronto chama Graph API uma vez e devolve id", async () => {
  const seen: any[] = [];
  const r = await sendKlasseWhatsappTemplate(
    { to: "933349106", template: "pagamento_confirmado", params: ["Direcção", "Escola Exemplo"] },
    {
      env: READY,
      fetchImpl: async (url: string, init: any) => {
        seen.push({ url, init });
        return { ok: true, status: 200, json: async () => ({ messages: [{ id: "wamid.1" }] }) };
      },
    }
  );
  assert.deepEqual(r, { ok: true, skipped: null, providerMessageId: "wamid.1" });
  assert.equal(seen.length, 1);
  assert.equal(seen[0].url, "https://graph.facebook.com/v25.0/1234567890/messages");
  assert.equal(seen[0].init.headers.Authorization, "Bearer test-token");
  assert.equal(JSON.parse(seen[0].init.body).template.name, "klasse_pagamento_confirmado");
});

test("erro Meta nao vaza token nem telefone", async () => {
  await assert.rejects(
    sendKlasseWhatsappTemplate(
      { to: "933349106", template: "suporte", params: ["Direcção", "horários"] },
      {
        env: READY,
        fetchImpl: async () => ({
          ok: false,
          status: 400,
          json: async () => ({ error: { code: 132001, message: "template missing" } }),
        }),
      }
    ),
    (err: Error) => {
      assert.equal(err.message, "WHATSAPP_CLOUD_SEND_FAILED:400:132001");
      assert.doesNotMatch(err.message, /test-token|933349106/);
      return true;
    }
  );
});

test("billing: marcos agrupados, renewal/rejected sem template", () => {
  const base = { recipientName: "Direcção", schoolName: "Escola Exemplo", dueOn: "2027-01-05" };
  assert.equal(billingWhatsappTemplate({ ...base, kind: "charge", milestone: 7 })?.template, "mensalidade_vencer");
  assert.equal(billingWhatsappTemplate({ ...base, kind: "charge", milestone: 0 })?.template, "mensalidade_vencer");
  assert.deepEqual(billingWhatsappTemplate({ ...base, kind: "charge", milestone: -7 }), {
    template: "mensalidade_atraso",
    params: ["Direcção", "Escola Exemplo", "5"],
  });
  assert.equal(billingWhatsappTemplate({ ...base, kind: "confirmed" })?.template, "pagamento_confirmado");
  assert.equal(billingWhatsappTemplate({ ...base, kind: "renewal", milestone: 30 }), null);
  assert.equal(billingWhatsappTemplate({ ...base, kind: "rejected" }), null);
});

test("outbox: whatsapp so no ramo topic limitado, nunca no run completo", () => {
  const route = readFileSync(new URL("../../src/app/api/jobs/outbox/route.ts", import.meta.url), "utf8");
  assert.match(route, /topicParam !== "grade_deadline_digest_email" && topicParam !== "saas_billing_whatsapp"/);
  assert.match(route, /whatsapp_cloud_disabled/);
  const fullRun = route.slice(route.indexOf("saas_billing_queue_reminders"));
  assert.doesNotMatch(fullRun, /processTopic\("saas_billing_whatsapp"/);
});


test("ausência de message id e erro de transporte são incertos, sem fetch repetido", async () => {
  const input = { to: "933349106", template: "suporte" as const, params: ["Direcção", "horários"] };
  let calls=0;
  await assert.rejects(sendKlasseWhatsappTemplate(input,{env:READY,fetchImpl:async()=>{calls++;return {ok:true,status:200,json:async()=>({messages:[]})};}}),/WHATSAPP_CLOUD_ACCEPTANCE_UNCONFIRMED/);
  await assert.rejects(sendKlasseWhatsappTemplate(input,{env:READY,fetchImpl:async()=>{calls++;throw Error("private raw data");}}),/WHATSAPP_CLOUD_TRANSPORT_UNCERTAIN/);
  assert.equal(calls,2);
});
