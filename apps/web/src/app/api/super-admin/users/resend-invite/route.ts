import { NextResponse } from "next/server";
import { randomInt } from "node:crypto";
import { POST as dispatchAuthAdminJob } from "@/app/api/jobs/auth-admin/route";
import { z } from "zod";
import { supabaseServer } from "@/lib/supabaseServer";
import { isSuperAdminRole } from "@/lib/auth/requireSuperAdminAccess";
import { callAuthAdminJob } from "@/lib/auth-admin-job";
import { buildCredentialsEmail, buildInviteEmail, sendMail } from "@/lib/mailer";
import { recordAuditServer } from "@/lib/audit";
import { PayloadLimitError, readJsonWithLimit } from "@/lib/http/readJsonWithLimit";

const SUPER_ADMIN_USERS_RESEND_INVITE_MAX_JSON_BYTES = 64 * 1024; // 64KB

const BodySchema = z.object({
  userId: z.string().uuid(),
  mode: z.enum(["credentials", "invite"]).optional(),
});

type GenerateLinkResult = {
  properties?: { action_link?: string | null };
  action_link?: string | null;
} | null;

function generateStrongPassword(length = 12): string {
  const upper = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
  const lower = "abcdefghijklmnopqrstuvwxyz";
  const numbers = "0123456789";
  const symbols = "!@#$%^&*()-_=+[]{};:,.?";
  const all = upper + lower + numbers + symbols;
  const pick = (chars: string) => chars[randomInt(chars.length)];

  let password = pick(upper) + pick(lower) + pick(numbers) + pick(symbols);
  while (password.length < length) password += pick(all);

  const chars = password.split("");
  for (let i = chars.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join("");
}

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
    const { userId, mode = "credentials" } = parsed.data;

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
      .select("user_id, nome, email, email_real, email_auth, role, numero_processo_login, escola_id, current_escola_id, deleted_at")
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
    let escolaNome = "sua escola";
    let papel: string | null = null;
    const numeroProcessoLogin = profile.role === "aluno" ? profile.numero_processo_login ?? null : null;

    if (escolaId) {
      const [{ data: escolaRow, error: escolaError }, { data: membershipRow, error: membershipError }] = await Promise.all([
        s.from("escolas").select("nome").eq("id", escolaId).maybeSingle(),
        s
          .from("escola_users")
          .select("papel")
          .eq("escola_id", escolaId)
          .eq("user_id", userId)
          .maybeSingle(),
       ]);
      escolaNome = String((escolaRow as { nome?: string | null } | null)?.nome ?? escolaNome);
      papel = ((membershipRow as { papel?: string | null } | null)?.papel ?? null) as string | null;
      if (escolaError || membershipError || !escolaRow || !membershipRow) {
        return NextResponse.json({ ok: false, error: "Não foi possível confirmar o vínculo institucional." }, { status: 409 });
      }
    }

    const base = new URL(request.url).origin;
    const loginUrl = (process.env.KLASSE_AUTH_URL?.trim() || `${base}/login`).replace(/\/$/, "");
    const redirectTo = `${base}/redirect`;
    let sent = { ok: false as boolean, error: null as string | null };
    let tempPassword: string | null = null;

    const authUserRaw = await callAuthAdminJob(request, "getUserById", { userId }, dispatchAuthAdminJob) as
      | { user?: { id?: string; email?: string | null; user_metadata?: Record<string, unknown> | null } | null }
      | null;
    const actualEmail = authUserRaw?.user?.email?.trim().toLowerCase();
    const expectedEmail = (profile.email_auth || profile.email || "").trim().toLowerCase();
    if (authUserRaw?.user?.id !== userId || !actualEmail || actualEmail !== expectedEmail ||
        (profile.role !== "aluno" && actualEmail !== email)) {
      return NextResponse.json({ ok: false, error: "O endereço não está sincronizado com a identidade. Corrija o e-mail antes de reenviar." }, { status: 409 });
    }

    if (mode === "invite") {
      let actionLink: string | null = null;
      try {
        const linkData = (await callAuthAdminJob(request, "generateLink", {
          type: "invite",
          email,
          options: { redirectTo },
        }, dispatchAuthAdminJob)) as GenerateLinkResult;
        actionLink = linkData?.properties?.action_link || linkData?.action_link || null;
      } catch {
        actionLink = null;
      }

      const invite = buildInviteEmail({
        escolaNome,
        onboardingUrl: actionLink || loginUrl,
        convidadoEmail: email,
        convidadoNome: profile.nome || undefined,
        papel,
      });
      const inviteSent = await sendMail({
        to: email,
        subject: invite.subject,
        html: String(invite.html),
        text: String(invite.text),
      });
      sent = { ok: inviteSent.ok, error: inviteSent.ok ? null : inviteSent.error || null };

      if (!sent.ok) {
        try {
          await callAuthAdminJob(request, "inviteUserByEmail", {
            email,
            options: { redirectTo },
          }, dispatchAuthAdminJob);
          sent = { ok: true, error: null };
        } catch (fallbackError) {
          sent = {
            ok: false,
            error:
              fallbackError instanceof Error
                ? `${sent.error || "Falha no envio"} | fallback supabase: ${fallbackError.message}`
                : `${sent.error || "Falha no envio"} | fallback supabase: ${String(fallbackError)}`,
          };
        }
      }
    } else {
      tempPassword = generateStrongPassword(12);
      const currentMetadata = authUserRaw?.user?.user_metadata ?? {};

      const changed = await callAuthAdminJob(request, "updateUserById", {
        userId,
        attributes: {
          password: tempPassword,
          email_confirm: true,
          user_metadata: {
            ...currentMetadata,
            must_change_password: true,
          },
        },
      }, dispatchAuthAdminJob) as { user?: { id?: string; email?: string | null } | null } | null;
      if (changed?.user?.id !== userId || changed.user.email?.trim().toLowerCase() !== actualEmail) {
        return NextResponse.json({ ok: false, error: "Não foi possível confirmar a redefinição da senha. Nenhum e-mail foi enviado." }, { status: 502 });
      }

      const credentials = buildCredentialsEmail({
        nome: profile.nome || undefined,
        email,
        numero_processo_login: numeroProcessoLogin,
        senha_temp: tempPassword,
        escolaNome,
        loginUrl,
      });

      const credentialsSent = await sendMail({
        to: email,
        subject: credentials.subject,
        html: String(credentials.html),
        text: String(credentials.text),
      });
      sent = { ok: credentialsSent.ok, error: credentialsSent.ok ? null : credentialsSent.error || null };
    }

    recordAuditServer({
      escolaId,
      portal: "super_admin",
      acao: mode === "invite" ? "USUARIO_REENVIAR_CONVITE" : "USUARIO_REENVIAR_CREDENCIAIS",
      entity: "usuario",
      entityId: userId,
      details: {
        email,
        escolaId,
        sent_ok: sent.ok,
        via: "resend",
        papel,
        mode,
      },
    }).catch(() => null);

    return NextResponse.json({
      ok: sent.ok,
      error: sent.ok ? null : mode === "credentials" ? "A senha temporária foi redefinida, mas o envio do e-mail não foi confirmado. Reenvie as credenciais ou utilize a recuperação de senha." : "Não foi possível confirmar o envio do convite.",
      tempPassword: sent.ok ? tempPassword : null,
      emailStatus: {
        attempted: true,
        ok: sent.ok,
        kind: mode,
        error: sent.ok ? null : sent.error,
        via: "resend",
      },
    }, { status: sent.ok ? 200 : 502 });
  } catch (error) {
    if (error instanceof PayloadLimitError) {
      return NextResponse.json(
        { ok: false, error: error.message },
        { status: error.status }
      );
    }
    return NextResponse.json(
      { ok: false, error: error instanceof Error ? error.message : "Erro ao reenviar convite" },
      { status: 500 }
    );
  }
}
