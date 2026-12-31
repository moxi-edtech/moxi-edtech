import { z } from "zod"

const termRowSchema = z.object({
  matricula_id: z.string().uuid(),
  turma_disciplina_id: z.string().uuid(),
  trimestre: z.number().int().min(1).max(3),
  mac: z.number().finite().nullable(),
  npt: z.number().finite().nullable(),
  mt: z.number().finite().nullable(),
  mfd_percurso: z.number().finite().nullable(),
})
export type RaaDocumentTerm = z.infer<typeof termRowSchema>
export type RaaDocumentBatchScope = { jobId: string; periodId: string; actorId: string; token: string }
export const raaDocumentKey = (enrollment: string, offering: string, term: number) =>
  enrollment + ":" + offering + ":" + term

/** Read exact, frozen offering identities under the caller's RLS. Never
 * treat failure or a missing requested offering as a legacy configuration. */
export async function readMarkedDocumentOffers(
  supabase: any, escolaId: string, turmaId: string, offeringId?: string,
): Promise<Set<string>> {
  const marked = new Set<string>()
  for (let offset = 0; ; offset += 250) {
    let query = supabase.from("turma_disciplinas").select("id,avaliacao_modelo_snapshot")
      .eq("escola_id", escolaId).eq("turma_id", turmaId)
    if (offeringId) query = query.eq("id", offeringId)
    const { data, error } = await query.order("id", { ascending: true }).range(offset, offset + 249)
    if (error) throw new Error("Não foi possível validar o modelo curricular da pauta.")
    if (offset === 0 && offeringId && (data?.length ?? 0) !== 1) throw new Error("Oferta curricular não encontrada ou fora do escopo.")
    for (const row of data ?? []) {
      if (row.avaliacao_modelo_snapshot?.formula?.raa_106_26_periods !== undefined) marked.add(row.id)
    }
    if ((data?.length ?? 0) < 250) return marked
    if (offset >= 9750) throw new Error("Oferta curricular excede o limite seguro de emissão.")
  }
}

/** A request needs the existing short-lived executor credential only for
 * marked quarterly offers. The worker independently checks the actual
 * marked set, so an inaccessible/missing marker never grants authority. */
export async function needsMarkedQuarterlyActor(
  supabase: any, escolaId: string, turmaIds: readonly string[],
): Promise<boolean> {
  const ids = [...new Set(turmaIds)]
  for (let i = 0; i < ids.length; i += 50) {
    const { data, error } = await supabase.from("turma_disciplinas").select("id")
      .eq("escola_id", escolaId).in("turma_id", ids.slice(i, i + 50))
      .not("avaliacao_modelo_snapshot->formula->raa_106_26_periods", "is", null).limit(1)
    if (error) throw new Error("RAA_DOCUMENT_OFFERING_CHECK_FAILED")
    if (data?.length) return true
  }
  return false
}

/** All three terms come from one fresh SQL statement per batch. The RPC is
 * invoker-only and checks exact tenant, cohort, offering and enrollment.
 * Explicitly reject truncation, duplicated rows and unexpected identities. */
export async function loadMarkedDocumentRows(
  supabase: any, escolaId: string, turmaId: string,
  offerings: readonly string[], enrollments: readonly string[], batchScope?: RaaDocumentBatchScope,
): Promise<Map<string, RaaDocumentTerm>> {
  const result = new Map<string, RaaDocumentTerm>()
  if (new Set(offerings).size !== offerings.length || new Set(enrollments).size !== enrollments.length)
    throw new Error("RAA_DOCUMENT_SCOPE_DUPLICATE")
  if (!offerings.length) return result
  if (!supabase) throw new Error("RAA_DOCUMENT_ACTOR_REQUIRED")
  if (!enrollments.length) return result
  for (let i = 0; i < offerings.length; i += 8) {
    const offerBatch = offerings.slice(i, i + 8)
    for (let j = 0; j < enrollments.length; j += 25) {
      const enrollmentBatch = enrollments.slice(j, j + 25)
      // The direct reader remains subject to raw RLS. Only the active batch
      // reservation uses the scoped reader; it revalidates the signed actor.
      const { data, error } = batchScope
        ? await supabase.rpc("pauta_lote_raa_rows_v1", {
            p_job: batchScope.jobId, p_school: escolaId, p_turma: turmaId,
            p_period: batchScope.periodId, p_actor: batchScope.actorId, p_token: batchScope.token,
            p_offerings: offerBatch, p_matriculas: enrollmentBatch,
          })
        : await supabase.rpc("raa_document_period_rows_v1", {
            p_escola_id: escolaId, p_turma_id: turmaId,
            p_offerings: offerBatch, p_matriculas: enrollmentBatch,
          })
      if (error) throw new Error("RAA_DOCUMENT_FRESH_READ_FAILED: " + (error.message ?? ""))
      const rows = z.array(termRowSchema).parse(data)
      if (rows.length !== offerBatch.length * enrollmentBatch.length * 3)
        throw new Error("RAA_DOCUMENT_SCOPE_INCOMPLETE")
      for (const row of rows) {
        const key = raaDocumentKey(row.matricula_id, row.turma_disciplina_id, row.trimestre)
        if (!offerBatch.includes(row.turma_disciplina_id) || !enrollmentBatch.includes(row.matricula_id) || result.has(key))
          throw new Error("RAA_DOCUMENT_SCOPE_MISMATCH")
        result.set(key, row)
      }
    }
  }
  return result
}

/** Only retained for annual/other official readers not yet reconciled with
 * the subject-specific exam result contract. Never issue guessed MFDs. */
export async function assertLegacyDocumentContract(
  supabase: any, escolaId: string, turmaId: string, offeringId?: string,
): Promise<void> {
  if ((await readMarkedDocumentOffers(supabase, escolaId, turmaId, offeringId)).size)
    throw new Error("RAA_DOCUMENT_CONTRACT_PENDING: emissão oficial aguarda validação do contrato trimestral.")
}
