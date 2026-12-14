/** Until the official period/annual rendering contract is certified, never
 * emit a recalculated official document for a migrated offering via a legacy reader.
 * Existing legacy offerings and previously stored PDFs are unaffected.
 */
export async function assertLegacyDocumentContract(
  supabase: any, escolaId: string, turmaId: string, offeringId?: string,
): Promise<void> {
  let query = supabase.from("turma_disciplinas").select("id,avaliacao_modelo_snapshot")
    .eq("escola_id", escolaId).eq("turma_id", turmaId)
  if (offeringId) query = query.eq("id", offeringId)
  for (let offset = 0; ; offset += 250) {
    const { data, error } = await query.order("id", { ascending: true }).range(offset, offset + 249)
    if (error) throw new Error("Não foi possível validar o modelo curricular da pauta.")
    if ((data ?? []).some((row: any) => row.avaliacao_modelo_snapshot?.formula?.raa_106_26_periods !== undefined)) {
      throw new Error("RAA_DOCUMENT_CONTRACT_PENDING: emissão oficial aguarda validação do contrato trimestral.")
    }
    if (offset === 0 && offeringId && (data?.length ?? 0) !== 1) throw new Error("Oferta curricular não encontrada ou fora do escopo.")
    if ((data?.length ?? 0) < 250) return
    if (offset >= 9750) throw new Error("Oferta curricular excede o limite seguro de emissão.")
  }
}
