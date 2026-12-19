/**
 * Mapa Estatístico do Aproveitamento — agregação área > classe > turma,
 * modelo da escola (PAUTAS_HUMANAS_2023-2024.xlsx, «Estatística
 * Compilada», David 2026-12-19).
 *
 * Definições do modelo, sem invenção:
 * - Positivas/Negativas da turma = média, entre disciplinas, das
 *   contagens por disciplina de notas >= 10 / < 10 (linhas 60/62 da
 *   pauta de origem). Só entram disciplinas com pelo menos uma nota
 *   lançada no período; disciplina sem notas não arrasta a média.
 * - Avaliados = Positivas + Negativas.
 * - Desistidos = Matriculados − (Avaliados + Anulados + Transferidos).
 * - Aproveitamento % = Positivas / Avaliados; Rendimento % =
 *   Positivas / Matriculados.
 * - MF = total; F = subconjunto feminino (alunos.sexo = 'F').
 * - Anulados/Transferidos vêm do estado da matrícula
 *   (cancelada/anulada, transferida); no Excel eram manuais.
 * Totais somam as turmas e recalculam rácios a partir das somas,
 * como as linhas TOTAL do modelo.
 */

export type ParMF = { mf: number | null; f: number | null };

export type LinhaMapaEstatistico = {
  tipo: "turma" | "total-classe" | "total-area" | "total-geral";
  area: string;
  classe: string;
  turma: string;
  matriculados: ParMF;
  avaliados: ParMF;
  positivas: ParMF;
  negativas: ParMF;
  desistidos: ParMF;
  anulados: ParMF;
  transferidos: ParMF;
  aproveitamento: ParMF;
  rendimento: ParMF;
};

export type TurmaMapaEstatisticoInput = {
  area: string;
  classe: string;
  turma: string;
  matriculas: Array<{ sexo: string | null; status: string | null }>;
  colunas: Array<{ key: string }>;
  linhas: Array<{
    matricula_id: string;
    sexo: string | null;
    notas: Record<string, number | null>;
  }>;
};

const ANULADOS = new Set(["cancelada", "cancelado", "anulada", "anulado"]);
const TRANSFERIDOS = new Set(["transferida", "transferido"]);

const ehFeminino = (sexo: string | null | undefined) =>
  ["f", "feminino"].includes(String(sexo ?? "").trim().toLowerCase());

function media(valores: number[]): number | null {
  if (!valores.length) return null;
  return valores.reduce((a, b) => a + b, 0) / valores.length;
}

function par(mf: number | null, f: number | null): ParMF {
  return { mf, f };
}

function somarPares(a: ParMF, b: ParMF): ParMF {
  const soma = (x: number | null, y: number | null) =>
    x === null && y === null ? null : (x ?? 0) + (y ?? 0);
  return par(soma(a.mf, b.mf), soma(a.f, b.f));
}

function derivar(base: {
  matriculados: ParMF;
  positivas: ParMF;
  negativas: ParMF;
  anulados: ParMF;
  transferidos: ParMF;
}): Pick<LinhaMapaEstatistico, "avaliados" | "desistidos" | "aproveitamento" | "rendimento"> {
  const porSexo = (fn: (m: number, p: number, n: number, a: number, t: number) => number | null): ParMF => {
    const calc = (k: "mf" | "f") => {
      const m = base.matriculados[k];
      const p = base.positivas[k];
      const n = base.negativas[k];
      if (m === null || p === null || n === null) return null;
      return fn(m, p, n, base.anulados[k] ?? 0, base.transferidos[k] ?? 0);
    };
    return par(calc("mf"), calc("f"));
  };
  return {
    avaliados: porSexo((_m, p, n) => p + n),
    desistidos: porSexo((m, p, n, a, t) => m - (p + n + a + t)),
    aproveitamento: porSexo((_m, p, n) => (p + n > 0 ? (p / (p + n)) * 100 : null)),
    rendimento: porSexo((m, p) => (m > 0 ? (p / m) * 100 : null)),
  };
}

