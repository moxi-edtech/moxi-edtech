import { NextResponse } from "next/server";
import {
  KLASSE_APP_ORIGIN, NO_STORE_HEADERS, hashOpaqueToken, isWhatsappResetReady,
  trustedClientIp,
} from "@/lib/server/whatsapp-reset";
import { claimResetToken, completeReset, setAccountPassword } from "@/lib/server/whatsapp-reset-store";
import { buildKlasseEmailHtml, sendMail } from "@/lib/mailer";

const GENERIC = { ok: false, error: "Link inválido ou expirado. Pede um novo pelo WhatsApp ou usa a recuperação por e-mail." };
const json = (body: unknown, status = 200) =>
  NextResponse.json(body, { status, headers: NO_STORE_HEADERS });

export async function POST(req: Request) {
  if (!isWhatsappResetReady()) return json(GENERIC, 503);
  // E03: origem HTTPS exacta do KLASSE (browser envia Origin em POST).
  if (req.headers.get("origin") !== KLASSE_APP_ORIGIN) return json(GENERIC, 403);
  let body: any; try { body = await req.json(); } catch { return json(GENERIC, 400); }
  const token = String(body?.token ?? "");
  const password = String(body?.password ?? "");
  if (token.length < 32 || password.length < 8 || password.length > 128) {
    return json({ ok: false, error: "A nova senha precisa de pelo menos 8 caracteres." }, 400);
  }
  const ip = trustedClientIp(req.headers);
  const tokenHash = hashOpaqueToken(token);
  let claimed: { account_id: string | null; email: string | null };
  try {
    claimed = await claimResetToken(tokenHash, ip);
  } catch { return json(GENERIC, 400); }
  if (!claimed.account_id) return json(GENERIC, 400);

  // E04 maquina de estados: claimed -> completed | failed.
  // Falha na troca: token queimado, senha antiga intacta, pede novo link.
  // Sucesso: updateUserById apaga sessoes+refresh na mesma transaccao.
  try {
    await setAccountPassword(claimed.account_id, password);
  } catch {
    await completeReset(tokenHash, false, "auth_admin_rejected").catch(() => null);
    return json(GENERIC, 400);
  }
  await completeReset(tokenHash, true, "password_changed").catch(() => null);
  if (claimed.email) {
    await sendMail({
      to: claimed.email, subject: "Senha KLASSE alterada",
      html: buildKlasseEmailHtml({
        title: "Senha alterada",
        bodyHtml: "<p>A senha da tua conta KLASSE foi alterada pelo WhatsApp. As sessões anteriores foram encerradas e terão de entrar outra vez. Se não foste tu, fala já com a secretaria da tua escola.</p>",
      }),
    }).catch(() => null);
  }
  return json({ ok: true });
}
