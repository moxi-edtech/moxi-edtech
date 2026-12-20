import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import { RODAPE_GEOMETRIA, linhasRodapeDocumento, rotuloPagina } from "@/lib/pdf/rodapeDocumento";
import { linhasCabecalhoDocumento } from "@/lib/pdf/cabecalhoDocumento";

/** PDF nominal isolado. Nunca incluir nomes de alunos nos metadados. */
export type NominalA4Row = {
  numero: string;
  processo: string;
  nome: string;
  turma: string;
  estado: string;
  nascimento?: string;
  naturalidade?: string;
  bi?: string;
  // Permite colunas adicionais na lista geral sem replicar o layout institucional.
  [campo: string]: string | undefined;
};
export type NominalA4Options = {
  escola: string;
  turma: string;
  anoLetivo: string;
  modo: string;
  alunos: readonly NominalA4Row[];
  excluidos: string;
  emissor: string;
  emitidoEm?: Date;
  camposSensiveis?: boolean;
  logoBytes?: Uint8Array;
  qrImageBytes?: Uint8Array;
  /** O relatório geral de alunos reutiliza o mesmo template com outras colunas. */
  titulo?: string;
  colunas?: readonly { key: keyof NominalA4Row; label: string; width: number }[];
  contexto?: readonly string[];
  vazio?: string;
  /** Códigos Lei 8/25 da escola para a tutela do cabeçalho. */
  provinciaCodigo?: string | null;
  municipioCodigo?: string | null;
};

type CellColumn = { key: keyof NominalA4Row; label: string; width: number };
type PreparedRow = { columns: string[][]; height: number };

/** O Nº impresso é a posição na lista exportada, não o número de chamada guardado. */
export function numberNominalA4Rows(rows: readonly NominalA4Row[]): NominalA4Row[] {
  return rows.map((row, index) => ({ ...row, numero: String(index + 1) }));
}

const A4_PORTRAIT: [number, number] = [595.28, 841.89];
const A4_LANDSCAPE: [number, number] = [841.89, 595.28];
const MARGIN = 32;
const FOOTER_BOTTOM = 26;
const TEXT_SIZE = 9;
const ROW_LINE_HEIGHT = 11;

/** WinAnsi preserva os acentos do português. Outros símbolos têm fallback legível. */
function printable(text: string, font: PDFFont): string {
  return Array.from(text).map((glyph) => {
    try {
      font.widthOfTextAtSize(glyph, TEXT_SIZE);
      return glyph;
    } catch {
      const folded = glyph.normalize("NFKD").replace(/[\u0300-\u036f]/g, "");
      const mapped = Array.from(folded).filter((c) => {
        try { font.widthOfTextAtSize(c, TEXT_SIZE); return true; } catch { return false; }
      }).join("");
      return mapped || "?";
    }
  }).join("");
}

function wrap(text: string, width: number, font: PDFFont, size = TEXT_SIZE): string[] {
  const content = printable(text || "—", font);
  const max = Math.max(1, width - 9);
  const lines: string[] = [];
  let current = "";
  for (const word of content.split(/\s+/).filter(Boolean)) {
    const joined = current ? current + " " + word : word;
    if (font.widthOfTextAtSize(joined, size) <= max) {
      current = joined;
      continue;
    }
    if (current) lines.push(current);
    current = "";
    for (const c of Array.from(word)) {
      if (current && font.widthOfTextAtSize(current + c, size) > max) {
        lines.push(current);
        current = "";
      }
      current += c;
    }
  }
  if (current) lines.push(current);
  return lines.length ? lines : ["—"];
}

function drawFit(
  page: PDFPage, value: string, x: number, top: number, width: number,
  font: PDFFont, size: number, lineHeight: number, maxLines = 10, centrado = false
): number {
  const lines = wrap(value, width, font, size).slice(0, maxLines);
  for (let i = 0; i < lines.length; i++) {
    const lx = centrado ? x + (width - font.widthOfTextAtSize(lines[i], size)) / 2 : x;
    page.drawText(lines[i], { x: lx, y: top - (i * lineHeight), font, size, color: rgb(0.13, 0.17, 0.23) });
  }
  return lines.length;
}

/**
 * Uma única lista por turma/classe. Os blocos do cabeçalho são redesenhados
 * em cada página, e a assinatura/QR são indivisíveis.
 */
