import { NextResponse } from "next/server";
import {
  GENERIC_RESET_REPLY, buildFlowMessagePayload, isResetIntent, isWhatsappResetReady,
  mintFlowToken, resetEligible, sendWhatsappPayload, verifyMetaSignature, whatsappResetConfig,
} from "@/lib/server/whatsapp-reset";
import { normalizeAngolaWhatsappPhone } from "@/lib/server/whatsapp-cloud";
import { resolvePhone } from "@/lib/server/whatsapp-reset-store";

export async function GET(req: Request) {
  const url = new URL(req.url);
  const c = whatsappResetConfig();
  if (url.searchParams.get("hub.mode") === "subscribe" &&
      c.verifyToken && url.searchParams.get("hub.verify_token") === c.verifyToken) {
    return new Response(url.searchParams.get("hub.challenge") ?? "", { status: 200 });
  }
  return new Response("forbidden", { status: 403 });
}

export async function POST(req: Request) {
  const raw = await req.text();
  const c = whatsappResetConfig();
  if (!verifyMetaSignature(raw, req.headers.get("x-hub-signature-256"), c.appSecret)) {
    return NextResponse.json({ ok: false }, { status: 401 });
  }
  if (!isWhatsappResetReady()) return NextResponse.json({ ok: true, skipped: "disabled" });
  let body: any; try { body = JSON.parse(raw); } catch { return NextResponse.json({ ok: true }); }
  const messages = body?.entry?.flatMap((e: any) => e?.changes?.flatMap((ch: any) => ch?.value?.messages ?? []) ?? []) ?? [];
  for (const m of messages) {
    const phone = normalizeAngolaWhatsappPhone(m?.from);
    if (!phone || !isResetIntent(m?.text?.body)) continue;
    // Resposta sempre generica; Flow so sai para conta unica elegivel.
    let accountId: string | null = null;
    try {
      const r = await resolvePhone(phone);
      if (!r.rate_limited) accountId = resetEligible({ accountIds: r.account_ids ?? [], guardianContact: !!r.guardian_contact });
    } catch { accountId = null; }
    if (accountId) {
      const flowToken = mintFlowToken({ phone, accountId, exp: Date.now() + 10 * 60_000 }, c.signingSecret);
      await sendWhatsappPayload(buildFlowMessagePayload({ to: phone, flowId: c.flowId, flowToken })).catch(() => null);
    } else {
      await sendWhatsappPayload({
        messaging_product: "whatsapp", recipient_type: "individual", to: phone,
        type: "text", text: { body: GENERIC_RESET_REPLY },
      }).catch(() => null);
    }
  }
  return NextResponse.json({ ok: true });
}
