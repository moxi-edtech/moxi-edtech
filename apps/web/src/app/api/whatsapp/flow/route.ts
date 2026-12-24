import {
  GENERIC_RESET_REPLY, buildResetLinkMessage, isWhatsappResetReady, mintResetToken,
  resetEligible, sendWhatsappPayload, verifyFlowToken, verifyMetaSignature, whatsappResetConfig,
} from "@/lib/server/whatsapp-reset";
import { decryptFlowRequest, encryptFlowResponse } from "@/lib/server/whatsapp-flow-crypto";
import { issueResetToken, resolvePhone } from "@/lib/server/whatsapp-reset-store";
import { buildKlasseEmailHtml, sendMail } from "@/lib/mailer";

const DONE = { screen: "DONE", data: { message: GENERIC_RESET_REPLY } };

export async function POST(req: Request) {
  const raw = await req.text();
  const c = whatsappResetConfig();
  if (!verifyMetaSignature(raw, req.headers.get("x-hub-signature-256"), c.appSecret)) {
    return new Response("signature", { status: 432 });
  }
  if (!isWhatsappResetReady()) return new Response("disabled", { status: 503 });
  let decrypted: ReturnType<typeof decryptFlowRequest>;
  try { decrypted = decryptFlowRequest(JSON.parse(raw), c.flowPrivateKeyPem); }
  catch { return new Response("decrypt", { status: 421 }); }
  const { payload, aesKey, iv } = decrypted;
  const reply = (obj: unknown) => new Response(encryptFlowResponse(obj, aesKey, iv), {
    status: 200, headers: { "Content-Type": "text/plain" },
  });

  if (payload.action === "ping") return reply({ data: { status: "active" } });
  if (payload.action === "INIT" || payload.action === "BACK") {
    return reply({ screen: "CONFIRM", data: {} });
  }
  if (payload.action !== "data_exchange") return reply(DONE);

  // Confirmacao: revalidar binding + unicidade actual antes de emitir.
  const binding = verifyFlowToken(String(payload.flow_token ?? ""), c.signingSecret);
  if (!binding) return reply(DONE);
  try {
    const r = await resolvePhone(binding.phone);
    const accountId = r.rate_limited ? null
      : resetEligible({ accountIds: r.account_ids ?? [], guardianContact: !!r.guardian_contact });
    if (!accountId || accountId !== binding.accountId) return reply(DONE);
    const { token, tokenHash } = mintResetToken();
    const issued = await issueResetToken(accountId, binding.phone, tokenHash);
    if (!issued.issued) return reply(DONE);
    const link = `${c.appOrigin}/redefinir-senha?token=${encodeURIComponent(token)}`;
    await sendWhatsappPayload({
      messaging_product: "whatsapp", recipient_type: "individual", to: binding.phone,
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
