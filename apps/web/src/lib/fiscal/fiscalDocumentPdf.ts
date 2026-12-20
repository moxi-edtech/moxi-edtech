import { PDFDocument, StandardFonts, degrees, rgb, type PDFFont, type PDFPage } from "pdf-lib";

/**
 * Documento fiscal em pdf-lib (servidor/Worker).
 * Substitui o template React-PDF FiscalDocumentV1 no caminho do
 * servidor: o renderToBuffer do @react-pdf/renderer falha no runtime
 * do Worker. Campos, rótulos, formatação monetária, motivos de
 * isenção e linha AGT são os mesmos do template — nada inventado.
 */

export interface FiscalPdfItem {
  id: string;
  codigo: string;
  descricao: string;
  precoUnitario: number;
  quantidade: number;
  taxaIva: number;
  motivoIsencaoCode?: string;
  total: number;
}

export interface FiscalPdfDocumentData {
  tipoDocumento: string;
  numeroDocumento: string;
  dataEmissao: string;
  status: "DRAFT" | "ASSINADO" | "ANULADO";
  empresa: { nome: string; nif: string; morada: string };
  cliente: { nome: string; nif: string; morada: string };
  itens: FiscalPdfItem[];
  totais: { incidencia: number; imposto: number; totalGeral: number };
  moeda: string;
}

const TITULOS_POR_TIPO: Record<string, string> = {
  FT: "Fatura",
  FR: "Fatura-Recibo",
  NC: "Nota de Crédito",
  ND: "Nota de Débito",
  RC: "Recibo",
  PP: "Fatura Pró-Forma",
  FG: "Fatura Global",
  GF: "Fatura Genérica",
  GR: "Guia de Remessa",
  GT: "Guia de Transporte",
};

const ISENCAO_LABELS: Record<string, string> = {
  M00: "Regime Transitório",
  M02: "Transmissão de bens e serviço não sujeita",
  M04: "IVA - Regime de não Sujeição",
  M07: "Isenção de IVA",
  M11: "Isento Artigo 12.º b) do CIVA",
  M12: "Isento Artigo 12.º c) do CIVA",
  M13: "Isento Artigo 12.º d) do CIVA",
  M14: "Isento Artigo 12.º e) do CIVA",
  M15: "Isento Artigo 12.º f) do CIVA",
  M17: "Isento Artigo 12.º h) do CIVA",
  M18: "Isento Artigo 12.º i) do CIVA",
  M19: "Isento Artigo 12.º j) do CIVA",
  M20: "Isento Artigo 12.º k) do CIVA",
  M30: "Isento Artigo 15.º 1 a) do CIVA",
  M31: "Isento Artigo 15.º 1 b) do CIVA",
  M32: "Isento Artigo 15.º 1 c) do CIVA",
  M33: "Isento Artigo 15.º 1 d) do CIVA",
  M34: "Isento Artigo 15.º 1 e) do CIVA",
  M35: "Isento Artigo 15.º 1 f) do CIVA",
  M36: "Isento Artigo 15.º 1 g) do CIVA",
  M37: "Isento Artigo 15.º 1 h) do CIVA",
  M38: "Isento Artigo 15.º 1 i) do CIVA",
};

function formatCurrencyDeterministic(value: number, currency: string): string {
  const normalized = Number.isFinite(value) ? value : 0;
  const sign = normalized < 0 ? "-" : "";
  const abs = Math.abs(normalized);
  const fixed = abs.toFixed(2);
  const [integerRaw, decimal] = fixed.split(".");
  const integer = integerRaw.replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  return `${sign}${integer},${decimal} ${currency}`;
}

function uniqueIsencoes(items: FiscalPdfItem[]): string[] {
  const seen = new Set<string>();
  for (const item of items) {
    const code = item.motivoIsencaoCode?.trim().toUpperCase();
    if (item.taxaIva === 0 && code) seen.add(code);
  }
  return Array.from(seen.values());
}

/** Fontes standard do pdf-lib são WinAnsi: remove o que não codifica. */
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

function truncar(texto: string, maxWidth: number, font: PDFFont, size: number): string {
  let t = seguro(texto);
  while (t.length > 1 && font.widthOfTextAtSize(t, size) > maxWidth) t = t.slice(0, -2).trimEnd() + "…";
  return t;
}

const VERDE = rgb(0.1216, 0.4196, 0.2314); // #1F6B3B
const TEXTO = rgb(0.0078, 0.0235, 0.0863); // #020617
const CINZA = rgb(0.278, 0.333, 0.412); // #475569
const LINHA = rgb(0.796, 0.835, 0.882); // #cbd5e1
const LINHA_CLARA = rgb(0.945, 0.961, 0.976); // #f1f5f9
const FUNDO = rgb(0.973, 0.98, 0.988); // #f8fafc
const VERMELHO = rgb(0.937, 0.267, 0.267); // #ef4444

