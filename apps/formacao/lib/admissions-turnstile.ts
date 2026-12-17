export const ADMISSIONS_ACTION = "formacao_inscricao";

type TurnstileOutcome = { ok: true } | { ok: false; status: 400 | 403 | 503 };

export async function verifyAdmissionsTurnstile(
  token: unknown,
  env: { production: boolean; secret?: string },
  request: typeof fetch = fetch,
): Promise<TurnstileOutcome> {
  const secret = env.secret?.trim();
  if (!secret || (env.production && /^1x0+AA$/.test(secret))) {
    return { ok: false, status: 503 };
  }
  if (typeof token !== "string" || !token.trim() || token.length > 2048) {
    return { ok: false, status: 400 };
  }
  const form = new URLSearchParams({ secret, response: token });
  try {
    const response = await request("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
      method: "POST", body: form, cache: "no-store", signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) return { ok: false, status: 503 };
    const result: { success?: boolean; hostname?: string; action?: string } = await response.json();
    if (result.success !== true) return { ok: false, status: 403 };
    if (env.production && (result.hostname !== "formacao.klasse.ao" || result.action !== ADMISSIONS_ACTION)) {
      return { ok: false, status: 403 };
    }
    return { ok: true };
  } catch {
    return { ok: false, status: 503 };
  }
}
