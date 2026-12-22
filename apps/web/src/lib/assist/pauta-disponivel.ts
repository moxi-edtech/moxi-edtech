import type { SetupBlocker } from "../setupStateContract";

/**
 * KLASSE Assist — pauta trimestral disponível (David 22/12): aviso com
 * resolução no lugar, download no contexto onde a pessoa já está.
 * Advisory: nunca bloqueia nem vira pendência da escola; só aparece
 * quando há pauta concluída do trimestre por baixar. Sem facto
 * canónico (pautas concluídas reais), não sugere.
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
    title: `Pauta trimestral do ${args.trimestre}.º trimestre disponível`,
    detail: n === 1
      ? "1 pauta concluída já pode ser baixada."
      : `${n} pautas concluídas já podem ser baixadas.`,
    fix_cta: { label: "Baixar pauta", href: args.downloadUrl },
  };
}
