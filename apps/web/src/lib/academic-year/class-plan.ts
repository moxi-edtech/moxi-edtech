import { z } from "zod";

export const CLASS_PLAN_ROLES = ["admin_escola", "admin", "staff_admin", "admin_financeiro", "diretor"] as const;
export function canPrepareSchoolClasses(role: unknown, tenantType: unknown): boolean {
  return tenantType === "k12" && typeof role === "string" && CLASS_PLAN_ROLES.some((r) => r === role.trim().toLowerCase());
}

export const CLASS_PLAN_SHIFTS = ["Manhã", "Tarde", "Noite"] as const;
export const classPlanRow = z.object({
  classe_id: z.string().uuid(),
  nome: z.string().trim().min(1).max(100),
  turno: z.enum(CLASS_PLAN_SHIFTS),
  sala: z.string().trim().max(50),
  vagas: z.number().int().min(1).max(999),
}).strict();
export type ClassPlanRow = z.infer<typeof classPlanRow>;
export type ClassPlanClass = { id: string; nome: string; curso: string };
export function classPlanKey(row: ClassPlanRow) {
  return JSON.stringify([row.classe_id, row.turno, row.nome.trim().toLowerCase()]);
}
export const classPlanWrite = z.object({
  ano: z.number().int().min(2000).max(2100),
  rev: z.number().int().nonnegative(),
  turmas: z.array(classPlanRow).max(300),
}).strict().refine(({ turmas }) => new Set(turmas.map(classPlanKey)).size === turmas.length, {
  message: "Há turmas repetidas na mesma classe e turno.",
});
export function mapClassPlanShift(value: string | null): ClassPlanRow["turno"] | null {
  const shift = value?.toLowerCase().trim();
  if (shift === "m" || shift === "manhã" || shift === "manha") return "Manhã";
  if (shift === "t" || shift === "tarde") return "Tarde";
  if (shift === "n" || shift === "noite") return "Noite";
  return null;
}
