import { z } from "zod";

/** Whitelist at the API boundary, in addition to the SQL projection. */
const item = z.object({
  id: z.string(), aluno_id: z.string(), origem: z.literal("aluno"),
  nome: z.string().nullable(), numero_processo: z.string().nullable(),
  status: z.string().nullable(), created_at: z.string().nullable(),
  status_matricula: z.string().nullable(), turma_id: z.string().nullable(),
  turma_nome: z.string().nullable(), turma_codigo: z.string().nullable(),
  turma_ano: z.number().nullable(), classe_id: z.string().nullable(), turno: z.string().nullable(),
}).strict();
export const academicStudentPageSchema = z.object({
  items: z.array(item).max(50),
  page: z.object({
    limit: z.number().int().min(1).max(50), offset: z.number().int().min(0),
    nextOffset: z.number().int().min(0).nullable(), hasMore: z.boolean(),
    nextCursor: z.object({ created_at: z.string(), id: z.string() }).strict().nullable(),
  }).strict(),
}).strict();
