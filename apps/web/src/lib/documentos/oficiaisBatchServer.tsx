import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFImage, type PDFPage } from "pdf-lib";
import { buildBoletimSnapshot, type BoletimSnapshot } from "@/lib/documentos/boletimSnapshot";
import {
  buildCertificadoSnapshot,
  type CertificadoSnapshot,
} from "@/lib/documentos/certificadoSnapshot";
import { clean } from "@/lib/documentos/snapshotUtils";
import { createInstitutionalPdf } from "@/lib/pdf/documentTemplate";
import { linhasCabecalhoDocumento, localEmissaoValidado } from "@/lib/pdf/cabecalhoDocumento";
import { linhasRodapeDocumento, rotuloPagina } from "@/lib/pdf/rodapeDocumento";

/**
 * Boletins e certificados em lote gerados no servidor com pdf-lib.
 * Substitui o pdf().toBlob() do @react-pdf/renderer (BoletimBatchV1 /
 * CertificadoBatchV1), que não é fiável no runtime do Worker.
 * A lógica de emissão (RPC documento_final_lote_item, snapshot,
 * hash) não muda — só a renderização. Um aluno por documento:
 * cada boletim/certificado é gerado com o cabeçalho/rodapé comuns
 * (createInstitutionalPdf) e os PDFs são depois fundidos num só,
 * por isso cada aluno começa em página própria com cabeçalho
 * completo e numeração própria. Ficheiro mantém o nome .tsx para
 * não partir imports; já não tem JSX nem React-PDF.
 */

type QueryError = { message?: string } | null;

type SupabaseQuery<T> = PromiseLike<{ data: T | null; error: QueryError }> & {
  eq(column: string, value: unknown): SupabaseQuery<T>;
  in(column: string, values: unknown[]): SupabaseQuery<T>;
  select(query: string): SupabaseQuery<T>;
  single(): SupabaseQuery<T>;
  maybeSingle(): SupabaseQuery<T>;
};

type SupabaseRpc<T> = PromiseLike<{ data: T | null; error: QueryError }>;

type SupabasePdfClient = {
  from<T>(table: string): {
    select(query: string): SupabaseQuery<T>;
  };
  rpc<T>(fn: string, args: Record<string, unknown>): SupabaseRpc<T>;
};

type TurmaLookup = { id?: string | null; escola_id?: string | null; ano_letivo?: number | string | null; session_id?: string | null };
type MatriculaLookup = { id: string; aluno_id: string };
type DocumentoEmitidoLookup = { dados_snapshot?: Record<string, unknown> | null; hash_validacao?: string | null };
type DocumentoFinalResult = { docId?: string | null };

const buildQrDataUrl = (value: string) =>
  `https://quickchart.io/qr?text=${encodeURIComponent(value)}&margin=1&size=240`;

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

const TEXTO = rgb(0.0588, 0.0902, 0.1647); // slate-900
const CINZA = rgb(0.3922, 0.4549, 0.5451); // slate-500
const LINHA = rgb(0.82, 0.855, 0.886); // #d1d5db
const LINHA_CLARA = rgb(0.945, 0.961, 0.976); // #f1f5f9
const MOLDURA = rgb(0.486, 0.486, 0.486); // #7c7c7c
const CELULA = rgb(0.122, 0.161, 0.216); // #1f2937
const FUNDO_CABECALHO = rgb(0.953, 0.957, 0.965); // #f3f4f6

/**
 * QR: a URL (quickchart) já vinha construída a partir do hash real.
 * Busca e incorpora a imagem; se a busca falhar, omite o QR — nunca
 * inventa um código. O hash em texto é sempre impresso quando existe.
 */
async function buscarQr(pdfDoc: PDFDocument, url?: string | null): Promise<PDFImage | null> {
  if (!url) return null;
  try {
    const resposta = await fetch(url, { signal: AbortSignal.timeout(5000) });
    if (!resposta.ok) return null;
    const bytes = new Uint8Array(await resposta.arrayBuffer());
    const png = bytes.length >= 4 && bytes[0] === 0x89 && bytes[1] === 0x50;
    const jpg = bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xd8;
    if (png) return await pdfDoc.embedPng(bytes);
    if (jpg) return await pdfDoc.embedJpg(bytes);
    return null;
  } catch {
    return null;
  }
}

