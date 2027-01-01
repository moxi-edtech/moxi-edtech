import { SCHOOL_TIME_ZONE } from "@/lib/formatters";

export type TurmaDoMes = {
  id: string | null;
  nome: string;
  classe: string | null;
  alunos: number;
  alunosEmAtraso: number;
  previsto: number;
  pago: number;
  emAtraso: number;
};
export type TotalDoMes = Omit<TurmaDoMes, "id" | "nome" | "classe">;

const soma = (turmas: TurmaDoMes[], campo: "previsto" | "pago" | "emAtraso") =>
  turmas.reduce((total, turma) => total + Math.round(turma[campo] * 100), 0) / 100;

/** Os três totais são sempre a soma das linhas que se vêem. */
export function somarTurmas(turmas: TurmaDoMes[]): TotalDoMes {
  return {
    alunos: turmas.reduce((total, turma) => total + turma.alunos, 0),
    alunosEmAtraso: turmas.reduce((total, turma) => total + turma.alunosEmAtraso, 0),
    previsto: soma(turmas, "previsto"),
    pago: soma(turmas, "pago"),
    emAtraso: soma(turmas, "emAtraso"),
  };
}

/** O mês actual; fora do ano lectivo, o último que já começou, ou o primeiro. */
export function escolherMes(meses: string[], actual: string): string | null {
  return [...meses].reverse().find((mes) => mes <= actual) ?? meses[0] ?? null;
}

/** O mês actual e os onze anteriores, no fuso da escola. */
export function ultimosMeses() {
  const [ano, mes] = new Intl.DateTimeFormat("sv-SE", { timeZone: SCHOOL_TIME_ZONE, year: "numeric", month: "2-digit" }).format(new Date()).split("-").map(Number);
  return Array.from({ length: 12 }, (_, i) => new Date(Date.UTC(ano!, mes! - 1 - i, 1)).toISOString().slice(0, 7));
}

/** "2026-12" → "Dezembro de 2026". */
export function nomeDoMes(mes: string): string {
  const nome = new Date(`${mes}-15T12:00:00Z`).toLocaleDateString("pt-PT", { month: "long", year: "numeric", timeZone: "UTC" });
  return nome.charAt(0).toUpperCase() + nome.slice(1);
}

export const COLUNAS_PROPINAS_MES = ["Turma", "Classe", "Alunos", "Alunos em atraso", "Previsto", "Pago", "Em atraso"] as const;

/** As mesmas linhas no ecrã, no papel e no Excel. */
export function linhasPropinasMes(turmas: TurmaDoMes[], total: TotalDoMes): (string | number)[][] {
  return [
    ...turmas.map((turma) => [turma.nome, turma.classe ?? "", turma.alunos, turma.alunosEmAtraso, turma.previsto, turma.pago, turma.emAtraso]),
    ["Total", "", total.alunos, total.alunosEmAtraso, total.previsto, total.pago, total.emAtraso],
  ];
}
