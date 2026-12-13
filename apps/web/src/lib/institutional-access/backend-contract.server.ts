import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";

export type PedagogicalBackendContract = {
  privacy: boolean;
  students: boolean;
  teachers: boolean;
  documentJobsYear: boolean;
};
const unavailable = (): PedagogicalBackendContract => ({
  privacy: false, students: false, teachers: false, documentJobsYear: false,
});
export class BackendContractUnavailableError extends Error {
  readonly status = 503;
  constructor() { super("O contrato de dados ainda não está disponível."); }
}

/** Database attestation, never an authorization grant. Missing RPC means the
 * legacy schema; all optional fields/features remain off. Other errors fail closed.
 * HTTP callers pass the verified actor; only an internal worker uses worker mode. */
export async function readPedagogicalBackendContract(
  client: SupabaseClient, schoolId: string, actorId: string | null, worker = false,
): Promise<PedagogicalBackendContract> {
  const { data, error } = await client.rpc("klasse_pedagogical_backend_contract_v1", { p_school: schoolId });
  if (error) {
    if (error.code === "PGRST202" || error.code === "42883") return unavailable();
    throw new BackendContractUnavailableError();
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) return unavailable();
  const result = data as Record<string, unknown>;
  if (result.version !== 1 || result.school_id !== schoolId ||
      (worker ? actorId !== null || result.actor_id !== null || result.worker !== true
        : !actorId || result.actor_id !== actorId || result.worker !== false)) return unavailable();
  const privacy = result.privacy === true;
  return {
    privacy,
    students: privacy && result.students === true,
    teachers: privacy && result.teachers === true,
    documentJobsYear: result.document_jobs_year === true,
  };
}