async function fundirPdfs(partes: Uint8Array[]): Promise<Buffer> {
  const unica = partes[0];
  if (partes.length === 1 && unica) return Buffer.from(unica);
  const destino = await PDFDocument.create();
  for (const parte of partes) {
    const origem = await PDFDocument.load(parte);
    const paginas = await destino.copyPages(origem, origem.getPageIndices());
    for (const pagina of paginas) destino.addPage(pagina);
  }
  return Buffer.from(await destino.save());
}

export async function renderBoletimSnapshotsPdf(snapshots: BoletimSnapshot[]): Promise<Buffer> {
  const partes: Uint8Array[] = [];
  for (const item of snapshots) {
    partes.push(
      await createInstitutionalPdf({
        title: "Boletim Trimestral",
        orientation: "portrait",
        school: { name: item.escola_nome ?? "" },
        cabecalho: {
          tutela: "ministerio",
          provinciaCodigo: item.escola_provincia_codigo ?? null,
          municipioCodigo: item.escola_municipio_codigo ?? null,
          natureza: "oficial",
          contexto: [
            { rotulo: "Ano lectivo", valor: item.ano_letivo ?? null },
            { rotulo: "Curso", valor: item.curso_nome ?? null },
            { rotulo: "Classe", valor: item.classe_nome ?? null },
            { rotulo: "Turma", valor: item.turma_nome ?? null },
            { rotulo: "Aluno", valor: item.aluno_nome },
          ],
        },
        rodape: { documento: "Boletim Trimestral", natureza: "oficial", referencia: item.hash_validacao || null },
        content: async ({ page, pdfDoc, width, height, margin, contentStartY, font, boldFont }) => {
          const contentW = width - margin * 2;
          // Colunas do template: 52/12/12/12/12 (%)
          const colW = [0.52, 0.12, 0.12, 0.12, 0.12].map((f) => f * contentW);
          const colX: number[] = [];
          colW.reduce((x, w, i) => ((colX[i] = x), x + w), margin);
          let pagina: PDFPage = page;
          let y = contentStartY;
          const texto = (t: string, x: number, yy: number, size = 10, fonte: PDFFont = font, color = TEXTO) =>
            pagina.drawText(seguro(t), { x, y: yy, size, font: fonte, color });

          if (item.resultado) {
            texto(`Resultado: ${item.resultado}`, margin, y);
            y -= 16;
          }
          texto(`Média final: ${item.media_final ?? "—"} (${item.media_extenso ?? "—"})`, margin, y);
          y -= 24;

          const cabecalhoTabela = () => {
            const rotulos = ["Disciplina", "T1", "T2", "T3", "Conta p/ média"];
            rotulos.forEach((rotulo, i) =>
              texto(truncar(rotulo, colW[i] - 4, boldFont, 8), colX[i], y, 8, boldFont),
            );
            y -= 6;
            pagina.drawLine({ start: { x: margin, y }, end: { x: width - margin, y }, thickness: 1, color: LINHA });
            y -= 18;
          };
          cabecalhoTabela();

          for (const disciplina of item.disciplinas) {
            if (y < 150) {
              pagina = pdfDoc.addPage([width, height]);
              y = height - 76; // reserva do cabeçalho compacto comum
              cabecalhoTabela();
            }
            texto(truncar(disciplina.nome, colW[0] - 6, font, 10), colX[0], y);
            texto(String(disciplina.t1 ?? "—"), colX[1], y);
            texto(String(disciplina.t2 ?? "—"), colX[2], y);
            texto(String(disciplina.t3 ?? "—"), colX[3], y);
            texto(disciplina.conta_para_media_med ? "Sim" : "Não", colX[4], y);
            y -= 8;
            pagina.drawLine({ start: { x: margin, y }, end: { x: width - margin, y }, thickness: 0.5, color: LINHA_CLARA });
            y -= 14;
          }

          if (y < 150) {
            pagina = pdfDoc.addPage([width, height]);
            y = height - 76;
          }
          y -= 10;
          texto(`Hash validação: ${item.hash_validacao ?? "—"}`, margin, y);
          const qr = await buscarQr(pdfDoc, item.qrCodeDataUrl);
          if (qr) {
            pagina.drawImage(qr, { x: width - margin - 76, y: y - 64, width: 76, height: 76 });
          }
        },
      }),
    );
  }
  return fundirPdfs(partes);
}

