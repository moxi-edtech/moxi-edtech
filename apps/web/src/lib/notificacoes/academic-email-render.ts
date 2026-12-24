import {
  percentOf,
  prazoLabel,
  type AcademicEmailPayload,
  type AcademicPautaRow,
  type ProfessorReportRow,
} from "./academic-email-report";
import { formatTurmaNomeCompleto } from "./professor-digest";

/**
 * Renderer partilhado do relatório académico (Direcção e professor).
 * HTML de e-mail: tabelas, estilos inline, 600px, sem JavaScript, sem
 * SVG, sem imagens e sem runtime de CSS — funciona com imagens
 * desligadas e em modo escuro (fundo branco explícito no cartão).
 * Design System KLASSE: verde #1F6B3B, dourado #E3B23C.
 * O text/plain transporta os mesmos dados.
 */

const VERDE = "#1F6B3B";
const DOURADO = "#E3B23C";
const TEXTO = "#020617";
const MUTED = "#475569";
const BORDA = "#e2e8f0";
const FUNDO = "#f8fafc";

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

const num = (value: number | null): string =>
  value === null ? "—" : value.toLocaleString("pt-PT");

function dataLegivel(iso: string): string {
  const date = iso.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return iso;
  const [ano, mes, dia] = date.split("-");
  return `${dia}/${mes}/${ano}`;
}

function progressBarHtml(percent: number | null): string {
  if (percent === null) return "";
  const filled = Math.max(0, Math.min(100, percent));
  return `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border-collapse:collapse;margin:8px 0 4px;"><tr>`
    + `<td width="${filled}%" style="background:${VERDE};height:10px;border-radius:5px 0 0 5px;font-size:0;line-height:0;">&nbsp;</td>`
    + `<td width="${100 - filled}%" style="background:${BORDA};height:10px;border-radius:0 5px 5px 0;font-size:0;line-height:0;">&nbsp;</td>`
    + `</tr></table>`;
}

function metricCell(label: string, value: string): string {
  return `<td align="center" style="padding:10px 6px;border:1px solid ${BORDA};border-radius:12px;background:${FUNDO};">`
    + `<div style="font-size:20px;font-weight:bold;color:${VERDE};">${escapeHtml(value)}</div>`
    + `<div style="font-size:12px;color:${MUTED};">${escapeHtml(label)}</div></td>`;
}

function sectionTitle(text: string): string {
  return `<h2 style="font-size:16px;color:${VERDE};margin:24px 0 8px;">${escapeHtml(text)}</h2>`;
}

function paragraph(text: string): string {
  return `<p style="margin:0 0 12px;font-size:14px;line-height:1.6;color:${TEXTO};">${escapeHtml(text)}</p>`;
}

function ctaHtml(label: string, url: string | null): string {
  if (!url) return "";
  return `<p style="margin:24px 0;text-align:center;"><a href="${escapeHtml(url)}" `
    + `style="display:inline-block;background:${DOURADO};color:${TEXTO};text-decoration:none;`
    + `padding:12px 24px;border-radius:12px;font-weight:bold;font-size:14px;">${escapeHtml(label)}</a></p>`;
}

function pautaLine(pauta: AcademicPautaRow): string {
  const turma = formatTurmaNomeCompleto({
    turmaNome: pauta.turmaNome,
    turmaClasseNum: pauta.turmaClasseNum,
    turmaCursoNome: pauta.turmaCursoNome,
    turmaTurno: pauta.turmaTurno,
    turmaLetra: pauta.turmaLetra,
  });
  if (pauta.estado === "por_concluir") {
    return `${turma} — ${pauta.disciplinaNome}: preenchida, por concluir`;
  }
  const alunos = pauta.alunosSemNotas !== null
    ? `${pauta.alunosSemNotas} ${pauta.alunosSemNotas === 1 ? "aluno sem notas" : "alunos sem notas"}`
      + (pauta.alunosTotal !== null && pauta.alunosTotal > 0 ? ` (de ${pauta.alunosTotal})` : "")
    : pauta.notasEmFalta !== null
      ? `${pauta.notasEmFalta} ${pauta.notasEmFalta === 1 ? "nota em falta" : "notas em falta"}`
      : "notas por lançar";
  return `${turma} — ${pauta.disciplinaNome}: ${alunos}`;
}

type Rendered = { subject: string; html: string; text: string };

