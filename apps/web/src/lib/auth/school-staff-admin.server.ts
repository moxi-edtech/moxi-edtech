import "server-only";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "~types/supabase";
import { markTemporaryPassword } from "@/lib/auth/temporary-password";

type Action = "createUser" | "completeSchoolStaffProvision" | "schoolStaffLifecycle";
type Payload = Record<string, any>;

export async function executeSchoolStaffAdminAction(admin: SupabaseClient<Database>, action: Action, payload: Payload, requireRotation = true) {
  switch (action) {
    case "createUser": {
      const { data, error } = await admin.auth.admin.createUser(requireRotation ? markTemporaryPassword(payload as any) : payload as any);
      if (error) {
        console.warn("STAFF_AUTH_CREATE_FAILED", { code: error.code, status: error.status });
        return { status: 400, body: { ok: false as const, error: error.message } };
      }
      return { status: 200, body: { ok: true as const, data } };
    }
    case "completeSchoolStaffProvision": {
      const { actorId, escolaId, userId, papel, nome, email, telefone } = payload;
      const { error } = await (admin as any).rpc("complete_school_staff_provision_v1", {
        p_actor_id: actorId, p_escola_id: escolaId, p_user_id: userId, p_papel: papel,
        p_nome: nome, p_email: email, p_telefone: telefone ?? null,
      });
      if (error) {
        console.warn("STAFF_PROVISION_FAILED", { code: error.code });
        return { status: error.code === "42501" ? 403 : 500, body: { ok: false as const, error: "Não foi possível concluir o cadastro." } };
      }
      return { status: 200, body: { ok: true as const, data: { userId } } };
    }
    case "schoolStaffLifecycle": {
      const { actorId, escolaId, email, action: lifecycleAction, papel } = payload;
      const { data, error } = await (admin as any).rpc("school_staff_lifecycle_v1", {
        p_actor_id: actorId, p_escola_id: escolaId, p_email: email, p_action: lifecycleAction, p_papel: papel ?? null,
      });
      if (error) {
        console.warn("STAFF_LIFECYCLE_FAILED", { code: error.code });
        return { status: error.code === "42501" ? 403 : 500, body: { ok: false as const, error: "Não foi possível alterar o acesso." } };
      }
      return { status: 200, body: { ok: true as const, data } };
    }
  }
}

/** Called only after the route has authenticated and authorized the actual actor.
 * Canonical completion/lifecycle RPCs independently recheck actor and target.
 * No public route accepts arbitrary action/payload for this local dispatcher.
 */
export async function callSchoolStaffAdminJob(action: Action, payload: Payload, requireRotation = true) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) {
    console.warn("STAFF_AUTH_CONFIGURATION_UNAVAILABLE");
    throw new Error("Não foi possível criar a conta. Tente novamente.");
  }
  const admin = createClient<Database>(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  const result = await executeSchoolStaffAdminAction(admin, action, payload, requireRotation);
  if (!result.body.ok) {
    if (action === "createUser") throw new Error("Não foi possível criar a conta. Verifique o e-mail ou tente novamente.");
    throw new Error(result.body.error);
  }
  return result.body.data;
}
