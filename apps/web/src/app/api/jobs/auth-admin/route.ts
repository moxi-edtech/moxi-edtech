import { provisionStudentAccess } from "@/lib/student-integrity/provision-access";
import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import type { Database, TablesInsert } from "~types/supabase";
import { markTemporaryPassword } from "@/lib/auth/temporary-password";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { generateFriendlyPassword } from "@/lib/auth/passwords";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const fetchCache = "force-no-store";

type AdminAction =
  | "createUser"
  | "inviteUserByEmail"
  | "updateUserById"
  | "updateTeacherEmail"
  | "updateIdentityEmail"
  | "recoverIdentity"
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

async function assertStudentAccessOperator(admin:NonNullable<ReturnType<typeof getAdminClient>>,actorId:string,escolaId:string) {
  const [member,profile]=await Promise.all([
    admin.from("escola_users").select("papel,tenant_type").eq("escola_id",escolaId).eq("user_id",actorId).maybeSingle(),
    admin.from("profiles").select("deleted_at").eq("user_id",actorId).maybeSingle(),
  ]);
  if(member.error||profile.error||!profile.data||profile.data.deleted_at||member.data?.tenant_type!=="k12"||
    !["admin","admin_escola","staff_admin","secretaria","secretaria_financeiro","admin_financeiro","admin_secretaria","admin_secretario"].includes(member.data?.papel??""))
    throw new Error("STUDENT_ACCESS_FORBIDDEN");
}

