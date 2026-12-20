export type IdentityLifecycleAction = "suspend" | "close" | "reactivate";
export type IdentityLifecycleCommand = {
  schoolId: string; targetId: string; action: IdentityLifecycleAction;
  operationId: string; reason: string;
};
type Client = { rpc(name: string, args: Record<string, unknown>): PromiseLike<{ data: unknown; error: unknown }> };

/** Request-authenticated transport. SQL derives the actor; no legacy writer
 * fallback and no role/snapshot input. A retry must retain operationId. */
export async function changeIdentityLifecycle(client: Client, command: IdentityLifecycleCommand) {
  const { data, error } = await client.rpc("klasse_identity_lifecycle", {
    p_school: command.schoolId, p_target: command.targetId, p_action: command.action,
    p_operation: command.operationId, p_reason: command.reason,
  });
  if (error || !data || typeof data !== "object" || Array.isArray(data)) throw new Error("IDENTITY_LIFECYCLE_DENIED");
  const value = data as Record<string, unknown>;
  if (value.user_id !== command.targetId || value.school_id !== command.schoolId || value.action !== command.action ||
    value.authority_restored !== false || value.reauthentication_required !== (command.action === "reactivate")) {
    throw new Error("IDENTITY_LIFECYCLE_INVALID_RESPONSE");
  }
  return { userId: command.targetId, schoolId: command.schoolId, action: command.action,
    authorityRestored: false as const, reauthenticationRequired: command.action === "reactivate" };
}
