import type { MiniPautaPayload } from "@/hooks/useOfficialDocs";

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
  npt1?: number | null;
  mt1?: number | null;
};

/**
 * Payload da mini-pauta de conferência a partir das linhas já
 * carregadas e autorizadas no ecrã (turma/disciplina/trimestre
 * seleccionados). Mesmo gerador canónico do professor
 * (`gerarMiniPauta`); sem hash/QR de autenticidade.
 */
export function buildMiniPautaPayload(input: {
  documento: DocumentoMiniPauta | null;
  turma: string;
  disciplina: string;
  trimestre: 1 | 2 | 3;
  linhas: LinhaMiniPauta[];
  componentes?: string[];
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
      mostrarTrimestresInativos: false,
      conferencia: true,
      componentesPorTrimestre: input.componentes?.length
        ? { [input.trimestre]: input.componentes }
        : undefined,
      notaCorte: input.notaCorte ?? null,
    },
    alunos: input.linhas.map((row, index) => {
      const activo = {
        mac: row.mac1 ?? null,
        npt: row.npt1 ?? null,
        mt: row.mt1 ?? null,
      };
      return {
        id: row.id,
        numero: row.numero ?? index + 1,
        nome: row.nome,
        genero: "M" as const,
        trim1: input.trimestre === 1 ? activo : vazio,
        trim2: input.trimestre === 2 ? activo : vazio,
        trim3: input.trimestre === 3 ? activo : vazio,
        mfd: null,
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