const MONTHS = [
  "Janeiro", "Fevereiro", "Março", "Abril", "Maio", "Junho",
  "Julho", "Agosto", "Setembro", "Outubro", "Novembro", "Dezembro",
];

const formatNote = (value?: number | null) => {
  if (typeof value !== "number" || Number.isNaN(value)) return "—";
  return Number.isInteger(value) ? String(value) : value.toFixed(1);
};

const capitalize = (value?: string | null) => {
  const normalized = clean(value);
  if (!normalized) return "—";
  return normalized.charAt(0).toUpperCase() + normalized.slice(1);
};

const formatDateLong = (value?: string | null) => {
  if (!value) return null;
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return null;
  const day = String(parsed.getDate()).padStart(2, "0");
  const month = MONTHS[parsed.getMonth()] ?? MONTHS[0];
  return `${day} de ${month} de ${parsed.getFullYear()}`;
};

function certificadoSubtitulo(item: CertificadoSnapshot) {
  return clean(item.ciclo_designacao) ?? "I CICLO DO ENSINO SECUNDÁRIO GERAL";
}

function certificadoParagrafo(item: CertificadoSnapshot) {
  const director = clean(item.diretora_nome) ?? "________________________________";
  const school = clean(item.escola_nome) ?? "________________________________";
  const schoolCode = clean(item.escola_codigo);
  const student = clean(item.aluno_nome) ?? "________________________________";
  const father = clean(item.pai_nome);
  const mother = clean(item.mae_nome);
  const filiation = father || mother ? `, filho(a) de ${father ?? "—"} e de ${mother ?? "—"}` : "";
  const birthDate = formatDateLong(item.data_nascimento);
  const birth = birthDate ? `, nascido(a) em ${birthDate}` : "";
  const naturalidade = clean(item.naturalidade);
  const provincia = clean(item.provincia);
  const origem = naturalidade
    ? `, natural de ${naturalidade}${provincia ? `, Província de ${provincia}` : ""}`
    : "";
  const bi = clean(item.aluno_bi) ? `, portador(a) do B.I. n.º ${clean(item.aluno_bi)}` : "";
  const biIssueDate = formatDateLong(item.bi_emitido_em);
  const biIssued = biIssueDate ? `, emitido em ${biIssueDate}` : "";
  const process = clean(item.processo_individual_numero)
    ? `, conforme processo individual n.º ${clean(item.processo_individual_numero)}`
    : "";
  const schoolLabel = schoolCode ? `${school} n.º ${schoolCode}` : school;
  const schoolYear = item.ano_letivo != null ? String(item.ano_letivo) : "—";
  return (
    `a)/ ${director}, Director(a) da ${schoolLabel}, certifica que ${student}${filiation}${birth}${origem}` +
    `${bi}${biIssued}${process}, concluiu no ano lectivo de ${schoolYear}, o ${certificadoSubtitulo(item)}, ` +
    `com a média final de ${formatNote(item.media_final)} (${capitalize(item.media_extenso)}) valores, ` +
    `obtida nas seguintes classificações por ciclos de aprendizagem:`
  );
}

function certificadoLegal(item: CertificadoSnapshot) {
  const documentNumber =
    item.numero_sequencial != null && String(item.numero_sequencial).trim().length > 0
      ? String(item.numero_sequencial)
      : "—";
  return `Para efeitos legais lhe é passado o presente CERTIFICADO, registado sob o documento n.º ${documentNumber}, assinado por mim e autenticado com o selo branco em uso neste estabelecimento de ensino.`;
}

function certificadoEmissao(item: CertificadoSnapshot) {
  // Local só da instituição e validado no catálogo territorial:
  // nunca a província do aluno nem uma capital por omissão.
  const local = localEmissaoValidado(item.escola_provincia, item.escola_municipio);
  const data = formatDateLong(item.data_emissao) ?? formatDateLong(new Date().toISOString()) ?? "—";
  return local ? `${local}, aos ${data}.` : `Aos ${data}.`;
}

function certificadoValidacao(item: CertificadoSnapshot) {
  const number =
    item.numero_sequencial != null && String(item.numero_sequencial).trim().length > 0
      ? `N.º ${String(item.numero_sequencial)}`
      : "N.º —";
  const hash = clean(item.hash_validacao);
  return hash ? `${number} • ${hash.slice(0, 12)}` : number;
}

