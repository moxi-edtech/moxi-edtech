import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { z } from "zod";
import { supabaseRouteClient } from "@/lib/supabaseServer";
import { readPasswordRotationStatus } from "@moxi/auth-middleware";
import { readJsonWithLimit } from "@/lib/http/readJsonWithLimit";
import { RECOVERY_TOKEN_HASH_PATTERN } from "@/lib/auth/recovery-fragment";

export const dynamic = "force-dynamic";
const password = z.string().min(8).max(72).regex(/[A-Z]/).regex(/[a-z]/).regex(/\d/).regex(/[^A-Za-z0-9]/)
  .refine(value => Buffer.byteLength(value, "utf8") <= 72);
const schema = z.discriminatedUnion("mode", [
  z.object({ mode: z.literal("temporary"), current: z.string().min(1).max(1024), next: password }),
  z.object({ mode: z.literal("recovery"), next: password, tokenHash: z.string().regex(RECOVERY_TOKEN_HASH_PATTERN).optional(), mfaCode: z.string().regex(/^\d{6}$/).optional() }),
]);
const reply = (status: number, data: Record<string, unknown>) => NextResponse.json(data, {
  status, headers: { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer", "X-Robots-Tag": "noindex, nofollow" },
});

export async function POST(request: Request) {
  // Same-origin cookie-authenticated operation; reject browser cross-site requests.
  if (request.headers.get("origin") !== new URL(request.url).origin) return reply(403, { error: "Pedido não autorizado." });
  const parsed = schema.safeParse(await readJsonWithLimit(request, { maxBytes: 4096 }).catch(() => null));
  if (!parsed.success) return reply(400, { error: "Verifique os requisitos da nova senha." });
  const input = parsed.data;
  const tokenHash = input.mode === "recovery" ? input.tokenHash : undefined;
  let recoveryClient: ReturnType<typeof createClient> | undefined;
  try {
    const url = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
    const anon = process.env.SUPABASE_ANON_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    const options = { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } };
    if (tokenHash) {
      if (!url || !anon || !serviceKey) return reply(503, { error: "Serviço temporariamente indisponível." });
      // The fragment never enters a GET request. Only this explicit password submission consumes the recovery token.
      // Use an isolated session: a recovery link must not replace the browser’s existing identity.
      recoveryClient = createClient(url, anon, options);
      const proof = await recoveryClient.auth.verifyOtp({ token_hash: tokenHash, type: "recovery" });
      if (proof.error || !proof.data.session || !proof.data.user) return reply(400, { error: "Link inválido ou expirado. Solicite um novo link." });
    }
    const supabase = recoveryClient ?? await supabaseRouteClient();
    const { data: auth, error: authError } = await supabase.auth.getUser();
    const user = auth.user;
    if (authError || !user?.email) return reply(401, { error: "Sessão inválida. Entre novamente." });
    let state = await readPasswordRotationStatus(supabase);
    if (state.session_stale) {
      if (!state.required && !tokenHash) return reply(200, { ok: true, notRequired: true, sessionStale: true });
      return reply(403, { error: "Solicite um novo link de recuperação." });
    }
    if (state.required && !state.generation) return reply(503, { error: "Não foi possível validar o acesso." });
    if (!url || !anon || !serviceKey) return reply(503, { error: "Serviço temporariamente indisponível." });
    const admin = createClient(url, serviceKey, options);
    const factors = await admin.auth.admin.mfa.listFactors({ userId: user.id });
    if (factors.error) return reply(503, { error: "Não foi possível validar o acesso." });
    const verifiedFactors = factors.data.factors.filter(factor => factor.status === "verified");
    if (verifiedFactors.length && !state.aal2) {
      if (input.mode !== "recovery" || !input.mfaCode) {
        return reply(403, { code: "MFA_REQUIRED", error: tokenHash
          ? "Solicite um novo link e informe o código do autenticador."
          : "Informe o código do autenticador." });
      }
      // Supabase verifies the actual second factor, never an untrusted client claim.
      // Only TOTP is supported by this UI; other factor types fail closed.
      const totp = verifiedFactors.filter(factor => factor.factor_type === "totp");
      let verified = false;
      for (const factor of totp) {
        const challenge = await supabase.auth.mfa.challengeAndVerify({ factorId: factor.id, code: input.mfaCode });
        if (!challenge.error) { verified = true; break; }
        if (challenge.error.code !== "mfa_verification_failed") break;
      }
      if (!verified) return reply(403, { code: "MFA_INVALID", error: tokenHash
        ? "Código inválido ou indisponível. Solicite um novo link."
        : "Código inválido ou indisponível." });
      state = await readPasswordRotationStatus(supabase);
      if (!state.aal2 || state.session_stale) return reply(403, { error: "Não foi possível confirmar o segundo factor." });
    }
    if (!state.required && !tokenHash && !verifiedFactors.length) {
      return reply(200, { ok: true, notRequired: true, sessionStale: state.session_stale });
    }
    if (input.mode === "recovery" && !state.required) {
      const updated = await supabase.auth.updateUser({ password: input.next });
      if (updated.error) return reply(409, { error: "Não foi possível alterar a senha. Solicite um novo link." });
      const revoked = await supabase.auth.signOut({ scope: "global" }).catch(() => null);
      return reply(200, { ok: true, reauthenticate: true, revocationConfirmed: Boolean(revoked && !revoked.error) });
    }
    if (!state.required || !state.generation) return reply(403, { error: "Solicite um novo link de recuperação." });
    const verifier = createClient(url, anon, options);
    if (input.mode === "temporary") {
      if (input.current === input.next) return reply(400, { error: "Escolha uma senha diferente da actual." });
      const proof = await verifier.auth.signInWithPassword({ email: user.email, password: input.current });
      if (proof.error || proof.data.user?.id !== user.id) return reply(403, { error: "Senha actual incorrecta ou acesso indisponível." });
      // Do not carry this proof session forward into the portal.
      await verifier.auth.signOut({ scope: "local" });
    } else {
      // Only an actual, recent OTP/recovery/invite session for this generation.
      if (!state.can_recover) return reply(403, { error: "Solicite um novo link de recuperação." });
      const probe = await verifier.auth.signInWithPassword({ email: user.email, password: input.next });
      if (!probe.error) {
        await verifier.auth.signOut({ scope: "local" });
        return reply(400, { error: "Escolha uma senha diferente da actual." });
      }
      if (probe.error.code !== "invalid_credentials") return reply(503, { error: "Não foi possível validar a nova senha." });
    }

    const updated = await admin.auth.admin.updateUserById(user.id, {
      password: input.next,
      app_metadata: {
        password_rotation_completed_id: state.generation,
        password_rotation_completion_nonce: randomUUID(),
      },
      user_metadata: { must_change_password: false },
    });
    if (updated.error) return reply(409, { error: "Não foi possível alterar a senha. Entre novamente ou solicite a recuperação." });
    // Old JWTs are denied by the DB authority even if Auth logout fails.
    const revoked = await supabase.auth.signOut({ scope: "global" }).catch(() => null);
    return reply(200, { ok: true, reauthenticate: true, ...(tokenHash ? { revocationConfirmed: Boolean(revoked && !revoked.error) } : {}) });
  } catch {
    return reply(503, { error: "Serviço temporariamente indisponível. Tente novamente." });
  } finally {
    // Never leave a failed isolated proof session active; do not log the token or provider response.
    if (recoveryClient) await recoveryClient.auth.signOut({ scope: "local" }).catch(() => null);
  }
}
