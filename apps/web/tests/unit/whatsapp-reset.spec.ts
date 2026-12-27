import assert from "node:assert/strict";
import { createCipheriv, generateKeyPairSync, publicEncrypt, constants, randomBytes, createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  GENERIC_RESET_REPLY, KLASSE_APP_ORIGIN, buildResetLink, hashOpaqueToken,
  isResetIntent, isWhatsappResetReady, mintOpaqueToken, trustedClientIp,
  verifyMetaSignature,
} from "../../src/lib/server/whatsapp-reset";
import { decryptFlowRequest, encryptFlowResponse } from "../../src/lib/server/whatsapp-flow-crypto";

const READY = {
  WHATSAPP_RESET_ENABLED: "true", WHATSAPP_CLOUD_ENABLED: "true",
  WHATSAPP_CLOUD_TOKEN: "t", WHATSAPP_CLOUD_PHONE_NUMBER_ID: "123",
  WHATSAPP_RESET_FLOW_ID: "456", WHATSAPP_META_APP_SECRET: "a".repeat(32),
  WHATSAPP_WEBHOOK_VERIFY_TOKEN: "v".repeat(32),
  WHATSAPP_FLOW_PRIVATE_KEY_PEM: "-----BEGIN PRIVATE KEY-----\nx\n-----END PRIVATE KEY-----",
  NEXT_PUBLIC_APP_URL: "https://app.klasse.ao",
};

test("fail-closed sem qualquer env obrigatoria; origem exacta", () => {
  assert.equal(isWhatsappResetReady(READY), true);
  for (const k of Object.keys(READY)) {
    assert.equal(isWhatsappResetReady({ ...READY, [k]: "" }), false, k);
  }
  for (const bad of ["http://app.klasse.ao", "https://app.klasse.ao.evil.com",
                     "https://evil-app.klasse.ao", "https://app.klasse.ao/path"]) {
    assert.equal(isWhatsappResetReady({ ...READY, NEXT_PUBLIC_APP_URL: bad }), false, bad);
  }
});

test("resposta generica nao enumera contas", () => {
  assert.match(GENERIC_RESET_REPLY, /^Se este número/);
  assert.doesNotMatch(GENERIC_RESET_REPLY, /existe|encontr|conta associada a/);
  assert.equal(isResetIntent("Esqueci a senha"), true);
  for (const intent of ["Recuperar acesso", "redefinir palavra-passe", "esqueci a palavra-passe", "recuperar palavra-passe"]) assert.equal(isResetIntent(intent), true);
  assert.equal(isResetIntent("planos"), false);
  assert.equal(isResetIntent("mensalidade"), false);
  assert.equal(isResetIntent("propina"), false);
});

test("E03 flow_token/token opacos: sem PII, hash-only, unicos", () => {
  const a = mintOpaqueToken(), b = mintOpaqueToken();
  assert.notEqual(a.token, b.token);
  assert.equal(a.tokenHash, hashOpaqueToken(a.token));
  assert.doesNotMatch(a.token, /244|933|@|professor/);
  assert.doesNotMatch(a.tokenHash, new RegExp(a.token.slice(0, 8)));
  const link = buildResetLink(KLASSE_APP_ORIGIN, a.token);
  assert.equal(link, `https://app.klasse.ao/redefinir-senha#t=${a.token}`);
  assert.doesNotMatch(link, /\?token=/);
});

test("E02 IP confiavel: so cf-connecting-ip, XFF ignorado", () => {
  const h = new Headers({ "x-forwarded-for": "1.2.3.4", "cf-connecting-ip": "5.6.7.8" });
  assert.equal(trustedClientIp(h), "5.6.7.8");
  assert.equal(trustedClientIp(new Headers({ "x-forwarded-for": "1.2.3.4" })), "unknown");
  assert.equal(trustedClientIp(new Headers({ "cf-connecting-ip": "lixo;drop" })), "unknown");
});

test("assinatura Meta valida e rejeita", () => {
  const raw = '{"x":1}';
  const sig = "sha256=" + createHmac("sha256", "secret").update(raw).digest("hex");
  assert.equal(verifyMetaSignature(raw, sig, "secret"), true);
  assert.equal(verifyMetaSignature(raw, sig, "outro"), false);
  assert.equal(verifyMetaSignature(raw + " ", sig, "secret"), false);
});

test("envelope Flow RSA-OAEP + AES-GCM round-trip", () => {
  const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const aesKey = randomBytes(16), iv = randomBytes(16);
  const cipher = createCipheriv("aes-128-gcm", aesKey, iv);
  const ct = Buffer.concat([cipher.update(JSON.stringify({ action: "ping" }), "utf8"), cipher.final()]);
  const envelope = {
    encrypted_flow_data: Buffer.concat([ct, cipher.getAuthTag()]).toString("base64"),
    encrypted_aes_key: publicEncrypt(
      { key: publicKey, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: "sha256" }, aesKey,
    ).toString("base64"),
    initial_vector: iv.toString("base64"),
  };
  const pem = privateKey.export({ type: "pkcs8", format: "pem" }) as string;
  const { payload } = decryptFlowRequest(envelope, pem);
  assert.equal(payload.action, "ping");
  assert.ok(encryptFlowResponse({ data: { status: "active" } }, aesKey, iv).length > 10);
});

test("Flow JSON nunca recolhe senha", () => {
  const flow = readFileSync(new URL("../../src/lib/whatsapp/klasse-reset-senha.flow.json", import.meta.url), "utf8");
  assert.doesNotMatch(flow, /TextInput|password/i);
  assert.match(flow, /"data_api_version":\s*"3\.0"/);
});

// NOTA E06: comportamento SQL prova-se executando as RPCs em PostgreSQL
// (apps/web/tests/sql/whatsapp-reset-rpcs.sql), nao com regex neste ficheiro.
