import { PDFDocument, StandardFonts, rgb, type PDFFont } from "pdf-lib";

/**
 * Ficha de inscrição (admissões) em pdf-lib, para geração no servidor.
 * Substitui o FichaInscricaoPDF (React-PDF) no save_for_later: o
 * renderToStream do @react-pdf/renderer não é fiável no Worker.
 * Secções, campos e textos são os mesmos do template anterior,
 * incluindo os valores por omissão de pagamento já existentes.
 */

export type FichaInscricaoDados = {
  candidatura: {
    nome_candidato?: string | null;
    expires_at?: string | null;
    dados_candidato?: {
      email?: string | null;
      telefone?: string | null;
      bi_numero?: string | null;
      pai_nome?: string | null;
      mae_nome?: string | null;
    } | null;
    cursos?: { nome?: string | null } | null;
    classes?: { nome?: string | null } | null;
  };
  dadosPagamento?: { iban?: string; banco?: string; kwik_chave?: string } | null;
  valorMatricula?: number | null;
  reservaExpiracaoHoras?: number;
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

export async function renderFichaInscricaoPdf({
  candidatura,
  dadosPagamento,
  valorMatricula,
  reservaExpiracaoHoras = 48,
}: FichaInscricaoDados): Promise<Uint8Array> {
  const pdfDoc = await PDFDocument.create();
  const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const bold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const page = pdfDoc.addPage([595.28, 841.89]); // A4
  const width = page.getWidth();
  const height = page.getHeight();
  const margin = 30;
  const contentW = width - margin * 2;
  const preto = rgb(0, 0, 0);
  let y = height - margin - 24;

  const titulo = "Ficha de Inscrição";
  page.drawText(seguro(titulo), {
    x: (width - bold.widthOfTextAtSize(seguro(titulo), 24)) / 2,
    y,
    size: 24,
    font: bold,
    color: preto,
  });
  y -= 44;

  const seccao = (rotulo: string) => {
    page.drawText(seguro(rotulo), { x: margin, y, size: 18, font: bold, color: preto });
    y -= 8;
    page.drawLine({ start: { x: margin, y }, end: { x: width - margin, y }, thickness: 1, color: preto });
    y -= 24;
  };
  const campo = (rotulo: string, valor: unknown) => {
    const textoValor = valor === null || valor === undefined || valor === "" ? "—" : String(valor);
    const rotuloSeguro = seguro(`${rotulo} `);
    page.drawText(rotuloSeguro, { x: margin, y, size: 12, font: bold, color: preto });
    const xValor = margin + bold.widthOfTextAtSize(rotuloSeguro, 12);
    const linhas = wrap(textoValor, width - margin - xValor, font, 12);
    linhas.forEach((linha, i) => {
      page.drawText(linha, { x: i === 0 ? xValor : margin, y: y - i * 16, size: 12, font, color: preto });
    });
    y -= linhas.length * 16 + 5;
  };
  const paragrafo = (texto: string, size = 12) => {
    for (const linha of wrap(texto, contentW, font, size)) {
      page.drawText(linha, { x: margin, y, size, font, color: preto });
      y -= size + 5;
    }
  };

  const dados = candidatura.dados_candidato ?? {};
  seccao("Dados do Candidato");
  campo("Nome:", candidatura.nome_candidato);
  campo("Email:", dados.email);
  campo("Telefone:", dados.telefone);
  campo("Nº do BI:", dados.bi_numero);
  campo("Nome do pai:", dados.pai_nome || "—");
  campo("Nome da mãe:", dados.mae_nome || "—");
  y -= 10;

  seccao("Interesse Acadêmico");
  campo("Curso Pretendido:", candidatura.cursos?.nome);
  campo("Classe Pretendida:", candidatura.classes?.nome);
  y -= 10;

  // Instruções de pagamento (caixa cinzenta do template)
  const caixaTopo = y + 26;
  seccao("Instruções de Pagamento");
  paragrafo("Por favor, efectue o pagamento da taxa de matrícula para a seguinte conta:");
  campo("Banco:", dadosPagamento?.banco || "Banco Parceiro");
  campo("IBAN:", dadosPagamento?.iban || "AO06 0000 0000 0000 0000 0000 0");
  if (dadosPagamento?.kwik_chave) campo("KWIK:", dadosPagamento.kwik_chave);
  campo(
    "Valor:",
    valorMatricula != null
      ? `${new Intl.NumberFormat("pt-AO").format(valorMatricula)} Kz`
      : "Consultar Secretaria",
  );
  y -= 10;
  const expira = candidatura.expires_at ? new Date(candidatura.expires_at).toLocaleString() : "—";
  paragrafo(
    `Esta pré-inscrição é válida por ${reservaExpiracaoHoras} horas (expira em: ${expira}).`,
    10,
  );
  page.drawRectangle({
    x: margin - 10,
    y: y - 6,
    width: contentW + 20,
    height: caixaTopo - (y - 6),
    borderColor: rgb(0.82, 0.82, 0.82),
    borderWidth: 1,
  });

  return pdfDoc.save();
}
