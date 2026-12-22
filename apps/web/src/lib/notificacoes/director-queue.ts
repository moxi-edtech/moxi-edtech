/**
 * Prioridade da fila operacional: prazo × impacto, sem novo diagnóstico.
 * Consome findings já emitidos (severidade) e a projecção grade_launch.
 * Agrupamento anti-spam de eventos de notas: por professor/pauta, nunca por nota.
 */

export type QueueFinding = {
  code?: string | null;
  severity?: string | null;
  advisory?: boolean | null;
};

export type GradeLaunchFacts = {
  prazo_efectivo_em?: string | null;
  por_concluir?: number | null;
  notas_pendentes?: number | null;
  professores_faltam?: number | null;
} | null | undefined;

const SEVERITY_SCORE: Record<string, number> = { critical: 400, high: 300, medium: 200, low: 100, info: 0 };

export function queuePriorityScore(
  finding: QueueFinding,
  gradeLaunch: GradeLaunchFacts,
  todayLuanda: string,
): number {
  let score = SEVERITY_SCORE[(finding.severity ?? "").toLowerCase()] ?? 50;
  if (finding.advisory) score -= 150;
  if (finding.code === "GRADES_LAUNCH_PENDING" && gradeLaunch) {
    const prazo = gradeLaunch.prazo_efectivo_em?.slice(0, 10);
    if (prazo && /^\d{4}-\d{2}-\d{2}$/.test(prazo) && /^\d{4}-\d{2}-\d{2}$/.test(todayLuanda)) {
      const days = Math.round((Date.parse(prazo + "T00:00:00Z") - Date.parse(todayLuanda + "T00:00:00Z")) / 86400000);
      if (days <= 7) {
        // Prazo passado/hoje domina; 7 dias é a janela declarada do Assist.
        // Impacto só conta dentro da janela: sem prazo próximo, ordem do servidor.
        const pending = (gradeLaunch.por_concluir ?? 0) + (gradeLaunch.notas_pendentes ?? 0);
        score += Math.min(pending, 100);
        score += Math.min((gradeLaunch.professores_faltam ?? 0) * 2, 40);
        score += days < 0 ? 300 : days === 0 ? 280 : days <= 1 ? 240 : days <= 3 ? 180 : 120;
      }
    }
  }
  return score;
}

/** Ordenação estável: maior prioridade primeiro, empate mantém ordem do servidor. */
export function orderQueueCodes<T extends QueueFinding>(
  findings: readonly T[],
  gradeLaunch: GradeLaunchFacts,
  todayLuanda: string,
): T[] {
  return findings
    .map((finding, index) => ({ finding, index, score: queuePriorityScore(finding, gradeLaunch, todayLuanda) }))
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .map(({ finding }) => finding);
}

export type GradeActivityEvent = {
  event_type: string;
  actor_id?: string | null;
  payload?: Record<string, unknown> | null;
  occurred_at?: string | null;
};

export type GroupedGradeActivity = {
  chave: string;
  professorId: string | null;
  pautas: number;
  eventos: number;
  ultimoEm: string | null;
};

/** NOTA_LANCADA_BATCH agrupado por professor (actor) — resumo, não uma notificação por nota. */
export function groupGradeActivity(events: readonly GradeActivityEvent[]): GroupedGradeActivity[] {
  const groups = new Map<string, GroupedGradeActivity & { pautaIds: Set<string> }>();
  for (const event of events) {
    if (event.event_type !== "NOTA_LANCADA_BATCH" && event.event_type !== "PAUTA_FECHADA") continue;
    const professorId = event.actor_id ?? null;
    const chave = `${event.event_type}:${professorId ?? "sem-professor"}`;
    const pautaId = String(event.payload?.turma_disciplina_id ?? event.payload?.avaliacao_id ?? "");
    const group = groups.get(chave) ?? {
      chave, professorId, pautas: 0, eventos: 0, ultimoEm: null, pautaIds: new Set<string>(),
    };
    group.eventos += 1;
    if (pautaId) group.pautaIds.add(pautaId);
    if (event.occurred_at && (!group.ultimoEm || event.occurred_at > group.ultimoEm)) group.ultimoEm = event.occurred_at;
    groups.set(chave, group);
  }
  return [...groups.values()]
    .map(({ pautaIds, ...rest }) => ({ ...rest, pautas: pautaIds.size }))
    .sort((a, b) => (b.ultimoEm ?? "").localeCompare(a.ultimoEm ?? ""));
}
