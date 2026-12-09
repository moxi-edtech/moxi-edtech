import type { Role } from "@/lib/authz";

// Keep the exact existing reopening authority. Plan review additionally has
// a legacy diretor role; do not expand that authority through this surface.
export const ACADEMIC_ACTION_ROLES = ["secretaria", "admin_secretaria", "admin_escola", "admin", "staff_admin", "admin_financeiro"] as const satisfies readonly Role[];

export const ACTION_PORTALS = ["admin", "operacoes", "secretaria", "financeiro"] as const;
export type ActionPortal = typeof ACTION_PORTALS[number];

export type AcademicActionCounts = {
  escolaId: string;
  userId: string;
  reabertura: number | null;
  planos: number | null;
  documentos: number | null;
  provas: number | null;
  fechos: number | null;
  academicAuthorized: boolean;
  examAuthorized: boolean;
};

export function isActionCount(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

export function academicDecisionQuery(escolaId?: string, userId?: string, pendingOnly = false) {
  const query = new URLSearchParams();
  if (escolaId) query.set("school", escolaId);
  if (userId) query.set("actor", userId);
  if (pendingOnly) query.set("pending", "1");
  return query;
}
