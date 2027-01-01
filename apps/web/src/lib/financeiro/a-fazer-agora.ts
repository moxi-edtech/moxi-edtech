import { formatKwanza } from "@/lib/formatters";
import type { EcraFinanceiro } from "@/lib/financeiro/ecras-modais";

/** O que impede o caixa de fechar. Dias em AAAA-MM-DD, do mais antigo para o mais recente. */
export type PendenciasCaixa = { porCorrigir: string[]; porAprovar: string[]; porFechar: string[] };

export type TarefaFinanceira = {
  chave: "corrigir-caixa" | "fechar-anterior" | "validar" | "conciliar" | "aprovar-fechos" | "fechar-hoje" | "cobrar";
  titulo: string;
  accao: string;
  ecra: EcraFinanceiro;
  foco?: string;
};

export type AFazerAgora = { tarefas: TarefaFinanceira[]; completo: boolean };

type Leituras = {
  hoje: string;
  caixa: PendenciasCaixa | null;
  porValidar: number | null;
  porConciliar: number | null;
  divida: { total: number; alunos: number } | null;
};

const dia = (data: string) => `${data.slice(8, 10)}/${data.slice(5, 7)}`;
const conta = (n: number, um: string, varios: string) => `${n.toLocaleString("pt-AO")} ${n === 1 ? um : varios}`;

/**
 * Uma só lista, por ordem de trabalho: primeiro o que ficou preso, depois o que
 * outras pessoas esperam, o fecho do dia e por fim as cobranças.
 * `completo: false` = alguma leitura falhou; nunca se diz que está tudo em dia.
 */
export function aFazerAgora({ hoje, caixa, porValidar, porConciliar, divida }: Leituras): AFazerAgora {
  const tarefas: TarefaFinanceira[] = [];
  const fecho = (chave: TarefaFinanceira["chave"], titulo: string, accao: string, foco: string) => tarefas.push({ chave, titulo, accao, ecra: "fecho-diario", foco });

  for (const data of caixa?.porCorrigir.slice(0, 1) ?? []) {
    const total = caixa!.porCorrigir.length;
    fecho("corrigir-caixa", total === 1 ? `Caixa de ${dia(data)} por corrigir` : `${total} caixas por corrigir, desde ${dia(data)}`, "Corrigir", data);
  }
  for (const data of caixa?.porFechar.filter((item) => item < hoje) ?? []) fecho("fechar-anterior", `Caixa de ${dia(data)} por fechar`, "Fechar", data);
  if (porValidar) tarefas.push({ chave: "validar", titulo: conta(porValidar, "pagamento por validar", "pagamentos por validar"), accao: "Validar", ecra: "recebimentos" });
  if (porConciliar) tarefas.push({ chave: "conciliar", titulo: conta(porConciliar, "movimento do banco por conciliar", "movimentos do banco por conciliar"), accao: "Conciliar", ecra: "conciliacao" });
  if (caixa?.porAprovar.length) fecho("aprovar-fechos", conta(caixa.porAprovar.length, "fecho por aprovar", "fechos por aprovar"), "Aprovar", "pendencias");
  if (caixa?.porFechar.includes(hoje)) fecho("fechar-hoje", "Caixa de hoje por fechar", "Fechar", hoje);
  if (divida?.alunos) tarefas.push({ chave: "cobrar", titulo: `${conta(divida.alunos, "aluno em atraso", "alunos em atraso")} · ${formatKwanza(divida.total)}`, accao: "Cobrar", ecra: "cobrancas" });

  return { tarefas, completo: caixa !== null && porValidar !== null && porConciliar !== null && divida !== null };
}
