import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { POST as dispatchAuthAdminJob } from "@/app/api/jobs/auth-admin/route";
import { z } from "zod";
import { supabaseServer } from "@/lib/supabaseServer";
import { isSuperAdminRole } from "@/lib/auth/requireSuperAdminAccess";
import { callAuthAdminJob } from "@/lib/auth-admin-job";
import { recordAuditServer } from "@/lib/audit";
import { PayloadLimitError, readJsonWithLimit } from "@/lib/http/readJsonWithLimit";

const SUPER_ADMIN_USERS_RESEND_INVITE_MAX_JSON_BYTES = 64 * 1024; // 64KB

const BodySchema = z.object({
  userId: z.string().uuid(),
  // Legacy clients may still submit either mode; both now request recovery only.
  mode: z.enum(["recovery", "credentials", "invite"]).optional(),
});

export async function POST(request: Request) {
  try {
    const bodyRaw = await readJsonWithLimit(request, {
      maxBytes: SUPER_ADMIN_USERS_RESEND_INVITE_MAX_JSON_BYTES,
    });
    const parsed = BodySchema.safeParse(bodyRaw);
    if (!parsed.success) {
      return NextResponse.json(
        { ok: false, error: parsed.error.issues[0]?.message ?? "Payload inválido" },
        { status: 400 }
      );
    }
    const { userId } = parsed.data;

    const s = await supabaseServer();
    const { data: authData } = await s.auth.getUser();
    const currentUser = authData?.user;
    if (!currentUser) {
      return NextResponse.json({ ok: false, error: "Não autenticado" }, { status: 401 });
    }

    const { data: currentProfileRows } = await s
      .from("profiles")
      .select("role")
      .eq("user_id", currentUser.id)
      .order("created_at", { ascending: false })
      .limit(1);
    const currentRole = currentProfileRows?.[0]?.role as string | undefined;
    if (!isSuperAdminRole(currentRole)) {
      return NextResponse.json({ ok: false, error: "Somente Super Admin" }, { status: 403 });
    }

    const { data: profile, error: profileError } = await s
      .from("profiles")
      .select("user_id, email, email_real, email_auth, role, escola_id, current_escola_id, deleted_at")
      .eq("user_id", userId)
      .maybeSingle();
    if (profileError) return NextResponse.json({ ok: false, error: "Não foi possível consultar a identidade." }, { status: 502 });
    if (!profile || profile.deleted_at) {
      return NextResponse.json({ ok: false, error: "Usuário não encontrado" }, { status: 404 });
    }

    const email = String(profile.email_real || profile.email || "").trim().toLowerCase();
    if (!email) {
      return NextResponse.json({ ok: false, error: "Email do usuário não encontrado" }, { status: 404 });
    }

    const escolaId = String(profile.current_escola_id || profile.escola_id || "").trim() || null;
    let papel: string | null = null;

    if (escolaId) {
      const [{ data: escolaRow, error: escolaError }, { data: membershipRow, error: membershipError }] = await Promise.all([
        s.from("escolas").select("id").eq("id", escolaId).maybeSingle(),
        s
          .from("escola_users")
          .select("papel")
          .eq("escola_id", escolaId)
          .eq("user_id", userId)
          .maybeSingle(),
       ]);
      papel = ((membershipRow as { papel?: string | null } | null)?.papel ?? null) as string | null;
      if (escolaError || membershipError || !escolaRow || !membershipRow) {
        return NextResponse.json({ ok: false, error: "Não foi possível confirmar o vínculo institucional." }, { status: 409 });
      }
    }

    const authUserRaw = await callAuthAdminJob(request, "getUserById", { userId }, dispatchAuthAdminJob) as
      | { user?: { id?: string; email?: string | null; banned_until?: string | null } | null }
      | null;
    const actualEmail = authUserRaw?.user?.email?.trim().toLowerCase();
    const expectedEmail = (profile.email_auth || profile.email || "").trim().toLowerCase();
    if (authUserRaw?.user?.id !== userId || !actualEmail || actualEmail !== expectedEmail ||
        actualEmail !== email) {
      return NextResponse.json({ ok: false, error: "O endereço não está sincronizado com a identidade. Corrija o e-mail antes de reenviar." }, { status: 409 });
    }

    if (authUserRaw.user.banned_until && Date.parse(authUserRaw.user.banned_until) > Date.now()) {
      return NextResponse.json({ ok: false, error: "Esta conta está suspensa. Verifique o acesso antes de reenviar." }, { status: 409 });
    }

    // A recovery request targets another person's browser. Never share the actor's
    // session or store a PKCE verifier in the Super Admin's browser.
    const url = (process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL ?? "").trim();
    const anon = (process.env.SUPABASE_ANON_KEY ?? process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "").trim();
    if (!url || !anon) {
      return NextResponse.json({ ok: false, error: "Serviço de recuperação indisponível." }, { status: 503 });
    }
    const recovery = createClient(url, anon, {
      auth: { flowType: "implicit", persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    });
    const redirectTo = `${new URL(request.url).origin}/reset-password`;
    // Supabase Auth remains the only issuer, using its configured institutional SMTP
    // and recovery template. No password write or secondary email is performed.
    const result = await recovery.auth.resetPasswordForEmail(actualEmail, { redirectTo }).catch(() => null);
    const accepted = Boolean(result && !result.error);
    const rateLimited = result?.error?.status === 429;
    const message = accepted ? null : rateLimited
      ? "Foi solicitado um link recentemente. Aguarde antes de tentar novamente."
      : "Não foi possível confirmar o pedido de recuperação. A senha existente não foi alterada.";

    await recordAuditServer({
      escolaId,
      portal: "super_admin",
      acao: "RESET_PASSWORD_SOLICITADO",
      entity: "usuario",
      entityId: userId,
      details: { email, escolaId, papel, request_accepted: accepted, via: "supabase_auth", mode: "recovery" },
    }).catch(() => null);

    return NextResponse.json({
      ok: accepted,
      error: message,
      emailStatus: { attempted: true, ok: accepted, kind: "recovery", error: message, via: "supabase_auth" },
    }, { status: accepted ? 200 : rateLimited ? 429 : 502, headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    if (error instanceof PayloadLimitError) {
      return NextResponse.json(
        { ok: false, error: error.message },
        { status: error.status }
      );
    }
    return NextResponse.json(
      { ok: false, error: "Não foi possível solicitar o link de recuperação." },
      { status: 500 }
    );
  }
}
