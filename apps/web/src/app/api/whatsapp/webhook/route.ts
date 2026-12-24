import { NextResponse } from "next/server";
import {
  GENERIC_RESET_REPLY, NO_STORE_HEADERS, buildFlowMessagePayload, isResetIntent,
  isWhatsappResetReady, mintOpaqueToken, sendWhatsappPayload, verifyMetaSignature,
  whatsappResetConfig,
} from "@/lib/server/whatsapp-reset";
import { normalizeAngolaWhatsappPhone, whatsappCloudConfig } from "@/lib/server/whatsapp-cloud";
import { claimMetaMessage, issueFlowSession, resolvePhone } from "@/lib/server/whatsapp-reset-store";

export async function GET(req: Request) {
  const url = new URL(req.url);
  const c = whatsappResetConfig();
  if (url.searchParams.get("hub.mode") === "subscribe" &&
      c.verifyToken && url.searchParams.get("hub.verify_token") === c.verifyToken) {
    return new Response(url.searchParams.get("hub.challenge") ?? "",
      { status: 200, headers: NO_STORE_HEADERS });
  }
  return new Response("forbidden", { status: 403, headers: NO_STORE_HEADERS });
}

export async function POST(req: Request) {
  const raw = await req.text();
  const c = whatsappResetConfig();
  if (!verifyMetaSignature(raw, req.headers.get("x-hub-signature-256"), c.appSecret)) {
    return NextResponse.json({ ok: false }, { status: 401, headers: NO_STORE_HEADERS });
  }
  if (!isWhatsappResetReady()) {
    return NextResponse.json({ ok: true, skipped: "disabled" }, { headers: NO_STORE_HEADERS });
  }
  let body: any; try { body = JSON.parse(raw); } catch {
    return NextResponse.json({ ok: true }, { headers: NO_STORE_HEADERS });
  }
  // E02: so o nosso Phone Number ID (...9106). Outro numero = ignorar.
  const expectedPhoneId = whatsappCloudConfig().phoneNumberId;
  const changes = body?.entry?.flatMap((e: any) => e?.changes ?? []) ?? [];
  for (const ch of changes) {
    if (String(ch?.value?.metadata?.phone_number_id ?? "") !== expectedPhoneId) continue;
    for (const m of ch?.value?.messages ?? []) {
      const phone = normalizeAngolaWhatsappPhone(m?.from);
      if (!phone || !isResetIntent(m?.text?.body)) continue;
      // E02: replay Meta deduplicado por message ID (atomico na BD).
      let first = false;
      try { first = await claimMetaMessage(String(m?.id ?? "")); } catch { first = false; }
      if (!first) continue;
      let accountId: string | null = null;
      try {
        const r = await resolvePhone(phone);
        if (!r.rate_limited) accountId = r.account_id;
      } catch { accountId = null; }
      if (accountId) {
        const { token, tokenHash } = mintOpaqueToken();
        let issued = false;
        try { issued = await issueFlowSession(accountId, phone, tokenHash); } catch { issued = false; }
        if (issued) {
          await sendWhatsappPayload(
            buildFlowMessagePayload({ to: phone, flowId: c.flowId, flowToken: token }),
          ).catch(() => null);
          continue;
        }
      }
      await sendWhatsappPayload({
        messaging_product: "whatsapp", recipient_type: "individual", to: phone,
        type: "text", text: { body: GENERIC_RESET_REPLY },
      }).catch(() => null);
    }
  }
  return NextResponse.json({ ok: true }, { headers: NO_STORE_HEADERS });
}
