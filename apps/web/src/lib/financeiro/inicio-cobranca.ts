import { z } from "zod";

/** Quem decide quando a escola começa a cobrar. A base de dados confirma o mesmo. */
const DEFINEM = ["financeiro", "admin_financeiro", "admin", "admin_escola", "staff_admin", "diretor"];
export const podeDefinirInicio = (papeis: readonly string[]) => papeis.some((papel) => DEFINEM.includes(papel));

/** A escola usa o KLASSE mas ainda não cobra propinas. Na base é `infinity`. */
export const POR_COMECAR = "por-comecar";

export const mesDeInicioSchema = z.string().regex(/^(\d{4}-(0[1-9]|1[0-2])|por-comecar)$/);
export const inicioParaData = (mes: string) => mes === POR_COMECAR ? "infinity" : `${mes}-01`;
export const inicioDaData = (data: unknown) => data === "infinity" ? POR_COMECAR : String(data).slice(0, 7);

export const ultimoMesSchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);
export const diaDeVencimentoSchema = z.number().int().min(1).max(28);

/** Meses em AAAA-MM, ou `POR_COMECAR`. `inicio: null` = ainda ninguém definiu. `conta` só vem com um mês escolhido. */
export type InicioCobranca = {
  inicio: string | null;
  meses: string[];
  /** Só enquanto nenhuma propina foi recebida. */
  podeEsperar: boolean;
  conta: { mes: string; deixam: number; deixamValor: number; voltam: number; mantidas: number } | null;
  /** Dias de vencimento em uso no ano. Mais do que um quando há classes com dia próprio. */
  dias: number[];
  podeMudarDia: boolean;
  /** Só vem com um dia escolhido. `mantidas`: já têm pagamento em curso, ou o dia novo já passou este mês. */
  contaDia: { dia: number; mudam: number; mantidas: number } | null;
  /** Último mês que as classes de exame pagam. `ultimos` vem vazio quando a escola não tem classes de exame. */
  ultimo: string | null;
  ultimos: string[];
  contaUltimo: { mes: string; deixam: number; deixamValor: number; voltam: number; mantidas: number } | null;
};

export function mesesEntre(de: string, ate: string): string[] {
  const meses: string[] = [];
  for (let cursor = new Date(`${de.slice(0, 7)}-01T00:00:00Z`); meses.length < 24; cursor.setUTCMonth(cursor.getUTCMonth() + 1)) {
    const mes = cursor.toISOString().slice(0, 7);
    if (mes > ate.slice(0, 7)) break;
    meses.push(mes);
  }
  return meses;
}

const mesDe = (data: unknown) => String(data).slice(0, 7);

export function lerInicioCobranca(dados: any): InicioCobranca {
  return {
    inicio: dados.inicio ? inicioDaData(dados.inicio) : null,
    meses: mesesEntre(String(dados.de), String(dados.ate)),
    podeEsperar: dados.pode_esperar === true,
    conta: dados.escolhido
      ? { mes: inicioDaData(dados.escolhido), deixam: Number(dados.deixam), deixamValor: Number(dados.deixam_valor), voltam: Number(dados.voltam), mantidas: Number(dados.mantidas) }
      : null,
    dias: Array.isArray(dados.dias) ? dados.dias.map(Number) : [],
    podeMudarDia: dados.pode_mudar_dia === true,
    contaDia: dados.dia_escolhido ? { dia: Number(dados.dia_escolhido), mudam: Number(dados.dia_mudam), mantidas: Number(dados.dia_mantidas) } : null,
    ultimo: dados.ultimo ? mesDe(dados.ultimo) : null,
    ultimos: Array.isArray(dados.ultimos) ? dados.ultimos.map(mesDe) : [],
    contaUltimo: dados.ultimo_escolhido
      ? { mes: mesDe(dados.ultimo_escolhido), deixam: Number(dados.ultimo_deixam), deixamValor: Number(dados.ultimo_deixam_valor), voltam: Number(dados.ultimo_voltam), mantidas: Number(dados.ultimo_mantidas) }
      : null,
  };
}

/** Último mês que as classes de exame pagam, em AAAA-MM. `null` = ninguém definiu: pagam até ao fim do ano. */
export async function lerUltimoMesExame(supabase: { from: (tabela: string) => any }, escolaId: string, anoLetivoId: string): Promise<string | null> {
  const { data, error } = await supabase.from("financeiro_ultimo_mes_exame").select("ultimo").eq("escola_id", escolaId).eq("ano_letivo_id", anoLetivoId).maybeSingle();
  if (error) throw error;
  return data ? mesDe(data.ultimo) : null;
}

/** O que a escola já decidiu e os meses do ano, para o onboarding e a importação. Só lê; as permissões são as da base. */
export async function lerDecisaoDaEscola(supabase: { from: (tabela: string) => any }, escolaId: string, ano: number): Promise<{ inicio: string | null; meses: string[] }> {
  const { data, error } = await supabase.from("anos_letivos").select("id,data_inicio,data_fim").eq("escola_id", escolaId).eq("ano", ano).eq("ativo", true).maybeSingle();
  if (error) throw error;
  if (!data?.data_inicio || !data?.data_fim) return { inicio: null, meses: [] };
  const decisao = await supabase.from("financeiro_inicio_cobranca").select("inicio").eq("escola_id", escolaId).eq("ano_letivo_id", data.id).maybeSingle();
  if (decisao.error) throw decisao.error;
  return { inicio: decisao.data ? inicioDaData(decisao.data.inicio) : null, meses: mesesEntre(data.data_inicio, data.data_fim) };
}
