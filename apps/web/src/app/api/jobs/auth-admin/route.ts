import { createHash, randomUUID } from "node:crypto";
import { executeSchoolStaffAdminAction } from "@/lib/auth/school-staff-admin.server";
import { provisionStudentAccess } from "@/lib/student-integrity/provision-access";
import { assertStudentAccessOperator } from "@/lib/student-integrity/operator-access";
import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import type { Database, TablesInsert } from "~types/supabase";
import { markTemporaryPassword } from "@/lib/auth/temporary-password";
import { generateFriendlyPassword } from "@/lib/auth/passwords";
import { isAuthorizedQaIdentifierRequest, qaProcessIdentifier, resolveQaProcessEmail, QA_RESOLVER_HEADER } from "@/lib/auth/qaIdentifierGuard";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const fetchCache = "force-no-store";

type AdminAction =
  | "createUser"
  | "inviteUserByEmail"
  | "updateUserById"
  | "updateTeacherEmail"
  | "schoolStaffLifecycle"
  | "completeSchoolStaffProvision"
  | "upsertProfile"
  | "upsertEscolaUser"
  | "upsertEscolaAdministrador"
  | "deleteUser"
  | "getUserById"
  | "listUsers"
  | "generateLink"
  | "findUserByEmail"
  | "recordUserAccess"
  | "resolveIdentifierToEmail"
  | "activateStudentAccess"
  | "resetStudentPassword"
  | "seedSuperAdmin"
  | "seedTest";

type AdminRequest = {
  action: AdminAction;
  payload: Record<string, any>;
};

type ProfileAuthLookup = {
  user_id?: string | null;
  email_auth?: string | null;
  email?: string | null;
};

function resolveJobToken(req: Request) {
  return req.headers.get("x-job-token") || req.headers.get("authorization")?.replace("Bearer ", "");
}

const normalizeToken = (raw?: string | null) =>
  (raw || "").replace(/\\n/g, "").replace(/[\r\n]/g, "").trim();

function getAdminClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return null;
  return createClient<Database>(url, key);
}

function normalizeBi(value: string) {
  return value.toUpperCase().replace(/[^0-9A-Z]/g, "");
}

function buildLoginIdentifierCandidates(value: string) {
  const upper = value.trim().toUpperCase();
  const compact = upper.replace(/[^A-Z0-9]/g, "");
  const candidates = [upper, compact];
  const compactParts = compact.match(/^([A-Z]+)(\d+)$/);
  if (compactParts) {
    candidates.push(`${compactParts[1]}-${compactParts[2]}`);
  }
  return Array.from(new Set(candidates.filter(Boolean)));
}


