import { PDFDocument, StandardFonts, rgb, type PDFFont } from "pdf-lib";
import { safeLogoData } from "../provas/branding";
import { drawValidationQr } from "./qr";
import {
  RODAPE_GEOMETRIA,
  linhasRodapeDocumento,
  rotuloPagina,
  type RodapeDocumentoDados,
} from "./rodapeDocumento";
import {
  CABECALHO_GEOMETRIA,
  linhasCabecalhoDocumento,
  type CabecalhoDocumentoDados,
} from "./cabecalhoDocumento";

export type InstitutionalPdfOptions = {
  title: string;
  subtitle?: string;
  orientation?: "portrait" | "landscape";
  /** Formato da página; A4 por omissão (pautas usam A3). */
  pageSize?: "A4" | "A3";
  /** Opt-in: complete institutional header also on continuation pages. */
  repeatFullHeader?: boolean;
  /** Opt-in compact full header/footer for the A4 landscape grade grid only. */
  pautaA4?: { validationUrl?: string | null; studentConsultation?: boolean };
  school: {
    name: string;
    nif?: string | null;
    address?: string | null;
    contacts?: string | null;
    logoUrl?: string | null;
    /** Already validated, bounded raster from the institutional storage reader. */
    logoData?: string | null;
    fallbackLogoUrl?: string | null;
    validationBaseUrl?: string | null;
  };
  verificationToken?: string;
  footerText?: string;
  /** Rodapé comum; por omissão deriva de escola + título (oficial). */
  rodape?: Partial<Omit<RodapeDocumentoDados, "escola">>;
  /** Cabeçalho comum; por omissão deriva de escola + título/subtítulo. */
  cabecalho?: Partial<Omit<CabecalhoDocumentoDados, "escola" | "logoUrl" | "documento">>;
  content: (ctx: {
    page: ReturnType<PDFDocument["addPage"]>;
    pdfDoc: PDFDocument;
    width: number;
    height: number;
    margin: number;
    contentStartY: number;
    font: PDFFont;
    boldFont: PDFFont;
    verificationUrl?: string;
  }) => Promise<void>;
};

// Official Brand Colors
const KLASSE_GREEN = rgb(0.1216, 0.4196, 0.2314); // #1F6B3B
const SLATE_500 = rgb(0.3922, 0.4549, 0.5451); // #64748B
const SLATE_900 = rgb(0.0588, 0.0902, 0.1647); // #0F172A

function wrapText(text: string, maxWidth: number, font: PDFFont, size: number) {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let current = "";

  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (font.widthOfTextAtSize(candidate, size) <= maxWidth) {
      current = candidate;
    } else {
      if (current) lines.push(current);
      current = word;
    }
  }

  if (current) lines.push(current);
  return lines;
}

type FetchedImage = {
  bytes: Uint8Array;
  contentType: string | null;
};

