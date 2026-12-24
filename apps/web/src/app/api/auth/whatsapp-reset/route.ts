import { NextResponse } from "next/server";
import { hashResetToken, isWhatsappResetReady } from "@/lib/server/whatsapp-reset";
import { consumeResetToken, finishReset, setAccountPassword } from "@/lib/server/whatsapp-reset-store";
import { buildKlasseEmailHtml, sendMail } from "@/lib/mailer";

const GENERIC = { ok: false, error: "Link inválido ou expirado. Pede um novo pelo WhatsApp ou usa a recuperação por e-mail." };

export async function POST(req: Request) {
  if (!isWhatsappResetReady()) return NextResponse.json(GENERIC, { status: 503 });
  let body: any; try { body = await req.json(); } catch { return NextResponse.json(GENERIC, { status: 400 }); }
  const token = String(body?.token ?? "");
  const password = String(body?.password ?? "");
  if (token.length < 32 || password.length < 8 || password.length > 128) {
    return NextResponse.json({ ok: false, error: "A nova senha precisa de pelo menos 8 caracteres." }, { status: 400 });
  }
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "unknown";
  try {
    // Consumo atomico primeiro: token queimado mesmo se a troca falhar.
    const consumed = await consumeResetToken(hashResetToken(token), ip);
    if (!consumed.account_id) return NextResponse.json(GENERIC, { status: 400 });
    await setAccountPassword(consumed.account_id, password);
    await finishReset(consumed.account_id); // revoga sessoes + audit
    if (consumed.email) {
      await sendMail({
        to: consumed.email, subject: "Senha KLASSE alterada",
        html: buildKlasseEmailHtml({
          title: "Senha alterada",
          bodyHtml: "<p>A senha da tua conta KLASSE foi alterada pelo WhatsApp e as sessões anteriores foram encerradas. Se não foste tu, fala já com a secretaria da tua escola.</p>",
        }),
      }).catch(() => null);
    }
    return NextResponse.json({ ok: true });
  } catch {
    return NextResponse.json(GENERIC, { status: 400 });
  }
}
