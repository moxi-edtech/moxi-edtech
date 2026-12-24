// WhatsApp Flows data-exchange: envelope encriptado Meta.
// RSA-OAEP SHA-256 desembrulha chave AES-128; AES-GCM, tag 16B no fim;
// resposta mesma chave, IV invertido byte a byte (XOR 0xff), base64 text/plain.
import { constants, createCipheriv, createDecipheriv, privateDecrypt } from "node:crypto";

export type FlowEnvelope = { encrypted_flow_data: string; encrypted_aes_key: string; initial_vector: string };

export function decryptFlowRequest(env: FlowEnvelope, privateKeyPem: string): { payload: any; aesKey: Buffer; iv: Buffer } {
  const aesKey = privateDecrypt(
    { key: privateKeyPem, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: "sha256" },
    Buffer.from(env.encrypted_aes_key, "base64"),
  );
  const iv = Buffer.from(env.initial_vector, "base64");
  const data = Buffer.from(env.encrypted_flow_data, "base64");
  const tag = data.subarray(data.length - 16);
  const ciphertext = data.subarray(0, data.length - 16);
  const decipher = createDecipheriv(`aes-${aesKey.length * 8}-gcm`, aesKey, iv);
  decipher.setAuthTag(tag);
  const plain = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  return { payload: JSON.parse(plain.toString("utf8")), aesKey, iv };
}

export function encryptFlowResponse(response: unknown, aesKey: Buffer, iv: Buffer): string {
  const flipped = Buffer.from(iv.map((b) => b ^ 0xff));
  const cipher = createCipheriv(`aes-${aesKey.length * 8}-gcm`, aesKey, flipped);
  const ciphertext = Buffer.concat([cipher.update(JSON.stringify(response), "utf8"), cipher.final()]);
  return Buffer.concat([ciphertext, cipher.getAuthTag()]).toString("base64");
}
