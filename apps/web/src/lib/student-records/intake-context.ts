import { z } from "zod";
import { studentRecordPatchSchema } from "./contract";

/** Source declarations for one school year. These never confer academic status. */
export const intakeContextLabels = {
  escola_proveniencia: "Escola de proveniência",
  modalidade_ingresso: "Modalidade de ingresso",
  situacao_classe: "Situação nesta classe",
  lingua_estrangeira: "Língua estrangeira declarada",
  disciplina_opcional: "Opção declarada",
  dependencias_declaradas: "Dependências declaradas",
  processo_individual: "Processo individual declarado",
} as const;
export type IntakeContextKey = keyof typeof intakeContextLabels;
export const intakeContextKeys = Object.keys(intakeContextLabels) as IntakeContextKey[];
export type IntakeContextForm = Record<IntakeContextKey, string>;
const optionalText = z.string().trim().min(1).max(160).nullable().optional();
export const intakeContextSchema = z.object({
  escola_proveniencia: optionalText,
  modalidade_ingresso: optionalText,
  situacao_classe: optionalText,
  lingua_estrangeira: optionalText,
  disciplina_opcional: optionalText,
  dependencias_declaradas: optionalText,
  processo_individual: optionalText,
}).strict();
export type IntakeContextPatch = z.infer<typeof intakeContextSchema>;
export function readIntakeContext(value: unknown): IntakeContextForm {
  const row = value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
  return Object.fromEntries(intakeContextKeys.map(key => [key, typeof row[key] === "string" ? row[key] : ""])) as IntakeContextForm;
}
export function intakeContextChanges(current: IntakeContextForm, initial: IntakeContextForm): IntakeContextPatch {
  return Object.fromEntries(intakeContextKeys.filter(key => current[key] !== initial[key]).map(key => [key, current[key].trim() || null])) as IntakeContextPatch;
}
export function intakeContextFromSource(values: Partial<Record<IntakeContextKey,string>>) {
  return intakeContextSchema.safeParse(Object.fromEntries(intakeContextKeys.filter(key => values[key]?.trim()).map(key => [key, values[key]!.trim()])));
}


/** A missing/invalid projection is not an empty editable record. Strip unrelated RPC fields. */
export const studentIntakeProjectionSchema = z.object({
  ano_letivo: z.number().int().nullable(),
  student_record: studentRecordPatchSchema,
  source: z.enum(["admissao", "importacao", "multiplas", "conflito"]).optional(),
  conflict: z.boolean().optional(),
  declaration: intakeContextSchema,
}).transform(value => ({
  ...value,
  declaration: value.conflict || value.source === "conflito" ? {} : value.declaration,
}));
