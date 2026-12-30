import { createInstitutionalPdf } from "@/lib/pdf/documentTemplate";
import type { DisciplinaBoletim } from "@/lib/aluno/boletimNotas";

type EscolaBoletim = { nome?: string | null; nif?: string | null; endereco?: string | null; logo_url?: string | null; provincia_codigo?: string | null; municipio_codigo?: string | null };

export async function criarPdfBoletim(params: { nomeAluno: string; escola: EscolaBoletim; disciplinas: DisciplinaBoletim[]; dataEmissao: string }) {
  const { nomeAluno, escola, disciplinas, dataEmissao } = params;
    return createInstitutionalPdf({
      rodape: { documento: "Acompanhamento de notas", natureza: "acompanhamento", emissao: dataEmissao, extra: "Não substitui pauta ou certificado oficial" },
      cabecalho: {
        tutela: "ministerio",
        provinciaCodigo: escola.provincia_codigo ?? null,
        municipioCodigo: escola.municipio_codigo ?? null,
        natureza: "acompanhamento",
        subtitulo: `Notas lançadas até ${dataEmissao}`,
        contexto: [{ rotulo: "Aluno", valor: nomeAluno }],
      },
      title: "Acompanhamento de notas",
      school: { name: escola.nome ?? "", nif: escola.nif, address: escola.endereco, logoUrl: escola.logo_url },
      content: async ({ page, pdfDoc, margin, width, height, contentStartY, font, boldFont }) => {
        let currentPage = page;
        let y = contentStartY;
        const nextPageIfNeeded = (lines = 1) => {
          if (y >= 75 + lines * 16) return;
          currentPage = pdfDoc.addPage([width, height]);
          // Reserva o cabeçalho compacto comum desenhado pelo template
          y = height - margin - 36;
        };
        if (disciplinas.length === 0) {
          currentPage.drawText("Ainda não existem notas lançadas para esta matrícula.", { x: margin, y, size: 10, font });
          return;
        }
        for (const disciplina of disciplinas) {
          nextPageIfNeeded(3);
          currentPage.drawText(disciplina.nome, { x: margin, y, font: boldFont, size: 10, maxWidth: width - 2 * margin, lineHeight: 12 });
          y -= Math.max(17, 12 * Math.ceil(boldFont.widthOfTextAtSize(disciplina.nome, 10) / (width - 2 * margin)) + 12);
          for (const avaliacao of disciplina.avaliacoes) {
            nextPageIfNeeded();
            const descricao = `${avaliacao.trimestre}º trimestre - ${(avaliacao.nome || avaliacao.tipo).slice(0, 53)}`;
            currentPage.drawText(descricao, { x: margin + 12, y, size: 9, font });
            currentPage.drawText(avaliacao.nota.toFixed(1), { x: width - margin - 43, y, size: 9, font: boldFont });
            y -= 16;
          }
          y -= 10;
        }
      },
    });
}
