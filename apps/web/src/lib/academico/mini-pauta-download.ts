import type { MiniPautaPayload } from "@/hooks/useOfficialDocs";
import { calculateMfdTransicao } from "./raa-formulas";
import {
  calculateGradePreview,
  requiredGradeComponents,
  missingGradeComponents,
  parseGradeAverageMode,
  type GradeAverageMode,
} from "./grade-completeness";

/**
 * Metadados institucionais canónicos da mini-pauta, devolvidos pelo
 * leitor já autorizado (pauta-grid da Secretaria/Direcção-Geral ou
 * roster do Director Pedagógico). Campo ausente é omitido no
 * documento — nunca inventado.
 */
export type DocumentoMiniPauta = {
  escola: string;
  logo: string;
  anoLectivo: string;
  professor: string;
  diretor: string;
  provincia: string;
  municipio: string;
  provinciaCodigo: string | null;
  municipioCodigo: string | null;
};

export type LinhaMiniPauta = {
  id: string;
  numero?: number | null;
  nome: string;
  mac1?: number | null;
  npp1?: number | null;
  npt1?: number | null;
  mt1?: number | null;
  /** MT de cada trimestre (1..3) do leitor autorizado; alimenta a MFD. */
  mt_trimestres?: ReadonlyArray<number | null> | null;
  is_isento?: boolean | null;
};

/**
 * Payload da mini-pauta oficial a partir das linhas já carregadas
 * e autorizadas no ecrã (turma/disciplina/trimestre seleccionados).
 * Mesmo gerador canónico do professor (`gerarMiniPauta`); sem
 * hash/QR de autenticidade inventados.
 *
 * MT: vem do leitor autorizado (`mt1`). Quando o leitor não o traz
 * mas os componentes estão completos, calcula-se pelo preview
 * canónico partilhado com a grelha (`calculateGradePreview`, mesmos
 * pesos/modo/componentes) — nunca por fórmula própria. Componentes
 * incompletos ou modo diferido: MT em branco, honestamente.
 *
 * MFD: `calculateMfdTransicao` canónico sobre MT1/MT2/MT3
 * transportados pelo leitor (`mt_trimestres`), com o MT do
 * trimestre seleccionado a mandar sobre o transportado. Só imprime
 * com os três trimestres completos; incompleto, diferido ou isento
 * fica em branco.
 */
export function buildMiniPautaPayload(input: {
  documento: DocumentoMiniPauta | null;
  turma: string;
  disciplina: string;
  trimestre: 1 | 2 | 3;
  linhas: LinhaMiniPauta[];
  componentes?: string[];
  pesoPorTipo?: Record<string, number> | null;
  mediaModo?: GradeAverageMode | string | null;
  mostrarTrimestresInativos?: boolean;
  notaCorte?: number | null;
  emissao?: string;
}): MiniPautaPayload {
  const doc = input.documento;
  const vazio = { mac: null, npt: null, mt: null };
  return {
    metadata: {
      provincia: doc?.provincia ?? "",
      municipio: doc?.municipio ?? "",
      provinciaCodigo: doc?.provinciaCodigo ?? null,
      municipioCodigo: doc?.municipioCodigo ?? null,
      escola: doc?.escola ?? "",
      anoLectivo: doc?.anoLectivo ?? "",
      turma: input.turma,
      disciplina: input.disciplina,
      professor: doc?.professor ?? "",
      diretor: doc?.diretor ?? "",
      emissao: input.emissao ?? new Date().toLocaleString("pt-PT"),
      hash: "",
      ...(doc?.logo ? { brasaoUrl: doc.logo } : {}),
      trimestresAtivos: [input.trimestre],
      mostrarTrimestresInativos: input.mostrarTrimestresInativos ?? false,
      conferencia: false,
      componentesPorTrimestre: input.componentes?.length
        ? { [input.trimestre]: requiredGradeComponents(input.componentes) ?? input.componentes }
        : undefined,
      notaCorte: input.notaCorte ?? null,
    },
    alunos: input.linhas.map((row, index) => {
      const required = requiredGradeComponents(input.componentes)
      const values = { mac1: row.mac1 ?? null, npp1: row.npp1 ?? null, npt1: row.npt1 ?? null }
      const incomplete = input.componentes !== undefined && (!required || missingGradeComponents(values, required).length > 0)
      const mt = row.is_isento || incomplete
        ? null
        : row.mt1 ??
          calculateGradePreview(
            { mac1: row.mac1 ?? null, npp1: row.npp1 ?? null, npt1: row.npt1 ?? null },
            input.pesoPorTipo ?? undefined,
            input.componentes,
            parseGradeAverageMode(input.mediaModo),
          );
      const activo = {
        mac: row.mac1 ?? null,
        npt: row.npt1 ?? null,
        mt: parseGradeAverageMode(input.mediaModo) === 'deferred' ? null : mt,
        componentes: {
          MAC: row.mac1 ?? null,
          NPP: row.npp1 ?? null,
          NPT: row.npt1 ?? null,
        },
      };
      const mtSeleccionado = parseGradeAverageMode(input.mediaModo) === "deferred" ? null : mt;
      const mts: Array<number | null> = [0, 1, 2].map((i) =>
        i === input.trimestre - 1 ? mtSeleccionado : row.mt_trimestres?.[i] ?? null,
      );
      return {
        id: row.id,
        numero: row.numero ?? index + 1,
        nome: row.nome,
        genero: "M" as const,
        trim1: input.trimestre === 1 ? activo : vazio,
        trim2: input.trimestre === 2 ? activo : vazio,
        trim3: input.trimestre === 3 ? activo : vazio,
        mfd: row.is_isento ? null : calculateMfdTransicao(mts[0], mts[1], mts[2]),
        obs: "",
      };
    }),
  };
}

export function miniPautaFilename(turma: string, disciplina: string, trimestre: number) {
  const limpo = (v: string) =>
    v.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-zA-Z0-9]+/g, "-").replace(/^-|-$/g, "") || "pauta";
  return `MiniPauta_${limpo(turma)}_${limpo(disciplina)}_${trimestre}T.pdf`;
}
