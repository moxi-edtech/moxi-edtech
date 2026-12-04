import { z } from "zod";

export const contactRoles = { direcao: "Director-geral", pedagogico: "Director pedagógico", secretaria: "Secretaria", financeiro: "Financeiro", administrativo: "Administração" } as const;
export type ContactRole = keyof typeof contactRoles;
export const schoolContactSchema = z.object({
  nome: z.string().trim().min(1).max(160),
  email: z.string().trim().toLowerCase().email().max(160),
  telefone: z.string().trim().min(1).max(40),
  funcao: z.enum(["direcao", "pedagogico", "secretaria", "financeiro", "administrativo"]),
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
export function schoolYearOptions(year = new Date().getFullYear()) {
  return Array.from({length: 8}, (_, i) => year + 2 - i);
}
