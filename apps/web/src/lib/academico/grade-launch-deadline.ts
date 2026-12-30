// Factual deadline/summary wording for the grade-launch acompanhamento.
// Inputs are canonical facts from the existing reader (summary counts and
// prazo_efectivo_em); nothing is aggregated or invented here. Without a
// configured deadline, no date is shown.

export type GradeLaunchSummary = {
  concluida?: number | null;
  por_concluir?: number | null;
  notas_pendentes?: number | null;
  sem_alunos?: number | null;
  indisponivel?: number | null;
};

const count = (value: number | null | undefined): number =>
  Number.isSafeInteger(value) && (value as number) > 0 ? (value as number) : 0;

/** "3 pautas por concluir · 5 com notas por lançar · 12 concluídas" */
export function gradeLaunchSummaryLabel(summary: GradeLaunchSummary | null | undefined): string {
  if (!summary) return "";
  const porConcluir = count(summary.por_concluir);
  const porLancar = count(summary.notas_pendentes);
  const concluidas = count(summary.concluida);
  const semAlunos = count(summary.sem_alunos);
  const indisponiveis = count(summary.indisponivel);
  if (!porConcluir && !porLancar && !concluidas && !semAlunos && !indisponiveis) return "Sem pautas neste trimestre.";
  const parts: string[] = [];
  if (porConcluir) parts.push(`${porConcluir} ${porConcluir === 1 ? "pauta" : "pautas"} por concluir`);
  if (porLancar) parts.push(`${porLancar} com notas por lançar`);
  if (concluidas) parts.push(`${concluidas} ${concluidas === 1 ? "concluída" : "concluídas"}`);
  if (semAlunos) parts.push(`${semAlunos} ${semAlunos === 1 ? "pauta" : "pautas"} sem alunos elegíveis`);
  if (indisponiveis) parts.push(`${indisponiveis} ${indisponiveis === 1 ? "pauta por verificar" : "pautas por verificar"}`);
  return parts.join(" · ") + ".";
}

/**
 * Countdown to the effective launch deadline, or null when the school has
 * no deadline configured for the trimester (never invent a date).
 */
export function gradeLaunchDeadlineLabel(
  prazoEfectivoEm: string | null | undefined,
  now: Date = new Date(),
): string | null {
  if (!prazoEfectivoEm) return null;
  const prazo = Date.parse(prazoEfectivoEm);
  if (!Number.isFinite(prazo) || !Number.isFinite(now.getTime())) return null;
  const lastDay = new Intl.DateTimeFormat("pt-AO", {
    timeZone: "Africa/Luanda", day: "2-digit", month: "2-digit",
  }).format(new Date(prazo - 1));
  const diffMs = prazo - now.getTime();
  if (diffMs <= 0) return `Prazo de lançamento terminado (até ${lastDay}).`;
  const hours = Math.floor(diffMs / 3_600_000);
  if (hours < 1) return `O lançamento fecha dentro de 1 hora (até ${lastDay}).`;
  if (hours < 24) return `O lançamento fecha dentro de ${hours} ${hours === 1 ? "hora" : "horas"} (até ${lastDay}).`;
  const days = Math.floor(hours / 24);
  return days === 1
    ? `Falta 1 dia para fechar o lançamento (até ${lastDay}).`
    : `Faltam ${days} dias para fechar o lançamento (até ${lastDay}).`;
}