export async function renderCertificadoSnapshotsPdf(snapshots: CertificadoSnapshot[]): Promise<Buffer> {
  const partes: Uint8Array[] = [];
  for (const item of snapshots) {
    // Paisagem com cabeçalho/rodapé comuns desenhados directamente a
    // partir do contrato partilhado (linhasCabecalhoDocumento /
    // linhasRodapeDocumento): o cabeçalho completo do
    // createInstitutionalPdf não deixa altura útil em A4 paisagem
    // para parágrafo + tabela + assinaturas numa página.
    const pdfDoc = await PDFDocument.create();
    const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
    const bold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
    const times = await pdfDoc.embedFont(StandardFonts.TimesRoman);
    const timesBold = await pdfDoc.embedFont(StandardFonts.TimesRomanBold);
    const width = 841.89;
    const height = 595.28;
    const margin = 40;
    const contentW = width - margin * 2;
    const verde = rgb(0.1216, 0.4196, 0.2314);

    const cabecalho = linhasCabecalhoDocumento({
      escola: item.escola_nome,
      tutela: "ministerio",
      provincia: item.escola_provincia ?? null,
      municipio: item.escola_municipio ?? null,
      provinciaCodigo: item.escola_provincia_codigo ?? null,
      municipioCodigo: item.escola_municipio_codigo ?? null,
      documento: "Certificado",
      subtitulo: certificadoSubtitulo(item),
      natureza: "oficial",
      contexto: [
        { rotulo: "Ano lectivo", valor: item.ano_letivo ?? null },
        { rotulo: "Aluno", valor: item.aluno_nome },
      ],
    });
    const rodape = linhasRodapeDocumento({
      escola: cabecalho.escola,
      documento: "Certificado",
      natureza: "oficial",
      emissao: formatDateLong(item.data_emissao),
      referencia: clean(item.hash_validacao),
    });

    let pagina: PDFPage = pdfDoc.addPage([width, height]);
    const texto = (t: string, x: number, yy: number, size = 10, fonte: PDFFont = times, color = TEXTO) =>
      pagina.drawText(seguro(t), { x, y: yy, size, font: fonte, color });
    const centrado = (t: string, yy: number, size: number, fonte: PDFFont, color = TEXTO) =>
      texto(t, (width - fonte.widthOfTextAtSize(seguro(t), size)) / 2, yy, size, fonte, color);

    // Moldura + cabeçalho institucional centrado (compacto)
    pagina.drawRectangle({
      x: 16, y: 14, width: width - 32, height: height - 28,
      borderColor: MOLDURA, borderWidth: 1,
    });
    let y = height - 34;
    for (const linha of cabecalho.tutela) {
      centrado(linha.toUpperCase(), y, 8, font, CINZA);
      y -= 10;
    }
    if (cabecalho.escola) {
      centrado(truncar(cabecalho.escola.toUpperCase(), contentW, bold, 13), y - 2, 13, bold);
      y -= 17;
    }
    centrado(cabecalho.natureza.toUpperCase(), y, 7, bold, verde);
    y -= 9;
    pagina.drawLine({ start: { x: margin, y }, end: { x: width - margin, y }, thickness: 1.5, color: verde });
    y -= 21;
    centrado(cabecalho.titulo.toUpperCase(), y, 15, timesBold);
    y -= 14;
    if (cabecalho.subtitulo) {
      centrado(cabecalho.subtitulo, y, 9.5, times, CINZA);
      y -= 12;
    }
    if (cabecalho.contexto) {
      centrado(truncar(cabecalho.contexto, contentW, font, 8.5), y, 8.5, font, CINZA);
      y -= 14;
    }

    const novaPagina = () => {
      pagina = pdfDoc.addPage([width, height]);
      const continuacao = truncar(
        `${[cabecalho.escola, "Certificado"].filter(Boolean).join(" • ")} (continuação)`,
        contentW, bold, 8,
      );
      centrado(continuacao, height - 34, 8, bold, CINZA);
      centrado(cabecalho.natureza.toUpperCase(), height - 46, 7, bold, verde);
      pagina.drawLine({
        start: { x: margin, y: height - 54 }, end: { x: width - margin, y: height - 54 },
        thickness: 0.5, color: LINHA,
      });
      y = height - 74;
    };
    const paragrafo = (t: string, size = 10) => {
      for (const linha of wrap(t, contentW, times, size)) {
        if (y < 92) novaPagina();
        texto(linha, margin, y, size);
        y -= size + 3.5;
      }
    };

    paragrafo(certificadoParagrafo(item), 9.5);
    y -= 5;

    // Tabela de classificações: disciplina / classes / média / extenso
    const colunas = item.colunas ?? [];
    const fixaW = contentW * (0.38 + 0.14 + 0.24);
    const classeW = colunas.length ? (contentW - fixaW) / colunas.length : 0;
    const larguras = [contentW * 0.38, ...colunas.map(() => classeW), contentW * 0.14, contentW * 0.24];
    const xs: number[] = [];
    larguras.reduce((x, w, i) => ((xs[i] = x), x + w), margin);
    const cabecalhoCelulas = [
      "Disciplinas",
      ...colunas.map((coluna) => coluna.label.replace(".a", ".ª")),
      "Média Final",
      "Média por Extenso",
    ];
    const linhaTabela = (celulas: string[], cabecalhoLinha: boolean) => {
      const rowH = cabecalhoLinha ? 18 : 15;
      if (y - rowH < 92) {
        novaPagina();
        if (!cabecalhoLinha) linhaTabela(cabecalhoCelulas, true);
      }
      celulas.forEach((celula, i) => {
        pagina.drawRectangle({
          x: xs[i], y: y - rowH, width: larguras[i], height: rowH,
          borderColor: CELULA, borderWidth: 0.5,
          color: cabecalhoLinha ? FUNDO_CABECALHO : rgb(1, 1, 1),
        });
        const fonte = cabecalhoLinha ? timesBold : times;
        const size = 8.5;
        const t = truncar(celula, larguras[i] - 6, fonte, size);
        const x = i === 0 ? xs[i] + 4 : xs[i] + Math.max(2, (larguras[i] - fonte.widthOfTextAtSize(t, size)) / 2);
        texto(t, x, y - rowH / 2 - size / 2 + 1, size, fonte);
      });
      y -= rowH;
    };
    linhaTabela(cabecalhoCelulas, true);
    if (item.disciplinas.length > 0) {
      for (const disciplina of item.disciplinas) {
        linhaTabela(
          [
            disciplina.nome,
            ...colunas.map((coluna) => formatNote(disciplina.notas[coluna.key])),
            formatNote(disciplina.media_final),
            capitalize(disciplina.media_extenso),
          ],
          false,
        );
      }
    } else {
      if (y - 22 < 92) novaPagina();
      pagina.drawRectangle({
        x: margin, y: y - 22, width: contentW, height: 22,
        borderColor: CELULA, borderWidth: 0.5, color: rgb(1, 1, 1),
      });
      const aviso = "Sem classificações históricas disponíveis para este certificado.";
      texto(aviso, margin + (contentW - times.widthOfTextAtSize(aviso, 9)) / 2, y - 15, 9);
      y -= 22;
    }

    y -= 10;
    paragrafo(certificadoLegal(item), 9);
    y -= 4;
    if (y < 132) novaPagina();
    const emissao = certificadoEmissao(item);
    centrado(emissao, y, 10, times);
    y -= 20;

    // Assinaturas + validação
    if (y < 118) {
      novaPagina();
      y -= 30;
    }
    const cartaoW = 200;
    const cartao = (x: number, titulo: string, nome?: string | null) => {
      pagina.drawRectangle({
        x, y: y - 56, width: cartaoW, height: 64,
        borderColor: CELULA, borderWidth: 0.5, color: rgb(1, 1, 1),
      });
      texto(titulo, x + (cartaoW - timesBold.widthOfTextAtSize(titulo, 10)) / 2, y - 4, 10, timesBold);
      pagina.drawLine({
        start: { x: x + cartaoW * 0.09, y: y - 38 },
        end: { x: x + cartaoW * 0.91, y: y - 38 },
        thickness: 0.5, color: CELULA,
      });
      if (nome) {
        const t = truncar(nome, cartaoW - 16, times, 9);
        texto(t, x + (cartaoW - times.widthOfTextAtSize(t, 9)) / 2, y - 51, 9);
      }
    };
    cartao(margin, "Conferido por");
    cartao(margin + cartaoW + 24, "O Director", clean(item.diretora_nome) ?? "________________________");
    const validacaoX = width - margin - 140;
    const qr = await buscarQr(pdfDoc, item.qrCodeDataUrl);
    if (qr) pagina.drawImage(qr, { x: validacaoX + 42, y: y - 48, width: 56, height: 56 });
    const validacao = "Validação digital KLASSE";
    texto(validacao, validacaoX + (140 - times.widthOfTextAtSize(validacao, 8)) / 2, y - 60, 8, times, CINZA);
    const linhaValidacao = truncar(certificadoValidacao(item), 140, times, 8);
    texto(linhaValidacao, validacaoX + (140 - times.widthOfTextAtSize(linhaValidacao, 8)) / 2, y - 71, 8, times, CINZA);

    // Rodapé comum em todas as páginas deste certificado
    const paginas = pdfDoc.getPages();
    paginas.forEach((p, indice) => {
      const esquerda = 24;
      const direitaX = width - 24;
      p.drawLine({ start: { x: esquerda, y: 40 }, end: { x: direitaX, y: 40 }, thickness: 0.5, color: LINHA });
      const paginaRotulo = rotuloPagina(indice + 1, paginas.length);
      const identificacao = truncar(
        rodape.identificacao,
        direitaX - esquerda - bold.widthOfTextAtSize(paginaRotulo, 7) - 12,
        bold, 7,
      );
      p.drawText(seguro(identificacao), { x: esquerda, y: 30, size: 7, font: bold, color: CINZA });
      p.drawText(paginaRotulo, {
        x: direitaX - bold.widthOfTextAtSize(paginaRotulo, 7), y: 30, size: 7, font: bold, color: CINZA,
      });
      const assinatura = rodape.assinatura.toUpperCase();
      const detalhe = truncar(
        rodape.detalhe,
        direitaX - esquerda - bold.widthOfTextAtSize(assinatura, 6.5) - 12,
        font, 7,
      );
      p.drawText(seguro(detalhe), { x: esquerda, y: 20, size: 7, font, color: CINZA });
      p.drawText(seguro(assinatura), {
        x: direitaX - bold.widthOfTextAtSize(seguro(assinatura), 6.5), y: 20, size: 6.5, font: bold, color: verde,
      });
    });

    partes.push(await pdfDoc.save());
  }
  return fundirPdfs(partes);
}

