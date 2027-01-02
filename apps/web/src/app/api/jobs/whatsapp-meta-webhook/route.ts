import { NextResponse } from "next/server";
import { supabaseServerRole } from "@/lib/supabaseServerRole";
import {
  openSchoolMetaAppSecret, parseSchoolMetaWebhook, schoolMetaKey,
  verifySchoolMetaWebhookSignature,
} from "@/lib/server/school-whatsapp-meta";

export const dynamic = "force-dynamic";

// Webhook WhatsApp Business das escolas. Cada escola tem a sua conta/número
// e o seu segredo de aplicação; a assinatura é verificada com o segredo da
// escola identificada pelo número, e a base de dados volta a validar
// conta+número antes de aplicar estados (dedup + monotónicos).

export async function GET(req: Request) {
  const url = new URL(req.url);
  const mode = url.searchParams.get("hub.mode");
  const token = url.searchParams.get("hub.verify_token");
  const challenge = url.searchParams.get("hub.challenge");
  const expected = process.env.SCHOOL_WHATSAPP_META_WEBHOOK_VERIFY_TOKEN;
  if (mode === "subscribe" && expected && token === expected && challenge) {
    return new NextResponse(challenge, { status: 200 });
  }
  return NextResponse.json({ ok: false }, { status: 403 });
}

export async function POST(req: Request) {
  const rawBody = await req.text();
  if (rawBody.length > 1_000_000) {
    return NextResponse.json({ ok: false }, { status: 413 });
  }
  let payload: unknown;
  try { payload = JSON.parse(rawBody); } catch {
    return NextResponse.json({ ok: false }, { status: 400 });
  }
  const parsed = parseSchoolMetaWebhook(payload);
  if (!parsed) return NextResponse.json({ ok: false }, { status: 400 });

  const key = schoolMetaKey(process.env.SCHOOL_WHATSAPP_META_KEY_V1);
  if (!key) return NextResponse.json({ ok: false }, { status: 503 });

  const db = supabaseServerRole<any>();
  const { data: context, error } = await db.rpc(
    "school_whatsapp_meta_webhook_context_v1", { p_phone: parsed.phoneId });
  if (error) return NextResponse.json({ ok: false }, { status: 503 });
  if (!context || context.accountId !== parsed.accountId || !context.sealedAppSecret) {
    return NextResponse.json({ ok: false }, { status: 404 });
  }
  let appSecret: string;
  try {
    appSecret = openSchoolMetaAppSecret(key, {
      school: context.schoolId, accountId: context.accountId, phoneId: context.phoneId,
    }, context.sealedAppSecret);
  } catch {
    return NextResponse.json({ ok: false }, { status: 503 });
  }
  if (!verifySchoolMetaWebhookSignature(
        rawBody, req.headers.get("x-hub-signature-256"), appSecret)) {
    return NextResponse.json({ ok: false }, { status: 401 });
  }
  const { data, error: applyError } = await db.rpc(
    "school_whatsapp_meta_webhook_apply_v1", {
      p_school: context.schoolId, p_account: parsed.accountId,
      p_phone: parsed.phoneId, p_events: parsed.events,
    });
  if (applyError) return NextResponse.json({ ok: false }, { status: 503 });
  return NextResponse.json({ ok: true, ...data });
}