function shell(args: {
  title: string;
  subtitle: string;
  bodyHtml: string;
  bodyText: string[];
}): { html: string; text: string } {
  const html = `<!doctype html><html lang="pt"><head><meta charset="utf-8" />`
    + `<meta name="viewport" content="width=device-width,initial-scale=1" />`
    + `<meta name="color-scheme" content="light" /></head>`
    + `<body style="margin:0;background:${FUNDO};color:${TEXTO};font-family:Arial,Helvetica,sans-serif;">`
    + `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:${FUNDO};"><tr>`
    + `<td align="center" style="padding:24px 12px;">`
    + `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:600px;background:#ffffff;border:1px solid ${BORDA};border-radius:12px;">`
    + `<tr><td style="padding:28px;">`
    + `<p style="margin:0 0 4px;"><span style="color:${VERDE};font-size:24px;font-weight:bold;letter-spacing:0.5px;">KLASSE</span></p>`
    + `<h1 style="font-size:22px;line-height:1.3;color:${VERDE};margin:0 0 4px;">${escapeHtml(args.title)}</h1>`
    + `<p style="margin:0 0 16px;font-size:14px;color:${MUTED};">${escapeHtml(args.subtitle)}</p>`
    + args.bodyHtml
    + `<p style="border-top:1px solid ${BORDA};padding-top:16px;margin:24px 0 0;color:${MUTED};font-size:12px;line-height:1.6;">`
    + `KLASSE · Plataforma de Gestão Escolar · <a href="https://www.klasse.ao" style="color:${VERDE};text-decoration:none;">www.klasse.ao</a>`
    + `<br />© 2026 Moxi Soluções. Todos os direitos reservados.</p>`
    + `</td></tr></table></td></tr></table></body></html>`;
  const text = [
    "KLASSE",
    args.title,
    args.subtitle,
    "",
    ...args.bodyText,
    "",
    "KLASSE · Plataforma de Gestão Escolar · www.klasse.ao",
  ].join("\n");
  return { html, text };
}

function prazoLines(payload: AcademicEmailPayload): string[] {
  const report = payload.report;
  const lines = [
    `Prazo: ${prazoLabel(report.prazoEfectivoEm, payload.todayLuanda, report.prorrogado)}`
      + (report.prazoEfectivoEm ? ` (${dataLegivel(report.prazoEfectivoEm)})` : ""),
  ];
  if (report.prorrogado && report.prazoOriginalEm) {
    lines.push(`Prazo original: ${dataLegivel(report.prazoOriginalEm)}.`);
  }
  if (report.prazoOfertaEspecifica) {
    lines.push("Há prazos específicos por oferta; vale o prazo de cada pauta no portal.");
  }
  return lines;
}

