import { SCHOOL_TIME_ZONE } from "@/lib/formatters";

/** O que os formulários do Financeiro partilham. */
export const CAMPO = "h-11 w-full rounded-xl border border-border bg-card px-3 text-sm text-foreground outline-none focus:ring-2 focus:ring-klasse-gold disabled:opacity-60";
export const hoje = () => new Intl.DateTimeFormat("sv-SE", { timeZone: SCHOOL_TIME_ZONE, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
/** Até ao dia 15 paga-se o mês que passou. `meses` vem do mais recente para trás. */
export const mesAPagar = (meses: readonly string[]) => Number(hoje().slice(8)) <= 15 ? meses[1]! : meses[0]!;
export const kz = (valor: number) => `${new Intl.NumberFormat("pt-AO", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(valor)} Kz`;
export const dataCurta = (dia: string) => dia.split("-").reverse().join("/");
export const erroDe = (erro: unknown, alternativa: string) => erro instanceof Error && erro.message ? erro.message : alternativa;

export async function lerResposta(resposta: Response, alternativa: string) {
  const corpo = await resposta.json().catch(() => null);
  if (!resposta.ok || !corpo?.ok) throw new Error(corpo?.error ?? alternativa);
  return corpo;
}
