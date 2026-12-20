import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "~types/supabase";

export function normalizeAnoLetivo(value: number | string | null | undefined): number {
  const currentYear = new Date().getFullYear();

  if (value === null || value === undefined || value === "") return currentYear;

  if (typeof value === "number" && Number.isFinite(value)) {
    const year = Math.trunc(value);
    if (year >= 1900 && year <= 3000) return year;
  }

  const texto = String(value).trim();
  const match = texto.match(/(19|20)\d{2}/);
  if (match && match[0]) {
    const year = Number(match[0]);
    if (year >= 1900 && year <= 3000) return year;
  }

  const digits = texto.replace(/\D+/g, "");
  const numeric = Number(digits);
  if (Number.isFinite(numeric)) {
    const year = Math.trunc(numeric);
    if (year >= 1900 && year <= 3000) return year;
  }

  return currentYear;
}

export type TabelaPreco = {
  id: string;
  escola_id: string;
  ano_letivo: number;
  curso_id: string | null;
  classe_id: string | null;
  valor_matricula: number | null;
  valor_mensalidade: number | null;
  valor_confirmacao: number | null;
  dia_vencimento: number | null;
  multa_atraso_percentual?: number | null;
  propina_zero_confirmada?: boolean | null;
};

export type TabelaPrecoResultado = {
  tabela: TabelaPreco | null;
  origem:
    | "especifica"
    | "curso"
    | "classe"
    | "geral"
    | "mensalidade_classe"
    | "mensalidade_curso"
    | "mensalidade_escola"
    | "nenhuma";
};

export async function resolveTabelaPreco(
  client: SupabaseClient<Database>,
  params: {
    escolaId: string;
    anoLetivo: number | string;
    cursoId?: string | null;
    classeId?: string | null;
    /**
     * @deprecated Compatibilidade de assinatura. O fallback legado não é usado.
     */
    allowMensalidadeFallback?: boolean;
  }
): Promise<TabelaPrecoResultado> {
  // A price is an annual contract. Never substitute another year's price.
  const input = String(params.anoLetivo ?? "").trim();
  const match = /^(\d{4})(?:\s*\/\s*\d{4})?$/.exec(input);
  const anoLetivo = match ? Number(match[1]) : NaN;
  if (!Number.isInteger(anoLetivo) || anoLetivo < 1900 || anoLetivo > 3000) {
    throw new Error("Ano lectivo inválido para resolver o preço.");
  }
  const cursoId = params.cursoId || null;
  const classeId = params.classeId || null;
  // RPC is SECURITY INVOKER: same RLS and no elevated access. The database
  // resolver is shared by the existing financial writers.
  const {data,error} = await (client as unknown as SupabaseClient).rpc("financeiro_resolver_preco_v1", {
    p_escola_id: params.escolaId, p_ano_letivo: anoLetivo, p_curso_id: cursoId, p_classe_id: classeId,
  });
  if(error) throw error;
  const tabela=(Array.isArray(data)?data[0]:data) as TabelaPreco|undefined;
  if(!tabela?.id) return {tabela:null,origem:"nenhuma"};
  return {tabela,origem:tabela.curso_id&&tabela.classe_id?"especifica":tabela.classe_id?"classe":tabela.curso_id?"curso":"geral"};
}