function renderDireccao(payload: AcademicEmailPayload): Rendered {
  const report = payload.report;
  const pautasPorConcluir = report.pautas.porConcluir + report.pautas.notasPendentes;
  const percent = percentOf(report.componentes.preenchidos, report.componentes.previstos);
  const restantes = Math.max(
    0,
    (report.professores.parciais ?? 0) + (report.professores.semProgresso ?? 0)
      - report.professores.lista.length,
  );
  const subtitle = [
    report.escolaNome,
    `Ano lectivo ${report.ano}/${report.ano + 1}`,
    `${report.trimestre}.º trimestre`,
    dataLegivel(report.dataSnapshot),
  ].filter(Boolean).join(" · ");

  const text: string[] = [...prazoLines(payload), ""];
  const html: string[] = prazoLines(payload).map(paragraph);

  const resumo = percent !== null
    ? `${percent}% das notas previstas estão preenchidas (${num(report.componentes.preenchidos)} de ${num(report.componentes.previstos)}).`
    : pautasPorConcluir === 0
      ? "Todas as pautas accionáveis estão concluídas."
      : `${pautasPorConcluir} ${pautasPorConcluir === 1 ? "pauta por concluir" : "pautas por concluir"}.`;
  text.push(resumo, "");
  html.push(paragraph(resumo), progressBarHtml(percent));

  const pautasLine = `Pautas: ${report.pautas.concluidas} concluídas · `
    + `${report.pautas.porConcluir} preenchidas por concluir · `
    + `${report.pautas.notasPendentes} com notas pendentes · `
    + `${report.pautas.indisponivel} indisponíveis · `
    + `${report.pautas.semAlunos} sem alunos (total ${report.pautas.total}).`;
  text.push(pautasLine, "");
  html.push(sectionTitle("Pautas"));
  html.push(
    `<table role="presentation" width="100%" cellspacing="6" cellpadding="0" style="border-collapse:separate;"><tr>`
    + metricCell("Concluídas", String(report.pautas.concluidas))
    + metricCell("Preenchidas por concluir", String(report.pautas.porConcluir))
    + metricCell("Notas pendentes", String(report.pautas.notasPendentes))
    + metricCell("Indisponíveis", String(report.pautas.indisponivel))
    + `</tr></table>`,
  );
  html.push(paragraph(`Sem alunos: ${report.pautas.semAlunos}. Total de pautas: ${report.pautas.total}.`));

  if (report.componentes.emFalta !== null || report.alunosSemNotasPautas !== null) {
    const notas = [
      report.componentes.emFalta !== null
        ? `${num(report.componentes.emFalta)} notas em falta` : null,
      report.alunosSemNotasPautas !== null
        ? `${num(report.alunosSemNotasPautas)} alunos sem notas no conjunto das pautas` : null,
    ].filter(Boolean).join(" · ") + ".";
    text.push(notas, "");
    html.push(paragraph(notas));
  }

  if (report.professores.completos !== null) {
    const profLine = `Professores: ${report.professores.completos} ${report.professores.completos === 1 ? "completo" : "completos"} · `
      + `${report.professores.parciais} ${report.professores.parciais === 1 ? "parcial" : "parciais"} · ${report.professores.semProgresso} sem progresso.`;
    text.push(profLine, "");
    html.push(sectionTitle("Professores"), paragraph(profLine));
  }
  if (report.semResponsavel.pendentes !== null && report.semResponsavel.pendentes > 0) {
    const line = `${report.semResponsavel.pendentes} ${report.semResponsavel.pendentes === 1 ? "pauta pendente sem professor responsável" : "pautas pendentes sem professor responsável"}.`;
    text.push(line, "");
    html.push(paragraph(line));
  }

  if (report.professores.lista.length > 0) {
    text.push("Quem falta (prioritários):");
    const rows = report.professores.lista.map((prof) => {
      const nome = prof.professorNome?.trim() || "Professor sem nome registado";
      const nPautas = prof.pendentes + prof.preenchidasPorConcluir;
      const detalhe = `${nPautas} ${nPautas === 1 ? "pauta" : "pautas"} por concluir`
        + (prof.notasEmFalta !== null ? ` · ${prof.notasEmFalta} notas em falta` : "")
        + (prof.alunosSemNotasPautas !== null
          ? ` · ${prof.alunosSemNotasPautas} alunos sem notas no conjunto das pautas` : "");
      text.push(`- ${nome}: ${detalhe}`);
      return `<tr><td style="padding:8px;border-bottom:1px solid ${BORDA};font-size:14px;">${escapeHtml(nome)}</td>`
        + `<td style="padding:8px;border-bottom:1px solid ${BORDA};font-size:14px;color:${MUTED};">${escapeHtml(detalhe)}</td></tr>`;
    });
    html.push(sectionTitle("Quem falta (prioritários)"));
    html.push(
      `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border-collapse:collapse;">${rows.join("")}</table>`,
    );
    if (restantes > 0) {
      const line = `E mais ${restantes} ${restantes === 1 ? "professor" : "professores"} por terminar — veja a lista completa no portal.`;
      text.push(line);
      html.push(paragraph(line));
    }
    text.push("");
  }

  if (report.alunosSemNotasPautas !== null) {
    const nota = "«Alunos sem notas» são os alunos com pelo menos um componente obrigatório por lançar em cada pauta; um aluno pode aparecer em várias pautas.";
    text.push(nota, "");
    html.push(paragraph(nota));
  }
  if (report.dashboardUrl) {
    text.push(`Ver quem falta: ${report.dashboardUrl}`);
    html.push(ctaHtml("Ver quem falta", report.dashboardUrl));
  }

  const rendered = shell({
    title: `Notas do ${report.trimestre}.º trimestre`,
    subtitle,
    bodyHtml: html.join(""),
    bodyText: text,
  });
  return { subject: payload.subject, ...rendered };
}

