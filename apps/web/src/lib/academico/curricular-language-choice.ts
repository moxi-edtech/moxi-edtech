import { z } from "zod";

export const languageChoiceSchema = z.object({
  action: z.literal("define_languages"),
  curriculum_id: z.string().uuid(),
  choices: z.record(z.string().uuid(), z.enum(["en", "fr"])),
}).strict().refine(value => Object.keys(value.choices).length > 0 && Object.keys(value.choices).length <= 64);

export function genericSubjectKind(name: string): "language" | "language2" | "option" | null {
  const norm = name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().replace(/\s+/g, " ").toLowerCase();
  if (norm === "lingua estrangeira" || norm === "lingua estrangeira i") return "language";
  if (norm === "lingua estrangeira ii") return "language2";
  if (norm === "opcao") return "option";
  return null;
}

export function completeLanguageChoices(ids: readonly string[], choices: Record<string, string>, dual: boolean) {
  return ids.length > 0 && ids.length <= 64 && new Set(ids).size === ids.length
    && Object.keys(choices).length === ids.length
    && ids.every(id => dual ? choices[id] === "en" : ["en", "fr"].includes(choices[id] ?? ""));
}

export function languageChoiceError(code: string | undefined, message: string | undefined) {
  if (code === "42501" && message !== "permission denied for function curriculo_language_transition_v1")
    return { status: 403, error: "Não tem permissão para alterar estas turmas." };
  if (code === "42501" || code === "PGRST202" || code === "42883")
    return { status: 503, error: "Ainda não é possível guardar esta escolha." };
  if (code === "PT409" || code === "40001")
    return { status: 409, error: "O currículo foi actualizado. Volte a tentar." };
  if (code === "23514")
    return { status: 409, error: "Não foi possível alterar a disciplina sem afectar os registos da turma." };
  if (code === "22023")
    return { status: 400, error: "Seleccione uma opção válida para cada turma." };
  return { status: 500, error: "Não foi possível guardar as escolhas." };
}
