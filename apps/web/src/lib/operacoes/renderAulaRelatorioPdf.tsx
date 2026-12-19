import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import type { loadAulaRelatorio } from "./aulaRelatorio";

/**
 * Relatório da aula em pdf-lib (servidor/Worker), substituindo o
 * renderToBuffer do @react-pdf/renderer. Secções e campos são os
 * mesmos; a frequência nominal pagina (antes transbordava da página).
 * Ficheiro mantém o nome .tsx para não partir imports existentes,
 * mas já não tem JSX nem React-PDF.
 */

type AulaReport = NonNullable<Awaited<ReturnType<typeof loadAulaRelatorio>>>;

function formatDate(value?: string | null) {
  return value
    ? new Intl.DateTimeFormat("pt-PT", { dateStyle: "long" }).format(new Date(`${value}T12:00:00`))
    : "-";
}
function time(value?: string | null) {
  return value ? String(value).slice(0, 5) : "-";
}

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

const TEXTO = rgb(0.09, 0.125, 0.2); // #172033
const CINZA = rgb(0.392, 0.455, 0.545); // #64748b
const CINZA_CLARO = rgb(0.58, 0.639, 0.722); // #94a3b8
const VERDE = rgb(0.059, 0.318, 0.196); // #0f5132
const BORDA = rgb(0.886, 0.91, 0.941); // #e2e8f0
const FUNDO = rgb(0.973, 0.98, 0.988); // #f8fafc

export async function renderAulaRelatorioPdf(report: AulaReport): Promise<Buffer> {
  const { aula, turma, disciplina, professor, attendance, attendanceRows, plano, atividades } = report;
  const pdfDoc = await PDFDocument.create();
  const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const bold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const margin = 36;
  const pageSize: [number, number] = [595.28, 841.89]; // A4
  const width = pageSize[0];
  const height = pageSize[1];
  const contentW = width - margin * 2;

  let page: PDFPage = pdfDoc.addPage(pageSize);
  let y = height - margin - 18;

  const novaPagina = () => {
    page = pdfDoc.addPage(pageSize);
    y = height - margin - 10;
  };
  const garantir = (altura: number) => {
    if (y - altura < margin + 24) novaPagina();
  };
  const texto = (t: string, x: number, yy: number, size = 10, fonte: PDFFont = font, color = TEXTO) =>
    page.drawText(seguro(t), { x, y: yy, size, font: fonte, color });
  const paragrafo = (t: string, size = 10, fonte: PDFFont = font, color = TEXTO) => {
    for (const linha of wrap(t, contentW, fonte, size)) {
      garantir(size + 4);
      texto(linha, margin, y, size, fonte, color);
      y -= size + 4;
    }
  };
  const seccao = (titulo: string) => {
    garantir(34);
    y -= 6;
    texto(titulo, margin, y, 11, bold, VERDE);
    y -= 6;
    page.drawLine({ start: { x: margin, y }, end: { x: width - margin, y }, thickness: 0.5, color: BORDA });
    y -= 16;
  };
  const campo = (rotulo: string, valor: string) => {
    garantir(16);
    texto(rotulo, margin, y, 10, font, CINZA);
    const linhas = wrap(valor, contentW - 110, font, 10);
    linhas.forEach((linha, i) => {
      if (i > 0) garantir(14);
      texto(linha, margin + 110, y - i * 14);
    });
    y -= linhas.length * 14 + 2;
  };

  texto("Relatório da aula", margin, y, 18, bold);
  y -= 18;
  texto("Registo operacional e pedagógico da ocorrência", margin, y, 10, font, CINZA);
  y -= 14;

  seccao("Identificação");
  campo("Turma", turma?.nome ?? "-");
  campo("Disciplina", disciplina?.nome ?? "-");
  campo("Professor", professor?.nome_completo ?? "-");
  campo("Data", formatDate(aula.data));
  campo("Horário", `${time(aula.inicio_previsto)} - ${time(aula.fim_previsto)}`);
  campo("Estado", aula.status);

  seccao("Frequência");
  garantir(52);
  const metricas: [number, string][] = [
    [attendance.presentes, "Presentes"],
    [attendance.faltas, "Faltas"],
    [attendance.atrasos, "Atrasos"],
    [attendance.total, "Registos"],
  ];
  const metricaW = (contentW - 24) / 4;
  metricas.forEach(([valor, rotulo], i) => {
    const x = margin + i * (metricaW + 8);
    page.drawRectangle({ x, y: y - 40, width: metricaW, height: 46, color: FUNDO, borderColor: BORDA, borderWidth: 0.5 });
    texto(String(valor), x + 9, y - 14, 16, bold);
    texto(rotulo, x + 9, y - 30, 8, font, CINZA);
  });
  y -= 56;

  if (attendanceRows.length > 0) {
    seccao("Frequência nominal");
    for (const row of attendanceRows) {
      garantir(44);
      paragrafo(row.aluno?.nome_completo ?? row.aluno?.nome ?? "Aluno não identificado");
      texto(
        `${row.status}${row.aluno?.numero_processo ? ` - ${row.aluno.numero_processo}` : ""}`,
        margin,
        y,
        8,
        font,
        CINZA,
      );
      y -= 12;
      page.drawLine({ start: { x: margin, y }, end: { x: width - margin, y }, thickness: 0.5, color: BORDA });
      y -= 12;
    }
  }

  seccao("Registo do professor");
  const registo: [string, string][] = [
    ["Conteúdo", aula.conteudo ?? "Não informado."],
    ["Resumo", aula.resumo ?? "Não informado."],
    ["Observações", aula.observacoes ?? "Não informado."],
  ];
  for (const [rotulo, valor] of registo) {
    garantir(28);
    texto(rotulo, margin, y, 8, font, CINZA);
    y -= 13;
    paragrafo(valor);
    y -= 4;
  }

  seccao("Plano de aula");
  if (plano) {
    campo("Tema", plano.tema);
    campo("Estado", plano.status);
    paragrafo(plano.objetivos ?? "Objetivos não informados.");
  } else {
    paragrafo("Não associado a esta ocorrência.");
  }

  if (atividades.length > 0) {
    seccao("Atividades");
    for (const item of atividades) {
      garantir(44);
      paragrafo(item.titulo);
      texto(
        `${item.status ?? "Sem estado"}${item.nota_maxima ? ` - ${item.nota_maxima} pontos` : ""}`,
        margin,
        y,
        8,
        font,
        CINZA,
      );
      y -= 12;
      page.drawLine({ start: { x: margin, y }, end: { x: width - margin, y }, thickness: 0.5, color: BORDA });
      y -= 12;
    }
  }

  garantir(24);
  y -= 8;
  texto(
    `Documento gerado pelo KLASSE em ${new Date().toLocaleString("pt-PT")}`,
    margin,
    y,
    8,
    font,
    CINZA_CLARO,
  );

  const paginas = pdfDoc.getPages();
  paginas.forEach((p, i) => {
    const rotulo = `Página ${i + 1} de ${paginas.length}`;
    p.drawText(rotulo, {
      x: width - margin - font.widthOfTextAtSize(rotulo, 8),
      y: margin - 14,
      size: 8,
      font,
      color: CINZA_CLARO,
    });
  });

  return Buffer.from(await pdfDoc.save());
}