export async function renderBoletimPdfBuffer(params: {
  supabase: unknown;
  emissionClient?: unknown;
  escolaId: string;
  turmaId: string;
  jobId: string;
  alunosIds?: string[];
}): Promise<Buffer> {
  const supabase = params.supabase as SupabasePdfClient;
  const emitter = (params.emissionClient??params.supabase) as SupabasePdfClient;
  const { escolaId, turmaId, jobId, alunosIds = [] } = params;

  const { data: turma } = await supabase
    .from<TurmaLookup>("turmas")
    .select("id, escola_id, ano_letivo, session_id")
    .eq("id", turmaId)
    .eq("escola_id", escolaId)
    .single();

  if (!turma?.id || !turma.session_id) throw new Error("Turma ou ano letivo não encontrado");

  let query = supabase
    .from<MatriculaLookup[]>("matriculas")
    .select("id, aluno_id")
    .eq("escola_id", escolaId)
    .eq("turma_id", turmaId)
    .eq("session_id", turma.session_id)
    .in("status", ["concluido", "reprovado"]);
  if (alunosIds.length > 0) query = query.in("aluno_id", alunosIds);

  const { data: matriculas, error: matError } = await query;
  if (matError) throw new Error(matError.message);
  if (!matriculas?.length || (alunosIds.length && new Set(matriculas.map(m => m.aluno_id)).size !== new Set(alunosIds).size)) throw new Error("DOCUMENT_BATCH_INCOMPLETE");

  const snapshots: BoletimSnapshot[] = [];
  for (const m of matriculas || []) {
    const { data: docRes, error: emitError } = await emitter.rpc<DocumentoFinalResult>("documento_final_lote_item", {
      p_job_id: jobId,
      p_turma_id: turmaId,
      p_matricula_id: m.id,
      p_tipo: "boletim_trimestral",
    });
    if (emitError || !docRes?.docId) throw new Error("DOCUMENT_BATCH_BLOCKED");

    const { data: row, error: rowError } = await supabase
      .from<DocumentoEmitidoLookup>("documentos_emitidos")
      .select("dados_snapshot, hash_validacao")
      .eq("id", docRes.docId)
      .eq("escola_id", escolaId)
      .maybeSingle();

    if (rowError || !row?.dados_snapshot || row.dados_snapshot.matricula_id !== m.id) throw new Error("DOCUMENT_BATCH_SCOPE_MISMATCH");
    const snapshot = row.dados_snapshot;
    const hashValidacao =
      row?.hash_validacao ?? (typeof snapshot.hash_validacao === "string" ? snapshot.hash_validacao : null);

    const boletim = await buildBoletimSnapshot({
      supabase,
      escolaId,
      turmaId,
      matriculaId: m.id,
      baseSnapshot: snapshot,
      hashValidacao,
    });

    snapshots.push({
      ...boletim,
      qrCodeDataUrl: hashValidacao ? buildQrDataUrl(String(hashValidacao)) : null,
    });
  }

  return renderBoletimSnapshotsPdf(snapshots);
}

