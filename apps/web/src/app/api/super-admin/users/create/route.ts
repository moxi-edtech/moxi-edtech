import { requestPasswordRecovery } from "@/lib/auth/recovery-issuer";
// apps/web/src/app/api/super-admin/users/create/route.ts
import { NextResponse } from "next/server";
import { normalizeAngolanPhone } from "@/lib/phone/angola";
import { randomBytes } from "node:crypto";
import type { Database } from "~types/supabase";
import { recordAuditServer } from "@/lib/audit";
import { supabaseServerTyped } from "@/lib/supabaseServer";
import { callAuthAdminJob } from "@/lib/auth-admin-job";
import { allowedPapeisSet } from "@/lib/roles";
import { isSuperAdminCanonicalStaffRole } from "@/lib/auth/institutional-staff";
import { PayloadLimitError, readJsonWithLimit } from "@/lib/http/readJsonWithLimit";
import { deriveSuperAdminSchoolRoleAssignment } from "@/lib/superAdminRoleAssignment";
import { buildCredentialsEmail, buildInviteEmail, sendMail } from "@/lib/mailer";
import { z } from "zod";
// ❌ REMOVIDO: import { generateNumeroLogin } from "@/lib/generateNumeroLogin";

// top-level não deve criar client
const SUPER_ADMIN_USERS_CREATE_MAX_JSON_BYTES = 64 * 1024; // 64KB
const CreateUserBodySchema = z.object({
  nome: z.string().min(1),
  email: z.string().email(),
  telefone: z.string().optional().nullable(),
  papel: z.string().min(1),
  escolaId: z.string().uuid(),
  roleEnum: z.custom<Database["public"]["Enums"]["user_role"]>((value) =>
    typeof value === "string",
  ),
  tempPassword: z.string().optional().nullable(),
});
type CreateAuthUserResult = { user?: { id: string } } | null;
type FindUserByEmailResult = { user?: { id?: string } } | null;
type UpdateUserByIdResult = { user?: { id: string } } | null;
type EscolaUserPapel = Exclude<Database["public"]["Tables"]["escola_users"]["Insert"]["papel"], null | undefined>;

