import { z } from "zod";

export const commercialPlans = { essencial: "Essencial", profissional: "Profissional", premium: "Premium" } as const;
const amount = z.number().int().min(0).max(100_000_000);

export const commercialTermsSchema = z.object({
  plano: z.enum(["essencial", "profissional", "premium"]),
  mensalidade_kz: amount,
  taxa_ativacao_kz: amount,
  dias_teste: z.number().int().min(0).max(30),
}).strict();

export type CommercialTerms = z.infer<typeof commercialTermsSchema>;
export const formatCommercialKz = (amount: number) => `${new Intl.NumberFormat("pt-AO").format(amount)} Kz`;

export function readCommercialTerms(value: unknown): CommercialTerms | null {
  const parsed = commercialTermsSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}
