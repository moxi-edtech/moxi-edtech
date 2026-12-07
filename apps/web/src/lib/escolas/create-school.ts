import "server-only";
import { randomInt } from "node:crypto";

import type { DBWithRPC } from "@/types/supabase-augment";
import type { supabaseRouteClient } from "@/lib/supabaseServer";
import type { Database } from "~types/supabase";
import { z } from "zod";
import { buildCredentialsEmail, buildInviteEmail, buildOnboardingEmail, sendMail } from "@/lib/mailer";
import { parsePlanTier } from "@/config/plans";
import { callAuthAdminJob } from "@/lib/auth-admin-job";
import { mapPapelToGlobalRole } from "@/lib/permissions";
import { papelEscolaSchema, type PapelEscola } from "@/lib/roles";

export type CreateEscolaPayload = {
  ok?: boolean;
  escolaId?: string;
  escola_id?: string;
  escolaNome?: string;
  escola_nome?: string;
  mensagemAdmin?: string;
  [key: string]: unknown;
};

export const CreateEscolaBodySchema = z.object({
  nome: z.string().trim().min(1, "Nome da escola é obrigatório"),
  nif: z.string().trim().optional().nullable(),
  onboarding_id: z.string().uuid().optional().nullable(),
  operation_id: z.string().uuid().optional(),
  endereco: z.string().trim().optional().nullable(),
  plano: z.enum(["essencial", "profissional", "premium"]).optional().nullable(),
  admin: z
    .object({
      email: z.string().email("Email do administrador inválido").optional().nullable(),
      telefone: z.string().trim().optional().nullable(),
      nome: z.string().trim().optional().nullable(),
      papel: papelEscolaSchema.optional().nullable(),
    })
    .optional()
    .nullable(),
});

export type CreateEscolaBody = z.infer<typeof CreateEscolaBodySchema>;

type RouteSupabase = Awaited<ReturnType<typeof supabaseRouteClient<DBWithRPC>>>;

export type CreateSchoolCoreResult = {
  payload: CreateEscolaPayload;
  escolaId: string | null;
  escolaNome: string;
  adminEmail: string | null;
  adminTelefone: string | null;
  adminNome: string | null;
  adminPapel: PapelEscola;
  operationId?: string;
};

export type StaffAccessEmailStatus = {
  attempted: boolean;
  ok: boolean;
  mode: "credentials" | "invite" | "none";
  error?: string | null;
};

export type StaffProvisionResult = {
  ok: boolean;
  email: string;
  nome: string | null;
  papel: PapelEscola;
  userId: string | null;
  createdNew: boolean;
  emailStatus: StaffAccessEmailStatus;
  error?: string | null;
};

export async function createSchoolCore(
  supabase: RouteSupabase,
  body: CreateEscolaBody
): Promise<CreateSchoolCoreResult> {
  const nif = body.nif ? body.nif.replace(/\D/g, "") : null;
  const adminEmail = body.admin?.email ? body.admin.email.trim().toLowerCase() : null;
  const adminTelefone = body.admin?.telefone ? body.admin.telefone.replace(/\D/g, "") : null;
  const adminNome = body.admin?.nome ? body.admin.nome.trim() : null;
  const adminPapel = (body.admin?.papel ?? "admin") as PapelEscola;

  if (!body.operation_id) throw new CreateSchoolError("Identificador da operação obrigatório.", 400);
  const payload = await beginSchoolProvisioning(supabase, body, body.operation_id, null);
  const escolaId = payload.escolaId ?? null;
  const escolaNome = payload.escolaNome || body.nome;
  return {
    payload,
    escolaId,
    escolaNome,
    adminEmail,
    adminTelefone,
    adminNome,
    adminPapel,
    operationId: body.operation_id,
  };
}


export async function beginSchoolProvisioning(supabase: RouteSupabase, body: CreateEscolaBody, operationId: string, requestId: string | null) {
  const { data, error } = await (supabase as any).rpc("school_provisioning_begin", {
    p_operation_id: operationId, p_request_id: requestId, p_nome: body.nome,
    p_nif: body.nif?.replace(/\D/g, "") || null, p_endereco: body.endereco || null,
    p_plano: body.plano || null, p_email: body.admin?.email?.trim().toLowerCase() || null,
    p_admin_nome: body.admin?.nome || null, p_telefone: body.admin?.telefone || null,
    p_papel: body.admin?.papel || "admin",
  });
  if (error) throw new CreateSchoolError(error.message, error.code === "42501" ? 403 : ["23505", "23514", "22023"].includes(error.code) ? 409 : 500);
  if (data?.ok !== true || !data.escolaId) throw new CreateSchoolError("Criação não confirmada.", 500);
  return data as CreateEscolaPayload;
}