export function linhaTurmaMapaEstatistico(input: TurmaMapaEstatisticoInput): LinhaMapaEstatistico {
  const matriculados = par(
    input.matriculas.length,
    input.matriculas.filter((m) => ehFeminino(m.sexo)).length,
  );
  const contarEstado = (estados: Set<string>) =>
    par(
      input.matriculas.filter((m) => estados.has(String(m.status ?? "").toLowerCase())).length,
      input.matriculas.filter(
        (m) => ehFeminino(m.sexo) && estados.has(String(m.status ?? "").toLowerCase()),
      ).length,
    );
  const anulados = contarEstado(ANULADOS);
  const transferidos = contarEstado(TRANSFERIDOS);

  const positivasPorDisciplina: number[] = [];
  const positivasFPorDisciplina: number[] = [];
  const negativasPorDisciplina: number[] = [];
  const negativasFPorDisciplina: number[] = [];
  for (const coluna of input.colunas) {
    const notas = input.linhas
      .map((l) => ({ nota: l.notas?.[coluna.key], sexo: l.sexo }))
      .filter((x): x is { nota: number; sexo: string | null } => typeof x.nota === "number");
    if (!notas.length) continue;
    positivasPorDisciplina.push(notas.filter((x) => x.nota >= 10).length);
    positivasFPorDisciplina.push(notas.filter((x) => x.nota >= 10 && ehFeminino(x.sexo)).length);
    negativasPorDisciplina.push(notas.filter((x) => x.nota < 10).length);
    negativasFPorDisciplina.push(notas.filter((x) => x.nota < 10 && ehFeminino(x.sexo)).length);
  }
  const positivas = par(media(positivasPorDisciplina), media(positivasFPorDisciplina));
  const negativas = par(media(negativasPorDisciplina), media(negativasFPorDisciplina));

  return {
    tipo: "turma",
    area: input.area,
    classe: input.classe,
    turma: input.turma,
    matriculados,
    positivas,
    negativas,
    anulados,
    transferidos,
    ...derivar({ matriculados, positivas, negativas, anulados, transferidos }),
  };
}

function totalLinhas(
  tipo: LinhaMapaEstatistico["tipo"],
  area: string,
  classe: string,
  turma: string,
  linhas: LinhaMapaEstatistico[],
): LinhaMapaEstatistico {
  const soma = (campo: "matriculados" | "positivas" | "negativas" | "anulados" | "transferidos") =>
    linhas.reduce<ParMF>((acc, l) => somarPares(acc, l[campo]), par(null, null));
  const base = {
    matriculados: soma("matriculados"),
    positivas: soma("positivas"),
    negativas: soma("negativas"),
    anulados: soma("anulados"),
    transferidos: soma("transferidos"),
  };
  return { tipo, area, classe, turma, ...base, ...derivar(base) };
}

/** Agrupa área > classe > turma com TOTAL por classe e TOTAL DA ÁREA. */
export function agruparMapaEstatistico(inputs: TurmaMapaEstatisticoInput[]): LinhaMapaEstatistico[] {
  const ordenadas = [...inputs].sort(
    (a, b) =>
      a.area.localeCompare(b.area, "pt") ||
      a.classe.localeCompare(b.classe, "pt", { numeric: true }) ||
      a.turma.localeCompare(b.turma, "pt", { numeric: true }),
  );
  const resultado: LinhaMapaEstatistico[] = [];
  const areas = Array.from(new Set(ordenadas.map((i) => i.area)));
  for (const area of areas) {
    const daArea = ordenadas.filter((i) => i.area === area);
    const linhasArea: LinhaMapaEstatistico[] = [];
    for (const classe of Array.from(new Set(daArea.map((i) => i.classe)))) {
      const linhasClasse = daArea.filter((i) => i.classe === classe).map(linhaTurmaMapaEstatistico);
      resultado.push(...linhasClasse);
      const total = totalLinhas("total-classe", area, classe, "TOTAL", linhasClasse);
      resultado.push(total);
      linhasArea.push(...linhasClasse);
    }
    resultado.push(totalLinhas("total-area", area, "", "TOTAL DA ÁREA", linhasArea));
  }
  if (areas.length > 1) {
    resultado.push(
      totalLinhas("total-geral", "", "", "TOTAL GERAL", resultado.filter((l) => l.tipo === "turma")),
    );
  }
  return resultado;
}