export async function renderFiscalDocumentPdf(params: {
  documento: FiscalPdfDocumentData;
  assinaturaCurta: string;
  agtNumber: string;
}): Promise<Uint8Array> {
  const { documento, assinaturaCurta, agtNumber } = params;
  const isDraft = documento.status === "DRAFT";
  const isAnulado = documento.status === "ANULADO";
  const isencoes = uniqueIsencoes(documento.itens);
  const tituloDocumento = TITULOS_POR_TIPO[documento.tipoDocumento] ?? "Documento Fiscal";

  const pdfDoc = await PDFDocument.create();
  const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const bold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const mono = await pdfDoc.embedFont(StandardFonts.Courier);
  const monoBold = await pdfDoc.embedFont(StandardFonts.CourierBold);

  const margin = 40;
  const pageSize: [number, number] = [595.28, 841.89]; // A4
  const width = pageSize[0];
  const height = pageSize[1];
  const contentW = width - margin * 2;
  // Colunas do template 15/38/15/10/10/12 (%), descrição cede 2% ao Total
  const colW = [0.15, 0.36, 0.15, 0.1, 0.1, 0.14].map((f) => f * contentW);
  const colX: number[] = [];
  colW.reduce((x, w, i) => ((colX[i] = x), x + w), margin);

  let page: PDFPage = pdfDoc.addPage(pageSize);
  let y = height - margin;

  const marcaAgua = (p: PDFPage) => {
    if (!isDraft && !isAnulado) return;
    const texto = isDraft ? "RASCUNHO - NÃO SERVE DE FATURA" : "ANULADA";
    const size = isDraft ? 34 : 52;
    p.drawText(seguro(texto), {
      x: width / 2 - bold.widthOfTextAtSize(seguro(texto), size) / 2,
      y: height / 2,
      size,
      font: bold,
      color: VERMELHO,
      opacity: 0.11,
      rotate: degrees(45),
    });
  };
  marcaAgua(page);

  const texto = (t: string, x: number, yy: number, size = 10, fonte: PDFFont = font, color = TEXTO) =>
    page.drawText(seguro(t), { x, y: yy, size, font: fonte, color });
  const direita = (t: string, xRight: number, yy: number, size: number, fonte: PDFFont) =>
    texto(t, xRight - fonte.widthOfTextAtSize(seguro(t), size), yy, size, fonte);

  // Emitente (53%) / Cliente (44%)
  const empresaW = contentW * 0.53;
  const clienteX = margin + contentW * 0.56;
  const clienteW = contentW * 0.44;
  let yEmpresa = y - 16;
  for (const linha of wrap(documento.empresa.nome, empresaW, bold, 16).slice(0, 2)) {
    texto(linha, margin, yEmpresa, 16, bold, VERDE);
    yEmpresa -= 19;
  }
  texto(`NIF: ${documento.empresa.nif}`, margin, yEmpresa);
  yEmpresa -= 14;
  for (const linha of wrap(documento.empresa.morada, empresaW, font, 10).slice(0, 3)) {
    texto(linha, margin, yEmpresa);
    yEmpresa -= 14;
  }
  const clienteLinhas = [
    ...wrap(documento.cliente.nome, clienteW - 20, font, 10),
    `NIF: ${documento.cliente.nif}`,
    ...wrap(documento.cliente.morada, clienteW - 20, font, 10),
  ];
  const clienteH = 14 + 14 + clienteLinhas.length * 14 + 6;
  page.drawRectangle({ x: clienteX, y: y - clienteH, width: clienteW, height: clienteH, color: FUNDO });
  let yCliente = y - 16;
  texto("Exmo(s) Sr(s):", clienteX + 10, yCliente, 10, bold);
  yCliente -= 14;
  for (const linha of clienteLinhas) {
    texto(linha, clienteX + 10, yCliente);
    yCliente -= 14;
  }
  y = Math.min(yEmpresa, y - clienteH) - 18;

  // Título / data / Original
  texto(truncar(`${tituloDocumento} n.º ${documento.numeroDocumento}`, contentW, bold, 16), margin, y, 16, bold, VERDE);
  y -= 20;
  texto(`Data de Emissão: ${documento.dataEmissao}`, margin, y);
  y -= 14;
  if (!isDraft && !isAnulado) {
    texto("Original", margin, y, 10, bold);
    y -= 14;
  }
  y -= 8;

  const cabecalhoTabela = () => {
    const rotulos = ["Código", "Descrição", "Pr. Unitário", "Qtd.", "IVA", "Total"];
    rotulos.forEach((rotulo, i) => {
      if (i < 2) texto(rotulo, colX[i], y, 10, bold);
      else direita(rotulo, colX[i] + colW[i] - 2, y, 10, bold);
    });
    y -= 6;
    page.drawLine({ start: { x: margin, y }, end: { x: width - margin, y }, thickness: 1, color: LINHA });
    y -= 16;
  };
  cabecalhoTabela();

  // Linhas (pagina com cabeçalho repetido; descrição pode quebrar)
  for (const item of documento.itens) {
    const descLinhas = wrap(item.descricao, colW[1] - 6, font, 10);
    const rowH = Math.max(item.taxaIva === 0 && item.motivoIsencaoCode ? 27 : 16, descLinhas.length * 12 + 6);
    if (y - rowH < 110) {
      page = pdfDoc.addPage(pageSize);
      marcaAgua(page);
      y = height - margin - 10;
      cabecalhoTabela();
    }
    texto(truncar(item.codigo, colW[0] - 4, mono, 9), colX[0], y, 9, mono);
    descLinhas.forEach((linha, i) => texto(linha, colX[1], y - i * 12));
    direita(formatCurrencyDeterministic(item.precoUnitario, documento.moeda), colX[2] + colW[2] - 2, y, 7.5, mono);
    direita(item.quantidade.toFixed(2), colX[3] + colW[3] - 2, y, 8, mono);
    direita(`${item.taxaIva.toFixed(2)}%`, colX[4] + colW[4] - 2, y, 8, mono);
    if (item.taxaIva === 0 && item.motivoIsencaoCode)
      direita(`(${item.motivoIsencaoCode})`, colX[4] + colW[4] - 2, y - 11, 8, mono);
    direita(formatCurrencyDeterministic(item.total, documento.moeda), colX[5] + colW[5] - 2, y, 7.5, mono);
    y -= rowH - 4;
    page.drawLine({ start: { x: margin, y }, end: { x: width - margin, y }, thickness: 0.5, color: LINHA_CLARA });
    y -= 12;
  }

  // Totais (44%, à direita)
  const totaisX = width - margin - contentW * 0.44;
  if (y < 170) {
    page = pdfDoc.addPage(pageSize);
    marcaAgua(page);
    y = height - margin - 10;
  }
  y -= 6;
  const totalLinha = (rotulo: string, valor: number, fonte: PDFFont, fonteValor: PDFFont) => {
    texto(rotulo, totaisX, y, 10, fonte);
    direita(formatCurrencyDeterministic(valor, documento.moeda), width - margin, y, 9, fonteValor);
    y -= 16;
  };
  totalLinha("Valor Base:", documento.totais.incidencia, font, mono);
  totalLinha("Total Imposto:", documento.totais.imposto, font, mono);
  page.drawLine({ start: { x: totaisX, y: y + 4 }, end: { x: width - margin, y: y + 4 }, thickness: 1, color: TEXTO });
  y -= 6;
  totalLinha("Total a Pagar:", documento.totais.totalGeral, bold, monoBold);

  // Rodapé fiscal: isenções + linha AGT (última página, como no template)
  const rodapeLinhas: { t: string; fonte: PDFFont }[] = [];
  if (isencoes.length > 0) {
    rodapeLinhas.push({ t: "Motivos de Isenção:", fonte: bold });
    for (const code of isencoes)
      rodapeLinhas.push({ t: `${code} - ${ISENCAO_LABELS[code] ?? "Isenção conforme legislação aplicável."}`, fonte: font });
  }
  rodapeLinhas.push({
    t: `${assinaturaCurta} - Processado por programa validado n.º ${agtNumber}/AGT`,
    fonte: bold,
  });
  const rodapeH = rodapeLinhas.length * 12 + 18;
  if (y - rodapeH < margin) {
    page = pdfDoc.addPage(pageSize);
    marcaAgua(page);
    y = height - margin - 10;
  }
  const rodapeY = Math.min(y - 14, margin + rodapeH);
  page.drawLine({ start: { x: margin, y: rodapeY }, end: { x: width - margin, y: rodapeY }, thickness: 1, color: LINHA });
  let ry = rodapeY - 16;
  for (const linha of rodapeLinhas) {
    texto(truncar(linha.t, contentW, linha.fonte, 8), margin, ry, 8, linha.fonte, CINZA);
    ry -= 12;
  }

  return pdfDoc.save();
}
