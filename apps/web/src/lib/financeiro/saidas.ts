import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

const REGISTAM = ["financeiro", "secretaria_financeiro", "admin_financeiro", "admin", "admin_escola", "staff_admin"];

/** Os mesmos papéis que a base aceita; a base decide sempre por si. */
export const podeRegistarSaidas = (papeis: readonly string[]) => papeis.some((papel) => REGISTAM.includes(papel));
export const podeVerSaidas = (papeis: readonly string[]) => podeRegistarSaidas(papeis) || papeis.includes("diretor");

/** Só o dinheiro do caixa é descontado no fecho diário. */
export const METODOS_SAIDA = [
  { id: "cash", label: "Dinheiro do caixa" },
  { id: "transfer", label: "Transferência" },
  { id: "tpa", label: "TPA" },
  { id: "mcx", label: "Multicaixa Express" },
] as const;

export const SAIDAS_POR_PAGINA = 50;

export type Saida = {
  id: string;
  dia: string;
  valor: number;
  motivo: string;
  metodo: string;
  temRecibo: boolean;
  por: string | null;
  anulada: string | null;
};
export type SaidasDoMes = { saidas: Saida[]; haMais: boolean; saiu: number; quantidade: number; entrou: number | null; podeRegistar: boolean };

const dataReal = (valor: string) => {
  const data = new Date(`${valor}T00:00:00Z`);
  return Number.isFinite(data.getTime()) && data.toISOString().slice(0, 10) === valor;
};

export const motivoSchema = z.string().trim().min(3).max(160);
export const mesSchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);
export const novaSaidaSchema = z.object({
  escolaId: z.string().min(1),
  pedido: z.string().uuid().transform((valor) => valor.toLowerCase()),
  dia: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(dataReal),
  valor: z.string().regex(/^\d{1,10}(\.\d{1,2})?$/).transform(Number).refine((valor) => valor > 0),
  motivo: motivoSchema,
  metodo: z.enum(["cash", "transfer", "tpa", "mcx"]),
});

/** O único total de "Saídas do mês": o do cartão e o do ecrã que ele abre. `mes` é AAAA-MM-01. */
export async function lerSaidasDoMes(supabase: SupabaseClient<any>, escolaId: string, mes: string) {
  const { data, error } = await supabase.rpc("financeiro_saidas_do_mes", { p_escola_id: escolaId, p_mes: mes });
  if (error || !data) throw error ?? new Error("Total indisponível");
  return { total: Number(data.total), quantidade: Number(data.quantidade) };
}

/** Entrou menos saiu, em cêntimos. Sem uma das partes não há saldo. */
export const saldoDoMes = (entrou: number | null, saiu: number) => entrou === null ? null : (Math.round(entrou * 100) - Math.round(saiu * 100)) / 100;
