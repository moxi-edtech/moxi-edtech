import { z } from "zod";

// Institutional categories are not authorization roles. Keep the legacy keys for CRM projection.
export const contactRoles = {
  direcao: "Direcção", pedagogico: "Pedagógico", secretaria: "Secretaria",
  financeiro: "Financeiro", administrativo: "Administração", recursos_humanos: "Recursos Humanos", outro: "Outra área",
} as const;
export const suggestedAccessProfiles = {
  sem_acesso: "Sem acesso", admin_escola: "Administrador da escola", secretaria: "Secretaria",
  financeiro: "Financeiro", secretaria_financeiro: "Secretaria e financeiro",
  admin_financeiro: "Administração e financeiro", professor: "Professor",
} as const;
const optionalText = (max: number) => z.string().trim().max(max).optional().transform(v => v || undefined);
export type ContactRole = keyof typeof contactRoles;
export const schoolContactSchema = z.object({
  nome: z.string().trim().min(1).max(160),
  email: z.string().trim().toLowerCase().email().max(160),
  telefone: z.string().trim().min(1).max(40),
  funcao: z.enum(["direcao", "pedagogico", "secretaria", "financeiro", "administrativo", "recursos_humanos", "outro"]),
  cargo: optionalText(120),
  departamento: optionalText(120),
  // A request only; never use this field to assign roles, create users or grant permissions.
  perfil_sugerido: z.enum(["sem_acesso", "admin_escola", "secretaria", "financeiro", "secretaria_financeiro", "admin_financeiro", "professor"]).optional(),
});
export const schoolContactsSchema = z.array(schoolContactSchema).max(30).superRefine((items, ctx) => {
  const seen = new Set<string>();
  items.forEach((item, index) => {
    if (seen.has(item.email)) ctx.addIssue({code: "custom", path: [index, "email"], message: "Use um e-mail individual por pessoa."});
    seen.add(item.email);
  });
});
export type SchoolContact = z.infer<typeof schoolContactSchema>;
export const emptyContact = (): SchoolContact => ({nome:"", email:"", telefone:"", funcao:"secretaria"});
export function readSchoolContacts(value: unknown): SchoolContact[] {
  if (!value || typeof value !== "object") return [];
  const parsed = schoolContactsSchema.safeParse((value as Record<string, unknown>).contactos_primeiro_acesso ?? []);
  return parsed.success ? parsed.data : [];
}
export function contactPositionLabel(contact: SchoolContact): string {
  return contact.cargo || contactRoles[contact.funcao];
}

// Preserve legacy single-director prefill, but never select one of several directors
// or a contact whose requested profile contradicts the initial administrator role.
export function initialAdministratorContact(contacts: SchoolContact[]): SchoolContact | undefined {
  const directors = contacts.filter(c => c.funcao === "direcao");
  if (directors.length !== 1) return undefined;
  const director = directors[0];
  return director.perfil_sugerido === "admin_escola" ||
    (director.perfil_sugerido === undefined && !director.cargo && !director.departamento)
    ? director : undefined;
}

export function schoolYearOptions(year = new Date().getFullYear()) {
  return Array.from({length: 8}, (_, i) => year + 2 - i);
}
