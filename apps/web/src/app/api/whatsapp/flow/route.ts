import {
  GENERIC_RESET_REPLY, NO_STORE_HEADERS, buildResetLink, buildResetLinkMessage,
  hashOpaqueToken, isWhatsappResetReady, mintOpaqueToken, sendWhatsappPayload,
  verifyMetaSignature, whatsappResetConfig,
} from "@/lib/server/whatsapp-reset";
import { decryptFlowRequest, encryptFlowResponse } from "@/lib/server/whatsapp-flow-crypto";
import { issueResetToken } from "@/lib/server/whatsapp-reset-store";
import { buildKlasseEmailHtml, sendMail } from "@/lib/mailer";
import { CENTRAL_DATA_API_VERSION, isWhatsappCentralReady, whatsappCentralConfig } from "@/lib/server/whatsapp-central";
import { handleCentralFlow } from "@/lib/server/whatsapp-central-flow";
import { touchCentralSession, type CentralSession } from "@/lib/server/whatsapp-central-store";
import { handleCobrancaFlow } from "@/lib/server/whatsapp-cobranca-flow";
import { isWhatsappCobrancaReady } from "@/lib/server/whatsapp-cobranca";

const DONE = { screen: "DONE", data: { message: GENERIC_RESET_REPLY } };

// Endpoint data-exchange unico: reset (Data API 3.0, #923), Central e
// cobranca (ambas Data API 4.0). Entre Central e cobranca o despacho e
// pelo kind da sessao opaca (touch unico), nunca so pela versao.
// Ping responde saudavel mesmo com os gates desligados (segredos/RSA
// configurados): gate fechado recusa accoes, nunca a saude do endpoint,
// senao a Meta degrada/bloqueia Flows ja publicados.
export async function POST(req: Request) {
  const raw = await req.text();
  const c = whatsappResetConfig();
  const central = whatsappCentralConfig();
  const appSecret = c.appSecret || central.appSecret;
  if (!verifyMetaSignature(raw, req.headers.get("x-hub-signature-256"), appSecret)) {
    return new Response("signature", { status: 432, headers: NO_STORE_HEADERS });
  }
  const privateKeyPem = c.flowPrivateKeyPem || central.flowPrivateKeyPem;
  let decrypted: ReturnType<typeof decryptFlowRequest>;
  try { decrypted = decryptFlowRequest(JSON.parse(raw), privateKeyPem); }
  catch { return new Response("decrypt", { status: 421, headers: NO_STORE_HEADERS }); }
  const { payload, aesKey, iv } = decrypted;
  const reply = (obj: unknown) => new Response(encryptFlowResponse(obj, aesKey, iv), {
    status: 200, headers: { "Content-Type": "text/plain", ...NO_STORE_HEADERS },
  });

  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return reply(DONE);
  if (payload.action === "ping") return reply({ data: { status: "active" } });

  if (payload.version === CENTRAL_DATA_API_VERSION) {
    if (!isWhatsappCentralReady() && !isWhatsappCobrancaReady()) return reply(DONE);
    const flowToken = String(payload.flow_token ?? "");
    let session: CentralSession = null;
    if (flowToken.length >= 32) {
      try { session = await touchCentralSession(hashOpaqueToken(flowToken)); }
      catch { session = null; }
    }
    if (session?.kind === "cobranca") {
      return reply(await handleCobrancaFlow(payload, session));
    }
    if (session?.kind && session.kind !== "central") return reply(DONE);
    return reply(await handleCentralFlow(payload, session));
  }

  // Só o protocolo e ecrã declarados do Flow de reset podem emitir link.
  if (payload.version !== "3.0") return reply(DONE);
  // --- reset (#923) ---
  if (!isWhatsappResetReady()) {
    return new Response("disabled", { status: 503, headers: NO_STORE_HEADERS });
  }
  if (payload.action === "INIT" || payload.action === "BACK") {
    return reply({ screen: "CONFIRM", data: {} });
  }
  if (payload.action !== "data_exchange" || payload.screen !== "CONFIRM" || payload.data?.confirm !== true) return reply(DONE);

  // flow_token opaco, uso unico na RPC; emissao revalida elegibilidade.
  // Replay da confirmacao = sessao ja usada = DONE generico, sem 2o token.
  try {
    const flowToken = String(payload.flow_token ?? "");
    if (flowToken.length < 32) return reply(DONE);
    const { token, tokenHash } = mintOpaqueToken();
    const issued = await issueResetToken(hashOpaqueToken(flowToken), tokenHash);
    if (!issued.issued || !issued.phone) return reply(DONE);
    const link = buildResetLink(c.appOrigin, token);
    await sendWhatsappPayload({
      messaging_product: "whatsapp", recipient_type: "individual", to: issued.phone,
      type: "text", text: { body: buildResetLinkMessage(link) },
    });
    if (issued.email) {
      await sendMail({
        to: issued.email, subject: "Pedido de redefinição de senha KLASSE",
        html: buildKlasseEmailHtml({
          title: "Pedido de redefinição de senha",
          bodyHtml: "<p>Foi pedido um link de redefinição de senha pelo WhatsApp para a tua conta KLASSE. Se não foste tu, ignora — a senha actual continua válida.</p>",
        }),
      }).catch(() => null);
    }
  } catch { /* resposta generica igual */ }
  return reply(DONE);
}
