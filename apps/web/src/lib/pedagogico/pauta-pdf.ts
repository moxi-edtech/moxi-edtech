import { degrees, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import { createInstitutionalPdf } from "../pdf/documentTemplate";
import { loadProvaLogo } from "../provas/loadLogo";
import { CABECALHO_GEOMETRIA } from "../pdf/cabecalhoDocumento";
import { RODAPE_GEOMETRIA } from "../pdf/rodapeDocumento";
import { drawValidationQr } from "../pdf/qr";
import type { PautaVerification } from "./pauta-validation";
import type { PautaGeralPayload } from "./pauta-geral-types";
import { alunoPautaPendente,pautaComponentState } from "./pauta-pendencias";
import type { PautaAnualPayload } from "./pauta-anual-types";

/**
 * Pauta geral e pauta anual geradas no servidor com pdf-lib.
 *
 * O React-PDF (`renderToBuffer`/`renderToStream`) falha no runtime
 * Cloudflare Worker em produção (mesma causa do horário, #796), por
 * isso o servidor já não o usa nestes documentos. O desenho segue os
 * templates ministeriais (PautaGeralV1/PautaAnualV1): trimestral em A4
 * paisagem compacta (A3 apenas quando há demasiadas subcolunas), anual A3,
 * cabeçalho institucional centrado com tutela do Ministério e
 * província/município dos códigos canónicos, contexto académico,
 * paginação pela altura real, assinaturas e «Local e Data» em cada página
 * e rodapé oficial com a emissão. Dados e fórmulas vêm do payload —
 * aqui só se desenha.
 */

export const PAUTA_ROWS_PER_PAGE = 18;

const BORDA = rgb(0.122, 0.161, 0.216); // #1f2937 dos templates
const FUNDO_CABECALHO = rgb(0.973, 0.98, 0.988); // #f8fafc
const PENDENCIA = rgb(0.98,0.92,0.76);
const TEXTO = rgb(0.067, 0.094, 0.153); // #111827
const A4_FONT = 5.5;
const A4_ROW_MIN = 7.05;
const A4_NAME = 132;
const A4_COL_NUM = 17, A4_COL_IDADE = 18, A4_COL_SEXO = 16, A4_COL_OBS = 48;
const A4_DISC_AREA = 841.89 - 2 * CABECALHO_GEOMETRIA.lateral
  - A4_COL_NUM - A4_NAME - A4_COL_IDADE - A4_COL_SEXO - A4_COL_OBS;

/**
 * Helvetica (WinAnsi) não codifica tudo o que pode vir num nome;
 * caracteres fora do conjunto são removidos em vez de fazer a
 * geração falhar com um nome invulgar.
 */
const WIN_ANSI_EXTRA = new Set(["€", "‚", "ƒ", "„", "…", "†", "‡", "ˆ", "‰", "Š", "‹", "Œ", "Ž", "‘", "’", "“", "”", "•", "–", "—", "˜", "™", "š", "›", "œ", "ž", "Ÿ"]);
function textoSeguro(valor: string): string {
  return [...valor]
    .filter((c) => {
      const codigo = c.codePointAt(0) ?? 0;
      return (codigo >= 0x20 && codigo <= 0x7e) || (codigo >= 0xa0 && codigo <= 0xff) || WIN_ANSI_EXTRA.has(c);
    })
    .join("");
}

function truncar(texto: string, font: PDFFont, size: number, maxWidth: number): string {
  const limpo = textoSeguro(texto);
  if (font.widthOfTextAtSize(limpo, size) <= maxWidth) return limpo;
  let corte = limpo;
  while (corte.length > 1 && font.widthOfTextAtSize(`${corte}…`, size) > maxWidth) {
    corte = corte.slice(0, -1).trimEnd();
  }
  return `${corte}…`;
}

/** Parte em até `maxLinhas` linhas; o resto é truncado com reticências. */
function quebrar(texto: string, font: PDFFont, size: number, maxWidth: number, maxLinhas: number): string[] {
  const palavras = textoSeguro(texto).split(/\s+/).filter(Boolean);
  const linhas: string[] = [];
  let atual = "";
  for (const palavra of palavras) {
    const candidata = atual ? `${atual} ${palavra}` : palavra;
    if (font.widthOfTextAtSize(candidata, size) <= maxWidth) {
      atual = candidata;
    } else if (linhas.length < maxLinhas - 1) {
      if (atual) linhas.push(atual);
      atual = palavra;
    } else {
      atual = truncar(`${atual} ${palavra}`, font, size, maxWidth);
      break;
    }
  }
  if (atual) linhas.push(truncar(atual, font, size, maxWidth));
  return linhas.slice(0, maxLinhas);
}

/** Wrap without losing any word or character (unlike the old A3 truncation). */
function linhasCompletas(texto: string, font: PDFFont, size: number, maxWidth: number): string[] {
  const linhas: string[] = [];
  let atual = "";
  for (const palavra of textoSeguro(texto).split(/\s+/).filter(Boolean)) {
    const candidata = atual ? `${atual} ${palavra}` : palavra;
    if (font.widthOfTextAtSize(candidata, size) <= maxWidth) { atual = candidata; continue; }
    if (atual) linhas.push(atual);
    atual = palavra;
    while (font.widthOfTextAtSize(atual, size) > maxWidth) {
      let corte = atual.length;
      while (corte > 1 && font.widthOfTextAtSize(atual.slice(0, corte), size) > maxWidth) corte--;
      linhas.push(atual.slice(0, corte));
      atual = atual.slice(corte);
    }
  }
  if (atual) linhas.push(atual);
  return linhas.length ? linhas : [""];
}

type CelulaNota = { texto: string; negrito?: boolean; pendente?: boolean };

type PautaDesenho<Aluno> = {
  titulo: string;
  natureza?: "oficial" | "conferencia";
  verification?: PautaVerification | null;
  /** Only quarterly official editions support individual student consultation. */
  studentConsultation?: boolean;
  escola: string;
  escolaId?: string;
  logoUrl?: string | null;
  provincia?: string | null;
  municipio?: string | null;
  provinciaCodigo?: string | null;
  municipioCodigo?: string | null;
  emissao?: string | null;
  local: string;
  contexto: Array<{ rotulo: string; valor: string }>;
  disciplinas: Array<{ id: string; nome: string; subRotulos?: string[] }>;
  alunos: Aluno[];
  /** Rótulos das subcolunas de cada disciplina (MAC/NPT/MT, MT1…MFD). */
  subRotulos: string[];
  notas: (aluno: Aluno, disciplinaId: string) => CelulaNota[];
  numero: (aluno: Aluno) => number;
  nome: (aluno: Aluno) => string;
  idade: (aluno: Aluno) => string;
  sexo: (aluno: Aluno) => string;
  ultimaColuna: { rotulo: string; largura: number; valor: (aluno: Aluno) => string };
  larguraNome: number;
  alturaLinha: number;
  /** Anual: nomes das disciplinas rodados, como no template. */
  disciplinasRodadas: boolean;
  temNF: boolean;
  pendente?: (aluno:Aluno)=>boolean;
  temPendencias?: boolean;
  temIsencoes?: boolean;
};

async function desenharPauta<Aluno>(cfg: PautaDesenho<Aluno>): Promise<Uint8Array> {
  const verification = cfg.natureza === "oficial" ? cfg.verification : null;
  const subRotulosDe = (disciplina: { subRotulos?: string[] }) =>
    disciplina.subRotulos?.length ? disciplina.subRotulos : cfg.subRotulos;
  const totalSubColunas = cfg.disciplinas.reduce(
    (total, disciplina) => total + subRotulosDe(disciplina).length, 0,
  );
  // 11 × four components and 14 × three fit with a minimum 12.5 pt per
  // component. Do not compress the marks further for exceptional curricula.
  const compact = !cfg.disciplinasRodadas && totalSubColunas <= Math.floor(A4_DISC_AREA / 12.5)
    && cfg.disciplinas.every(d => subRotulosDe(d).every(label => ["MAC", "NPP", "NPT", "MT"].includes(label)));

  // Only the current school's canonical public storage object, with bounded
  // fetch, verified raster dimensions and no redirects or credentials.
  // An unavailable logo never changes marks or the official document status.
  const logoData = cfg.escolaId && cfg.logoUrl
    ? await loadProvaLogo(cfg.logoUrl, cfg.escolaId, undefined, undefined,
      reason => console.warn("[pauta] institutional logo unavailable", { escolaId: cfg.escolaId, reason }))
    : null;
  return createInstitutionalPdf({
    title: textoSeguro(cfg.titulo),
    orientation: "landscape",
    pageSize: compact ? "A4" : "A3",
    pautaA4: compact ? { validationUrl: verification?.url, studentConsultation: cfg.studentConsultation } : undefined,
    repeatFullHeader: cfg.natureza === "oficial",
    school: { name: textoSeguro(cfg.escola), logoData },
    cabecalho: {
      tutela: "ministerio",
      provincia: cfg.provincia ?? null,
      municipio: cfg.municipio ?? null,
      provinciaCodigo: cfg.provinciaCodigo ?? null,
      municipioCodigo: cfg.municipioCodigo ?? null,
      natureza: cfg.natureza ?? "oficial",
      contexto: cfg.contexto.map((item) => ({ rotulo: item.rotulo, valor: textoSeguro(item.valor) })),
    },
    rodape: { natureza: cfg.natureza ?? "oficial", emissao: cfg.emissao ? textoSeguro(cfg.emissao) : null },
    content: async ({ page, pdfDoc, width, height, contentStartY, font, boldFont }) => {
      const lateral = CABECALHO_GEOMETRIA.lateral;
      const larguraTabela = width - 2 * lateral;
      const colNum = compact ? A4_COL_NUM : 28;
      const colIdade = compact ? A4_COL_IDADE : 36;
      const colSexo = compact ? A4_COL_SEXO : 32;
      const colUltima = compact ? A4_COL_OBS : cfg.ultimaColuna.largura;
      const larguraNome = compact ? A4_NAME : cfg.larguraNome;
      const corpo = compact ? A4_FONT : 7;
      const stroke = compact ? 0.3 : 0.7;
      const areaDisciplinas =
        larguraTabela - colNum - larguraNome - colIdade - colSexo - colUltima;
      // Cada disciplina desenha os componentes do seu modelo efectivo
      // (geral MAC/NPT/MT, técnico MAC/NPP/NPT/MT): a largura é
      // proporcional ao número de subcolunas, nunca fixa por pauta.
      const colNota = totalSubColunas ? areaDisciplinas / totalSubColunas : 0;
      const colDisciplinaDe = (disciplina: { subRotulos?: string[] }) =>
        colNota * subRotulosDe(disciplina).length;
      const alturaSubRotulos = compact ? 9 : 16;
      const fonteDisciplina = (disciplina: {subRotulos?: string[]; nome: string}) =>
        boldFont.widthOfTextAtSize(textoSeguro(disciplina.nome), 5.2) <= colDisciplinaDe(disciplina) - 2 ? 5.2 : 5;
      const linhasDisciplina = (disciplina: {subRotulos?: string[]; nome: string}) =>
        linhasCompletas(disciplina.nome, boldFont, fonteDisciplina(disciplina), colDisciplinaDe(disciplina) - 2);
      const alturaCabecalho = compact
        ? Math.max(22, alturaSubRotulos + 3 + 6 * Math.max(1, ...cfg.disciplinas.map(d => linhasDisciplina(d).length)))
        : cfg.disciplinasRodadas ? 106 : 48;
      // 50.8 mm on A3: ample module pitch for printed and mobile scans.
      const qrSize = 144;
      const footerLineY = compact ? 28 : RODAPE_GEOMETRIA.bottom + 22;
      const qrY = footerLineY + 18;
      const qrX = width - lateral - qrSize;
      // Each official page repeats the actual (possibly wrapped) header and
      // reserves the same signature/QR lane. Never shrink the table font or
      // allow the last row to overlap the footer. Non-official templates
      // retain their compact continuation and existing row count.
      const official = cfg.natureza === "oficial";
      const legend = [cfg.temNF?"NF — Não frequenta":null,cfg.temIsencoes?"IS — Isento":null,cfg.temPendencias?"P — Nota pendente; MT por apurar. Pauta com pendências: não encerra avaliações.":null].filter(Boolean).join("   |   ");
      const compactLegendLines = legend ? linhasCompletas(legend, font, 6, larguraTabela) : [];
      const localData = `Local e Data: ${cfg.local}, aos ____ de ____________ de 20__`;
      const compactLocalLines = linhasCompletas(localData, font, 6, larguraTabela);
      const sharedFooterRow = compactLegendLines.length === 1 && compactLocalLines.length === 1
        && font.widthOfTextAtSize(legend, 6) + font.widthOfTextAtSize(textoSeguro(localData), 6) + 20 <= larguraTabela;
      // Space for legend, date, three writing lines/labels, common footer.
      const minTableY = compact
        ? footerLineY + 32 + 8 * (compactLegendLines.length + compactLocalLines.length - (sharedFooterRow ? 1 : 0))
        : verification ? qrY + qrSize + 6 : footerLineY + 70;
      const rowsPerPage = official ? Math.max(1, Math.min(PAUTA_ROWS_PER_PAGE,
        Math.floor((contentStartY - alturaCabecalho - minTableY) / cfg.alturaLinha))) : PAUTA_ROWS_PER_PAGE;
      const nomes = (aluno: Aluno) => linhasCompletas(cfg.nome(aluno), font, corpo, larguraNome - 4);
      const observacoes = (aluno: Aluno) => linhasCompletas(cfg.ultimaColuna.valor(aluno), font, corpo, colUltima - 3);
      const alturaAluno = (aluno: Aluno) => compact
        ? A4_ROW_MIN + 6.3 * (Math.max(nomes(aluno).length, observacoes(aluno).length) - 1)
        : cfg.alturaLinha;
      const paginas: Aluno[][] = [[]];
      if (compact) {
        const available = contentStartY - alturaCabecalho - minTableY;
        let remaining = available;
        for (const aluno of cfg.alunos) {
          const row = alturaAluno(aluno);
          if (row > available) throw new Error("PAUTA_A4_ROW_TOO_TALL");
          if (row > remaining) { paginas.push([]); remaining = available; }
          paginas[paginas.length - 1].push(aluno);
          remaining -= row;
        }
      } else {
        paginas[0] = cfg.alunos.slice(0, rowsPerPage);
        for (let i = rowsPerPage; i < cfg.alunos.length; i += rowsPerPage)
          paginas.push(cfg.alunos.slice(i, i + rowsPerPage));
      }

      const centrado = (p: PDFPage, texto: string, x: number, largura: number, y: number, size: number, fonte: PDFFont, padding = 2) => {
        // Células estreitas (MT1/MFD com 14 disciplinas) encolhem a
        // fonte antes de truncar: o rótulo nunca vira «M…».
        let tamanho = size;
        const limpo = textoSeguro(texto);
        while (tamanho > (compact ? 4.8 : 4) && fonte.widthOfTextAtSize(limpo, tamanho) > largura - padding) tamanho = compact ? Math.max(4.8, tamanho - 0.2) : tamanho - 0.5;
        const t = truncar(limpo, fonte, tamanho, largura - padding);
        p.drawText(t, { x: x + (largura - fonte.widthOfTextAtSize(t, tamanho)) / 2, y, size: tamanho, font: fonte, color: TEXTO });
      };
      const caixa = (p: PDFPage, x: number, yTopo: number, largura: number, altura: number, fundo = false) => {
        p.drawRectangle({
          x, y: yTopo - altura, width: largura, height: altura,
          borderColor: BORDA, borderWidth: stroke,
          ...(fundo ? { color: FUNDO_CABECALHO } : {}),
        });
      };
      const rotuloFixo = (p: PDFPage, texto: string, x: number, largura: number, yTopo: number) => {
        const linhas = compact ? linhasCompletas(texto, boldFont, 5.5, largura - 2) : quebrar(texto, boldFont, 7, largura - 6, 2);
        const step = compact ? 6.3 : 9;
        const yBase = yTopo - alturaCabecalho / 2 + ((linhas.length - 1) * step) / 2 - (compact ? 2 : 2.5);
        linhas.forEach((linha, i) => centrado(p, linha, x, largura, yBase - i * step, compact ? 5.5 : 7, boldFont));
      };

      const desenharPagina = (p: PDFPage, alunosPagina: Aluno[], yTopo: number) => {
        let x = lateral;
        // Cabeçalho da tabela
        const fixas: Array<[string, number]> = [
          ["Nº", colNum],
          ["Nome Completo do Aluno", larguraNome],
          ["Idade", colIdade],
          ["Sexo", colSexo],
        ];
        for (const [rotulo, largura] of fixas) {
          caixa(p, x, yTopo, largura, alturaCabecalho, true);
          rotuloFixo(p, rotulo, x, largura, yTopo);
          x += largura;
        }
        for (const disciplina of cfg.disciplinas) {
          const colDisciplina = colDisciplinaDe(disciplina);
          caixa(p, x, yTopo, colDisciplina, alturaCabecalho, true);
          const alturaNome = alturaCabecalho - alturaSubRotulos;
          if (cfg.disciplinasRodadas) {
            const nome = truncar(disciplina.nome.toUpperCase(), font, 7, alturaNome - 8);
            p.drawText(nome, {
              x: x + colDisciplina / 2 + 2.5,
              y: yTopo - alturaCabecalho + alturaSubRotulos + 4,
              size: 7, font, color: TEXTO, rotate: degrees(90),
            });
          } else {
            const linhas = compact ? linhasDisciplina(disciplina) : quebrar(disciplina.nome, boldFont, 7, colDisciplina - 6, 2);
            const step = compact ? 6 : 9;
            const yBase = yTopo - alturaNome / 2 + ((linhas.length - 1) * step) / 2 - (compact ? 2 : 2.5);
            linhas.forEach((linha, i) => centrado(p, linha, x, colDisciplina, yBase - i * step, compact ? fonteDisciplina(disciplina) : 7, boldFont));
          }
          p.drawLine({
            start: { x, y: yTopo - alturaNome }, end: { x: x + colDisciplina, y: yTopo - alturaNome },
            thickness: stroke, color: BORDA,
          });
          subRotulosDe(disciplina).forEach((rotulo, i) => {
            const cx = x + i * colNota;
            if (i > 0) {
              p.drawLine({
                start: { x: cx, y: yTopo - alturaNome }, end: { x: cx, y: yTopo - alturaCabecalho },
                thickness: stroke, color: BORDA,
              });
            }
            centrado(p, rotulo, cx, colNota, yTopo - alturaCabecalho + (compact ? 2 : 5), compact ? 5 : cfg.disciplinasRodadas ? 5.5 : 6.5, boldFont, compact ? 0.8 : 2);
          });
          x += colDisciplina;
        }
        caixa(p, x, yTopo, colUltima, alturaCabecalho, true);
        rotuloFixo(p, cfg.ultimaColuna.rotulo, x, colUltima, yTopo);

        // Linhas dos alunos
        let y = yTopo - alturaCabecalho;
        for (const aluno of alunosPagina) {
          const rowHeight = alturaAluno(aluno);
          const yTexto = y - rowHeight / 2 - (compact ? 2 : 2.5);
          let cx = lateral;
          caixa(p, cx, y, colNum, rowHeight);
          centrado(p, String(cfg.numero(aluno)).padStart(2, "0"), cx, colNum, yTexto, corpo, font);
          cx += colNum;
          caixa(p, cx, y, larguraNome, rowHeight);
          if (cfg.pendente?.(aluno)) p.drawRectangle({x:cx+1,y:y-rowHeight+1,width:larguraNome-2,height:rowHeight-2,color:PENDENCIA});
          if (compact) {
            const lines = nomes(aluno);
            lines.forEach((line, i) => p.drawText(line, { x: cx + 2,
              y: yTexto + (lines.length - 1) * 3.15 - i * 6.3, size: corpo, font, color: TEXTO }));
          } else {
            p.drawText(truncar(cfg.nome(aluno), font, 7, larguraNome - 8), {
              x: cx + 4, y: yTexto, size: 7, font, color: TEXTO,
            });
          }
          cx += larguraNome;
          caixa(p, cx, y, colIdade, rowHeight);
          centrado(p, cfg.idade(aluno), cx, colIdade, yTexto, corpo, font);
          cx += colIdade;
          caixa(p, cx, y, colSexo, rowHeight);
          centrado(p, cfg.sexo(aluno), cx, colSexo, yTexto, corpo, font);
          cx += colSexo;
          for (const disciplina of cfg.disciplinas) {
            const colDisciplina = colDisciplinaDe(disciplina);
            caixa(p, cx, y, colDisciplina, rowHeight);
            cfg.notas(aluno, disciplina.id).forEach((nota, i) => {
              const nx = cx + i * colNota;
              if (i > 0) {
                p.drawLine({
                  start: { x: nx, y }, end: { x: nx, y: y - rowHeight },
                  thickness: stroke, color: BORDA,
                });
              }
              if (nota.pendente) p.drawRectangle({x:nx+1,y:y-rowHeight+1,width:Math.max(0,colNota-2),height:rowHeight-2,color:PENDENCIA});
              centrado(p, nota.texto, nx, colNota, yTexto, corpo, nota.negrito ? boldFont : font);
            });
            cx += colDisciplina;
          }
          caixa(p, cx, y, colUltima, rowHeight);
          if (compact) {
            const lines = observacoes(aluno);
            lines.forEach((line, i) => centrado(p, line, cx, colUltima, yTexto + (lines.length - 1) * 3.15 - i * 6.3, corpo, font));
          } else centrado(p, cfg.ultimaColuna.valor(aluno), cx, colUltima, yTexto, corpo, font);
          y -= rowHeight;
        }

        if (alunosPagina.length === 0) {
          p.drawText("Não existem alunos neste documento.", {
            x: lateral, y: y - 14, size: 8, font, color: TEXTO,
          });
          y -= 14;
        }

        // Legenda NF, local/data e assinaturas em cada página,
        // como nos templates ministeriais.
        let fy = y - (compact ? 8 : 16);
        const qr = compact ? null : verification;
        const larguraRodape = larguraTabela - (qr ? qrSize + 18 : 0);
        if (compact) {
          if (sharedFooterRow) {
            p.drawText(legend, { x: lateral, y: fy, size: 6, font, color: TEXTO });
            const localLine = compactLocalLines[0];
            p.drawText(localLine, { x: width - lateral - font.widthOfTextAtSize(localLine, 6), y: fy, size: 6, font, color: TEXTO });
            fy -= 8;
          } else for (const line of [...compactLegendLines, ...compactLocalLines]) {
            p.drawText(line, { x: lateral, y: fy, size: 6, font, color: TEXTO });
            fy -= 8;
          }
          // Enough writing room above the signature rules; clean gap to footer.
          fy -= 3;
        }
        if (!compact && legend) {
          p.drawText(qr ? truncar(legend, font, 7, larguraRodape) : legend, { x: lateral, y: fy, size: 7, font, color: TEXTO });
          fy -= 12;
        }
        if (!compact) p.drawText(
          truncar(localData, font, 7, larguraRodape),
          { x: lateral, y: fy, size: 7, font, color: TEXTO },
        );
        const linhaAssinaturaY = compact ? fy - 7 : fy - 26;
        const rotulos = [
          "O(A) Director(a) de Turma",
          "O(A) Sub-director(a) Pedagógico(a)",
          "O(A) Director(a) Geral",
        ];
        const larguraAssinatura = (larguraRodape - 2 * 24) / 3;
        rotulos.forEach((rotulo, i) => {
          const ax = lateral + i * (larguraAssinatura + 24);
          p.drawLine({
            start: { x: ax, y: linhaAssinaturaY }, end: { x: ax + larguraAssinatura, y: linhaAssinaturaY },
            thickness: stroke, color: BORDA,
          });
          centrado(p, rotulo, ax, larguraAssinatura, linhaAssinaturaY - (compact ? 7 : 10), compact ? 6 : 7, font);
        });
        if (qr) {
          drawValidationQr(p, qr.url, qrX, qrY, qrSize);
          if (cfg.studentConsultation) {
            centrado(p, "Validar pauta", qrX, qrSize, footerLineY + 12, 7, boldFont);
            centrado(p, "Aponta a câmara para consultar as tuas notas.", qrX, qrSize, footerLineY + 5, 6, font);
          } else {
            centrado(p, "Validar pauta", qrX, qrSize, footerLineY + 7, 7, boldFont);
          }
        }
      };

      paginas.forEach((alunosPagina, indice) => {
        if (indice === 0) {
          desenharPagina(page, alunosPagina, contentStartY);
        } else {
          const nova = pdfDoc.addPage([width, height]);
          desenharPagina(nova, alunosPagina, official || compact ? contentStartY : height - CABECALHO_GEOMETRIA.reservaTopo);
        }
      });
    },
  });
}

export function renderPautaGeralPdf(payload: PautaGeralPayload, verification?: PautaVerification | null): Promise<Uint8Array> {
  const { metadata, disciplinas, alunos } = payload;
  const partial=Boolean(metadata.pendingStudents);
  const officialSnapshot=metadata.pendingStudents!==undefined && !metadata.documentMode;
  return desenharPauta({
    titulo: metadata.documentMode==="conference" ? `Pauta de Conferência - ${metadata.trimestre}º Trimestre` : metadata.documentMode==="model" ? `Modelo de Pauta - ${metadata.trimestre}º Trimestre` : partial ? `Pauta Oficial com Pendências - ${metadata.trimestre}º Trimestre` : `Pauta de Classificação do ${metadata.trimestre}º Trimestre`,
    natureza: metadata.documentMode ? "conferencia" : "oficial",
    verification: metadata.documentMode || (verification && (verification.kind === "parcial") !== partial) ? null : verification,
    studentConsultation: !metadata.documentMode,
    escola: metadata.escola,
    escolaId: metadata.escolaId,
    logoUrl: metadata.logoUrl,
    provincia: metadata.provincia,
    municipio: metadata.municipio,
    provinciaCodigo: metadata.provinciaCodigo,
    municipioCodigo: metadata.municipioCodigo,
    emissao: metadata.emissao || null,
    local: metadata.local,
    contexto: [
      { rotulo: "Ano lectivo", valor: metadata.anoLectivo },
      { rotulo: "Curso", valor: metadata.curso },
      { rotulo: "Classe", valor: metadata.classe },
      { rotulo: "Turma", valor: metadata.turma },
      { rotulo: "Turno", valor: metadata.turno },
      { rotulo: "Trimestre", valor: `${metadata.trimestre}º` },
      ...(partial?[{rotulo:"Alunos com pendências",valor:`${metadata.pendingStudents}/${alunos.length}`}]:[]),
    ],
    disciplinas: disciplinas.map((disciplina) => ({
      ...disciplina,
      subRotulos: [...(disciplina.componentes?.length ? disciplina.componentes : ["MAC", "NPT"]), "MT"],
    })),
    alunos,
    subRotulos: ["MAC", "NPT", "MT"],
    notas: (aluno, disciplinaId) => {
      const disciplina = disciplinas.find((item) => item.id === disciplinaId);
      const componentes = disciplina?.componentes?.length ? disciplina.componentes : ["MAC", "NPT"];
      const notas = aluno.disciplinas[disciplinaId] ?? { mac: "-", npt: "-", mt: "-" };
      const valor = (codigo: string) =>
        notas.componentes?.[codigo] ??
        (codigo === "MAC" ? notas.mac : codigo === "NPP" ? notas.npp ?? "-" : codigo === "NPT" ? notas.npt : "-");
      return [
        ...componentes.map((codigo) => {
          const state=pautaComponentState(notas,codigo);
          if(officialSnapshot&&disciplina?.avaliadaNoTrimestre===false)return {texto:"-"};
          return {texto:officialSnapshot&&state==="exempt"?"IS":partial&&state==="pending"?"P":String(valor(codigo)),pendente:partial&&state==="pending"};
        }),
        { texto: String(officialSnapshot&&disciplina?.avaliadaNoTrimestre===false?"-":partial&&componentes.some(c=>pautaComponentState(notas,c)==="pending")?"-":notas.mt), negrito: true },
      ];
    },
    numero: (aluno) => aluno.numero,
    nome: (aluno) => aluno.nome,
    idade: (aluno) => String(aluno.idade),
    sexo: (aluno) => aluno.sexo,
    ultimaColuna: { rotulo: "Obs.", largura: 58, valor: (aluno) => partial&&alunoPautaPendente(aluno,disciplinas)?"PENDENTE":aluno.obs || "-" },
    pendente:aluno=>partial&&alunoPautaPendente(aluno,disciplinas),
    temPendencias:partial,
    temIsencoes:officialSnapshot&&alunos.some(a=>Object.values(a.disciplinas).some(n=>n.isentoComponents?.length)),
    larguraNome: 205,
    alturaLinha: 24,
    disciplinasRodadas: false,
    temNF: alunos.some((aluno) =>
      Object.values(aluno.disciplinas).some(
        (nota) => nota.mac === "NF" || nota.npp === "NF" || nota.npt === "NF" || nota.mt === "NF" ||
          Object.values(nota.componentes ?? {}).includes("NF"),
      ),
    ),
  });
}

export function renderPautaAnualPdf(payload: PautaAnualPayload, verification?: PautaVerification | null): Promise<Uint8Array> {
  const { metadata, disciplinas, alunos, qualitativa = false } = payload;
  return desenharPauta({
    titulo: metadata.documentMode==="conference" ? "Pauta Anual de Conferência" : metadata.documentMode==="model" ? "Modelo de Pauta Anual" : "Pauta Final de Classificação",
    natureza: metadata.documentMode ? "conferencia" : "oficial",
    verification: metadata.documentMode || verification?.kind !== "oficial" ? null : verification,
    escola: metadata.escola,
    escolaId: metadata.escolaId,
    logoUrl: metadata.logoUrl,
    provincia: metadata.provincia,
    municipio: metadata.municipio,
    provinciaCodigo: metadata.provinciaCodigo,
    municipioCodigo: metadata.municipioCodigo,
    emissao: metadata.emissao || null,
    local: metadata.local,
    contexto: [
      { rotulo: "Ano lectivo", valor: metadata.anoLectivo },
      { rotulo: "Curso", valor: metadata.curso },
      { rotulo: "Classe", valor: metadata.classe },
      { rotulo: "Turma", valor: metadata.turma },
      { rotulo: "Turno", valor: metadata.turno },
    ],
    disciplinas,
    alunos,
    subRotulos: ["MT1", "MT2", "MT3", qualitativa ? "S / NS" : "MFD"],
    notas: (aluno, disciplinaId) => {
      const notas = aluno.disciplinas[disciplinaId];
      return [
        { texto: String(notas?.mt1 ?? "-") },
        { texto: String(notas?.mt2 ?? "-") },
        { texto: String(notas?.mt3 ?? "-") },
        { texto: String(notas?.mfd ?? "-"), negrito: true },
      ];
    },
    numero: (aluno) => aluno.numero,
    nome: (aluno) => aluno.nome,
    idade: (aluno) => String(aluno.idade),
    sexo: (aluno) => aluno.sexo,
    ultimaColuna: { rotulo: "Resultado Final", largura: 72, valor: (aluno) => aluno.resultado_final },
    larguraNome: 195,
    alturaLinha: 20,
    disciplinasRodadas: true,
    temNF: alunos.some((aluno) =>
      Object.values(aluno.disciplinas).some(
        (nota) => nota.mt1 === "NF" || nota.mt2 === "NF" || nota.mt3 === "NF" || nota.mfd === "NF",
      ),
    ),
  });
}