async function resumeSchoolAdmin(req: Request, supabase: RouteSupabase, core: CreateSchoolCoreResult) {
  const operationId = core.operationId;
  if (!operationId || !core.adminEmail || !core.escolaId) throw new Error("Operação incompleta.");
  const step = async (finalize: boolean) => {
    const { data, error } = await (supabase as any).rpc("school_provisioning_admin_step", {
      p_operation_id: operationId, p_finalize: finalize,
    });
    if (error || !data || data.escolaId !== core.escolaId) throw new Error(error?.message || "Operação não confirmada.");
    return data as { complete: boolean; userId: string | null };
  };
  const before = await step(false);
  if (before.complete) return { userId: before.userId, createdNew: false, password: null, alreadyCompleted: true };
  let password: string | null = null;
  if (!before.userId) {
    password = generateStrongPassword(16);
    // Trusted metadata binds the new, initially unprivileged identity to
    // the durable operation. No password is stored in PostgreSQL or logs.
    try {
      await callAuthAdminJob(req, "createUser", {
        email: core.adminEmail, password, email_confirm: true,
        user_metadata: { nome: core.adminNome || undefined, must_change_password: true },
        app_metadata: { role: "encarregado", school_provisioning_school_id: core.escolaId, school_provisioning_id: operationId },
      });
    } catch (error) {
      // An ambiguous response or a competing worker may have created the
      // account. Recover only the identity verified by the reserved operation.
      const recovered = await step(false);
      if (!recovered.userId) throw error;
      password = null;
      if (recovered.complete) return { userId: recovered.userId, createdNew: false, password: null, alreadyCompleted: true };
    }
  }
  const after = await step(true);
  if (!after.complete || !after.userId) throw new Error("Vínculo do administrador não confirmado.");
  return { userId: after.userId, createdNew: Boolean(password), password, alreadyCompleted: false };
}

export async function finalizeSchoolAdminAndEmails(
  request: Request,
  supabase: RouteSupabase,
  body: CreateEscolaBody,
  core: CreateSchoolCoreResult
) {
  const origin = new URL(request.url).origin;
  const actionLink = `${origin}`;
  const loginUrl = (process.env.KLASSE_AUTH_URL?.trim() || `${origin}/login`).replace(/\/$/, "");
  const plan = typeof core.payload.plano === 'string' ? core.payload.plano : body.plano;
  const escolaPlano = plan ? parsePlanTier(plan) : null;

  let adminPassword: string | null = null;
  let adminUserCreated = false;
  let adminError: string | null = null;
  let alreadyCompleted = false;

  if (core.adminEmail && core.escolaId) {
    try {
      const provision = core.operationId ? await resumeSchoolAdmin(request, supabase, core) : await ensureStaffUser(request, supabase, {
        email: core.adminEmail,
        nome: core.adminNome,
        telefone: core.adminTelefone,
        escolaId: core.escolaId,
        papel: core.adminPapel,
      });
      adminPassword = provision.password;
      adminUserCreated = provision.createdNew;
      alreadyCompleted = 'alreadyCompleted' in provision && provision.alreadyCompleted === true;
    } catch (e: unknown) {
      adminError = e instanceof Error ? e.message : "Falha ao provisionar admin";
    }
  }

  let onboardingEmailStatus: { attempted: boolean; ok: boolean; error?: string | null } = { attempted: false, ok: false };
  if (core.adminEmail && !adminError && !alreadyCompleted) {
    const { subject, html, text } = buildOnboardingEmail({
      escolaNome: core.escolaNome || "sua escola",
      onboardingUrl: actionLink,
      adminEmail: core.adminEmail,
      adminNome: core.adminNome || undefined,
      plano: escolaPlano || undefined,
    });
    const sent = await sendMail({ to: core.adminEmail, subject, html: String(html), text: String(text) });
    onboardingEmailStatus = { attempted: true, ok: sent.ok, error: sent.ok ? null : sent.error };
  }

  const accessEmailStatus = core.adminEmail && !adminError && !alreadyCompleted
    ? await sendStaffAccessEmail({
        request,
        email: core.adminEmail,
        nome: core.adminNome,
        papel: core.adminPapel,
        escolaNome: core.escolaNome || body.nome,
        createdNew: adminUserCreated,
        password: adminPassword,
      })
    : { attempted: false, ok: false, mode: "none" as const };

  const credentialsEmailStatus =
    accessEmailStatus.mode === "credentials"
      ? { attempted: accessEmailStatus.attempted, ok: accessEmailStatus.ok, error: accessEmailStatus.error ?? null }
      : { attempted: false, ok: false, error: null };

  const inviteEmailStatus =
    accessEmailStatus.mode === "invite"
      ? { attempted: accessEmailStatus.attempted, ok: accessEmailStatus.ok, error: accessEmailStatus.error ?? null }
      : { attempted: false, ok: false, error: null };

  return {
    adminEmail: core.adminEmail,
    adminPassword,
    adminUserCreated,
    adminError,
    adminProvisioned: Boolean(core.adminEmail && core.escolaId && !adminError),
    credentialsRecoveryRequired: Boolean(core.operationId && !adminError && !adminPassword),
    actionLink,
    emailStatus: {
      onboarding: onboardingEmailStatus,
      credentials: credentialsEmailStatus,
      invite: inviteEmailStatus,
    },
  };
}

