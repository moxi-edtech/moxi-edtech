import type { Prova, ProvaRevisao } from "./schema";

export type RevisionPermissions = {
  author?: boolean;
  admin?: boolean;
  reviewOnly?: boolean;
  revisionAvailable?: boolean;
  userId?: string;
};

/** Presentation only: the canonical writer revalidates authority on every action. */
export function revisionActions(permissions: RevisionPermissions | null, prova: Prova | null, revisao: ProvaRevisao | null) {
  const available = Boolean(permissions?.revisionAvailable && prova?.estado === "aprovada");
  const competent = Boolean(permissions?.admin);
  const proposer = Boolean(permissions?.author || competent);
  return {
    available,
    canStart: available && !revisao && proposer,
    canEdit: available && revisao?.estado === "revisao_rascunho" && proposer,
    canSubmit: available && revisao?.estado === "revisao_rascunho" && proposer,
    canPublish: available && Boolean(revisao) && competent &&
      (revisao?.estado === "revisao_em_revisao" || revisao?.autor_id === permissions?.userId),
    canReturn: available && revisao?.estado === "revisao_em_revisao" && competent,
    canDiscard: available && Boolean(revisao) && (competent || revisao?.autor_id === permissions?.userId),
  };
}

export function revisionStateLabel(estado: ProvaRevisao["estado"] | null | undefined): string | null {
  if (estado === "revisao_rascunho") return "Revisão em curso";
  if (estado === "revisao_em_revisao") return "Revisão submetida";
  return null;
}

/** Operational Portuguese for writer errors; never expose internal codes. */
export function revisionErrorMessage(code: string | undefined, message: string | undefined): string | null {
  switch (message) {
    case "provas_revisao_disabled":
      return "A edição de provas publicadas ainda não está activa nesta escola.";
    case "prova_ja_realizada":
      return "Esta prova já foi realizada e já não pode ser alterada.";
    case "revisao_inexistente":
      return "Já não existe uma revisão pendente. Reabra a prova.";
    case "revisao_pendente":
      return "Existe uma revisão pendente. Publique ou descarte a revisão antes de arquivar.";
    case "prova_agendada_contexto_fixo":
      return "Esta prova já está agendada: o tipo, a duração e a data não podem mudar na revisão.";
    case "empty_exam_group":
      return "Adicione perguntas a todos os grupos antes de continuar.";
    case "pedagogical_review_requires_submission":
      return "A revisão precisa de ser submetida para aprovação antes de ser publicada.";
    case "invalid_state":
      return "A prova já não está neste estado. Reabra a versão mais recente.";
    case "invalid_action":
      return "A edição de provas publicadas ainda não está disponível nesta escola.";
    default:
      return code === "40001" ? "A prova foi alterada. Reabra a versão mais recente." : null;
  }
}