export async function renderNominalA4(options: NominalA4Options): Promise<Uint8Array> {
  const {
    escola, turma, anoLetivo, modo, alunos, excluidos, emissor,
    emitidoEm = new Date(), camposSensiveis = false, logoBytes, qrImageBytes,
    titulo = "LISTA NOMINAL DE ALUNOS", colunas, contexto, vazio, provinciaCodigo, municipioCodigo,
  } = options;

  const doc = await PDFDocument.create();
  doc.setTitle(titulo === "LISTA NOMINAL DE ALUNOS" ? "Lista nominal de alunos" : titulo);
  doc.setAuthor("KLASSE");
  doc.setProducer("KLASSE");
  doc.setSubject("Lista académica de alunos");
  doc.setKeywords(["lista nominal", "educação", "escola"]);

  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const [pageW, pageH] = camposSensiveis ? A4_LANDSCAPE : A4_PORTRAIT;
  const available = pageW - 2 * MARGIN;
  const cols: readonly CellColumn[] = colunas ?? (camposSensiveis
    ? [
        { key: "numero", label: "Nº", width: 26 },
        { key: "processo", label: "Processo", width: 70 },
        { key: "nome", label: "Nome completo", width: 250 },
        { key: "turma", label: "Turma", width: 78 },
        { key: "estado", label: "Situação", width: 63 },
        { key: "nascimento", label: "Nascimento", width: 72 },
        { key: "naturalidade", label: "Naturalidade", width: 92 },
        { key: "bi", label: "BI", width: 98 },
      ]
    : [
        { key: "numero", label: "Nº", width: 27 },
        { key: "processo", label: "Processo", width: 78 },
        { key: "nome", label: "Nome completo", width: 254 },
        { key: "turma", label: "Turma", width: 103 },
        { key: "estado", label: "Situação", width: 69 },
      ]);
  const used = cols.reduce((sum, col) => sum + col.width, 0);
  if (used > available) throw new Error("Largura da pauta ultrapassa a área útil do A4");

  const dateLabel = new Intl.DateTimeFormat("pt-PT", {
    timeZone: "Africa/Luanda", day: "2-digit", month: "2-digit", year: "numeric",
    hour: "2-digit", minute: "2-digit",
  }).format(emitidoEm);

  let embeddedLogo: Awaited<ReturnType<typeof doc.embedPng>> | null = null;
  if (logoBytes?.length) {
    try {
      embeddedLogo = logoBytes[0] === 0x89
        ? await doc.embedPng(logoBytes)
        : await doc.embedJpg(logoBytes);
    } catch { /* Logo indisponível: impressão continua sem perda de dados. */ }
  }

  const tituloDocumento = titulo === "LISTA NOMINAL DE ALUNOS" ? "Lista Nominal de Alunos" : titulo;
  const cabecalhoLinhas = linhasCabecalhoDocumento({
    escola,
    documento: tituloDocumento,
    natureza: "oficial",
    tutela: "ministerio",
    provinciaCodigo,
    municipioCodigo,
    contexto: [
      { rotulo: "Ano lectivo", valor: anoLetivo },
      { rotulo: "Turma", valor: turma },
      ...(contexto
        ? []
        : [
            { rotulo: "Modo", valor: modo },
            { rotulo: "Matrículas", valor: alunos.length },
            { rotulo: "Excluídos", valor: excluidos },
          ]),
    ],
  });

  let paginaNumero = 0;
  const openPage = (): { page: PDFPage; y: number } => {
    paginaNumero += 1;
    const primeira = paginaNumero === 1;
    const page = doc.addPage([pageW, pageH]);
    // Cabeçalho comum (contrato em lib/pdf/cabecalhoDocumento):
    // completo na primeira página, compacto nas continuações —
    // nenhuma página órfã de escola/documento/turma.
    const headerTop = pageH - MARGIN;
    const natureza = cabecalhoLinhas.natureza.toUpperCase();
    const desenhaNatureza = (y: number) => {
      page.drawText(printable(natureza, bold), {
        x: (pageW - bold.widthOfTextAtSize(printable(natureza, bold), 7)) / 2,
        y, font: bold, size: 7, color: rgb(0.122, 0.42, 0.231),
      });
    };
    let y: number;
    if (!primeira) {
      const continuacao = printable(
        `${[cabecalhoLinhas.escola, tituloDocumento].filter(Boolean).join(" • ")} (continuação)`,
        bold,
      );
      page.drawText(continuacao, {
        x: (pageW - bold.widthOfTextAtSize(continuacao, 7.5)) / 2, y: headerTop - 8, font: bold, size: 7.5, color: rgb(0.2, 0.255, 0.333),
      });
      desenhaNatureza(headerTop - 19);
      y = headerTop - 30;
      if (cabecalhoLinhas.contexto) {
        y -= drawFit(page, cabecalhoLinhas.contexto, MARGIN, y, available, font, 7.5, 10, 1, true) * 10;
      }
      page.drawLine({ start: { x: MARGIN, y }, end: { x: pageW - MARGIN, y }, thickness: 0.5, color: rgb(0.796, 0.835, 0.882) });
      y -= 16;
    } else {
      // Cabeçalho institucional centrado: logótipo acima, tutela,
      // escola, natureza, regra, título e contexto ao centro.
      let hy = headerTop - 8;
      if (embeddedLogo) {
        const size = embeddedLogo.scaleToFit(42, 42);
        page.drawImage(embeddedLogo, {
          x: (pageW - size.width) / 2, y: hy - size.height + 8,
          width: size.width, height: size.height,
        });
        hy -= size.height + 4;
      }
      for (const linha of cabecalhoLinhas.tutela) {
        const texto = printable(linha.toUpperCase(), font);
        page.drawText(texto, {
          x: (pageW - font.widthOfTextAtSize(texto, 7.5)) / 2, y: hy,
          font, size: 7.5, color: rgb(0.392, 0.455, 0.545),
        });
        hy -= 10;
      }
      if (cabecalhoLinhas.escola) {
        for (const linha of wrap(cabecalhoLinhas.escola.toUpperCase(), available, bold, 13).slice(0, 2)) {
          page.drawText(linha, {
            x: (pageW - bold.widthOfTextAtSize(linha, 13)) / 2, y: hy - 4,
            font: bold, size: 13, color: rgb(0.058, 0.09, 0.165),
          });
          hy -= 16;
        }
      }
      desenhaNatureza(hy - 2);
      y = hy - 14;
      page.drawLine({ start: { x: MARGIN, y }, end: { x: pageW - MARGIN, y }, thickness: 1.5, color: rgb(0.122, 0.42, 0.231) });
      y -= 24;
      const tituloTexto = printable(tituloDocumento.toUpperCase(), bold);
      page.drawText(tituloTexto, { x: (pageW - bold.widthOfTextAtSize(tituloTexto, 15)) / 2, y, font: bold, size: 15, color: rgb(0.058, 0.09, 0.165) });
      y -= 17;
      if (cabecalhoLinhas.contexto) {
        y -= drawFit(page, cabecalhoLinhas.contexto, MARGIN, y, available, font, 8.5, 12, 2, true) * 12;
      }
      if (contexto) {
        for (const linha of contexto) {
          y -= drawFit(page, linha, MARGIN, y, available, font, 9, 12) * 12;
        }
        y -= drawFit(page, "Alunos: " + alunos.length, MARGIN, y, available, font, 8, 11) * 11;
      }
      y -= 4;
    }
    if (camposSensiveis) {
      page.drawText("INFORMAÇÃO SENSÍVEL - USO AUTORIZADO", { x: MARGIN, y, font: bold, size: 8, color: rgb(0.62, 0.25, 0.17) });
      y -= 12;
    }
    y -= 10;
    page.drawRectangle({ x: MARGIN, y: y - 19, width: used, height: 19, color: rgb(0.12, 0.17, 0.24) });
    let x = MARGIN;
    for (const col of cols) {
      page.drawText(printable(col.label, bold), { x: x + 4, y: y - 12, size: 7.7, font: bold, color: rgb(1, 1, 1) });
      x += col.width;
    }
    y -= 21;
    return { page, y };
  };

  const prepared: PreparedRow[] = numberNominalA4Rows(alunos).map((row) => {
    const lines = cols.map((col) => wrap(String(row[col.key] ?? "—"), col.width, font));
    return {
      columns: lines,
      height: Math.max(22, 8 + Math.max(...lines.map((x) => x.length)) * ROW_LINE_HEIGHT),
    };
  });

  let { page, y } = openPage();

  if (prepared.length === 0) {
    y -= 25;
    page.drawText(printable(vazio ?? "Sem alunos matriculados neste período", bold), { x: MARGIN + 8, y, font: bold, size: 11 });
  }

  for (let rowIdx = 0; rowIdx < prepared.length; rowIdx++) {
    const row = prepared[rowIdx];
    if (y - row.height < FOOTER_BOTTOM + 35) {
      ({ page, y } = openPage());
    }
    if (rowIdx % 2 === 1) {
      page.drawRectangle({ x: MARGIN, y: y - row.height + 1, width: used, height: row.height, color: rgb(0.96, 0.97, 0.98) });
    }
    let x = MARGIN;
    for (let i = 0; i < cols.length; i++) {
      for (let line = 0; line < row.columns[i].length; line++) {
        page.drawText(row.columns[i][line], {
          x: x + 4, y: y - 12 - line * ROW_LINE_HEIGHT,
          font, size: TEXT_SIZE, color: rgb(0.16, 0.20, 0.26),
        });
      }
      x += cols[i].width;
    }
    y -= row.height;
    page.drawLine({ start: { x: MARGIN, y }, end: { x: MARGIN + used, y }, thickness: 0.3, color: rgb(0.81, 0.84, 0.87) });
  }

  // Reservar o bloco indivisível antes de o desenhar (incluindo QR).
  const signatureHeight = qrImageBytes?.length ? 114 : 77;
  if (y - signatureHeight < FOOTER_BOTTOM + 30) {
    ({ page, y } = openPage());
  }
  y -= 18;
  page.drawText("Total de alunos: " + alunos.length, { x: MARGIN + 4, y, font: bold, size: 10 });
  y -= 34;
  page.drawLine({ start: { x: MARGIN + 4, y }, end: { x: MARGIN + 195, y }, thickness: 0.8, color: rgb(0.18, 0.24, 0.29) });
  y -= 14;
  page.drawText("Assinatura da Direcção", { x: MARGIN + 4, y, font, size: 9 });
  if (qrImageBytes?.length) {
    try {
      const qr = await doc.embedPng(qrImageBytes);
      const qrSize = 74;
      page.drawImage(qr, { x: pageW - MARGIN - qrSize, y: y - 11, width: qrSize, height: qrSize });
      page.drawText("Verificação digital", {
        x: pageW - MARGIN - qrSize - 6, y: y - 20, font, size: 8,
      });
    } catch { /* QR não pode invalidar a lista nominal. */ }
  }

  // Rodapé comum (contrato em lib/pdf/rodapeDocumento): mesma
  // posição, tipografia e assinatura dos restantes documentos.
  const linhas = linhasRodapeDocumento({
    escola: cabecalhoLinhas.escola,
    documento: titulo === "LISTA NOMINAL DE ALUNOS" ? "Lista Nominal de Alunos" : titulo,
    natureza: "oficial",
    emissao: dateLabel,
    extra: "Utilizador: " + printable(emissor, font),
  });
  const pages = doc.getPages();
  pages.forEach((p, idx) => {
    const left = RODAPE_GEOMETRIA.lateral;
    const right = pageW - RODAPE_GEOMETRIA.lateral;
    const lineY = RODAPE_GEOMETRIA.bottom + 22;
    const size = RODAPE_GEOMETRIA.fontSize;
    p.drawLine({
      start: { x: left, y: lineY },
      end: { x: right, y: lineY },
      thickness: 0.5, color: rgb(0.796, 0.835, 0.882),
    });
    const label = rotuloPagina(idx + 1, pages.length);
    let identificacao = printable(linhas.identificacao, bold);
    const maxIdentificacao = right - left - bold.widthOfTextAtSize(label, size) - 12;
    while (identificacao.length > 1 && bold.widthOfTextAtSize(identificacao, size) > maxIdentificacao) {
      identificacao = identificacao.slice(0, -2).trimEnd() + "…";
    }
    p.drawText(identificacao, {
      x: left, y: lineY - 10, font: bold, size, color: rgb(0.2, 0.255, 0.333),
    });
    p.drawText(label, {
      x: right - bold.widthOfTextAtSize(label, size),
      y: lineY - 10, font: bold, size, color: rgb(0.2, 0.255, 0.333),
    });
    const assinatura = printable(linhas.assinatura, bold).toUpperCase();
    let detalhe = printable(linhas.detalhe, font);
    const maxDetalhe = right - left - bold.widthOfTextAtSize(assinatura, size - 0.5) - 12;
    while (detalhe.length > 1 && font.widthOfTextAtSize(detalhe, size) > maxDetalhe) {
      detalhe = detalhe.slice(0, -2).trimEnd() + "…";
    }
    p.drawText(detalhe, {
      x: left, y: lineY - 20, font, size, color: rgb(0.392, 0.455, 0.545),
    });
    p.drawText(assinatura, {
      x: right - bold.widthOfTextAtSize(assinatura, size - 0.5),
      y: lineY - 20, font: bold, size: size - 0.5, color: rgb(0.122, 0.42, 0.231),
    });
  });
  return doc.save();
}
