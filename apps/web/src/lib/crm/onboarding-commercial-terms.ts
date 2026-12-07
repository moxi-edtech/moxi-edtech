import { z } from "zod";

export const commercialPlans = { essencial: "Essencial", profissional: "Profissional", premium: "Premium" } as const;
const amount = z.number().int().min(0).max(100_000_000);

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(value => {
  const parsed = new Date(value + "T00:00:00Z");
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}, "Data inválida");
export const contractCalendarSchema = z.object({
  inicio: isoDate, meses: z.number().int().min(1).max(60), primeiro_vencimento: isoDate,
}).strict().refine(value => value.primeiro_vencimento >= value.inicio, "O primeiro vencimento não pode anteceder o contrato");
export const commercialTermsSchema = z.object({
  plano: z.enum(["essencial", "profissional", "premium"]),
  mensalidade_kz: amount,
  taxa_ativacao_kz: amount,
  dias_teste: z.number().int().min(0).max(30),
  calendario_contrato: contractCalendarSchema.nullish(),
}).strict().superRefine((terms, ctx) => {
  const c = terms.calendario_contrato;
  if (!c) return;
  const start = new Date(c.inicio + "T00:00:00Z");
  const earliest = new Date(start); earliest.setUTCDate(start.getUTCDate()+terms.dias_teste);
  const end = new Date(start); end.setUTCDate(1); end.setUTCMonth(start.getUTCMonth()+c.meses);
  const last = new Date(end); last.setUTCMonth(end.getUTCMonth()+1,0);
  end.setUTCDate(Math.min(start.getUTCDate(),last.getUTCDate()));
  const due = new Date(c.primeiro_vencimento + "T00:00:00Z");
  if (due<earliest || due>=end) ctx.addIssue({code:z.ZodIssueCode.custom,path:["calendario_contrato","primeiro_vencimento"],message:"Confere o primeiro vencimento e a duração do contrato."});
});

export type CommercialTerms = z.infer<typeof commercialTermsSchema>;
export const formatCommercialKz = (amount: number) => `${new Intl.NumberFormat("pt-AO").format(amount)} Kz`;

export function readCommercialTerms(value: unknown): CommercialTerms | null {
  const parsed = commercialTermsSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}
