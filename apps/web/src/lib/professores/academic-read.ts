import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

/** Physical projection of the canonical SQL reader. No RH or identity columns. */
export const ACADEMIC_TEACHER_FIELDS = "id,profile_id,nome_completo,habilitacoes,area_formacao,turnos_disponiveis,carga_horaria_maxima,carga_lectiva_limite_minutos";
const teacher = z.object({
  id: z.string(), user_id: z.string(), teacher_id: z.string(), professor_id: z.string().nullable(),
  nome: z.string().nullable(), nome_completo: z.string().nullable(), cargo: z.literal("professor"),
  habilitacoes: z.string().nullable(), area_formacao: z.string().nullable(),
  turnos_disponiveis: z.array(z.string()),
  carga_horaria_maxima: z.number().nullable(), carga_lectiva_limite_minutos: z.number().nullable(),
}).strict();
const resultSchema = z.object({
  items: z.array(teacher).max(50),
  page: z.object({ limit: z.number().int().min(1).max(50), offset: z.number().int().min(0), hasMore: z.boolean() }).strict(),
}).strict();

/** Membership, eligibility, search and order are applied in PostgreSQL BEFORE
 * pagination. Never fill a page by fetching private fields or filtering raw rows. */
export async function readAcademicTeachers(client: SupabaseClient, escolaId: string, options: { q?: string; page?: number; pageSize?: number }) {
  const page = Number.isSafeInteger(options.page) && options.page! > 0 ? options.page! : 1;
  const limit = Math.min(50, Math.max(1, Number.isSafeInteger(options.pageSize) ? options.pageSize! : 20));
  const offset = (page - 1) * limit;
  if (!Number.isSafeInteger(offset) || offset > 10000) throw new Error("Página inválida.");
  const q = options.q?.trim() ?? "";
  if (q.length > 80) throw new Error("Pesquisa demasiado longa.");
  const { readPedagogicalBackendContract, BackendContractUnavailableError } = await import("@/lib/institutional-access/backend-contract.server");
  const auth = await client.auth.getUser();
  if (auth.error || !auth.data.user) throw new BackendContractUnavailableError();
  const contract = await readPedagogicalBackendContract(client, escolaId, auth.data.user.id);
  if (!contract.teachers) throw new BackendContractUnavailableError();
  const response = await client.rpc("klasse_pedagogical_teachers_page_v1", {
    p_school: escolaId, p_query: q, p_page: page, p_limit: limit,
  });
  if (response.error) throw new BackendContractUnavailableError();
  const parsed = resultSchema.safeParse(response.data);
  if (!parsed.success || parsed.data.page.limit !== limit || parsed.data.page.offset !== offset) {
    throw new BackendContractUnavailableError();
  }
  return parsed.data;
}