export async function fetchImageBytes(url: string): Promise<FetchedImage> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Erro ao carregar imagem: ${response.status}`);
  const arrayBuffer = await response.arrayBuffer();
  return {
    bytes: new Uint8Array(arrayBuffer),
    contentType: response.headers.get("content-type"),
  };
}

export function detectImageFormat(bytes: Uint8Array, contentType: string | null, url: string) {
  const normalizedType = contentType?.toLowerCase() ?? "";
  if (normalizedType.includes("png")) return "png" as const;
  if (normalizedType.includes("jpeg") || normalizedType.includes("jpg")) return "jpg" as const;

  if (bytes.length >= 8) {
    const pngSignature = [0x89, 0x50, 0x4e, 0x47];
    if (pngSignature.every((byte, index) => bytes[index] === byte)) return "png" as const;
  }

  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xd8) {
    return "jpg" as const;
  }

  const normalizedUrl = url.toLowerCase();
  if (normalizedUrl.includes(".png")) return "png" as const;
  if (normalizedUrl.includes(".jpeg") || normalizedUrl.includes(".jpg")) return "jpg" as const;

  throw new Error(`Formato de imagem não suportado: ${contentType ?? "desconhecido"}`);
}

async function embedSchoolLogo(
  pdfDoc: PDFDocument,
  school: InstitutionalPdfOptions["school"]
) {
  const data = safeLogoData(school.logoData);
  if (data) {
    try {
      const image = data.startsWith("data:image/png;")
        ? await pdfDoc.embedPng(data)
        : data.startsWith("data:image/jpeg;")
          ? await pdfDoc.embedJpg(data)
          : null;
      if (image) return { image, sourceUrl: null };
    } catch {
      console.warn("[pdf] validated institutional raster could not be embedded");
    }
  }
  const candidates = [school.logoUrl, school.fallbackLogoUrl]
    .map((value) => value?.trim() || null)
    .filter((value, index, list): value is string => Boolean(value) && list.indexOf(value) === index);

  for (const candidate of candidates) {
    try {
      const { bytes, contentType } = await fetchImageBytes(candidate);
      const format = detectImageFormat(bytes, contentType, candidate);
      const image = format === "png" ? await pdfDoc.embedPng(bytes) : await pdfDoc.embedJpg(bytes);
      return { image, sourceUrl: candidate };
    } catch (error) {
      console.warn("Não foi possível carregar o logotipo:", candidate, error);
    }
  }

  return null;
}

export async function createInstitutionalPdf({
  title,
  subtitle,
  school,
  verificationToken,
  footerText: customFooterText,
  rodape,
  cabecalho,
  orientation = "portrait",
  pageSize = "A4",
  repeatFullHeader = false,
  pautaA4,
  content,
}: InstitutionalPdfOptions) {
  const pdfDoc = await PDFDocument.create();
  const [curto, longo] = pageSize === "A3" ? [841.89, 1190.55] : [595.28, 841.89];
  const page = pdfDoc.addPage((orientation === "landscape" ? [longo, curto] : [curto, longo]) as any);
  const width = page.getWidth();
  const height = page.getHeight();
  const margin = 40;
  const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const boldFont = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

  const validationBaseUrl = school.validationBaseUrl?.replace(/\/$/, "");
  const verificationUrl =
    validationBaseUrl && verificationToken
      ? `${validationBaseUrl}/${verificationToken}`
      : undefined;

  // Cabeçalho comum: mesmo contrato/identidade dos templates
  // React-PDF (lib/pdf/cabecalhoDocumento). Escola genérica
  // inventada ("Escola") é omitida, nunca impressa como identidade.
  const cabecalhoLinhas = linhasCabecalhoDocumento({
    escola: school.name,
    logoUrl: school.logoUrl,
    tutela: cabecalho?.tutela ?? null,
    provincia: cabecalho?.provincia ?? null,
    municipio: cabecalho?.municipio ?? null,
    provinciaCodigo: cabecalho?.provinciaCodigo ?? null,
    municipioCodigo: cabecalho?.municipioCodigo ?? null,
    documento: title,
    subtitulo: cabecalho?.subtitulo ?? subtitle ?? null,
    natureza: cabecalho?.natureza ?? rodape?.natureza ?? "oficial",
    contexto: cabecalho?.contexto ?? [],
  });
  const escolaCanonica = cabecalhoLinhas.escola;

  // Cabeçalho institucional centrado (mesmo formato dos React-PDF):
  // logótipo centrado acima, tutela/escola/título/contexto centrados,
  // natureza discreta centrada sob a identidade.
  const centrado = (p: any, texto: string, y: number, size: number, fonte: any, color: any) =>
    p.drawText(texto, { x: (width - fonte.widthOfTextAtSize(texto, size)) / 2, y, size, font: fonte, color });

  const embeddedLogo = await embedSchoolLogo(pdfDoc, school);
  // The A4 side lanes preserve the 56-pupil grid. Use their full visual
  // height for a more legible institutional identity, without shrinking
  // grades, moving the QR or clipping long school and course names.
  const drawPautaA4Header = (p: typeof page) => {
    const lateral = CABECALHO_GEOMETRIA.lateral;
    const top = height - 10;
    const qrSize = 92;
    const sideLane = qrSize + 52;
    const maxTextWidth = width - 2 * (lateral + sideLane);
    const ink = rgb(0.24, 0.29, 0.35);
    const natureColor = (cabecalho?.natureza ?? rodape?.natureza ?? "oficial") === "oficial"
      ? KLASSE_GREEN : rgb(0.706, 0.325, 0.035);
    const details = [school.nif ? `NIF: ${school.nif}` : null, school.address, school.contacts].filter(Boolean);
    type Style = readonly [size: number, advance: number];
    type Profile = {
      tutela: Style; school: Style; nature: Style; title: Style; context: Style; gap: number;
    };
    // Measure actual wrapped lines before drawing. The old profile is the
    // vertical budget, not the desired typographic hierarchy. For rare very
    // long metadata use the original budget rather than truncate a field.
    const baseline: Profile = { tutela: [7,8], school:[10,12], nature:[6.5,8], title:[10,11], context:[7,8], gap:2 };
    const spacious: Profile = { tutela:[8.5,9.4], school:[14,15.5], nature:[7.8,10], title:[13,14], context:[8.5,9.8], gap:3 };
    const balanced: Profile = { tutela:[8.2,8.2], school:[12.5,12.5], nature:[7.5,10], title:[12,11], context:[8,8], gap:2 };
    const wideContext: Profile = { ...balanced, context:[7,8] };
    const layout = (profile: Profile) => {
      let y = top - 7;
      const rows: { text: string; y: number; size: number; font: PDFFont; color: ReturnType<typeof rgb> }[] = [];
      const lines = (text: string, style: Style, fonte: PDFFont, color: ReturnType<typeof rgb>) => {
        const [size, advance] = style;
        const emit = (text: string) => { rows.push({ text, y, size, font: fonte, color }); y -= advance; };
        for (const wrapped of wrapText(text, maxTextWidth, fonte, size)) {
          let remaining = wrapped;
          while (fonte.widthOfTextAtSize(remaining, size) > maxTextWidth) {
            let cut = remaining.length;
            while (cut > 1 && fonte.widthOfTextAtSize(remaining.slice(0, cut), size) > maxTextWidth) cut--;
            emit(remaining.slice(0, cut));
            remaining = remaining.slice(cut);
          }
          if (remaining) emit(remaining);
        }
      };
      for (const linha of cabecalhoLinhas.tutela) lines(linha.toUpperCase(), profile.tutela, font, ink);
      if (escolaCanonica) { y -= profile.gap; lines(escolaCanonica.toUpperCase(), profile.school, boldFont, SLATE_900); }
      if (details.length) lines(details.join(" • "), profile.context, font, ink);
      lines(cabecalhoLinhas.natureza.toUpperCase(), profile.nature, boldFont, natureColor);
      lines(cabecalhoLinhas.titulo.toUpperCase(), profile.title, boldFont, SLATE_900);
      if (cabecalhoLinhas.subtitulo) lines(cabecalhoLinhas.subtitulo, profile.context, font, ink);
      if (cabecalhoLinhas.contexto) lines(cabecalhoLinhas.contexto, profile.context, font, SLATE_900);
      return { rows, bottom:y };
    };
    const original = layout(baseline);
    // A QR already reserves this lane. The measured original remains the
    // limit if a school has unusually long metadata. No changes to grid rows.
    const budget = Math.min(original.bottom, top - qrSize - 1);
    const selected = [spacious, balanced, wideContext].map(layout).find(plan => plan.bottom >= budget) ?? original;
    if (embeddedLogo) {
      const dims = embeddedLogo.image.scale(Math.min(74 / embeddedLogo.image.height, 110 / embeddedLogo.image.width));
      p.drawImage(embeddedLogo.image, { x: lateral, y: top - 4 - dims.height, width: dims.width, height: dims.height });
    }
    for (const row of selected.rows) centrado(p, row.text, row.y, row.size, row.font, row.color);
    let y = Math.min(selected.bottom, budget);
    if (pautaA4?.validationUrl) {
      const qrX = width - lateral - qrSize;
      const qrY = top - qrSize;
      drawValidationQr(p, pautaA4.validationUrl, qrX, qrY, qrSize);
      const label = "Validar pauta";
      if (pautaA4.studentConsultation) {
        // The dedicated 52 pt side lane keeps every instruction outside both
        // the QR quiet zone and the measured institutional text.
        const laneWidth = 48;
        const laneX = qrX - laneWidth - 4;
        const put = (text: string, baseline: number, face: PDFFont, preferredSize: number) => {
          const size = Math.min(preferredSize, laneWidth / face.widthOfTextAtSize(text, 1));
          p.drawText(text, { x: laneX + (laneWidth - face.widthOfTextAtSize(text, size)) / 2,
            y: baseline, size, font: face, color: SLATE_900 });
        };
        put(label, qrY + 39, boldFont, 7);
        put("Aponta a câmara", qrY + 28, font, 6.5);
        put("para consultar", qrY + 19, font, 6.5);
        put("as tuas notas.", qrY + 10, font, 6.5);
      } else {
        p.drawText(label, { x: qrX - boldFont.widthOfTextAtSize(label, 6) - 4,
          y: qrY + 3, size: 6, font: boldFont, color: SLATE_900 });
      }
      y = Math.min(y, qrY - 1);
    }
    const ruleY = y - 1;
    p.drawLine({ start: { x: lateral, y: ruleY }, end: { x: width - lateral, y: ruleY },
      thickness: 0.6, color: KLASSE_GREEN });
    return ruleY - 3;
  };
  const drawHeader = (p: any) => {
    let headerY = height - margin - 8;
    if (embeddedLogo) {
      const scale = Math.min(42 / embeddedLogo.image.height, 130 / embeddedLogo.image.width);
      const logoDims = embeddedLogo.image.scale(scale);
      headerY -= logoDims.height - 8;
      p.drawImage(embeddedLogo.image, {
        x: (width - logoDims.width) / 2, y: headerY,
        width: logoDims.width, height: logoDims.height,
      });
      headerY -= 12;
    }
    for (const linha of cabecalhoLinhas.tutela) {
      centrado(p, linha.toUpperCase(), headerY, 7.5, font, SLATE_500);
      headerY -= 10;
    }
    if (escolaCanonica) {
      for (const linha of wrapText(escolaCanonica.toUpperCase(), width - 2 * margin, boldFont, 13).slice(0, 2)) {
        centrado(p, linha, headerY - 4, 13, boldFont, SLATE_900);
        headerY -= 16;
      }
    }
    const details: string[] = [];
    if (school.nif) details.push(`NIF: ${school.nif}`);
    if (school.address) details.push(school.address);
    if (school.contacts) details.push(school.contacts);
    if (details.length > 0) {
      for (const line of wrapText(details.join("  \u2022  "), width - 2 * margin, font, 8).slice(0, 2)) {
        centrado(p, line, headerY - 2, 8, font, SLATE_500);
        headerY -= 11;
      }
    }
    const natureza = cabecalhoLinhas.natureza.toUpperCase();
    centrado(p, natureza, headerY - 2, 7, boldFont,
      (cabecalho?.natureza ?? rodape?.natureza ?? "oficial") === "oficial"
        ? KLASSE_GREEN : rgb(0.706, 0.325, 0.035));
    headerY -= 12;
    p.drawLine({
      start: { x: margin, y: headerY }, end: { x: width - margin, y: headerY },
      thickness: 1.5, color: KLASSE_GREEN,
    });
    return headerY;
  };

  // Cabeçalho compacto de continuação (páginas 2+): mesma
  // identificação do contrato, sem página órfã.
  const drawCompactHeader = (p: any) => {
    const left = CABECALHO_GEOMETRIA.lateral;
    const right = width - CABECALHO_GEOMETRIA.lateral;
    const topY = height - CABECALHO_GEOMETRIA.top;
    const natureza = cabecalhoLinhas.natureza.toUpperCase();
    let continuacao = `${[escolaCanonica, title].filter(Boolean).join(" • ")} (continuação)`;
    const compactLogo = school.logoData && embeddedLogo;
    const maxContinuacao = right - left - (compactLogo ? 68 : 0);
    if (compactLogo) {
      const dims = compactLogo.image.scale(Math.min(20 / compactLogo.image.height, 28 / compactLogo.image.width));
      p.drawImage(compactLogo.image, {
        x: left, y: topY - 22, width: dims.width, height: dims.height,
      });
    }
    while (continuacao.length > 1 && boldFont.widthOfTextAtSize(continuacao, 7.5) > maxContinuacao) {
      continuacao = continuacao.slice(0, -2).trimEnd() + "…";
    }
    p.drawText(continuacao, {
      x: (width - boldFont.widthOfTextAtSize(continuacao, 7.5)) / 2, y: topY - 8, size: 7.5, font: boldFont, color: rgb(0.2, 0.255, 0.333),
    });
    p.drawText(natureza, {
      x: (width - boldFont.widthOfTextAtSize(natureza, 7)) / 2,
      y: topY - 19, size: 7, font: boldFont,
      color: (cabecalho?.natureza ?? rodape?.natureza ?? "oficial") === "oficial"
        ? KLASSE_GREEN : rgb(0.706, 0.325, 0.035),
    });
    if (cabecalhoLinhas.contexto) {
      let contexto = cabecalhoLinhas.contexto;
      while (contexto.length > 1 && font.widthOfTextAtSize(contexto, 7.5) > right - left) {
        contexto = contexto.slice(0, -2).trimEnd() + "…";
      }
      p.drawText(contexto, {
        x: (width - font.widthOfTextAtSize(contexto, 7.5)) / 2, y: topY - 30, size: 7.5, font, color: SLATE_500,
      });
    }
    p.drawLine({
      start: { x: left, y: topY - (cabecalhoLinhas.contexto ? 34 : 25) },
      end: { x: right, y: topY - (cabecalhoLinhas.contexto ? 34 : 25) },
      thickness: 0.5,
      color: rgb(0.796, 0.835, 0.882),
    });
  };

  // Rodapé comum: mesma posição/tipografia/assinatura dos templates
  // React-PDF (contrato em ./rodapeDocumento). Texto personalizado
  // antigo entra como detalhe, sem partir a identidade.
  const linhas = linhasRodapeDocumento({
    escola: escolaCanonica,
    documento: rodape?.documento ?? title,
    natureza: rodape?.natureza ?? "oficial",
    emissao: rodape?.emissao ?? null,
    referencia:
      rodape?.referencia ??
      (verificationUrl ? `Autenticidade verificável em ${verificationUrl}` : null),
  });
  const detalhe = customFooterText ?? linhas.detalhe;
  const drawFooter = (p: any, pageNumber: number, totalPages: number) => {
    const left = RODAPE_GEOMETRIA.lateral;
    const right = width - RODAPE_GEOMETRIA.lateral;
    const lineY = pautaA4 ? 28 : RODAPE_GEOMETRIA.bottom + 22;
    p.drawLine({
      start: { x: left, y: lineY },
      end: { x: right, y: lineY },
      thickness: 0.5,
      color: rgb(0.796, 0.835, 0.882),
    });
    const size = pautaA4 ? 6 : RODAPE_GEOMETRIA.fontSize;
    const pagina = rotuloPagina(pageNumber, totalPages);
    let identificacao = linhas.identificacao;
    const maxIdentificacao = right - left - boldFont.widthOfTextAtSize(pagina, size) - 12;
    while (identificacao.length > 1 && boldFont.widthOfTextAtSize(identificacao, size) > maxIdentificacao) {
      identificacao = identificacao.slice(0, -2).trimEnd() + "…";
    }
    p.drawText(identificacao, {
      x: left, y: lineY - (pautaA4 ? 8 : 10), size, font: boldFont, color: rgb(0.2, 0.255, 0.333),
    });
    p.drawText(pagina, {
      x: right - boldFont.widthOfTextAtSize(pagina, size),
      y: lineY - (pautaA4 ? 8 : 10), size, font: boldFont, color: rgb(0.2, 0.255, 0.333),
    });
    const assinaturaLargura = boldFont.widthOfTextAtSize(linhas.assinatura.toUpperCase(), size - 0.5);
    let detalheFit = detalhe;
    while (detalheFit.length > 1 && font.widthOfTextAtSize(detalheFit, size) > right - left - assinaturaLargura - 12) {
      detalheFit = detalheFit.slice(0, -2).trimEnd() + "…";
    }
    p.drawText(detalheFit, {
      x: left, y: lineY - (pautaA4 ? 16 : 20), size, font, color: SLATE_500,
    });
    const assinatura = linhas.assinatura.toUpperCase();
    p.drawText(assinatura, {
      x: right - boldFont.widthOfTextAtSize(assinatura, size - 0.5),
      y: lineY - (pautaA4 ? 16 : 20), size: size - 0.5, font: boldFont, color: KLASSE_GREEN,
    });
  };

  const drawFullHeader = (p: typeof page) => {
    const headerBottom = drawHeader(p);
    let cursorY = headerBottom - 24;

    // Título do documento (contrato do cabeçalho comum)
    p.drawText(cabecalhoLinhas.titulo.toUpperCase(), {
      x: (width - boldFont.widthOfTextAtSize(cabecalhoLinhas.titulo.toUpperCase(), 15)) / 2,
      y: cursorY,
      size: 15,
      font: boldFont,
      color: SLATE_900,
    });
    cursorY -= 16;
    if (cabecalhoLinhas.subtitulo) {
      p.drawText(cabecalhoLinhas.subtitulo, {
        x: (width - font.widthOfTextAtSize(cabecalhoLinhas.subtitulo, 9)) / 2, y: cursorY, size: 9, font, color: rgb(0.2, 0.255, 0.333),
      });
      cursorY -= 13;
    }
    if (cabecalhoLinhas.contexto) {
      for (const linha of wrapText(cabecalhoLinhas.contexto, width - 2 * margin, font, 8.5).slice(0, 2)) {
        p.drawText(linha, {
          x: (width - font.widthOfTextAtSize(linha, 8.5)) / 2, y: cursorY, size: 8.5, font, color: rgb(0.2, 0.255, 0.333),
        });
        cursorY -= 12;
      }
    }
    cursorY -= 4;

    return cursorY - 10;
  };
  const contentStartY = pautaA4 ? drawPautaA4Header(page) : drawFullHeader(page);

  await content({
    page,
    pdfDoc,
    width,
    height,
    margin,
    contentStartY,
    font,
    boldFont,
    verificationUrl,
  });

  // Cabeçalho compacto nas continuações + rodapé comum em todas
  const pages = pdfDoc.getPages();
  pages.forEach((p, index) => {
    if (index > 0) {
      if (pautaA4) drawPautaA4Header(p);
      else if (repeatFullHeader) drawFullHeader(p);
      else drawCompactHeader(p);
    }
    drawFooter(p, index + 1, pages.length);
  });

  return pdfDoc.save();
}