export async function POST(request: Request) {
  const supabase = await supabaseServerTyped<Database>();

  try {
    const rawBody = await readJsonWithLimit(request, {
      maxBytes: SUPER_ADMIN_USERS_CREATE_MAX_JSON_BYTES,
    });
    const parsedBody = CreateUserBodySchema.safeParse(rawBody);
    if (!parsedBody.success) {
      return NextResponse.json(
        { ok: false, error: parsedBody.error.issues[0]?.message ?? "Payload inválido" },
        { status: 400 },
      );
    }
    const {
      nome,
      email,
      telefone: rawPhone,
      papel,
      escolaId,
      roleEnum,
      tempPassword,
    } = parsedBody.data;
    const telefone = normalizeAngolanPhone(rawPhone);
    if (telefone === undefined) return NextResponse.json({ ok: false, error: "Introduza um telefone de Angola com 9 dígitos." }, { status: 400 });


    // Normalize and validate papel against DB constraint
    const normalizePapel = (p: string): EscolaUserPapel => {
      const legacyMap: Record<string, string> = {
        administrador: "admin",
        secretario: "secretaria",
      };
      const mapped = legacyMap[p] || p;
      return mapped as EscolaUserPapel;
    };

    if (isSuperAdminCanonicalStaffRole(normalizePapel(String(papel ?? "").trim().toLowerCase())) || isSuperAdminCanonicalStaffRole(String(roleEnum ?? "").trim().toLowerCase())) {
      return NextResponse.json({ok:false,error:"Crie este cargo pelo fluxo institucional do Super Admin."},{status:409});
    }
    const allowedPapeis = allowedPapeisSet;
    const papelDb = normalizePapel(String(papel || "").trim());
    if (!allowedPapeis.has(papelDb)) {
      return NextResponse.json(
        {
          ok: false,
          error: `Papel inválido: ${papel}. Valores permitidos: ${Array.from(
            allowedPapeis,
          ).join(", ")}`,
        },
        { status: 400 },
      );
    }
    const assignment = deriveSuperAdminSchoolRoleAssignment({
      role: roleEnum,
      papelEscola: papelDb,
    });
    const effectiveRoleEnum = assignment.profileRole ?? roleEnum;

    // 1) Password helpers
    const isStrongPassword = (pwd: string) => {
      return (
        typeof pwd === "string" &&
        pwd.length >= 8 &&
        /[A-Z]/.test(pwd) &&
        /[a-z]/.test(pwd) &&
        /\d/.test(pwd) &&
        /[^A-Za-z0-9]/.test(pwd)
      );
    };

    // 2) Validate provided temp password or generate a strong one
    let password = (tempPassword && tempPassword.trim()) || "";
    if (password) {
      if (!isStrongPassword(password)) {
        return NextResponse.json(
          {
            ok: false,
            error:
              "Senha temporária não atende aos requisitos: mínimo 8 caracteres, com maiúscula, minúscula, número e caractere especial.",
          },
          { status: 400 },
        );
      }
    } else {
      password = `Aa1!${randomBytes(24).toString("hex")}`;
    }

    let createdNewAuthUser = false;
    let forcedPasswordReset = false;
    let authUser = null as null | { user: { id: string } };

    // 3) Create auth user (ou reaproveita se já existir)
    {
      let data: CreateAuthUserResult = null;
      let error: unknown = null;
      try {
        data = (await callAuthAdminJob(request, "createUser", {
          email: email.trim().toLowerCase(),
          password,
          email_confirm: true,
          user_metadata: {
            nome,
            role: effectiveRoleEnum,
            must_change_password: true,
          },
          app_metadata: { role: effectiveRoleEnum, escola_id: escolaId },
        })) as CreateAuthUserResult;
      } catch (err) {
        error = err;
      }

      if (!data?.user) {
        const msg = error instanceof Error ? error.message.toLowerCase() : "";
        const looksLikeExisting =
          /already been registered|already registered|user exists|email exists/.test(
            msg,
          );

        if (looksLikeExisting) {
          try {
            const found = (await callAuthAdminJob(request, "findUserByEmail", {
              email: email.trim().toLowerCase(),
            })) as FindUserByEmailResult;
            const foundUserId = found?.user?.id;
            if (foundUserId) {
              authUser = { user: { id: String(foundUserId) } };
            }
          } catch (_) {
            // ignore
          }
        }

        if (!authUser) {
          return NextResponse.json(
            {
              ok: false,
              error: error instanceof Error ? error.message : "Falha ao criar usuário no Auth",
            },
            { status: 400 },
          );
        }
      } else {
        createdNewAuthUser = true;
        authUser = { user: { id: data.user.id } };
      }
    }

    if (!createdNewAuthUser && tempPassword) {
      await (callAuthAdminJob(request, "updateUserById", {
        userId: authUser!.user.id,
        attributes: { password, email_confirm: true },
      }) as Promise<UpdateUserByIdResult>);
      forcedPasswordReset = true;
    }

    // 4) Create / upsert profile
    const { error: profileError } = await supabase
      .from("profiles")
      .upsert(
        [
          {
            user_id: authUser!.user.id,
            email: email.trim().toLowerCase(),
            nome: nome.trim(),
            telefone: telefone || null,
            role: effectiveRoleEnum,
            escola_id: escolaId,
            current_escola_id: escolaId,
          },
        ],
        { onConflict: "user_id" },
      );
    if (profileError) {
      if (createdNewAuthUser) {
        try {
          await callAuthAdminJob(request, "deleteUser", { userId: authUser!.user.id });
        } catch {
          /* ignore */
        }
      }
      return NextResponse.json(
        { ok: false, error: profileError.message },
        { status: 400 },
      );
    }

    // 5) Link to school in escola_users
    const { error: vinculoError } = await supabase
      .from("escola_users")
      .upsert(
        [
          {
            escola_id: escolaId,
            user_id: authUser!.user.id,
            papel: papelDb,
          },
        ],
        { onConflict: "escola_id,user_id" },
      );
    if (vinculoError) {
      if (createdNewAuthUser) {
        try {
          await supabase
            .from("profiles")
            .delete()
            .eq("user_id", authUser!.user.id);
          await callAuthAdminJob(request, "deleteUser", { userId: authUser!.user.id });
        } catch {
          /* ignore */
        }
      }
      return NextResponse.json(
        { ok: false, error: vinculoError.message },
        { status: 400 },
      );
    }

    // Auditoria: usuário criado pelo Super Admin
    recordAuditServer({
      escolaId,
      portal: "super_admin",
      acao: "USUARIO_CRIADO",
      entity: "usuario",
      entityId: authUser!.user.id,
      details: {
        papel,
        roleEnum,
        email: email.trim().toLowerCase(),
      },
    }).catch(() => null);

    const { data: escola } = await supabase
      .from("escolas")
      .select("nome")
      .eq("id", escolaId)
      .maybeSingle();

    const escolaNome = String((escola as { nome?: string | null } | null)?.nome ?? "sua escola");
    const loginUrl = (process.env.KLASSE_AUTH_URL?.trim() || `${new URL(request.url).origin}/login`).replace(/\/$/, "");

    let emailStatus: {
      attempted: boolean;
      ok: boolean;
      kind?: "credentials" | "invite" | "recovery";
      error?: string | null;
    } = { attempted: false, ok: false };

    // Staff with an e-mail use the same institutional recovery issuer as forgot-password.
    // Preserve the explicit/manual credential option and the existing student workflow.
    const useRecoveryLink = effectiveRoleEnum !== "aluno";
    if ((createdNewAuthUser || forcedPasswordReset) && useRecoveryLink) {
      const sent = await requestPasswordRecovery(email.trim().toLowerCase(), new URL(request.url).origin, {
        url: process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || "",
        key: process.env.SUPABASE_ANON_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || "",
      }).catch(() => null);
      const ok = Boolean(sent && !sent.error);
      emailStatus = { attempted: true, ok, kind: "recovery", error: ok ? null : "Não foi possível enviar o link. Utilize a recuperação de senha para reenviar." };
    } else if (createdNewAuthUser || forcedPasswordReset) {
      const mail = buildCredentialsEmail({
        nome,
        email: email.trim().toLowerCase(),
        senha_temp: password,
        escolaNome,
        loginUrl,
      });
      const sent = await sendMail({
        to: email.trim().toLowerCase(),
        subject: mail.subject,
        html: String(mail.html),
        text: String(mail.text),
      });
      emailStatus = {
        attempted: true,
        ok: sent.ok,
        kind: "credentials",
        error: sent.ok ? null : sent.error,
      };
    } else {
      const invite = buildInviteEmail({
        escolaNome,
        onboardingUrl: loginUrl,
        convidadoEmail: email.trim().toLowerCase(),
        convidadoNome: nome,
        papel: papelDb,
      });
      const sent = await sendMail({
        to: email.trim().toLowerCase(),
        subject: invite.subject,
        html: String(invite.html),
        text: String(invite.text),
      });
      emailStatus = {
        attempted: true,
        ok: sent.ok,
        kind: "invite",
        error: sent.ok ? null : sent.error,
      };
    }

    return NextResponse.json({
      ok: true,
      userId: authUser!.user.id,
      tempPassword: (createdNewAuthUser || forcedPasswordReset) && (!useRecoveryLink || Boolean(tempPassword?.trim())) ? password : null,
      emailStatus,
    });
  } catch (err) {
    if (err instanceof PayloadLimitError) {
      return NextResponse.json(
        { ok: false, error: err.message },
        { status: err.status },
      );
    }
    const message = err instanceof Error ? err.message : String(err);
    return NextResponse.json(
      { ok: false, error: message },
      { status: 500 },
    );
  }
}
