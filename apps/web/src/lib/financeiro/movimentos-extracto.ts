import { SCHOOL_LOCALE } from "@/lib/formatters";
import { competenceLabel } from "@/lib/financeiro/payment-priority";
import { motivoBloqueio, type PropinaAberta } from "@/lib/financeiro/conciliacao-propinas";

export const MOVIMENTOS_POR_PAGINA = 25;

/** Ao contrário do resto do ecrã financeiro, aqui um cêntimo decide se a propina corresponde. */
export const formatarValor = (valor: number) => `${valor.toLocaleString(SCHOOL_LOCALE, { minimumFractionDigits: Number.isInteger(valor) ? 0 : 2, maximumFractionDigits: 2 })} Kz`;

export type MovimentoExtractoLinha = {
  id: string;
  data: string;
  descricao: string | null;
  referencia: string | null;
  valor: number;
  tipo: "credito" | "debito";
  banco: string;
  status: "pendente" | "conciliado" | "ignorado";
};

/** "Por conciliar" conta o mesmo que o cartão do painel: entradas pendentes. As saídas nunca se conciliam com propinas. */
export const VISTAS_CONCILIACAO = [
  { id: "por-conciliar", label: "Por conciliar", filtro: { status: "pendente", tipo: "credito" }, vazio: "Nada por conciliar." },
  { id: "conciliados", label: "Conciliados", filtro: { status: "conciliado" }, vazio: "Ainda não há movimentos conciliados." },
  { id: "ignorados", label: "Ignorados", filtro: { status: "ignorado" }, vazio: "Nenhum movimento ignorado." },
  { id: "saidas", label: "Saídas", filtro: { status: "pendente", tipo: "debito" }, vazio: "Nenhuma saída no extracto." },
] as const;
export type VistaConciliacao = (typeof VISTAS_CONCILIACAO)[number]["id"];

export function urlMovimentos(vista: VistaConciliacao, q: string, pagina: number) {
  const { filtro } = VISTAS_CONCILIACAO.find((v) => v.id === vista)!;
  return `/api/financeiro/conciliacao/transacoes?${new URLSearchParams({ ...filtro, ...(q ? { q } : {}), pagina: String(pagina) })}`;
}

export const mesDaPropina = ({ mes, ano }: PropinaAberta) =>
  mes && ano ? competenceLabel(`${ano}-${String(mes).padStart(2, "0")}`) : "Sem mês";

/** Só a propina mais antiga pode receber o valor, por isso é a única que o ecrã propõe. */
export function propinaAConciliar(propinas: PropinaAberta[], valor: number) {
  const propina = propinas[0];
  if (!propina) return { propina: null, impedimento: "Este aluno não tem propinas em aberto.", restantes: 0 };
  const impedimento = motivoBloqueio(propinas, 0, valor)
    ? `A propina mais antiga é de ${formatarValor(propina.saldo)} e entraram ${formatarValor(valor)}.`
    : null;
  return { propina, impedimento, restantes: propinas.length - 1 };
}
