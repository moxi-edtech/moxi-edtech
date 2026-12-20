import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { z } from "zod";
import { supabaseRouteClient } from "@/lib/supabaseServer";
import { readPasswordRotationStatus } from "@moxi/auth-middleware";
import { readJsonWithLimit } from "@/lib/http/readJsonWithLimit";
import { RECOVERY_TOKEN_HASH_PATTERN, classifyRecoveryProofError } from "@/lib/auth/recovery-fragment";

export const dynamic = "force-dynamic";
const password = z.string().min(8).max(72).regex(/[A-Z]/).regex(/[a-z]/).regex(/\d/).regex(/[^A-Za-z0-9]/)
  .refine(value => Buffer.byteLength(value, "utf8") <= 72);
const schema = z.discriminatedUnion("mode", [
  z.object({ mode: z.literal("temporary"), current: z.string().min(1).max(1024), next: password }),
  z.object({ mode: z.literal("voluntary"), current: z.string().min(1).max(1024), next: password, expectedUserId: z.string().uuid() }).strict(),
  z.object({ mode: z.literal("recovery"), next: password, tokenHash: z.string().regex(RECOVERY_TOKEN_HASH_PATTERN).optional() }),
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
  const recoveryRequestId = tokenHash ? randomUUID() : undefined;
  let proofConsumed = false;
  let passwordUpdated = false;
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
      if (proof.error || !proof.data.session || !proof.data.user) {
        const reason = classifyRecoveryProofError(proof.error);
        console.warn("RECOVERY_PROOF_REJECTED", { requestId: recoveryRequestId, reason });
        if (reason === "rate_limited") return reply(429, { error: "Aguarde antes de tentar novamente." });
        if (reason === "verification_failed") return reply(503, { error: "Não foi possível verificar o link. Tente novamente." });
        return reply(400, { code: "RECOVERY_LINK_UNUSABLE", error: "Utilize o link mais recente ou solicite outro." });
      }
      proofConsumed = true;
      console.info("RECOVERY_PROOF_CONSUMED", { requestId: recoveryRequestId });
    }
    const supabase = recoveryClient ?? await supabaseRouteClient();
    const { data: auth, error: authError } = await supabase.auth.getUser();
    const user = auth.user;
    if (authError || !user?.email) return reply(401, { error: "Sessão inválida. Entre novamente." });
    const state = await readPasswordRotationStatus(supabase);
    if (input.mode === "voluntary" && (input.expectedUserId !== user.id || state.session_stale || state.required)) {
      return reply(409, { error: "A sessão mudou ou necessita de regularização. Entre novamente." });
    }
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
    // Do not downgrade accounts that already have a verified factor.
    // Enrollment and interactive MFA recovery are outside this release.
    if (verifiedFactors.length && !state.aal2) {
      return reply(403, { code: "MFA_REQUIRED", error: "Não foi possível confirmar o acesso. Contacte o suporte." });
    }
    if (input.mode === "voluntary") {
      if (input.current === input.next) return reply(400, { error: "Escolha uma senha diferente da actual." });
      // Prove possession in an isolated session; never replace the browser account.
      const verifier = createClient(url, anon, options);
      try {
        const proof = await verifier.auth.signInWithPassword({ email: user.email, password: input.current });
        if (proof.error || !proof.data.session || proof.data.user?.id !== user.id) {
          return reply(proof.error?.status === 429 ? 429 : 403, { error: "Senha actual incorrecta ou acesso temporariamente indisponível." });
        }
        const latest = await readPasswordRotationStatus(supabase);
        if (latest.required || latest.session_stale || latest.generation !== state.generation) {
          return reply(409, { error: "A sessão mudou. Entre novamente." });
        }
        // Preserve AAL2 for MFA accounts; otherwise the fresh proof also satisfies reauthentication.
        // GoTrue owns the password write and its session/token invalidation, never a direct hash write.
        const writer = verifiedFactors.length ? supabase : verifier;
        const attributes = { password: input.next, current_password: input.current };
        const updated = await writer.auth.updateUser(attributes);
        if (updated.error) return reply(409, { error: "Não foi possível alterar a senha. Verifique os requisitos ou autentique-se novamente." });
        const revoked = await writer.auth.signOut({ scope: "global" }).catch(() => null);
        return reply(200, { ok: true, changed: true, reauthenticate: true, revocationConfirmed: Boolean(revoked && !revoked.error) });
      } finally {
        await verifier.auth.signOut({ scope: "local" }).catch(() => null);
      }
    }
    if (!state.required && !tokenHash && !verifiedFactors.length) {
      return reply(200, { ok: true, notRequired: true, sessionStale: state.session_stale });
    }
    if (input.mode === "recovery" && !state.required) {
      const updated = await supabase.auth.updateUser({ password: input.next });
      if (updated.error) return reply(409, { error: "Não foi possível alterar a senha. Solicite um novo link." });
      passwordUpdated = true;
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
    passwordUpdated = true;
    // Old JWTs are denied by the DB authority even if Auth logout fails.
    const revoked = await supabase.auth.signOut({ scope: "global" }).catch(() => null);
    return reply(200, { ok: true, reauthenticate: true, ...(tokenHash ? { revocationConfirmed: Boolean(revoked && !revoked.error) } : {}) });
  } catch {
    return reply(503, { error: "Serviço temporariamente indisponível. Tente novamente." });
  } finally {
    if (proofConsumed) console.info("RECOVERY_PROOF_OUTCOME", { requestId: recoveryRequestId, passwordUpdated });
    // Never leave a failed isolated proof session active; do not log the token or provider response.
    if (recoveryClient) await recoveryClient.auth.signOut({ scope: "local" }).catch(() => null);
  }
}
