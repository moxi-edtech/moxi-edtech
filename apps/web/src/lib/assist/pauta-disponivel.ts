import type { SetupBlocker } from "../setupStateContract";

/**
 * KLASSE Assist — completed subject receipts are not generated documents.
 * This advisory leads to the existing document workspace; it never promises
 * a file download until a genuine completed publication exists.
 */
export function pautaDisponivelFinding(args: {
  trimestre: number;
  pautasConcluidas: number;
  downloadUrl: string;
}): SetupBlocker | null {
  if (!Number.isSafeInteger(args.pautasConcluidas) || args.pautasConcluidas <= 0) return null;
  const n = args.pautasConcluidas;
  return {
    code: "PAUTA_TRIMESTRAL_DISPONIVEL",
    area: "academico",
    severity: "low",
    advisory: true,
    title: `Lançamentos concluídos do ${args.trimestre}.º trimestre`,
    detail: n === 1
      ? "1 pauta de disciplina concluída. Consulte o estado dos documentos."
      : `${n} pautas de disciplina concluídas. Consulte o estado dos documentos.`,
    fix_cta: { label: "Consultar documentos", href: args.downloadUrl },
  };
}
