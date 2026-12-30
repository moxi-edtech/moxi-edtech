/** Etapas que a equipa conclui à mão. As restantes concluem-se com os documentos da escola. */
export const manualStepCodes = ["config", "treinamento", "live"] as const;
export type ManualStepCode = (typeof manualStepCodes)[number];
export type ActivationStep = { id: string; step_code: string; title: string; status: string };

const order = ["diagnostico", "planilhas", "validacao", ...manualStepCodes] as string[];
const position = (code: string) => (order.includes(code) ? order.indexOf(code) : order.length);
export const sortSteps = <T extends ActivationStep>(steps: readonly T[]): T[] =>
  [...steps].sort((a, b) => position(a.step_code) - position(b.step_code));

/** Só a próxima etapa manual pode ser concluída e só a última concluída pode ser reaberta. */
export function manualStepActions(steps: readonly ActivationStep[]): { complete: ManualStepCode | null; reopen: ManualStepCode | null } {
  const status = (code: string) => steps.find(step => step.step_code === code)?.status;
  return {
    complete: manualStepCodes.find(code => status(code) !== undefined && status(code) !== "concluido") ?? null,
    reopen: [...manualStepCodes].reverse().find(code => status(code) === "concluido") ?? null,
  };
}

/** O que falta para "Preparar escola"; null quando está tudo pronto. */
export function activationBlocker(input: { steps: readonly ActivationStep[]; structureRequired: boolean; structureReviewed: boolean }): string | null {
  const pending = sortSteps(input.steps).filter(step => step.status !== "concluido");
  if (!input.steps.length) return "As etapas de preparação ainda não estão disponíveis.";
  if (pending.some(step => !(manualStepCodes as readonly string[]).includes(step.step_code))) return "Valide os documentos enviados pela escola.";
  if (pending.length) return `Conclua: ${pending.map(step => step.title).join(", ")}.`;
  if (input.structureRequired && !input.structureReviewed) return "Confira e confirme a estrutura da escola.";
  return null;
}
