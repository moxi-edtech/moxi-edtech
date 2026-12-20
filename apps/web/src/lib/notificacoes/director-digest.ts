import type { SetupGradeLaunchSnapshot } from "../setupStateContract";
import { gradeLaunchDaysToDeadline } from "../assist/grade-launch";

/**
 * Digest por e-mail aos directores — desenho gated, desligado por omissão.
 * Nada é enviado sem: gate ligado + opt-in do utilizador/escola + outbox.
 * O envio real reutiliza sendMail (Resend) via outbox existente; esta lib
 * só decide e constrói, com chave de idempotência estável por período.
 */

export type DirectorDigestCadence = "diario" | "semanal" | "alerta_prazo";

export type DirectorDigestPreference = {
  /** Opt-in explícito; ausência = não enviar. */
  enabled: boolean;
  cadence: DirectorDigestCadence;
};

export type DirectorDigestPlan = {
  send: boolean;
  reason: "gate_off" | "opt_out" | "sem_pendencias" | "fora_da_janela" | "enviar";
  idempotencyKey: string | null;
  subject: string | null;
  text: string | null;
};

export function planDirectorDigest(args: {
  gateEnabled: boolean;
  preference: DirectorDigestPreference | null | undefined;
  escolaId: string;
  destinatarioId: string;
  gradeLaunch: SetupGradeLaunchSnapshot | null | undefined;
  todayLuanda: string;
  /** Dia da semana Luanda 0=domingo..6=sábado, para cadência semanal (segunda). */
  weekdayLuanda: number;
  dashboardUrl?: string | null;
}): DirectorDigestPlan {
  const no = (reason: DirectorDigestPlan["reason"]): DirectorDigestPlan =>
    ({ send: false, reason, idempotencyKey: null, subject: null, text: null });
  if (!args.gateEnabled) return no("gate_off");
  if (!args.preference?.enabled) return no("opt_out");
  const gl = args.gradeLaunch;
  const pending = gl ? gl.por_concluir + gl.notas_pendentes : 0;
  if (!gl || pending <= 0) return no("sem_pendencias");
  const days = gradeLaunchDaysToDeadline(gl.prazo_efectivo_em, args.todayLuanda);
  const cadence = args.preference.cadence;
  if (cadence === "semanal" && args.weekdayLuanda !== 1) return no("fora_da_janela");
  if (cadence === "alerta_prazo" && (days === null || days > 7)) return no("fora_da_janela");

  // Idempotência: um digest por destinatário/escola/trimestre/dia (alerta: por marco de prazo).
  const marco = cadence === "alerta_prazo"
    ? (days !== null && days < 0 ? "expirado" : days === 0 ? "hoje" : days !== null && days <= 1 ? "1d" : days !== null && days <= 3 ? "3d" : "7d")
    : args.todayLuanda;
  const idempotencyKey = `director-digest:${args.escolaId}:${args.destinatarioId}:${gl.trimestre}:${cadence}:${marco}`;
  const prazo = days === null ? ""
    : days < 0 ? ` O prazo terminou há ${-days} ${-days === 1 ? "dia" : "dias"}.`
    : days === 0 ? " O prazo termina hoje."
    : ` Faltam ${days} ${days === 1 ? "dia" : "dias"} para o prazo.`;
  const professores = gl.professores_faltam
    ? ` ${gl.professores_faltam} ${gl.professores_faltam === 1 ? "professor por terminar" : "professores por terminar"}.`
    : "";
  return {
    send: true,
    reason: "enviar",
    idempotencyKey,
    subject: `KLASSE — Notas do ${gl.trimestre}.º trimestre: ${pending} ${pending === 1 ? "pauta por concluir" : "pautas por concluir"}`,
    text: [
      `Conclusão das notas do ${gl.trimestre}.º trimestre: ${gl.concluidas} concluídas, ${pending} por concluir.${professores}${prazo}`,
      args.dashboardUrl ? `Ver quem falta: ${args.dashboardUrl}` : null,
    ].filter(Boolean).join("\n\n"),
  };
}