export async function POST(req: Request) {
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

        if(process.env.KLASSE_IDENTITY_CREDENTIALS==="true" && /^[+0-9(). -]+$/.test(raw)){
          // Fail closed if the candidate is absent, ambiguous, or unavailable.
          // No exact-phone or profile-email fallback to a different account.
          const rpc=admin as unknown as {rpc(name:string,args:Record<string,unknown>):PromiseLike<{data:unknown;error:unknown}>};
          const result=await rpc.rpc("klasse_identity_resolve_numeric_login",{p_identifier:raw});
          const resolved=result.data as {state?:unknown;email?:unknown}|null;
          if(result.error)return NextResponse.json({ok:false,error:"IDENTIFIER_UNAVAILABLE"},{status:503});
          return NextResponse.json({ok:true,data:{email:resolved?.state==="resolved"&&typeof resolved.email==="string"?resolved.email:null}});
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
            .is("deleted_at",null).limit(2);
          if(e1||!byNumero||byNumero.length>1)return NextResponse.json({ok:true,data:{email:null}});
          if(byNumero.length===1)email=await resolveProfileEmail(byNumero[0]);
        }

        if (!email && onlyDigits.test(raw)) {
          const { data: byPhone, error: e2 } = await admin
            .from("profiles")
            .select("user_id,email_auth,email")
            .eq("telefone", raw)
            .is("deleted_at",null).limit(2);
          if(e2||!byPhone||byPhone.length>1)return NextResponse.json({ok:true,data:{email:null}});
          if(byPhone.length===1)email=await resolveProfileEmail(byPhone[0]);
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
        const { data, error } = await admin.auth.admin.createUser(markTemporaryPassword(payload as any));
        if (error) return NextResponse.json({ ok: false, error: error.message }, { status: 400 });
        return NextResponse.json({ ok: true, data });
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
        if (!isUuid(actorId) || !isUuid(escolaId) || !isUuid(userId) ||
            !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(newEmail) || newEmail.length > 254 ||
            typeof expectedEmail !== "string") {
          return NextResponse.json({ ok: false, error: "Invalid teacher email payload" }, { status: 400 });
        }
        const { data: actorLinks, error: actorError } = await admin.from("escola_users")
          .select("papel,role").eq("escola_id", escolaId as string).eq("user_id", actorId as string).limit(1);
        if (actorError || !actorLinks?.some((row) =>
          ["admin", "admin_escola", "admin_secretaria", "admin_secretario", "admin_financeiro", "diretor", "staff_admin", "secretaria", "secretaria_financeiro"].includes(row.papel || row.role || ""))) {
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
        const oldEmail = authResult.user.email.toLowerCase();
        if (oldEmail !== expectedEmail.trim().toLowerCase()) {
          return NextResponse.json({ ok: false, error: "EMAIL_STALE" }, { status: 409 });
        }
        if (newEmail === oldEmail) return NextResponse.json({ ok: true, data: { email: newEmail } });
        const { data: profileBefore, error: profileBeforeError } = await admin.from("profiles")
          .select("user_id,email,email_auth,email_real")
          .eq("user_id", userId as string).maybeSingle();
        if (profileBeforeError || !profileBefore || profileBefore.email?.toLowerCase() !== oldEmail) {
          return NextResponse.json({ ok: false, error: "EMAIL_STALE" }, { status: 409 });
        }
        for (const field of ["email", "email_auth", "email_real"] as const) {
          const { data: duplicate, error: duplicateErr } = await admin.from("profiles")
            .select("user_id").eq(field, newEmail).neq("user_id", userId as string).limit(1);
          if (duplicateErr) return NextResponse.json({ ok: false, error: "Cannot check email uniqueness" }, { status: 500 });
          if (duplicate?.length) return NextResponse.json({ ok: false, error: "EMAIL_IN_USE" }, { status: 409 });
        }
        if(process.env.KLASSE_IDENTITY_CREDENTIALS==="true"){
          const rpc=admin as unknown as {rpc(name:string,args:Record<string,unknown>):PromiseLike<{data:unknown;error:unknown}>};
          const enabled=await rpc.rpc("klasse_identity_email_mirror_enabled",{p_user:userId});
          if(enabled.error||typeof enabled.data!=="boolean")return NextResponse.json({ok:false,error:"EMAIL_MIRROR_UNAVAILABLE"},{status:503});
          if(enabled.data){
            const reservation=await rpc.rpc("klasse_identity_reserve_email_change",{p_user:userId,p_actor:actorId,p_expected:oldEmail,p_new:newEmail,p_operation:randomUUID()});
            if(reservation.error||reservation.data!==true)return NextResponse.json({ok:false,error:"EMAIL_BUSY_OR_STALE"},{status:409});
            const {error}=await admin.auth.admin.updateUserById(userId as string,{email:newEmail,email_confirm:true});
            if(error)return NextResponse.json({ok:false,error:"EMAIL_CHANGE_REJECTED"},{status:409});
            const verified=await admin.from("profiles").select("email,email_auth").eq("user_id",userId as string).maybeSingle();
            if(verified.error||verified.data?.email!==newEmail||verified.data.email_auth!==newEmail)
              return NextResponse.json({ok:false,error:"EMAIL_RECONCILIATION_REQUIRED"},{status:409});
            return NextResponse.json({ok:true,data:{email:newEmail}});
          }
        }
        // Auth Admin is the login authority; profile fields mirror that identity.
        // Compensation is necessary because the Auth HTTP API and PostgREST are not one transaction.
        const { error: changeErr } = await admin.auth.admin.updateUserById(userId as string, {
          email: newEmail, email_confirm: true,
        });
        if (changeErr) return NextResponse.json({ ok: false, error: changeErr.message }, { status: 409 });
        // Only synchronize existing aliases that actually followed Auth.
        // email_real can be a separate contact address; never erase unrelated data.
        const mirrorFields: { email: string; email_auth?: string; email_real?: string } = { email: newEmail };
        if (profileBefore.email_auth?.toLowerCase() === oldEmail) mirrorFields.email_auth = newEmail;
        if (profileBefore.email_real?.toLowerCase() === oldEmail) mirrorFields.email_real = newEmail;
        const { data: mirrored, error: mirrorErr } = await admin.from("profiles")
          .update(mirrorFields)
          .eq("user_id", userId as string).eq("email", oldEmail)
          .select("user_id,email").maybeSingle();
        if (mirrorErr || mirrored?.email?.toLowerCase() !== newEmail) {
          const { error: rollbackErr } = await admin.auth.admin.updateUserById(userId as string, {
            email: oldEmail, email_confirm: true,
          });
          return NextResponse.json({
            ok: false, error: rollbackErr ? "EMAIL_RECONCILIATION_REQUIRED" : "EMAIL_MIRROR_FAILED",
          }, { status: 500 });
        }
        return NextResponse.json({ ok: true, data: { email: newEmail } });
      }
      case "updateIdentityEmail":
      case "recoverIdentity": {
        if(process.env.KLASSE_IDENTITY_CREDENTIALS!=="true")return NextResponse.json({ok:false,error:"IDENTITY_CREDENTIALS_DISABLED"},{status:403});
        const common=z.object({actorId:z.string().uuid(),userId:z.string().uuid()});
        const parsed=action==="updateIdentityEmail"
          ?common.extend({email:z.string().trim().toLowerCase().email().max(254),expectedEmail:z.string().trim().toLowerCase().email().max(254)}).strict().safeParse(payload)
          :common.strict().safeParse(payload);
        if(!parsed.success)return NextResponse.json({ok:false,error:"INVALID_IDENTITY_COMMAND"},{status:400});
        const {actorId,userId}=parsed.data;
        // Trusted server job only. The authenticated caller route also checks
        // the exact live actor with the candidate SQL context.
        const actor=await admin.from("profiles").select("role,deleted_at").eq("user_id",actorId).maybeSingle();
        if(actor.error||!actor.data||actor.data.deleted_at||!["super_admin","global_admin"].includes(actor.data.role??""))
          return NextResponse.json({ok:false,error:"IDENTITY_ADMIN_DENIED"},{status:403});
        const rpc=admin as unknown as {rpc(name:string,args:Record<string,unknown>):PromiseLike<{data:unknown;error:unknown}>};
        const enabled=await rpc.rpc("klasse_identity_email_mirror_enabled",{p_user:userId});
        if(enabled.error||enabled.data!==true)return NextResponse.json({ok:false,error:"IDENTITY_CREDENTIALS_NOT_ENABLED"},{status:409});
        const [account,profile]=await Promise.all([admin.auth.admin.getUserById(userId),
          admin.from("profiles").select("email,email_auth,deleted_at").eq("user_id",userId).maybeSingle()]);
        const currentEmail=account.data?.user?.email?.trim().toLowerCase();
        if(account.error||profile.error||!currentEmail||profile.data?.deleted_at||profile.data?.email?.toLowerCase()!==currentEmail||
           (profile.data.email_auth!==null&&profile.data.email_auth.toLowerCase()!==currentEmail))
          return NextResponse.json({ok:false,error:"EMAIL_RECONCILIATION_REQUIRED"},{status:409});
        if(action==="updateIdentityEmail"){
          const command=parsed.data as {email:string;expectedEmail:string;actorId:string;userId:string};
          if(actorId===userId||command.expectedEmail!==currentEmail)
            return NextResponse.json({ok:false,error:"EMAIL_STALE_OR_SELF_CHANGE"},{status:409});
          if(command.email===currentEmail)return NextResponse.json({ok:true,data:{email:currentEmail}});
          const reservation=await rpc.rpc("klasse_identity_reserve_email_change",{p_user:userId,p_actor:actorId,p_expected:currentEmail,p_new:command.email,p_operation:randomUUID()});
          if(reservation.error||reservation.data!==true)return NextResponse.json({ok:false,error:"EMAIL_BUSY_OR_STALE"},{status:409});
          const changed=await admin.auth.admin.updateUserById(userId,{email:command.email,email_confirm:true});
          if(changed.error)return NextResponse.json({ok:false,error:"EMAIL_CHANGE_REJECTED"},{status:409});
          const mirrored=await admin.from("profiles").select("email,email_auth").eq("user_id",userId).maybeSingle();
          if(mirrored.error||mirrored.data?.email!==command.email||mirrored.data.email_auth!==command.email)
            return NextResponse.json({ok:false,error:"EMAIL_RECONCILIATION_REQUIRED"},{status:409});
          return NextResponse.json({ok:true,data:{email:command.email}});
        }
        const operationId=randomUUID();
        const log=async(outcome:"REQUESTED"|"ACCEPTED"|"FAILED")=>{
          const event="IDENTITY_RECOVERY_"+outcome;
          return await admin.from("audit_logs").insert({escola_id:null,actor_id:actorId,user_id:actorId,actor_role:actor.data!.role,portal:"super_admin",action:event,acao:event,entity:"usuario",tabela:"usuario",entity_id:userId,registro_id:userId,details:{operation_id:operationId},meta:{operation_id:operationId}});
        };
        const started=await log("REQUESTED");
        if(started.error)return NextResponse.json({ok:false,error:"RECOVERY_AUDIT_UNAVAILABLE"},{status:503});
        let accepted=false;
        try{
          const result=await admin.auth.resetPasswordForEmail(currentEmail,{redirectTo:`${new URL(req.url).origin}/reset-password`});
          accepted=!result.error;
        }catch{
          // A transport failure can leave the provider outcome unknown. Do not
          // claim the message was delivered or automatically retry.
          return NextResponse.json({ok:false,error:"RECOVERY_OUTCOME_UNKNOWN"},{status:503});
        }
        const recorded=await log(accepted?"ACCEPTED":"FAILED");
        if(recorded.error)return NextResponse.json({ok:false,error:"RECOVERY_OUTCOME_AUDIT_UNAVAILABLE"},{status:503});
        if(!accepted)return NextResponse.json({ok:false,error:"RECOVERY_REJECTED"},{status:400});
        return NextResponse.json({ok:true,data:{accepted:true}});
      }
      case "schoolStaffLifecycle": {
        const { actorId, escolaId, email, action, papel } = payload as any;
        const { data, error } = await (admin as any).rpc("school_staff_lifecycle_v1", {
          p_actor_id: actorId, p_escola_id: escolaId, p_email: email, p_action: action, p_papel: papel ?? null,
        });
        if (error) return NextResponse.json({ ok: false, error: "Não foi possível alterar o acesso." }, { status: error.code === "42501" ? 403 : 500 });
        return NextResponse.json({ ok: true, data });
      }
      case "completeSchoolStaffProvision": {
        const { actorId, escolaId, userId, papel, nome, email, telefone } = payload as any;
        const { error } = await (admin as any).rpc("complete_school_staff_provision_v1", {
          p_actor_id: actorId, p_escola_id: escolaId, p_user_id: userId, p_papel: papel,
          p_nome: nome, p_email: email, p_telefone: telefone ?? null,
        });
        if (error) return NextResponse.json({ ok: false, error: "School staff provisioning failed" }, { status: 403 });
        return NextResponse.json({ ok: true, data: { userId } });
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
        const { codigo, bi, actorId, escolaId, alunoId, resetExistingPassword } = payload as any;
        if(typeof actorId==="string"&&typeof escolaId==="string"&&typeof alunoId==="string") {
          await assertStudentAccessOperator(admin,actorId,escolaId);
          const result=await provisionStudentAccess(admin,escolaId,alunoId,resetExistingPassword===true);
          return NextResponse.json({ok:true,data:result});
        }
        const code=String(codigo??"").trim(), biInput=String(bi??"").trim();
        if(!code||!biInput) return NextResponse.json({ok:false,error:"Código ou BI inválido."},{status:400});
        const {data:aluno,error}=await admin.from("alunos")
          .select("id,escola_id,bi_numero,acesso_liberado").eq("codigo_ativacao",code).is("deleted_at",null).maybeSingle();
        if(error||!aluno||!aluno.acesso_liberado||!aluno.bi_numero||aluno.bi_numero.trim().toLowerCase()!==biInput.toLowerCase())
          return NextResponse.json({ok:false,error:"Código ou BI inválido."},{status:403});
        // The public code is not a password-reset authority for an existing account.
        const result=await provisionStudentAccess(admin,aluno.escola_id,aluno.id,false);
        return NextResponse.json({ok:true,data:result});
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