export async function renderCertificadoPdfBuffer(params: {
  supabase: unknown;
  emissionClient?: unknown;
  escolaId: string;
  turmaId: string;
  jobId: string;
  alunosIds?: string[];
}): Promise<Buffer> {
  const supabase = params.supabase as SupabasePdfClient;
  const emitter = (params.emissionClient??params.supabase) as SupabasePdfClient;
  const { escolaId, turmaId, jobId, alunosIds = [] } = params;

  const { data: turma } = await supabase
    .from<TurmaLookup>("turmas")
    .select("id, escola_id, ano_letivo, session_id")
    .eq("id", turmaId)
    .eq("escola_id", escolaId)
    .single();

  if (!turma?.id || !turma.session_id) throw new Error("Turma ou ano letivo não encontrado");

  let query = supabase
    .from<MatriculaLookup[]>("matriculas")
    .select("id, aluno_id")
    .eq("escola_id", escolaId)
    .eq("turma_id", turmaId)
    .eq("session_id", turma.session_id)
    .in("status", ["concluido", "reprovado"]);
  if (alunosIds.length > 0) query = query.in("aluno_id", alunosIds);

  const { data: matriculas, error: matError } = await query;
  if (matError) throw new Error(matError.message);
  if (!matriculas?.length || (alunosIds.length && new Set(matriculas.map(m => m.aluno_id)).size !== new Set(alunosIds).size)) throw new Error("DOCUMENT_BATCH_INCOMPLETE");

  const snapshots: CertificadoSnapshot[] = [];
  for (const m of matriculas || []) {
    const { data: docRes, error: emitError } = await emitter.rpc<DocumentoFinalResult>("documento_final_lote_item", {
      p_job_id: jobId,
      p_turma_id: turmaId,
      p_matricula_id: m.id,
      p_tipo: "certificado",
    });
    if (emitError || !docRes?.docId) throw new Error("DOCUMENT_BATCH_BLOCKED");

    const { data: row, error: rowError } = await supabase
      .from<DocumentoEmitidoLookup>("documentos_emitidos")
      .select("dados_snapshot, hash_validacao")
      .eq("id", docRes.docId)
      .eq("escola_id", escolaId)
      .maybeSingle();

    if (rowError || !row?.dados_snapshot || row.dados_snapshot.matricula_id !== m.id) throw new Error("DOCUMENT_BATCH_SCOPE_MISMATCH");
    const snapshot = row.dados_snapshot;
    const hashValidacao =
      row?.hash_validacao ?? (typeof snapshot.hash_validacao === "string" ? snapshot.hash_validacao : null);
    const certificado = await buildCertificadoSnapshot({
      supabase,
      escolaId,
      alunoId: m.aluno_id,
      baseSnapshot: snapshot,
      hashValidacao,
    });
    const alunoNome = certificado.aluno_nome || String(snapshot.aluno_nome ?? "");

    snapshots.push({
      ...certificado,
      aluno_nome: alunoNome,
      qrCodeDataUrl: certificado.hash_validacao ? buildQrDataUrl(String(certificado.hash_validacao)) : null,
    });
  }

  return renderCertificadoSnapshotsPdf(snapshots);
}
