type EnsureEditableCurriculoArgs = {
  supabase: any;
  escolaId: string;
  cursoId: string;
  classeId: string;
  anoLetivoId?: string | null;
};

type EnsureEditableCurriculoResult = {
  draftCurriculoId: string;
  anoLetivoId: string;
  createdDraft: boolean;
};

// The database owns the transaction. Never fall back to separate REST writes.
export async function ensureEditableCurriculoForClass(
  args: EnsureEditableCurriculoArgs
): Promise<EnsureEditableCurriculoResult> {
  const { data, error } = await args.supabase.rpc("curriculo_ensure_editable_class", {
    p_escola_id: args.escolaId,
    p_curso_id: args.cursoId,
    p_classe_id: args.classeId,
    p_ano_letivo_id: args.anoLetivoId ?? null,
  });
  if (error) throw new Error(error.message || "Falha ao preparar currículo escolar.");
  if (!data || typeof data.draftCurriculoId !== "string" ||
      typeof data.anoLetivoId !== "string" || typeof data.createdDraft !== "boolean") {
    throw new Error("Resultado inválido ao preparar currículo escolar.");
  }
  return {
    draftCurriculoId: data.draftCurriculoId,
    anoLetivoId: data.anoLetivoId,
    createdDraft: data.createdDraft,
  };
}
