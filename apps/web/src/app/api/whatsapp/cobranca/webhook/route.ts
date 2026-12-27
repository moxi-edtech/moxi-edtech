import { NextResponse } from "next/server";
import { NO_STORE_HEADERS } from "@/lib/server/whatsapp-reset";
import {
  cobrancaLog, isCobrancaWebhookReady, parsePaymentWebhookEvent,
  verifyPaymentWebhookSignature, whatsappCobrancaConfig,
} from "@/lib/server/whatsapp-cobranca";
import { confirmCobrancaWebhook } from "@/lib/server/whatsapp-cobranca-store";

// Webhook do banco/gateway (entidade/referencia). Unica via que marca a
// mensalidade como paga: assinatura HMAC + referencia + valor exacto,
// idempotente por referencia/evento na RPC. Sem fornecedor configurado:
// 503 se faltar segredo de assinatura. Desligar novas referências não recusa as anteriores. Contrato: docs/qa/WHATSAPP_COBRANCA_FLOW.md.
export async function POST(req: Request) {
  if (!isCobrancaWebhookReady()) {
    return NextResponse.json({ ok: false, skipped: "disabled" },
      { status: 503, headers: NO_STORE_HEADERS });
  }
  const raw = await req.text();
  const secret = whatsappCobrancaConfig().webhookSecret;
  if (!verifyPaymentWebhookSignature(
    raw, req.headers.get("x-klasse-payment-signature"), secret,
  )) {
    cobrancaLog("webhook", { outcome: "bad_signature" });
    return NextResponse.json({ ok: false }, { status: 401, headers: NO_STORE_HEADERS });
  }
  let body: unknown;
  try { body = JSON.parse(raw); } catch {
    return NextResponse.json({ ok: false }, { status: 400, headers: NO_STORE_HEADERS });
  }
  const event = parsePaymentWebhookEvent(body);
  if (!event) {
    cobrancaLog("webhook", { outcome: "invalid_payload" });
    return NextResponse.json({ ok: false }, { status: 422, headers: NO_STORE_HEADERS });
  }
  try {
    const r = await confirmCobrancaWebhook(event);
    cobrancaLog("webhook", { outcome: r.outcome });
    if (r.outcome === "rejected") {
      // Permanente (referencia desconhecida/valor divergente/expirada):
      // 422 para o fornecedor nao repetir; reconciliacao manual.
      return NextResponse.json({ ok: false, reason: r.reason ?? "rejected" },
        { status: 422, headers: NO_STORE_HEADERS });
    }
    return NextResponse.json(
      { ok: true, already_paid: r.outcome === "already_paid" },
      { headers: NO_STORE_HEADERS },
    );
  } catch {
    // Transitorio: 500 para o fornecedor repetir; replay e idempotente.
    cobrancaLog("webhook", { outcome: "error" });
    return NextResponse.json({ ok: false }, { status: 500, headers: NO_STORE_HEADERS });
  }
}
