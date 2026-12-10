import "server-only";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "~types/supabase";
import { provisionStudentAccess } from "@/lib/student-integrity/provision-access";

export async function assertStudentAccessOperator(admin:SupabaseClient<Database>,actorId:string,escolaId:string) {
  const [member,profile]=await Promise.all([
    admin.from("escola_users").select("papel,tenant_type").eq("escola_id",escolaId).eq("user_id",actorId).maybeSingle(),
    admin.from("profiles").select("deleted_at").eq("user_id",actorId).maybeSingle(),
  ]);
  if(member.error||profile.error||!profile.data||profile.data.deleted_at||member.data?.tenant_type!=="k12"||
    !["admin","admin_escola","staff_admin","secretaria","secretaria_financeiro","admin_financeiro"].includes(member.data?.papel??""))
    throw new Error("STUDENT_ACCESS_FORBIDDEN");
}

// Only server routes with an authenticated actor may enter this path. Keep the
// canonical service RPC, the exact school membership guard and the live session.
export async function provisionStudentAccessForOperator(
  session: SupabaseClient<any>, actorId: string, escolaId: string, alunoId: string,
  resetExistingPassword = false, expectedUserId?: string,
) {
  const { data: live, error: sessionError } = await session.rpc("klasse_auth_session_live");
  if (sessionError || live !== true) throw new Error("STUDENT_ACCESS_SESSION_INVALID");
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("STUDENT_AUTH_CONFIG_UNAVAILABLE");
  const admin = createClient<Database>(url, key, {
    auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
  });
  await assertStudentAccessOperator(admin, actorId, escolaId);
  return provisionStudentAccess(admin, escolaId, alunoId, resetExistingPassword, expectedUserId);
}

const knownReasons = new Set([
  "STUDENT_ACCESS_SESSION_INVALID", "STUDENT_ACCESS_FORBIDDEN",
  "STUDENT_AUTH_CONFIG_UNAVAILABLE", "STUDENT_ACCESS_UNAVAILABLE",
  "STUDENT_ACCESS_CONTEXT_INVALID", "STUDENT_AUTH_CREATE_PENDING_OR_CONFLICT",
  "STUDENT_AUTH_UNAVAILABLE", "STUDENT_IDENTITY_CONFLICT",
  "STUDENT_PASSWORD_RESET_FAILED", "PLAN_LIMIT",
]);
export function studentAccessFailureReason(error: unknown): string {
  const message = error instanceof Error ? error.message : "";
  return knownReasons.has(message) ? message : "OTHER";
}
