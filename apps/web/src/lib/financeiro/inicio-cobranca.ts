import { z } from "zod";

/** Quem decide quando a escola começa a cobrar. A base de dados confirma o mesmo. */
const DEFINEM = ["financeiro", "admin_financeiro", "admin", "admin_escola", "staff_admin", "diretor"];
export const podeDefinirInicio = (papeis: readonly string[]) => papeis.some((papel) => DEFINEM.includes(papel));

export const mesDeInicioSchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);

/** Meses em AAAA-MM. `inicio: null` = ainda ninguém definiu. `conta` só vem com um mês escolhido. */
export type InicioCobranca = {
  inicio: string | null;
  meses: string[];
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
    inicio: dados.inicio ? String(dados.inicio).slice(0, 7) : null,
    meses: mesesEntre(String(dados.de), String(dados.ate)),
    conta: dados.escolhido
      ? { mes: String(dados.escolhido).slice(0, 7), deixam: Number(dados.deixam), deixamValor: Number(dados.deixam_valor), voltam: Number(dados.voltam), mantidas: Number(dados.mantidas) }
      : null,
  };
}