export async function POST(req: Request) {
  // A separate, strictly read-only QA operation must terminate here. The
  // generic production token and action switch never see the QA credential.
  if (req.headers.has(QA_RESOLVER_HEADER)) {
    const noStore = { headers: { "Cache-Control": "private, no-store" } };
    if (!isAuthorizedQaIdentifierRequest(req, {
      appOrigin: process.env.NEXT_PUBLIC_KLASSE_K12_URL,
      publicSupabaseUrl: process.env.NEXT_PUBLIC_SUPABASE_URL,
      serverSupabaseUrl: process.env.SUPABASE_URL,
      serviceRoleKey: process.env.SUPABASE_SERVICE_ROLE_KEY,
      token: process.env.KLASSE_QA_AUTH_RESOLVER_TOKEN,
    })) return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401, ...noStore });
    const identifier = qaProcessIdentifier(await req.json().catch(() => null));
    if (!identifier) return NextResponse.json({ ok: false, error: "Forbidden" }, { status: 403, ...noStore });
    const qaAdmin = getAdminClient();
    if (!qaAdmin) return NextResponse.json({ ok: false, error: "Unavailable" }, { status: 503, ...noStore });
    const email = await resolveQaProcessEmail(identifier, {
      async profilesByProcess(numbers) {
        const { data, error } = await qaAdmin.from("profiles")
          .select("user_id").in("numero_processo_login", numbers).limit(2);
        return error ? null : data;
      },
      async authEmailByUserId(userId) {
        const { data, error } = await qaAdmin.auth.admin.getUserById(userId);
        return error ? null : data.user?.email ?? null;
      },
    });
    return NextResponse.json({ ok: true, data: { email } }, noStore);
  }

  const token = normalizeToken(resolveJobToken(req));
  const expected = normalizeToken(process.env.AUTH_ADMIN_JOB_TOKEN || process.env.CRON_SECRET);
  if (!expected || token !== expected) {
    return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  }

  const admin = getAdminClient();
  if (!admin) {
    return NextResponse.json({ ok: false, error: "Supabase admin config missing" }, { status: 500 });
  }

  const body = (await req.json().catch(() => null)) as AdminRequest | null;
  if (!body || !body.action) {
    return NextResponse.json({ ok: false, error: "Invalid payload" }, { status: 400 });
  }

  const { action, payload } = body;

  try {
    switch (action) {
      case "findUserByEmail": {
        const { email } = payload as any;
        if (!email) return NextResponse.json({ ok: false, error: "Missing email" }, { status: 400 });
        const normalized = String(email).toLowerCase();
        const { data, error } = await admin.auth.admin.listUsers({ page: 1, perPage: 1000 });
        if (error) return NextResponse.json({ ok: false, error: error.message }, { status: 400 });
        const user = (data?.users || []).find((u) => (u.email || "").toLowerCase() === normalized) || null;
        return NextResponse.json({ ok: true, data: { user } });
      }
      case "recordUserAccess": {
        const { userId, tenantId, tenantType, role, route, ip, userAgent, geo } = payload as any;
        if (!userId) return NextResponse.json({ ok: false, error: "Missing userId" }, { status: 400 });

        const safeGeo = geo && typeof geo === "object" ? geo : {};
        const details = {
          ip: ip ? String(ip) : null,
          user_agent: userAgent ? String(userAgent) : null,
          tenant_type: tenantType ? String(tenantType) : null,
          role: role ? String(role) : null,
          location: {
            city: safeGeo.city ? String(safeGeo.city) : null,
            region: safeGeo.region ? String(safeGeo.region) : null,
            country: safeGeo.country ? String(safeGeo.country) : null,
            latitude: safeGeo.latitude ? String(safeGeo.latitude) : null,
            longitude: safeGeo.longitude ? String(safeGeo.longitude) : null,
            timezone: safeGeo.timezone ? String(safeGeo.timezone) : null,
          },
        };

        const { error } = await admin.from("audit_logs").insert({
          user_id: userId,
          actor_id: userId,
          escola_id: tenantId || null,
          portal: tenantType || "auth",
          action: "login",
          acao: "LOGIN",
          entity: "auth_session",
          tabela: "auth_session",
          entity_id: userId,
          registro_id: userId,
          ip: ip ? String(ip) : null,
          user_agent: userAgent ? String(userAgent) : null,
          details,
          meta: { route: route || "/login", geo: details.location },
        });
        if (error) return NextResponse.json({ ok: false, error: error.message }, { status: 400 });

        return NextResponse.json({ ok: true, data: { recorded: true } });
      }
      case "resolveIdentifierToEmail": {
        const { identifier } = payload as any;
        if (!identifier) return NextResponse.json({ ok: false, error: "Missing identifier" }, { status: 400 });
        const raw = String(identifier).trim();
        if (!raw) return NextResponse.json({ ok: true, data: { email: null } });

        if (raw.includes("@")) {
          return NextResponse.json({ ok: true, data: { email: raw.toLowerCase() } });
        }

        let email: string | null = null;
        const resolveProfileEmail = async (row?: ProfileAuthLookup | null) => {
          if (!row) return null;
          if (row.user_id) {
            const { data: userData } = await admin.auth.admin.getUserById(row.user_id);
            const authEmail = userData?.user?.email;
            if (authEmail) return authEmail;
          }
          return row.email_auth || row.email || null;
        };

        const numeroLoginLike = /^(?:[A-Z][A-Z0-9]{2,7}\d{5}|[A-Z]{2,8}-\d{3,}|[A-Z]{2,8}-\d{4}-\d{6})$/i;
        if (numeroLoginLike.test(raw)) {
          const numeroCandidates = buildLoginIdentifierCandidates(raw);
          const { data: byNumero, error } = await admin
            .from("profiles")
            .select("user_id,email_auth,email")
            .in("numero_processo_login", numeroCandidates)
            .limit(1);
          if (!error) email = await resolveProfileEmail(byNumero?.[0]);
        }

        const onlyDigits = /^\d{5,}$/;
        if (!email && onlyDigits.test(raw)) {
          const { data: byNumero, error: e1 } = await admin
            .from("profiles")
            .select("user_id,email_auth,email")
            .eq("numero_processo_login", raw)
            .limit(1);
          if (!e1) email = await resolveProfileEmail(byNumero?.[0]);
        }

        if (!email && onlyDigits.test(raw)) {
          const { data: byPhone, error: e2 } = await admin
            .from("profiles")
            .select("user_id,email_auth,email")
            .eq("telefone", raw)
            .order("created_at", { ascending: false })
            .limit(1);
          if (!e2) email = await resolveProfileEmail(byPhone?.[0]);
        }

        // BI fallback (ex.: 001234567LA049), mantendo email como fonte final de auth.
        const normalizedBi = normalizeBi(raw);
        const looksLikeBi =
          normalizedBi.length >= 6 && /[A-Z]/.test(normalizedBi) && /\d/.test(normalizedBi);
        if (!email && looksLikeBi) {
          const biCandidates = Array.from(new Set([normalizedBi, raw.toUpperCase(), raw]));
          const { data: byBi, error: e3 } = await admin
            .from("profiles")
            .select("user_id,email_auth,email")
            .in("bi_numero", biCandidates)
            .order("created_at", { ascending: false })
            .limit(1);
          if (!e3) {
            email = await resolveProfileEmail(byBi?.[0]);
          }
        }

        return NextResponse.json({ ok: true, data: { email: email ? String(email).toLowerCase() : null } });
      }
      case "createUser": {
        const result = await executeSchoolStaffAdminAction(admin, "createUser", payload);
        return NextResponse.json(result.body, { status: result.status });
      }
      case "inviteUserByEmail": {
        const { email, options } = payload as any;
        const { data, error } = await admin.auth.admin.inviteUserByEmail(email, options);
        if (error) return NextResponse.json({ ok: false, error: error.message }, { status: 400 });
        return NextResponse.json({ ok: true, data });
      }
      case "updateUserById": {
        const { userId, attributes } = payload as any;
        const { data, error } = await admin.auth.admin.updateUserById(userId, markTemporaryPassword(attributes));
        if (error) return NextResponse.json({ ok: false, error: error.message }, { status: 400 });
        return NextResponse.json({ ok: true, data });
      }
      case "updateTeacherEmail": {
        // Only the authenticated, school-authorized teacher-edit endpoint may request
        // this action. Recheck actor and target with service role before touching Auth.
        const { actorId, escolaId, userId, email, expectedEmail } = payload as Record<string, unknown>;
        const isUuid = (v: unknown) => typeof v === "string" && /^[a-f0-9-]{36}$/i.test(v);
        const newEmail = typeof email === "string" ? email.trim().toLowerCase() : "";
        if (!isUuid(actorId) || !isUuid(escolaId) || !isUuid(userId) || actorId === userId ||
            !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(newEmail) || newEmail.length > 254 ||
            typeof expectedEmail !== "string") {
          return NextResponse.json({ ok: false, error: "Invalid teacher email payload" }, { status: 400 });
        }
        const { data: actorLinks, error: actorError } = await admin.from("escola_users")
          .select("papel,role").eq("escola_id", escolaId as string).eq("user_id", actorId as string).eq("tenant_type", "k12").limit(1);
        const dp = actorLinks?.some(row => row.papel === "diretor_pedagogico")
        const dpAuthority = dp && process.env.KLASSE_INSTITUTIONAL_PORTAL === "true"
          ? await (admin as any).rpc("klasse_pedagogical_teacher_profile_actor_v1", {p_school:escolaId,p_actor:actorId}) : null
        if (actorError || (!actorLinks?.some((row) =>
          ["admin", "admin_escola", "admin_secretaria", "admin_secretario", "admin_financeiro", "diretor", "staff_admin", "secretaria", "secretaria_financeiro"].includes(row.papel || row.role || "")) &&
          (dpAuthority?.error || dpAuthority?.data !== true))) {
          return NextResponse.json({ ok: false, error: "Forbidden" }, { status: 403 });
        }
        const { data: teacherLinks, error: teacherError } = await admin.from("teachers")
          .select("escola_id").eq("profile_id", userId as string);
        const { data: legacyLinks, error: legacyError } = await admin.from("professores")
          .select("escola_id").eq("profile_id", userId as string);
        const { data: schoolLinks, error: schoolError } = await admin.from("escola_users")
          .select("escola_id").eq("user_id", userId as string);
        if (teacherError || legacyError || schoolError) {
          return NextResponse.json({ ok: false, error: "Cannot check teacher memberships" }, { status: 500 });
        }
        const schoolIds = new Set([...(teacherLinks || []), ...(legacyLinks || []), ...(schoolLinks || [])].map((r) => r.escola_id));
        if (!teacherLinks?.some((row) => row.escola_id === escolaId) ||
            schoolIds.size !== 1 || !schoolIds.has(escolaId as string)) {
          return NextResponse.json({ ok: false, error: "EMAIL_SHARED_IDENTITY" }, { status: 409 });
        }
        const { data: authResult, error: authErr } = await admin.auth.admin.getUserById(userId as string);
        if (authErr || !authResult?.user?.email) {
          return NextResponse.json({ ok: false, error: "Teacher auth identity not found" }, { status: 404 });
        }
        const identity = authResult.user;
        if (!["professor", "encarregado"].includes(String(identity.app_metadata?.role ?? "professor")) ||
            !["", "guest"].includes(String(identity.app_metadata?.global_role ?? "guest")) ||
            !identity.email_confirmed_at || (identity.banned_until && Date.parse(identity.banned_until) > Date.now())) {
          return NextResponse.json({ ok: false, error: "EMAIL_SHARED_IDENTITY" }, { status: 409 });
        }
        const eligibility = await (admin as any).rpc("klasse_teacher_credentials_target_v1", { p_school: escolaId, p_user: userId });
        if (eligibility.error) return NextResponse.json({ ok: false, error: "EMAIL_IDENTITY_AUTHORITY_UNAVAILABLE" }, { status: 503 });
        if (eligibility.data !== true) return NextResponse.json({ ok: false, error: "EMAIL_SHARED_IDENTITY" }, { status: 409 });
        const oldEmail = authResult.user.email.toLowerCase();
        if (oldEmail !== expectedEmail.trim().toLowerCase()) {
          return NextResponse.json({ ok: false, error: "EMAIL_STALE" }, { status: 409 });
        }
        if (newEmail === oldEmail) return NextResponse.json({ ok: true, data: { email: newEmail } });
        const { data: profileBefore, error: profileBeforeError } = await admin.from("profiles")
          .select("user_id,email,email_auth,email_real")
          .eq("user_id", userId as string).maybeSingle();
        if (profileBeforeError || !profileBefore || profileBefore.email?.toLowerCase() !== oldEmail || (profileBefore.email_auth ?? profileBefore.email)?.toLowerCase() !== oldEmail) {
          return NextResponse.json({ ok: false, error: "EMAIL_STALE" }, { status: 409 });
        }
        for (const field of ["email", "email_auth", "email_real"] as const) {
          const { data: duplicate, error: duplicateErr } = await admin.from("profiles")
            .select("user_id").eq(field, newEmail).neq("user_id", userId as string).limit(1);
          if (duplicateErr) return NextResponse.json({ ok: false, error: "Cannot check email uniqueness" }, { status: 500 });
          if (duplicate?.length) return NextResponse.json({ ok: false, error: "EMAIL_IN_USE" }, { status: 409 });
        }
        // Auth row update and the profile mirror are one DB transaction.
        // The deferred constraint validates the actual pre-write email under
        // the Auth row lock, including when GoTrue writes metadata separately.
        const ready = await (admin as any).rpc("klasse_teacher_email_receipt_v1", { p_user: userId, p_generation: null });
        if (ready.error || ready.data !== true) return NextResponse.json({ ok: false, error: "EMAIL_IDENTITY_AUTHORITY_UNAVAILABLE" }, { status: 503 });
        const generation = randomUUID();
        const digest = (value: string) => createHash("sha256").update(value, "utf8").digest("hex");
        const { error: changeErr } = await admin.auth.admin.updateUserById(userId as string, {
          email: newEmail, email_confirm: true,
          app_metadata: {
            teacher_email_generation: generation,
            teacher_email_actor: actorId,
            teacher_email_school: escolaId,
            teacher_email_expected_hash: digest(oldEmail),
            teacher_email_desired_hash: digest(newEmail),
          },
        });
        const receipt = await (admin as any).rpc("klasse_teacher_email_receipt_v1", { p_user: userId, p_generation: generation });
        if (!receipt.error && receipt.data === true) {
          return NextResponse.json({ ok: true, data: { email: newEmail } });
        }
        if (changeErr) {
          const actual = await admin.auth.admin.getUserById(userId as string);
          if (!actual.error && actual.data.user?.email?.toLowerCase() !== oldEmail) {
            return NextResponse.json({ ok: false, error: "EMAIL_STALE" }, { status: 409 });
          }
          if (!actual.error && !receipt.error) return NextResponse.json({ ok: false, error: "EMAIL_UPDATE_REJECTED" }, { status: 409 });
        }
        // Unknown outcome is never repaired by a second, blind Auth write.
        return NextResponse.json({ ok: false, error: "EMAIL_UPDATE_UNCONFIRMED" }, { status: 503 });
      }
      case "schoolStaffLifecycle": {
        const result = await executeSchoolStaffAdminAction(admin, "schoolStaffLifecycle", payload);
        return NextResponse.json(result.body, { status: result.status });
      }
      case "completeSchoolStaffProvision": {
        const result = await executeSchoolStaffAdminAction(admin, "completeSchoolStaffProvision", payload);
        return NextResponse.json(result.body, { status: result.status });
      }
      case "upsertProfile": {
        const { profile, onConflict } = payload as {
          profile?: TablesInsert<"profiles">;
          onConflict?: string;
        };
        if (!profile || !profile.user_id || !profile.email) {
          return NextResponse.json(
            { ok: false, error: "Missing required profile fields" },
            { status: 400 }
          );
        }

        const { data, error } = await admin
          .from("profiles")
          .upsert(profile, { onConflict: onConflict || "user_id" })
          .select("user_id,email,escola_id,role")
          .maybeSingle();

        if (error) return NextResponse.json({ ok: false, error: error.message }, { status: 400 });
        return NextResponse.json({ ok: true, data });
      }
      case "upsertEscolaUser": {
        const { escolaUser } = payload as {
          escolaUser?: TablesInsert<"escola_users">;
        };
        if (!escolaUser || !escolaUser.escola_id || !escolaUser.user_id || !escolaUser.papel) {
          return NextResponse.json(
            { ok: false, error: "Missing required escola_users fields" },
            { status: 400 }
          );
        }

        const { data, error } = await admin
          .from("escola_users")
          .upsert(escolaUser, { onConflict: "escola_id,user_id" })
          .select("escola_id,user_id,papel")
          .maybeSingle();

        if (error) {
          return NextResponse.json(
            { ok: false, error: `AUTH_ADMIN_UPSERT_ESCOLA_USER: ${error.message}` },
            { status: 400 }
          );
        }
        return NextResponse.json({ ok: true, data });
      }
      case "upsertEscolaAdministrador": {
        const { escolaAdministrador } = payload as {
          escolaAdministrador?: TablesInsert<"escola_administradores">;
        };
        if (
          !escolaAdministrador ||
          !escolaAdministrador.escola_id ||
          !escolaAdministrador.user_id ||
          !escolaAdministrador.cargo
        ) {
          return NextResponse.json(
            { ok: false, error: "Missing required escola_administradores fields" },
            { status: 400 }
          );
        }

        const { data, error } = await admin
          .from("escola_administradores")
          .upsert(escolaAdministrador, { onConflict: "escola_id,user_id" })
          .select("escola_id,user_id,cargo")
          .maybeSingle();

        if (error) {
          return NextResponse.json(
            { ok: false, error: `AUTH_ADMIN_UPSERT_ESCOLA_ADMIN: ${error.message}` },
            { status: 400 }
          );
        }
        return NextResponse.json({ ok: true, data });
      }
      case "deleteUser": {
        const { userId } = payload as any;
        const { data, error } = await admin.auth.admin.deleteUser(userId);
        if (error) return NextResponse.json({ ok: false, error: error.message }, { status: 400 });
        return NextResponse.json({ ok: true, data });
      }
      case "getUserById": {
        const { userId } = payload as any;
        const { data, error } = await admin.auth.admin.getUserById(userId);
        if (error) return NextResponse.json({ ok: false, error: error.message }, { status: 400 });
        return NextResponse.json({ ok: true, data });
      }
      case "listUsers": {
        const { page, perPage } = payload as any;
        const { data, error } = await admin.auth.admin.listUsers({ page, perPage });
        if (error) return NextResponse.json({ ok: false, error: error.message }, { status: 400 });
        return NextResponse.json({ ok: true, data });
      }
      case "generateLink": {
        const { data, error } = await (admin as any).auth.admin.generateLink(payload as any);
        if (error) return NextResponse.json({ ok: false, error: error.message }, { status: 400 });
        return NextResponse.json({ ok: true, data });
      }
      case "activateStudentAccess": {
        const { actorId, escolaId, alunoId, resetExistingPassword } = payload as any;
        if(typeof actorId==="string"&&typeof escolaId==="string"&&typeof alunoId==="string") {
          await assertStudentAccessOperator(admin,actorId,escolaId);
          const result=await provisionStudentAccess(admin,escolaId,alunoId,resetExistingPassword===true);
          return NextResponse.json({ok:true,data:result});
        }
        return NextResponse.json({ok:false,error:"Solicite um novo convite de activação."},{status:403});
      }
      case "resetStudentPassword": {
        const {actorId,escolaId,alunoId,userId}=payload as any;
        if([actorId,escolaId,alunoId,userId].some(value=>typeof value!=="string"||!value))
          return NextResponse.json({ok:false,error:"Dados inválidos"},{status:400});
        await assertStudentAccessOperator(admin,actorId,escolaId);
        const result=await provisionStudentAccess(admin,escolaId,alunoId,true,userId);
        return NextResponse.json({ok:true,data:result});
      }
      case "seedSuperAdmin": {
        const { email, password, nome } = payload as any;
        const normalizedEmail = String(email || "").trim().toLowerCase();
        if (!normalizedEmail || !password) {
          return NextResponse.json({ ok: false, error: "Missing email or password" }, { status: 400 });
        }

        const { data: existingUsers, error: findError } = await admin.auth.admin.listUsers();
        if (findError) return NextResponse.json({ ok: false, error: findError.message }, { status: 400 });
        const existing = existingUsers.users.find((u) => (u.email || "").toLowerCase() === normalizedEmail);

        if (existing) {
          await admin.auth.admin.deleteUser(existing.id);
          await admin.from("profiles").delete().eq("email", normalizedEmail);
        }

        const { data: newUser, error: createError } = await admin.auth.admin.createUser({
          email: normalizedEmail,
          password,
          email_confirm: true,
          user_metadata: { nome, role: "super_admin" },
          app_metadata: { role: "super_admin" } as any,
        });

        if (createError || !newUser?.user) {
          return NextResponse.json({ ok: false, error: createError?.message || "Falha ao criar usuário" }, { status: 400 });
        }

        const { error: profileError } = await admin.from("profiles").upsert({
          user_id: newUser.user.id,
          email: normalizedEmail,
          nome,
          role: "super_admin",
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        } as TablesInsert<"profiles">);

        if (profileError) {
          return NextResponse.json({ ok: false, error: profileError.message }, { status: 400 });
        }

        return NextResponse.json({ ok: true, data: { email: normalizedEmail, password, userId: newUser.user.id } });
      }
      case "seedTest": {
        const { timestamp } = payload as any;
        const now = Number(timestamp) || Date.now();
        const escolaNome = `E2E Escola ${now}`;
        const seedPw = (payload as any)?.seedPassword || "Passw0rd!";
        const papeis = ["admin", "staff_admin", "secretaria", "financeiro", "professor", "aluno"] as const;
        const users: Record<string, { email: string; password: string; papel: string }> = {};

        const { data: escolaIns, error: escolaErr } = await (admin as any)
          .from("escolas")
          .insert({ nome: escolaNome, plano: "essencial", plano_atual: "essencial", aluno_portal_enabled: true })
          .select("id, nome")
          .single();
        if (escolaErr || !escolaIns) {
          return NextResponse.json({ ok: false, error: escolaErr?.message || "Falha ao criar escola" }, { status: 400 });
        }
        const escolaId = (escolaIns as any).id as string;

        for (const papel of papeis) {
          const email = `e2e+${papel}.${now}@example.com`;
          const { data: cu, error: cuErr } = await (admin as any).auth.admin.createUser({
            email,
            password: seedPw,
            email_confirm: true,
            user_metadata: { nome: papel },
            app_metadata: { role: papel, escola_id: escolaId },
          });
          if (cuErr) return NextResponse.json({ ok: false, error: cuErr.message }, { status: 400 });
          const userId = cu?.user?.id as string;

          try {
            await (admin as any).from("profiles").upsert({
              user_id: userId,
              email,
              nome: papel,
              role: papel as any,
              escola_id: escolaId,
            } as TablesInsert<"profiles">);
          } catch {}

          try {
            await (admin as any)
              .from("escola_users")
              .upsert({ escola_id: escolaId, user_id: userId, papel } as TablesInsert<"escola_users">, {
                onConflict: "escola_id,user_id",
              });
          } catch {}

          users[papel] = { email, password: seedPw, papel };
        }

        return NextResponse.json({ ok: true, data: { escolaId, users } });
      }
      default:
        return NextResponse.json({ ok: false, error: "Unsupported action" }, { status: 400 });
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unexpected error";
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}

