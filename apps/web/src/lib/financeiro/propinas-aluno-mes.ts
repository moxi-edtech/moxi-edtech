import { somarDivida, type DividaActual } from "@/lib/financeiro/divida-actual";

export type EstadoMes = "pago" | "atraso" | "aberto" | "isento";
/** Uma propina do aluno: o que já entrou e o que ainda falta. */
export type MesPropina = { mes: string; estado: EstadoMes; pago: number; falta: number };
export type PropinasAluno = DividaActual & { meses: MesPropina[] };
export type SituacaoAluno = "em-dia" | "em-atraso" | "sem-propinas";
type Linha = Parameters<typeof somarDivida>[0][number] & { mes_referencia: number | null; ano_referencia: number | null };

const SEM_DIVIDA: DividaActual = { emAtraso: 0, emAberto: 0, atrasadas: 0, dias: 0 };

/** As propinas de cada aluno, mês a mês. `hoje` é a data da escola (AAAA-MM-DD). As canceladas não aparecem. */
export function propinasPorAluno(linhas: Linha[], hoje: string): Map<string, PropinasAluno> {
  const dividas = somarDivida(linhas, hoje);
  const alunos = new Map<string, PropinasAluno>();
  for (const linha of linhas) {
    const status = linha.status ?? "pendente";
    if (!linha.aluno_id || !linha.ano_referencia || !linha.mes_referencia || ["cancelado", "anulado"].includes(status)) continue;
    const aluno = alunos.get(linha.aluno_id) ?? { ...(dividas.get(linha.aluno_id) ?? SEM_DIVIDA), meses: [] };
    alunos.set(linha.aluno_id, aluno);
    const valor = Number(linha.valor_previsto ?? linha.valor ?? 0);
    const entrou = Number(linha.valor_pago_total ?? 0);
    const estado: EstadoMes = status === "pago" ? "pago"
      : status === "isento" ? "isento"
      : linha.data_vencimento && linha.data_vencimento.slice(0, 10) < hoje ? "atraso" : "aberto";
    aluno.meses.push({
      mes: `${linha.ano_referencia}-${String(linha.mes_referencia).padStart(2, "0")}`,
      estado,
      pago: estado === "pago" ? entrou || valor : entrou,
      falta: estado === "pago" || estado === "isento" ? 0 : Math.max(0, valor - entrou),
    });
  }
  for (const aluno of alunos.values()) aluno.meses.sort((a, b) => a.mes.localeCompare(b.mes));
  return alunos;
}

/** Em dia é não ter nenhum mês em atraso, mesmo com meses por vencer. */
export const situacaoDoAluno = (propinas?: PropinasAluno): SituacaoAluno => !propinas ? "sem-propinas" : propinas.emAtraso > 0 ? "em-atraso" : "em-dia";

/** Os meses que a turma paga, por ordem. Cada classe pode ter os seus. */
export const mesesDe = (alunos: { meses: MesPropina[] }[]) => [...new Set(alunos.flatMap((aluno) => aluno.meses.map(({ mes }) => mes)))].sort();

/** "2026-09" → "Set". */
export function mesCurto(mes: string): string {
  const nome = new Date(`${mes}-15T12:00:00Z`).toLocaleDateString("pt-PT", { month: "short", timeZone: "UTC" }).replace(".", "");
  return nome.charAt(0).toUpperCase() + nome.slice(1, 3);
}

type AlunoDaFolha = { nome: string; numeroEstudante?: string | null; valorEmDivida: number; meses: MesPropina[] };

/** A turma como no mapa da escola: o valor pago em cada mês, e o total em atraso no fim. */
export function folhaDaTurma(titulo: string, alunos: AlunoDaFolha[]): (string | number)[][] {
  const meses = mesesDe(alunos);
  const celula = (propina?: MesPropina) => !propina ? "" : propina.pago > 0 ? propina.pago : propina.estado === "atraso" ? "Em atraso" : propina.estado === "isento" ? "Isento" : "";
  const totais = meses.map((mes) => somar(alunos.map((aluno) => aluno.meses.find((item) => item.mes === mes)?.pago ?? 0)));
  return [
    [titulo],
    [],
    ["Nº", "Nome completo", "Nº de processo", ...meses.map(mesCurto), "Em dívida"],
    ...alunos.map((aluno, i) => [i + 1, aluno.nome, aluno.numeroEstudante ?? "", ...meses.map((mes) => celula(aluno.meses.find((item) => item.mes === mes))), aluno.valorEmDivida]),
    ["", "Total", "", ...totais, somar(alunos.map((aluno) => aluno.valorEmDivida))],
  ];
}

const somar = (valores: number[]) => valores.reduce((total, valor) => total + Math.round(valor * 100), 0) / 100;

/** O Excel só aceita nomes de folha únicos, até 31 caracteres e sem alguns símbolos. */
export function nomeDaFolha(nome: string, usados: Set<string>): string {
  const base = nome.replace(/[\\/?*[\]:]/g, "-").replace(/^'+|'+$/g, "").trim().slice(0, 31) || "Turma";
  let livre = base;
  for (let i = 2; usados.has(livre.toLowerCase()); i++) livre = `${base.slice(0, 28)} ${i}`;
  usados.add(livre.toLowerCase());
  return livre;
}
