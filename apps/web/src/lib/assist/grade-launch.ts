import type { SetupBlocker, SetupGradeLaunchSnapshot } from "../setupStateContract";

/**
 * Regra declarada de escalada do lançamento de notas:
 * - sem prazo_efectivo_em real, ou prazo a mais de 7 dias: advisory
 *   (visível no Estado/fila quando pedido, nunca sugestão ambiente);
 * - prazo real a 7 dias ou menos, ou já passado, com pautas por concluir:
 *   pendente e elegível para sugestão ambiente discreta.
 * Nenhum limiar silencioso além desta regra; nomes nunca aqui, só contagens.
 */
export const GRADE_LAUNCH_AMBIENT_WINDOW_DAYS = 7;

export function gradeLaunchDaysToDeadline(prazo: string | null, todayLuanda: string): number | null {
  if (!prazo) return null;
  const deadline = prazo.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(deadline) || !/^\d{4}-\d{2}-\d{2}$/.test(todayLuanda)) return null;
  const ms = Date.parse(deadline + "T00:00:00Z") - Date.parse(todayLuanda + "T00:00:00Z");
  return Number.isFinite(ms) ? Math.round(ms / 86400000) : null;
}

export function gradeLaunchFinding(
  snapshot: SetupGradeLaunchSnapshot,
  todayLuanda: string,
): SetupBlocker | null {
  const pending = snapshot.por_concluir + snapshot.notas_pendentes;
  if (!Number.isSafeInteger(pending) || pending <= 0) return null;
  const days = gradeLaunchDaysToDeadline(snapshot.prazo_efectivo_em, todayLuanda);
  const urgent = days !== null && days <= GRADE_LAUNCH_AMBIENT_WINDOW_DAYS;
  const pautas = pending === 1 ? "1 pauta por concluir" : `${pending} pautas por concluir`;
  const professores = snapshot.professores_faltam != null && snapshot.professores_faltam > 0
    ? snapshot.professores_faltam === 1 ? " · 1 professor por terminar" : ` · ${snapshot.professores_faltam} professores por terminar`
    : "";
  const prazo = days === null ? ""
    : days < 0 ? ` · prazo terminou há ${-days} ${-days === 1 ? "dia" : "dias"}`
    : days === 0 ? " · prazo termina hoje"
    : ` · faltam ${days} ${days === 1 ? "dia" : "dias"} para o prazo`;
  return {
    code: "GRADES_LAUNCH_PENDING",
    area: "academico",
    severity: urgent ? "high" : "medium",
    advisory: !urgent,
    title: `Notas do ${snapshot.trimestre}.º trimestre por concluir`,
    detail: `${pautas}${professores}${prazo}.`,
  };
}
