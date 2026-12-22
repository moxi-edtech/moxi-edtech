import type { Gatilho, Prioridade, TipoNotificacao } from "@/hooks/useNotificacoes";

/**
 * Notificações académicas para Director Geral e Director Pedagógico.
 * Todas as chaves são académicas: o DP nunca recebe financeiro por aqui.
 * Sem nomes de alunos; professor/turma/disciplina só quando o evento os traz.
 */
export type DirectorNotificacaoKey =
  | "NOTAS_PRAZO_PROXIMO"
  | "NOTAS_PRAZO_EXPIRADO"
  | "NOTAS_CONCLUIDAS"
  | "REABERTURA_PEDIDA"
  | "REABERTURA_DECIDIDA"
  | "PAUTA_ALUNOS_NOVOS_SEM_NOTAS"
  | "PAUTA_TRIMESTRAL_DISPONIVEL";

export type DirectorNotificacaoParams = {
  trimestre?: number | null;
  pautasPendentes?: number | null;
  professoresFaltam?: number | null;
  diasParaPrazo?: number | null;
  professorNome?: string | null;
  turmaNome?: string | null;
  disciplinaNome?: string | null;
  decisao?: string | null;
  alunosNovos?: number | null;
  actionUrl?: string | null;
};

export type DirectorNotificacaoPayload = {
  titulo: string;
  corpo: string | null;
  prioridade: Prioridade;
  action_label: string | null;
  action_url: string | null;
  gatilho: Gatilho;
  tipo: TipoNotificacao;
  agrupamento_chave: string;
};

const plural = (n: number, um: string, muitos: string) => `${n} ${n === 1 ? um : muitos}`;

export function buildDirectorNotificacao(
  key: DirectorNotificacaoKey,
  params: DirectorNotificacaoParams = {},
): DirectorNotificacaoPayload {
  const trim = params.trimestre ? ` do ${params.trimestre}.º trimestre` : "";
  const contexto = [params.turmaNome, params.disciplinaNome].filter(Boolean).join(" · ");
  switch (key) {
    case "NOTAS_PRAZO_PROXIMO": {
      const dias = params.diasParaPrazo ?? 0;
      return {
        titulo: `Prazo de lançamento de notas${trim} a terminar`,
        corpo: [
          dias <= 0 ? "O prazo termina hoje." : `Faltam ${plural(dias, "dia", "dias")}.`,
          params.pautasPendentes ? `${plural(params.pautasPendentes, "pauta por concluir", "pautas por concluir")}.` : null,
          params.professoresFaltam ? `${plural(params.professoresFaltam, "professor por terminar", "professores por terminar")}.` : null,
        ].filter(Boolean).join(" "),
        prioridade: dias <= 1 ? "urgente" : "aviso",
        action_label: "Ver quem falta",
        action_url: params.actionUrl ?? null,
        gatilho: "S", tipo: "A",
        agrupamento_chave: `notas_prazo_proximo:${params.trimestre ?? "actual"}`,
      };
    }
    case "NOTAS_PRAZO_EXPIRADO":
      return {
        titulo: `Prazo de lançamento de notas${trim} terminou`,
        corpo: params.pautasPendentes
          ? `${plural(params.pautasPendentes, "pauta continua por concluir", "pautas continuam por concluir")}.`
          : "Ainda há pautas por concluir.",
        prioridade: "urgente",
        action_label: "Ver quem falta",
        action_url: params.actionUrl ?? null,
        gatilho: "S", tipo: "A",
        agrupamento_chave: `notas_prazo_expirado:${params.trimestre ?? "actual"}`,
      };
    case "NOTAS_CONCLUIDAS":
      return {
        titulo: `Lançamento de notas${trim} concluído`,
        corpo: "Todas as pautas accionáveis estão concluídas.",
        prioridade: "info",
        action_label: "Ver conclusão",
        action_url: params.actionUrl ?? null,
        gatilho: "S", tipo: "I",
        agrupamento_chave: `notas_concluidas:${params.trimestre ?? "actual"}`,
      };
    case "REABERTURA_PEDIDA":
      return {
        titulo: "Pedido de reabertura de notas por decidir",
        corpo: [params.professorNome, contexto].filter(Boolean).join(" · ") || null,
        prioridade: "aviso",
        action_label: "Decidir",
        action_url: params.actionUrl ?? null,
        gatilho: "H", tipo: "A",
        agrupamento_chave: "reabertura_pedida",
      };
    case "PAUTA_ALUNOS_NOVOS_SEM_NOTAS":
      return {
        titulo: `Alunos novos sem notas${trim}`,
        corpo: [contexto || null, params.alunosNovos ? `${plural(params.alunosNovos, "aluno novo sem notas", "alunos novos sem notas")}. A pauta voltou a pendente.` : "A pauta voltou a pendente."].filter(Boolean).join(" · "),
        prioridade: "aviso", action_label: "Lançar notas",
        action_url: params.actionUrl ?? null, gatilho: "S", tipo: "A",
        agrupamento_chave: `pauta_alunos_novos:${params.trimestre ?? "actual"}`,
      };
    case "PAUTA_TRIMESTRAL_DISPONIVEL":
      return {
        titulo: `Pauta trimestral${trim} disponível para baixar`,
        corpo: contexto || null,
        prioridade: "info", action_label: "Baixar pauta",
        action_url: params.actionUrl ?? null, gatilho: "S", tipo: "I",
        agrupamento_chave: `pauta_disponivel:${params.trimestre ?? "actual"}`,
      };
    case "REABERTURA_DECIDIDA":
      return {
        titulo: `Reabertura de notas ${params.decisao === "APROVADO" ? "aprovada" : "decidida"}`,
        corpo: contexto || null,
        prioridade: "info",
        action_label: "Ver aprovações",
        action_url: params.actionUrl ?? null,
        gatilho: "H", tipo: "I",
        agrupamento_chave: "reabertura_decidida",
      };
  }
}

/**
 * Papéis que recebem: DG e DP da escola. DP só académico — todas as chaves acima são.
 * Hoje o perfil Director Geral é admin_financeiro (David 22/12; nenhuma
 * escola activa tem vínculo diretor, e admin_escola não é o DG — contas QA
 * incluídas). financeiro (sem admin_) é outro papel e fica fora. Dedupe em
 * filterDirectorRecipients: quem acumula papéis recebe uma vez.
 */
export const DIRECTOR_ROLES = ["diretor", "admin_financeiro", "diretor_pedagogico"] as const;

export function filterDirectorRecipients<T extends { user_id: string; role?: string | null }>(
  recipients: readonly T[],
  actorId?: string | null,
): T[] {
  const seen = new Set<string>();
  return recipients.filter((r) => {
    if (!r.user_id || r.user_id === actorId || seen.has(r.user_id)) return false;
    if (r.role && !(DIRECTOR_ROLES as readonly string[]).includes(r.role)) return false;
    seen.add(r.user_id);
    return true;
  });
}

