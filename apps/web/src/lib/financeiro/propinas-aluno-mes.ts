import type { Celula, Folha } from "@/lib/excel/livro";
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

type AlunoDaFolha = { nome: string; numeroEstudante?: string | null; valorEmDivida: number; meses: MesPropina[]; situacao: SituacaoAluno };
export type TurmaDaFolha = { nome: string; titulo: string; alunos: AlunoDaFolha[] };
type Cabecalho = { escola: string | null; anoLetivo: string | null; data: string };

const LINHA_CABECALHO = 5;
const PRIMEIRA = LINHA_CABECALHO + 1;
const topo = ({ escola, anoLetivo, data }: Cabecalho, titulo: string): Celula[][] => [
  [{ v: escola ?? "Propinas", s: "escola" }],
  [{ v: titulo, s: "titulo" }],
  [{ v: [anoLetivo && `Ano lectivo ${anoLetivo}`, `Situação em ${data.split("-").reverse().join("/")}`, "Valores em Kz"].filter(Boolean).join(" · "), s: "nota" }],
  [],
];
const recebido = (alunos: AlunoDaFolha[], mes?: string) => somar(alunos.flatMap((aluno) => aluno.meses.filter((item) => !mes || item.mes === mes).map((item) => item.pago)));
const emDivida = (alunos: AlunoDaFolha[]) => somar(alunos.map((aluno) => aluno.valorEmDivida));

function celulaDoMes(propina?: MesPropina): Celula {
  if (!propina) return { s: "vazio" };
  if (propina.pago > 0) return { v: propina.pago, s: propina.falta > 0 ? "parcial" : "pago" };
  if (propina.estado === "atraso") return { v: "Em atraso", s: "atraso" };
  return propina.estado === "isento" ? { v: "Isento", s: "isento" } : { s: "vazio" };
}

/** A turma como no mapa da escola: o valor pago em cada mês, e o total em atraso no fim. */
function folhaDaTurma(cabecalho: Cabecalho, { titulo, alunos }: TurmaDaFolha, nome: string): Folha {
  const meses = mesesDe(alunos);
  const parcial = alunos.some((aluno) => aluno.meses.some((item) => item.pago > 0 && item.falta > 0));
  return {
    nome, cabecalho: LINHA_CABECALHO, presas: 2,
    colunas: [6, 42, 13, ...meses.map(() => 11), 14],
    linhas: [
      ...topo(cabecalho, titulo),
      [{ v: "Nº", s: "cabecalho" }, { v: "Nome completo", s: "cabecalhoTexto" }, { v: "Processo", s: "cabecalho" }, ...meses.map((mes): Celula => ({ v: mesCurto(mes), s: "cabecalho" })), { v: "Em dívida", s: "cabecalho" }],
      ...alunos.map((aluno, i): Celula[] => [
        { v: i + 1, s: "numero" }, { v: aluno.nome, s: "texto" }, { v: aluno.numeroEstudante ?? "", s: "numero" },
        ...meses.map((mes) => celulaDoMes(aluno.meses.find((item) => item.mes === mes))),
        { v: aluno.valorEmDivida, s: aluno.valorEmDivida > 0 ? "divida" : "valor" },
      ]),
      [{ s: "total" }, { v: "Total", s: "total" }, { s: "total" }, ...meses.map((mes): Celula => ({ v: recebido(alunos, mes), s: "totalValor", somaDesde: PRIMEIRA })), { v: emDivida(alunos), s: "totalValor", somaDesde: PRIMEIRA }],
      ...(parcial ? [[], [{}, { v: "A amarelo: pago em parte. O que falta está em «Em dívida» depois do vencimento.", s: "nota" } satisfies Celula]] : []),
    ],
  };
}

function folhaResumo(cabecalho: Cabecalho, turmas: TurmaDaFolha[], nome: string): Folha {
  const quantos = (alunos: AlunoDaFolha[], situacao: SituacaoAluno) => alunos.filter((aluno) => aluno.situacao === situacao).length;
  const todos = turmas.flatMap((turma) => turma.alunos);
  const numeros = (alunos: AlunoDaFolha[]) => [alunos.length, quantos(alunos, "em-dia"), quantos(alunos, "em-atraso")];
  return {
    nome, cabecalho: LINHA_CABECALHO, presas: 1,
    colunas: [62, 11, 11, 11, 16, 16],
    linhas: [
      ...topo(cabecalho, "Propinas por turma"),
      [{ v: "Turma", s: "cabecalhoTexto" }, ...["Alunos", "Em dia", "Em atraso", "Pago", "Em dívida"].map((v): Celula => ({ v, s: "cabecalho" }))],
      ...turmas.map(({ titulo, alunos }): Celula[] => [
        { v: titulo, s: "texto" }, ...numeros(alunos).map((v): Celula => ({ v, s: "numero" })),
        { v: recebido(alunos), s: "valor" }, { v: emDivida(alunos), s: emDivida(alunos) > 0 ? "divida" : "valor" },
      ]),
      [{ v: "Total", s: "total" }, ...numeros(todos).map((v): Celula => ({ v, s: "totalNumero", somaDesde: PRIMEIRA })), { v: recebido(todos), s: "totalValor", somaDesde: PRIMEIRA }, { v: emDivida(todos), s: "totalValor", somaDesde: PRIMEIRA }],
    ],
  };
}

/** Uma folha por turma; com várias, abre num resumo. */
export function folhasDePropinas(cabecalho: Cabecalho, turmas: TurmaDaFolha[]): Folha[] {
  const usados = new Set<string>();
  const resumo = turmas.length > 1 ? [folhaResumo(cabecalho, turmas, nomeDaFolha("Resumo", usados))] : [];
  return [...resumo, ...turmas.map((turma) => folhaDaTurma(cabecalho, turma, nomeDaFolha(turma.nome, usados)))];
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
