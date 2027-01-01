import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { SCHOOL_STAFF_DISPLAY_LABELS } from "@/lib/auth/institutional-staff";

export const FILTROS_FUNCIONARIOS = [
  { id: "actuais", label: "Actuais" },
  { id: "por_definir", label: "Sem salário definido" },
  { id: "sairam", label: "Já saíram" },
] as const;
export type FiltroFuncionarios = (typeof FILTROS_FUNCIONARIOS)[number]["id"];

export const TIPOS_SALARIO = [
  { id: "mes", label: "Por mês" },
  { id: "hora", label: "Por hora" },
] as const;

export type Salario = { tipo: "mes" | "hora"; valor: number; desde: string };
/** `id` é null enquanto a pessoa só tem conta no KLASSE e nenhuma ficha. */
export type Funcionario = {
  id: string | null; userId: string | null; nome: string; funcao: string | null; papel: string | null;
  entrada: string | null; saida: string | null; versao: number; salario: Salario | null; historico: Salario[];
};
export type ListaFuncionarios = { gere: boolean; encontrados: number; pessoas: number; porDefinir: number; porHora: number; porMes: number; linhas: Funcionario[] };

const PAPEIS: Record<string, string> = {
  ...SCHOOL_STAFF_DISPLAY_LABELS, admin: "Administração", staff_admin: "Administração", admin_secretaria: "Secretaria", admin_secretario: "Secretaria",
  financeiro: "Financeiro", secretaria_financeiro: "Secretaria e Financeiro", professor: "Professor",
};
export const funcaoDe = (pessoa: Pick<Funcionario, "funcao" | "papel">) => pessoa.funcao ?? (pessoa.papel ? PAPEIS[pessoa.papel] ?? null : null);

const dia = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((valor) => {
  const data = new Date(`${valor}T00:00:00Z`);
  return Number.isFinite(data.getTime()) && data.toISOString().slice(0, 10) === valor;
});

const inicio = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/).transform((mes) => `${mes}-01`);

export const fichaSchema = z.object({
  escolaId: z.string().min(1),
  id: z.string().uuid(),
  userId: z.string().uuid().nullable(),
  versao: z.number().int().min(0),
  nome: z.string().trim().max(160),
  funcao: z.string().trim().max(80).transform((valor) => valor || null),
  entrada: dia.nullable(),
  saida: dia.nullable(),
  salario: z.object({
    tipo: z.enum(["mes", "hora"]),
    valor: z.string().regex(/^\d{1,10}(\.\d{1,2})?$/).transform(Number).refine((valor) => valor > 0),
    desde: inicio,
    /** Início do salário que este vem corrigir; null quando é um aumento. */
    corrige: inicio.nullable(),
  }).nullable(),
}).refine((ficha) => ficha.userId || ficha.nome.length >= 3)
  .refine((ficha) => !ficha.entrada || !ficha.saida || ficha.saida >= ficha.entrada);

/** Quem pode ver decide-se na base; sem resposta, não se mostra. */
export async function podeVerSalarios(supabase: SupabaseClient<any>, escolaId: string) {
  const { data, error } = await supabase.rpc("salarios_acesso", { p_escola_id: escolaId });
  return !error && (data === "gere" || data === "ver");
}

export const SALARIOS_POR_PAGINA = 50;
/** Pessoas num só pagamento; as restantes pagam-se a seguir. */
export const SALARIOS_POR_PAGAMENTO = 500;
/** `horas` é a sugestão do ponto dos professores; null quando não há registo ou o salário é mensal. */
export type SalarioDoMes = {
  id: string; nome: string; funcao: string | null; papel: string | null; tipo: "mes" | "hora" | null; valor: number | null;
  horas: number | null; pago: { valor: number; horas: number | null; dia: string } | null;
};
export type FolhaDoMes = { gere: boolean; total: number; linhas: SalarioDoMes[] };

const decimal = z.string().regex(/^\d{1,10}(\.\d{1,2})?$/).transform(Number).refine((valor) => valor > 0);
export const pagamentoSchema = z.object({
  escolaId: z.string().min(1),
  pedido: z.string().uuid(),
  mes: inicio,
  dia,
  metodo: z.enum(["cash", "transfer", "tpa", "mcx"]),
  linhas: z.array(z.object({ id: z.string().uuid(), valor: decimal, horas: decimal.refine((horas) => horas <= 744).nullable() })).min(1).max(SALARIOS_POR_PAGAMENTO),
}).refine((pedido) => new Set(pedido.linhas.map((linha) => linha.id)).size === pedido.linhas.length);

/** Em cêntimos. Null enquanto faltam as horas. */
export const aPagar = (salario: Pick<SalarioDoMes, "tipo" | "valor">, horas: number | null) => {
  const centimos = Math.round((salario.valor ?? 0) * 100 * (salario.tipo === "hora" ? horas ?? 0 : 1) + 1e-6);
  return centimos > 0 ? centimos / 100 : null;
};