export class CreateSchoolError extends Error {
  constructor(message: string, public readonly status: number) {
    super(message);
  }
}

export async function provisionStaffContact(
  request: Request,
  supabase: RouteSupabase,
  params: { email: string; nome?: string | null; telefone?: string | null; escolaId: string; papel: PapelEscola; escolaNome?: string | null }
): Promise<StaffProvisionResult> {
  const email = params.email.trim().toLowerCase();
  const nome = params.nome?.trim() || null;

  try {
    const provision = await ensureStaffUser(request, supabase, {
      email,
      nome,
      telefone: params.telefone ?? null,
      escolaId: params.escolaId,
      papel: params.papel,
    });

    const emailStatus = await sendStaffAccessEmail({
      request,
      email,
      nome,
      papel: params.papel,
      escolaNome: params.escolaNome ?? null,
      createdNew: provision.createdNew,
      password: provision.password,
    });

    return {
      ok: true,
      email,
      nome,
      papel: params.papel,
      userId: provision.userId,
      createdNew: provision.createdNew,
      emailStatus,
    };
  } catch (error) {
    return {
      ok: false,
      email,
      nome,
      papel: params.papel,
      userId: null,
      createdNew: false,
      emailStatus: { attempted: false, ok: false, mode: "none", error: null },
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

export async function ensureStaffUser(
  req: Request,
  supabase: RouteSupabase,
  params: { email: string; nome?: string | null; telefone?: string | null; escolaId: string; papel: PapelEscola }
) {
  const email = params.email.toLowerCase();
  const telefone = params.telefone ? params.telefone.replace(/\D/g, "") : null;
  const role = mapPapelToGlobalRole(params.papel);

  const existing = await callAuthAdminJob(req, "findUserByEmail", { email });
  const existingUser = existing as { user?: { id?: string; app_metadata?: { role?: string; escola_id?: string }; banned_until?: string | null } } | null;
  let userId: string | null = existingUser?.user?.id || null;
  let password: string | null = null;
  let createdNew = false;

  // Never reassign an existing identity as an implicit provisioning side effect.
  if (userId) {
    const { data: profile, error: profileError } = await supabase.from("profiles")
      .select("role, escola_id, deleted_at").eq("user_id", userId).maybeSingle();
    const { data: membership, error: membershipError } = await supabase.from("escola_users")
      .select("papel").eq("user_id", userId).eq("escola_id", params.escolaId).maybeSingle();
    const metadata = existingUser?.user?.app_metadata;
    const bannedUntil = existingUser?.user?.banned_until;
    if (profileError || membershipError || !profile || profile.deleted_at ||
        profile.escola_id !== params.escolaId || profile.role !== role ||
        membership?.papel !== params.papel || metadata?.escola_id !== params.escolaId ||
        metadata?.role !== role || (bannedUntil && Date.parse(bannedUntil) > Date.now())) {
      throw new CreateSchoolError("Este email pertence a uma conta existente. Verifique os vínculos na gestão de utilizadores.", 409);
    }
    if (["admin", "admin_escola", "staff_admin", "admin_financeiro"].includes(params.papel)) {
      const { data: administrator, error } = await supabase.from("escola_administradores")
        .select("user_id").eq("escola_id", params.escolaId).eq("user_id", userId).maybeSingle();
      if (error || !administrator) throw new CreateSchoolError("O vínculo do administrador precisa de regularização.", 409);
    }
    return { userId, createdNew: false, password: null };
  }

  if (!userId) {
    password = generateStrongPassword(16);
    const created = await callAuthAdminJob(req, "createUser", {
      email,
      password,
      email_confirm: true,
      user_metadata: { role, must_change_password: true, nome: params.nome ?? undefined },
      app_metadata: { role, escola_id: params.escolaId },
    });
    const createdUser = created as { user?: { id?: string } } | null;
    userId = createdUser?.user?.id ?? null;
    createdNew = true;
  }

  if (!userId) throw new Error("Não foi possível obter user_id para o admin");
  const ensuredUserId: string = userId;

  const { data: profile, error: profileError } = await supabase.from("profiles").upsert(
    {
      user_id: ensuredUserId,
      email,
      nome: params.nome ?? email,
      telefone,
      role: role as Database["public"]["Enums"]["user_role"],
      escola_id: params.escolaId,
      current_escola_id: params.escolaId,
    },
    { onConflict: "user_id" }
  ).select("user_id").maybeSingle();
  if (profileError || !profile) throw new Error("Não foi possível confirmar o perfil do administrador.");

  const { data: membership, error: membershipError } = await supabase.from("escola_users").upsert(
    {
      escola_id: params.escolaId,
      user_id: ensuredUserId,
      papel: params.papel,
    },
    { onConflict: "escola_id,user_id" }
  ).select("user_id").maybeSingle();
  if (membershipError || !membership) throw new Error("Não foi possível confirmar o vínculo à escola.");

  if (params.papel === "admin" || params.papel === "admin_escola" || params.papel === "staff_admin" || params.papel === "admin_financeiro") {
    const { data: administrator, error: administratorError } = await supabase.from("escola_administradores").upsert(
      {
        escola_id: params.escolaId,
        user_id: ensuredUserId,
        cargo: "administrador_principal",
      },
      { onConflict: "escola_id,user_id" }
    ).select("user_id").maybeSingle();
    if (administratorError || !administrator) throw new Error("Não foi possível confirmar o administrador principal.");
  }

  return { userId: ensuredUserId, createdNew, password };
}

async function sendStaffAccessEmail(args: {
  request: Request;
  email: string;
  nome?: string | null;
  papel: PapelEscola;
  escolaNome?: string | null;
  createdNew: boolean;
  password?: string | null;
}): Promise<StaffAccessEmailStatus> {
  const origin = new URL(args.request.url).origin;
  const loginUrl = (process.env.KLASSE_AUTH_URL?.trim() || `${origin}/login`).replace(/\/$/, "");

  if (args.createdNew && args.password) {
    const mail = buildCredentialsEmail({
      nome: args.nome ?? undefined,
      email: args.email,
      senha_temp: args.password,
      escolaNome: args.escolaNome ?? undefined,
      loginUrl,
    });
    const sent = await sendMail({
      to: args.email,
      subject: mail.subject,
      html: String(mail.html),
      text: String(mail.text),
    });
    return { attempted: true, ok: sent.ok, mode: "credentials", error: sent.ok ? null : sent.error };
  }

  const invite = buildInviteEmail({
    escolaNome: args.escolaNome ?? "sua escola",
    onboardingUrl: loginUrl,
    convidadoEmail: args.email,
    convidadoNome: args.nome ?? undefined,
    papel: args.papel,
  });
  const sent = await sendMail({
    to: args.email,
    subject: invite.subject,
    html: String(invite.html),
    text: String(invite.text),
  });
  return { attempted: true, ok: sent.ok, mode: "invite", error: sent.ok ? null : sent.error };
}

function generateStrongPassword(len = 12) {
  const groups = ["ABCDEFGHIJKLMNOPQRSTUVWXYZ", "abcdefghijklmnopqrstuvwxyz", "0123456789", "!@#$%^&*()-_=+[]{};:,.?"];
  const chars = groups.join("");
  const pwd = groups.map(group => group[randomInt(group.length)]);
  while (pwd.length < len) pwd.push(chars[randomInt(chars.length)]);
  for (let i = pwd.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [pwd[i], pwd[j]] = [pwd[j], pwd[i]];
  }
  return pwd.join("");
}

function safeParseJSON(input: string) {
  try {
    return JSON.parse(input);
  } catch {
    return { ok: false, error: "Resposta inválida do servidor" };
  }
}
