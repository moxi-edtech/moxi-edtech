import { z } from "zod";

/** Permanent student metadata. Academic choices and financial status are not profile fields. */
export const studentRecordFields = [
  "documento_data_emissao",
  "documento_data_validade",
  "documento_local_emissao",
  "encarregado_profissao",
] as const;
export type StudentRecordField = typeof studentRecordFields[number];
export type StudentRecordForm = Record<StudentRecordField, string>;

function isDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || value.slice(0, 4) < "1900") return false;
  const date = new Date(value + "T00:00:00Z");
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

const optionalDate = z.string().refine(isDate, "Data inválida.").nullable().optional();
const optionalText = z.string().trim().min(1).max(120).nullable().optional();

export const studentRecordPatchSchema = z.object({
  documento_data_emissao: optionalDate,
  documento_data_validade: optionalDate,
  documento_local_emissao: optionalText,
  encarregado_profissao: optionalText,
}).strict().superRefine((data, ctx) => {
  if (data.documento_data_emissao && data.documento_data_validade &&
      data.documento_data_emissao > data.documento_data_validade) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["documento_data_validade"], message: "A validade não pode anteceder a emissão." });
  }
});
export type StudentRecordPatch = z.infer<typeof studentRecordPatchSchema>;

/** Read only known keys; ignore unrelated extension data and malformed legacy values. */
export function readStudentRecord(extras: unknown): StudentRecordForm {
  const root = extras && typeof extras === "object" && !Array.isArray(extras) ? extras as Record<string, unknown> : {};
  const record = root.student_record_v1;
  const values = record && typeof record === "object" && !Array.isArray(record) ? record as Record<string, unknown> : {};
  return Object.fromEntries(studentRecordFields.map(key => [
    key, typeof values[key] === "string" ? values[key] : "",
  ])) as StudentRecordForm;
}

/** Only changed keys are sent; null explicitly clears a value, omission preserves it. */
export function studentRecordChanges(current: StudentRecordForm, initial: StudentRecordForm): StudentRecordPatch {
  return Object.fromEntries(studentRecordFields
    .filter(key => current[key] !== initial[key])
    .map(key => [key, current[key].trim() || null])) as StudentRecordPatch;
}

export function studentRecordPatch(current: StudentRecordForm, initial: StudentRecordForm): StudentRecordPatch {
  return studentRecordPatchSchema.parse(studentRecordChanges(current, initial));
}
