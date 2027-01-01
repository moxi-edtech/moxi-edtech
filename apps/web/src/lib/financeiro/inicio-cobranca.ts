import { z } from "zod";

/** Quem decide quando a escola começa a cobrar. A base de dados confirma o mesmo. */
const DEFINEM = ["financeiro", "admin_financeiro", "admin", "admin_escola", "staff_admin", "diretor"];
export const podeDefinirInicio = (papeis: readonly string[]) => papeis.some((papel) => DEFINEM.includes(papel));

/** A escola usa o KLASSE mas ainda não cobra propinas. Na base é `infinity`. */
export const POR_COMECAR = "por-comecar";

export const mesDeInicioSchema = z.string().regex(/^(\d{4}-(0[1-9]|1[0-2])|por-comecar)$/);
export const inicioParaData = (mes: string) => mes === POR_COMECAR ? "infinity" : `${mes}-01`;
export const inicioDaData = (data: unknown) => data === "infinity" ? POR_COMECAR : String(data).slice(0, 7);

/** Meses em AAAA-MM, ou `POR_COMECAR`. `inicio: null` = ainda ninguém definiu. `conta` só vem com um mês escolhido. */
export type InicioCobranca = {
  inicio: string | null;
  meses: string[];
  /** Só enquanto nenhuma propina foi recebida. */
  podeEsperar: boolean;
  conta: { mes: string; deixam: number; deixamValor: number; voltam: number; mantidas: number } | null;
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

export function lerInicioCobranca(dados: any): InicioCobranca {
  return {
    inicio: dados.inicio ? inicioDaData(dados.inicio) : null,
    meses: mesesEntre(String(dados.de), String(dados.ate)),
    podeEsperar: dados.pode_esperar === true,
    conta: dados.escolhido
      ? { mes: inicioDaData(dados.escolhido), deixam: Number(dados.deixam), deixamValor: Number(dados.deixam_valor), voltam: Number(dados.voltam), mantidas: Number(dados.mantidas) }
      : null,
  };
}
