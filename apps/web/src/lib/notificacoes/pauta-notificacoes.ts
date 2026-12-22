import "server-only";
import { dispatchDirectorNotificacao } from "./dispatchDirectorNotificacao";
import { dispatchProfessorNotificacao } from "./dispatchProfessorNotificacao";

/**
 * Dois casos da pauta trimestral (David 22/12): alunos novos sem notas
 * (pauta revalidada/pendente) e pauta disponível para baixar.
 * Destinatários: Director Geral (admin_financeiro) + Director Pedagógico
 * + professor da pauta. Agrupado por pauta+trimestre com TTL 24h nos
 * dispatchers — nunca um aviso por aluno nem por nota. Canal existente
 * in-app+push; e-mail continua só no digest agrupado por marco (custo).
 */
export type PautaNotificacaoCaso = "alunos_novos" | "disponivel";

export async function dispatchPautaNotificacao(args: {
  supabase?: any;
  escolaId: string;
  caso: PautaNotificacaoCaso;
  turmaDisciplinaId: string;
  trimestre: number;
  turmaNome: string;
  disciplinaNome: string;
  professorUserId?: string | null;
  alunosNovos?: number | null;
  actionUrl: string;
  actorId?: string | null;
}) {
  const sufixo = `${args.turmaDisciplinaId}:${args.trimestre}`;
  const directorKey = args.caso === "alunos_novos"
    ? "PAUTA_ALUNOS_NOVOS_SEM_NOTAS" as const
    : "PAUTA_TRIMESTRAL_DISPONIVEL" as const;
  const results = await Promise.allSettled([
    dispatchDirectorNotificacao({
      supabase: args.supabase, escolaId: args.escolaId, key: directorKey,
      params: {
        trimestre: args.trimestre, turmaNome: args.turmaNome,
        disciplinaNome: args.disciplinaNome, alunosNovos: args.alunosNovos,
        actionUrl: args.actionUrl,
      },
      actorId: args.actorId ?? null, agrupamentoSufixo: sufixo,
    }),
    args.professorUserId
      ? dispatchProfessorNotificacao({
          supabase: args.supabase, escolaId: args.escolaId, key: directorKey,
          params: {
            trimestre: args.trimestre, turmaNome: args.turmaNome,
            disciplinaNome: args.disciplinaNome, alunosNovos: args.alunosNovos,
            actionUrl: args.actionUrl,
          },
          recipientIds: [args.professorUserId],
          actorId: args.actorId ?? null, agrupamentoSufixo: sufixo,
        })
      : Promise.resolve({ ok: true, notified: 0 }),
  ]);
  return results.map((r) => r.status === "fulfilled" ? r.value : { ok: false, reason: "dispatch_failed" });
}
