import { PDFDocument, StandardFonts, rgb, type PDFFont } from "pdf-lib";

/**
 * Comprovativo de inscrição em pdf-lib (servidor/Worker), substituindo
 * o InscricaoComprovativoTemplate (React-PDF) na rota do comprovativo:
 * o renderToBuffer do @react-pdf/renderer não é fiável no Worker.
 * Secções, campos e textos são os mesmos do template anterior.
 */

export type InscricaoData = {
  escola: { nome: string; nif?: string; endereco?: string; telefone?: string };
  formando: { nome: string; email?: string; bi_numero?: string; telefone?: string };
  inscricao: {
    id: string;
    referencia?: string;
    created_at: string;
    modalidade?: string;
    origem?: string;
    status: string;
  };
  cohort: { codigo: string; nome: string; curso_nome: string; data_inicio: string; data_fim: string };
};

const seguro = (texto: string) =>
  texto.replace(/[^\x20-\x7E\xA0-\xFF\u2013\u2014\u2018\u2019\u201C\u201D\u2022\u2026\u20AC]/g, "");

function wrap(texto: string, maxWidth: number, font: PDFFont, size: number): string[] {
  const linhas: string[] = [];
  let atual = "";
  for (const palavra of seguro(texto).split(/\s+/).filter(Boolean)) {
    const candidata = atual ? `${atual} ${palavra}` : palavra;
    if (font.widthOfTextAtSize(candidata, size) <= maxWidth) atual = candidata;
    else {
      if (atual) linhas.push(atual);
      atual = palavra;
    }
  }
  if (atual) linhas.push(atual);
  return linhas.length ? linhas : [""];
}

const DOURADO = rgb(0.784, 0.565, 0.165); // #C8902A
const TEXTO = rgb(0.118, 0.161, 0.231); // #1e293b
const ESCURO = rgb(0.059, 0.09, 0.165); // #0f172a
const CINZA = rgb(0.392, 0.455, 0.545); // #64748b
const CINZA_CLARO = rgb(0.58, 0.639, 0.722); // #94a3b8
const BORDA = rgb(0.796, 0.835, 0.882); // #cbd5e1
const FUNDO = rgb(0.973, 0.98, 0.988); // #f8fafc

export async function renderComprovativoInscricaoPdf(data: InscricaoData): Promise<Uint8Array> {
  const pdfDoc = await PDFDocument.create();
  const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const bold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const mono = await pdfDoc.embedFont(StandardFonts.Courier);
  const page = pdfDoc.addPage([595.28, 841.89]); // A4
  const width = page.getWidth();
  const height = page.getHeight();
  const margin = 40;
  const contentW = width - margin * 2;
  let y = height - margin - 18;

  const texto = (t: string, x: number, yy: number, size = 10, fonte: PDFFont = font, color = TEXTO) =>
    page.drawText(seguro(t), { x, y: yy, size, font: fonte, color });
  const direita = (t: string, yy: number, size: number, fonte: PDFFont, color = TEXTO) =>
    texto(t, width - margin - fonte.widthOfTextAtSize(seguro(t), size), yy, size, fonte, color);

  // Cabeçalho: escola à esquerda, título/referência à direita
  const nomeEscola = wrap(data.escola.nome, contentW * 0.55, bold, 18).slice(0, 2);
  nomeEscola.forEach((linha, i) => texto(linha, margin, y - i * 21, 18, bold, DOURADO));
  texto("Centro de Formação Profissional", margin, y - nomeEscola.length * 21, 10, font, CINZA);
  direita("COMPROVATIVO DE INSCRIÇÃO", y, 10, bold, ESCURO);
  direita(
    `Ref: ${data.inscricao.referencia || data.inscricao.id.slice(0, 8).toUpperCase()}`,
    y - 15,
    10,
    font,
    CINZA,
  );
  y -= nomeEscola.length * 21 + 22;
  page.drawLine({ start: { x: margin, y }, end: { x: width - margin, y }, thickness: 1, color: BORDA });
  y -= 28;

  const seccao = (titulo: string) => {
    page.drawRectangle({ x: margin, y: y - 5, width: contentW, height: 20, color: FUNDO });
    page.drawRectangle({ x: margin, y: y - 5, width: 3, height: 20, color: DOURADO });
    texto(titulo.toUpperCase(), margin + 8, y, 10, bold, ESCURO);
    y -= 28;
  };
  const campo = (rotulo: string, valor: string) => {
    texto(rotulo, margin, y, 10, bold, CINZA);
    const linhas = wrap(valor, contentW - 130, font, 10);
    linhas.forEach((linha, i) => texto(linha, margin + 130, y - i * 13, 10, font, ESCURO));
    y -= linhas.length * 13 + 6;
  };

  seccao("Dados do Formando");
  campo("Nome Completo:", data.formando.nome);
  campo("Bilhete Identidade:", data.formando.bi_numero || "N/A");
  campo("Email:", data.formando.email || "N/A");
  campo("Telefone:", data.formando.telefone || "N/A");
  y -= 8;

  seccao("Dados da Formação");
  campo("Curso:", data.cohort.curso_nome);
  campo("Turma / Edição:", `${data.cohort.nome} (${data.cohort.codigo})`);
  campo("Data Início:", new Date(data.cohort.data_inicio).toLocaleDateString("pt-AO"));
  campo("Data Fim:", new Date(data.cohort.data_fim).toLocaleDateString("pt-AO"));
  campo("Modalidade:", data.inscricao.modalidade || "Presencial");
  y -= 8;

  seccao("Estado da Matrícula");
  campo("Estado:", data.inscricao.status.toUpperCase());
  campo("Data Inscrição:", new Date(data.inscricao.created_at).toLocaleString("pt-AO"));
  campo("Canal Entrada:", data.inscricao.origem || "Balcão");

  // Rodapé (posição fixa do template)
  const rodapeY = margin + 46;
  page.drawLine({ start: { x: margin, y: rodapeY + 22 }, end: { x: width - margin, y: rodapeY + 22 }, thickness: 1, color: BORDA });
  const centrado = (t: string, yy: number, size: number, fonte: PDFFont, color = CINZA_CLARO) =>
    texto(t, (width - fonte.widthOfTextAtSize(seguro(t), size)) / 2, yy, size, fonte, color);
  centrado(
    `${data.escola.nome}${data.escola.nif ? ` · NIF: ${data.escola.nif}` : ""}${data.escola.endereco ? ` · ${data.escola.endereco}` : ""}`,
    rodapeY + 8,
    8,
    font,
  );
  centrado("Este documento é um comprovativo eletrônico de inscrição na plataforma KLASSE.", rodapeY - 4, 8, font);
  centrado(`Hash de Verificação: ${data.inscricao.id}`, rodapeY - 18, 7, mono);

  return pdfDoc.save();
}
