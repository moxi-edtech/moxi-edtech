import "server-only";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { createRouteClient } from "@/lib/supabase/route-client";
import { resolveSchoolStaffAccess } from "@/lib/auth/resolve-school-staff-access";
import { hasPermission } from "@/lib/permissions";
import { callAuthAdminJob } from "@/lib/auth-admin-job";
import { POST as dispatchAuthAdminJob } from "@/app/api/jobs/auth-admin/route";

export const dynamic = "force-dynamic";
const ids = z.object({ id: z.string().uuid(), profileId: z.string().uuid() });
const reply = (body: Record<string, unknown>, status = 200) =>
  NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" } });

/** Auth availability only, not a claim about all effective portal permissions. */
export async function GET(req: NextRequest, context: { params: Promise<{ id: string; profileId: string }> }) {
  try {
    const parsed = ids.safeParse(await context.params);
    if (!parsed.success) return reply({ ok: false, error: "Dados inválidos." }, 400);
    const { id: escolaId, profileId } = parsed.data;
    const s = await createRouteClient();
    const { data: auth, error } = await s.auth.getUser();
    if (error || !auth?.user) return reply({ ok: false, error: "Sessão inválida." }, 401);
    const actor = auth.user;
    const authorize = async () => {
      const [access, live, rotation, target, teacher] = await Promise.all([
        resolveSchoolStaffAccess(s, actor.id, escolaId),
        s.rpc("klasse_auth_session_live"),
        s.rpc("klasse_password_rotation_status"),
        s.from("escola_users").select("papel").eq("escola_id", escolaId).eq("user_id", profileId).eq("tenant_type", "k12").maybeSingle(),
        s.from("teachers").select("id").eq("escola_id", escolaId).eq("profile_id", profileId).maybeSingle(),
      ]);
      return !!access && access.escolaId === escolaId && access.tenantType === "k12" &&
        (access.globalActor || (hasPermission(access.papel, "editar_usuario") &&
          (access.papel !== "admin_financeiro" || access.directorGeneral))) &&
        !live.error && live.data === true && !rotation.error && rotation.data?.required === false &&
        rotation.data?.session_stale === false && !target.error && target.data?.papel === "professor" &&
        !teacher.error && !!teacher.data;
    };
    if (!await authorize()) return reply({ ok: false, error: "Sem permissão para consultar este acesso." }, 403);
    const { data: profile, error: profileError } = await s.from("profiles")
      .select("email,email_auth,deleted_at").eq("user_id", profileId).maybeSingle();
    if (profileError || !profile || profile.deleted_at) return reply({ ok: false, error: "Não foi possível confirmar a conta." }, 409);
    const result = await callAuthAdminJob(req, "getUserById", { userId: profileId }, dispatchAuthAdminJob) as
      { user?: { id?: string; email?: string; banned_until?: string | null; email_confirmed_at?: string | null } } | null;
    const account = result?.user;
    const normal = (value: unknown) => String(value ?? "").trim().toLowerCase();
    if (account?.id !== profileId || !normal(account.email) || normal(account.email) !== normal(profile.email_auth || profile.email)) {
      return reply({ ok: false, error: "Não foi possível confirmar a conta." }, 409);
    }
    if (!await authorize()) return reply({ ok: false, error: "Sessão ou permissão inválida." }, 403);
    const bannedUntil = account.banned_until ? Date.parse(account.banned_until) : null;
    if (bannedUntil !== null && !Number.isFinite(bannedUntil)) return reply({ ok: false, error: "Estado indisponível." }, 503);
    const state = bannedUntil !== null && bannedUntil > Date.now()
      ? "blocked" : account.email_confirmed_at ? "confirmed" : "unconfirmed";
    return reply({ ok: true, state });
  } catch {
    return reply({ ok: false, error: "Não foi possível confirmar o estado do acesso." }, 503);
  }
}
