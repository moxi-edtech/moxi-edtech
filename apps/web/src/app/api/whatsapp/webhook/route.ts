import { NextResponse } from "next/server";
import {
  GENERIC_RESET_REPLY, NO_STORE_HEADERS, buildFlowMessagePayload, isResetIntent,
  isWhatsappResetReady, mintOpaqueToken, sendWhatsappPayload, verifyMetaSignature,
  whatsappResetConfig,
} from "@/lib/server/whatsapp-reset";
import { normalizeAngolaWhatsappPhone, whatsappCloudConfig } from "@/lib/server/whatsapp-cloud";
import { claimMetaMessage, issueFlowSession, resolvePhone } from "@/lib/server/whatsapp-reset-store";
import {
  CENTRAL_ENTRY_HINT, buildCentralFlowMessagePayload, centralLog,
  isCentralEntryIntent, isWhatsappCentralReady, sendCentralWhatsappPayload,
  whatsappCentralConfig,
} from "@/lib/server/whatsapp-central";
import { claimCentralHint, issueCentralSession } from "@/lib/server/whatsapp-central-store";
import {
  buildCobrancaFlowMessagePayload, cobrancaLog, isCobrancaEntryIntent,
  isWhatsappCobrancaReady, sendCobrancaWhatsappPayload, whatsappCobrancaConfig,
} from "@/lib/server/whatsapp-cobranca";
import { issueCobrancaSession } from "@/lib/server/whatsapp-cobranca-store";
import { academicWhatsappInstalled, revokeAcademicWhatsappPhone, updateAcademicWhatsappStatus } from "@/lib/server/academic-whatsapp-store";
import { isAcademicWhatsappStopIntent } from "@/lib/notificacoes/academic-whatsapp-dispatch";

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

// Webhook unico do numero institucional: reset (#923, "senha") + cobranca
// ("mensalidade"/"pagamento") + Central (palavra de entrada + nfm_reply).
// Assinatura e Phone Number ID sempre;
// dedupe atomico por message ID antes de qualquer efeito.
export async function POST(req: Request) {
  const raw = await req.text();
  const c = whatsappResetConfig();
  const appSecret = c.appSecret || whatsappCentralConfig().appSecret;
  if (!verifyMetaSignature(raw, req.headers.get("x-hub-signature-256"), appSecret)) {
    return NextResponse.json({ ok: false }, { status: 401, headers: NO_STORE_HEADERS });
  }
  const resetReady = isWhatsappResetReady();
  const centralReady = isWhatsappCentralReady();
  const cobrancaReady = isWhatsappCobrancaReady();
  const academicInstalled = academicWhatsappInstalled();
  if (!resetReady && !centralReady && !cobrancaReady && !academicInstalled) {
    return NextResponse.json({ ok: true, skipped: "disabled" }, { headers: NO_STORE_HEADERS });
  }
  let body: any; try { body = JSON.parse(raw); } catch {
    return NextResponse.json({ ok: true }, { headers: NO_STORE_HEADERS });
  }
  // So o nosso Phone Number ID (...9106). Outro numero = ignorar.
  const expectedPhoneId = whatsappCloudConfig().phoneNumberId;
  const changes = body?.entry?.flatMap((e: any) => e?.changes ?? []) ?? [];
  for (const ch of changes) {
    if (!expectedPhoneId || String(ch?.value?.metadata?.phone_number_id ?? "") !== expectedPhoneId) continue;
    if (academicInstalled) {
      for (const status of ch?.value?.statuses ?? []) {
        try { await updateAcademicWhatsappStatus(String(status?.id??""),String(status?.status??"")); }
        catch { return NextResponse.json({ok:false},{status:503,headers:NO_STORE_HEADERS}); }
      }
    }
    for (const m of ch?.value?.messages ?? []) {
      const phone = normalizeAngolaWhatsappPhone(m?.from);
      if (!phone) continue;
      const text = m?.text?.body;
      if(academicInstalled && isAcademicWhatsappStopIntent(text)) {
        // Revoke is idempotent; provider retries on failure, no outgoing message.
        try { await revokeAcademicWhatsappPhone(phone); }
        catch { return NextResponse.json({ok:false},{status:503,headers:NO_STORE_HEADERS}); }
        continue;
      }
      const isNfmReply = m?.type === "interactive" && !!m?.interactive?.nfm_reply;
      const wantsReset = resetReady && isResetIntent(text);
      const wantsCobranca = cobrancaReady && !wantsReset && isCobrancaEntryIntent(text);
      const wantsCentral = centralReady && !wantsCobranca && isCentralEntryIntent(text);
      const wantsHint = centralReady && !wantsReset && !wantsCentral && !wantsCobranca && !isNfmReply &&
        typeof text === "string" && text.trim().length > 0;
      if (!wantsReset && !wantsCentral && !wantsCobranca && !isNfmReply && !wantsHint) continue;
      // Replay Meta deduplicado por message ID (atomico na BD).
      let first = false;
      try { first = await claimMetaMessage(String(m?.id ?? "")); } catch { first = false; }
      if (!first) continue;

      if (isNfmReply) {
        // Flow concluido: registar e nao responder (anti-loop). O resultado
        // ja foi entregue no ecra DONE.
        centralLog("nfm_reply", { outcome: "recorded" });
        continue;
      }

      if (wantsCobranca) {
        // Sessao opaca kind=cobranca ligada ao telefone; identidade e
        // mensalidade sao resolvidas na BD dentro do Flow.
        const { token, tokenHash } = mintOpaqueToken();
        let issued = false;
        try { issued = await issueCobrancaSession(phone, tokenHash); } catch { issued = false; }
        if (issued) {
          await sendCobrancaWhatsappPayload(buildCobrancaFlowMessagePayload({
            to: phone, flowId: whatsappCobrancaConfig().flowId, flowToken: token,
          })).catch(() => null);
          cobrancaLog("entry", { outcome: "flow_sent" });
        } else {
          cobrancaLog("entry", { outcome: "rate_limited_or_unavailable" });
        }
        continue;
      }

      if (wantsCentral) {
        const { token, tokenHash } = mintOpaqueToken();
        let issued = false;
        try { issued = await issueCentralSession(phone, tokenHash); } catch { issued = false; }
        if (issued) {
          await sendCentralWhatsappPayload(buildCentralFlowMessagePayload({
            to: phone, flowId: whatsappCentralConfig().flowId, flowToken: token,
          })).catch(() => null);
          centralLog("entry", { outcome: "flow_sent" });
        } else {
          centralLog("entry", { outcome: "rate_limited_or_unavailable" });
        }
        continue;
      }

      if (wantsHint) {
        // Texto livre: uma orientacao por hora/telefone, sem fingir conversa.
        let allowed = false;
        try { allowed = await claimCentralHint(phone); } catch { allowed = false; }
        if (allowed) {
          await sendCentralWhatsappPayload({
            messaging_product: "whatsapp", recipient_type: "individual", to: phone,
            type: "text", text: { body: CENTRAL_ENTRY_HINT },
          }).catch(() => null);
        }
        continue;
      }

      // Reset (#923) inalterado.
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
