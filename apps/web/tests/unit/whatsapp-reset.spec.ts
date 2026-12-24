import assert from "node:assert/strict";
import { createCipheriv, generateKeyPairSync, publicEncrypt, constants, randomBytes, createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  GENERIC_RESET_REPLY, hashResetToken, isResetIntent, isWhatsappResetReady,
  mintFlowToken, mintResetToken, resetEligible, verifyFlowToken, verifyMetaSignature,
} from "../../src/lib/server/whatsapp-reset";
import { decryptFlowRequest, encryptFlowResponse } from "../../src/lib/server/whatsapp-flow-crypto";

const READY = {
  WHATSAPP_RESET_ENABLED: "true", WHATSAPP_CLOUD_ENABLED: "true",
  WHATSAPP_CLOUD_TOKEN: "t", WHATSAPP_CLOUD_PHONE_NUMBER_ID: "123",
  WHATSAPP_RESET_FLOW_ID: "456", WHATSAPP_META_APP_SECRET: "a".repeat(32),
  WHATSAPP_WEBHOOK_VERIFY_TOKEN: "v".repeat(32),
  WHATSAPP_RESET_SIGNING_SECRET: "s".repeat(64),
  WHATSAPP_FLOW_PRIVATE_KEY_PEM: "-----BEGIN PRIVATE KEY-----\nx\n-----END PRIVATE KEY-----",
  NEXT_PUBLIC_APP_URL: "https://app.klasse.ao",
};

test("fail-closed sem qualquer env obrigatoria", () => {
  assert.equal(isWhatsappResetReady(READY), true);
  for (const k of Object.keys(READY)) {
    assert.equal(isWhatsappResetReady({ ...READY, [k]: "" }), false, k);
  }
});

test("telefone partilhado/ausente/encarregado recusado, unico aceite", () => {
  assert.equal(resetEligible({ accountIds: ["a"], guardianContact: false }), "a");
  assert.equal(resetEligible({ accountIds: ["a", "b"], guardianContact: false }), null);
  assert.equal(resetEligible({ accountIds: [], guardianContact: false }), null);
  assert.equal(resetEligible({ accountIds: ["a"], guardianContact: true }), null);
  assert.equal(resetEligible({ accountIds: ["a", "a"], guardianContact: false }), "a");
});

test("resposta generica nao enumera contas", () => {
  assert.match(GENERIC_RESET_REPLY, /^Se este número/);
  assert.doesNotMatch(GENERIC_RESET_REPLY, /existe|encontr|conta associada a/);
  assert.equal(isResetIntent("Esqueci a senha"), true);
  assert.equal(isResetIntent("propina"), false);
});

test("flow_token assinado expira e rejeita adulteracao", () => {
  const secret = "s".repeat(64);
  const tok = mintFlowToken({ phone: "244933349106", accountId: "acc", exp: Date.now() + 60000 }, secret);
  assert.equal(verifyFlowToken(tok, secret)?.accountId, "acc");
  assert.equal(verifyFlowToken(tok.slice(0,-2)+"xx", secret), null);
  const old = mintFlowToken({ phone: "244933349106", accountId: "acc", exp: Date.now() - 1 }, secret);
  assert.equal(verifyFlowToken(old, secret), null);
});

test("token do link: hash-only, unico", () => {
  const a = mintResetToken(), b = mintResetToken();
  assert.notEqual(a.token, b.token);
  assert.equal(a.tokenHash, hashResetToken(a.token));
  assert.doesNotMatch(a.tokenHash, new RegExp(a.token.slice(0, 8)));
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

test("SQL candidato: uso unico, expiracao, rate limit, sem anon", () => {
  const sql = readFileSync(new URL("../../../../supabase/ops/candidates/whatsapp_reset_flow_v1.sql", import.meta.url), "utf8");
  assert.match(sql, /consumed_at is null and expires_at > now\(\)/);
  assert.match(sql, /interval '10 minutes'/);
  assert.match(sql, /v_recent > 5/);
  assert.match(sql, /v_attempts >= 10/);
  assert.match(sql, /guardian_contact/);
  assert.match(sql, /delete from auth\.sessions/);
  assert.match(sql, /revoke all on function[\s\S]*from public, anon, authenticated/);
  assert.match(sql, /security definer set search_path = ''/);
});

test("Flow JSON nunca recolhe senha", () => {
  const flow = readFileSync(new URL("../../src/lib/whatsapp/klasse-reset-senha.flow.json", import.meta.url), "utf8");
  assert.doesNotMatch(flow, /TextInput|password/i);
  assert.match(flow, /"data_api_version":\s*"3\.0"/);
});