function renderProfessor(payload: AcademicEmailPayload): Rendered {
  const report = payload.report;
  const prof = payload.professor as ProfessorReportRow;
  const percent = percentOf(prof.componentesPreenchidos, prof.componentesPrevistos);
  const subtitle = [
    report.escolaNome,
    `Ano lectivo ${report.ano}/${report.ano + 1}`,
    `${report.trimestre}.º trimestre`,
    dataLegivel(report.dataSnapshot),
  ].filter(Boolean).join(" · ");
  const nome = prof.professorNome?.trim();
  const text: string[] = [];
  const html: string[] = [];
  if (nome) {
    text.push(`Olá, ${nome}.`, "");
    html.push(paragraph(`Olá, ${nome}.`));
  }
  text.push(...prazoLines(payload), "");
  html.push(...prazoLines(payload).map(paragraph));

  const resumo = percent !== null
    ? `Preencheu ${percent}% das notas previstas (${num(prof.componentesPreenchidos)} de ${num(prof.componentesPrevistos)}); faltam ${num(prof.notasEmFalta)}.`
    : prof.pendencias.length === 0
      ? "Todas as suas pautas estão concluídas."
      : `Tem ${prof.pendencias.length} ${prof.pendencias.length === 1 ? "pauta por concluir" : "pautas por concluir"}.`;
  text.push(resumo, "");
  html.push(paragraph(resumo), progressBarHtml(percent));

  const pautasLine = `As suas pautas: ${prof.concluidas} concluídas · `
    + `${prof.preenchidasPorConcluir} preenchidas por concluir · `
    + `${prof.pendentes} com notas pendentes (total ${prof.pautasAccionaveis}).`;
  text.push(pautasLine, "");
  html.push(
    `<table role="presentation" width="100%" cellspacing="6" cellpadding="0" style="border-collapse:separate;"><tr>`
    + metricCell("Concluídas", String(prof.concluidas))
    + metricCell("Preenchidas por concluir", String(prof.preenchidasPorConcluir))
    + metricCell("Notas pendentes", String(prof.pendentes))
    + `</tr></table>`,
  );

  if (prof.pendencias.length > 0) {
    text.push("Por concluir:");
    const rows = prof.pendencias.map((pauta) => {
      const line = pautaLine(pauta);
      const accao = pauta.estado === "por_concluir" ? "Concluir pauta" : "Lançar notas";
      text.push(`- ${line}${pauta.lancarUrl ? `\n  ${accao}: ${pauta.lancarUrl}` : ` (${accao})`}`);
      const link = pauta.lancarUrl
        ? `<a href="${escapeHtml(pauta.lancarUrl)}" style="color:${VERDE};font-weight:bold;text-decoration:none;">${accao}</a>`
        : escapeHtml(accao);
      return `<tr><td style="padding:8px;border-bottom:1px solid ${BORDA};font-size:14px;">${escapeHtml(line)}</td>`
        + `<td align="right" style="padding:8px;border-bottom:1px solid ${BORDA};font-size:14px;white-space:nowrap;">${link}</td></tr>`;
    });
    html.push(sectionTitle("Por concluir"));
    html.push(
      `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border-collapse:collapse;">${rows.join("")}</table>`,
    );
    text.push("");
  }

  if (prof.alunosSemNotasPautas !== null && prof.pendentes > 0) {
    const nota = "«Alunos sem notas» são os alunos com pelo menos um componente obrigatório por lançar em cada pauta.";
    text.push(nota, "");
    html.push(paragraph(nota));
  }
  const ctaUrl = prof.pendencias.find((p) => p.lancarUrl)?.lancarUrl
    ?? report.dashboardUrl;
  const ctaLabel = prof.pendencias.length > 0
    && prof.pendencias.every((p) => p.estado === "por_concluir")
    ? "Concluir pauta"
    : "Lançar notas";
  if (ctaUrl) {
    text.push(`${ctaLabel}: ${ctaUrl}`);
    html.push(ctaHtml(ctaLabel, ctaUrl));
  }

  const rendered = shell({
    title: `As suas notas do ${report.trimestre}.º trimestre`,
    subtitle,
    bodyHtml: html.join(""),
    bodyText: text,
  });
  return { subject: payload.subject, ...rendered };
}

export function renderAcademicEmail(payload: AcademicEmailPayload): Rendered {
  return payload.audience === "direccao"
    ? renderDireccao(payload)
    : renderProfessor(payload);
}
