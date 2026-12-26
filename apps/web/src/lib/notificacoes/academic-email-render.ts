import {
  academicDateInLuanda,
  percentOf,
  prazoLabel,
  type AcademicEmailPayload,
  type AcademicPautaRow,
  type AcademicScopeSummary,
  type AcademicClassSummary,
  type ProfessorReportRow,
} from "./academic-email-report";
import { formatTurmaNomeCompleto } from "./professor-digest";

/**
 * Renderer partilhado do relatório académico (Direcção e professor).
 * HTML de e-mail: tabelas, estilos inline, 600px, sem JavaScript, sem
 * SVG e sem imagens — idêntico com imagens desligadas.
 * Clientes (auditoria 24/12, sem envio real — não homologado):
 * - Outlook Windows (motor Word): ghost table MSO de 600px, `bgcolor`
 *   redundante e CTA em célula de tabela (padding no <a> é ignorado).
 * - Mobile: métricas da Direcção em 2×2 (4 colunas transbordam a
 *   375px), padding do cartão reduzido por media query, quebra de
 *   palavras longas. A media query é melhoria progressiva: sem ela o
 *   layout inline continua legível.
 * - Modo escuro: `color-scheme: light dark` + bloco
 *   `prefers-color-scheme` e selectores Outlook.com `[data-ogsc]`.
 *   Clientes que ignoram <style> ou invertem por conta própria
 *   (Gmail Android) ficam com a inversão deles — contraste alto
 *   mantém legibilidade, mas só caixa real prova o resultado.
 * - Gmail corta HTML aos ~102 KB: o professor mostra no máximo
 *   MAX_PENDENCIAS_RENDER linhas + restantes no portal (a validação
 *   do payload aceita 500; sem tecto seriam ~221 KB).
 * Design System KLASSE: verde #1F6B3B, dourado #E3B23C.
 * O text/plain transporta os mesmos dados (com o mesmo tecto).
 */

const VERDE = "#1F6B3B";
const DOURADO = "#E3B23C";
const VERMELHO = "#DC2626";
const CASTANHO = "#422006";
const BRANCO = "#FFFFFF";
const TEXTO = "#020617";
const MUTED = "#475569";
const BORDA = "#e2e8f0";
const FUNDO = "#f8fafc";

/** Tecto de linhas do professor: ~50 × 0,5 KB ≪ corte do Gmail. */
export const MAX_PENDENCIAS_RENDER = 50;
/** Margem conservadora abaixo do corte Gmail, bytes UTF-8 do HTML final. */
export const MAX_ACADEMIC_HTML_BYTES = 80_000;
const htmlBytes = (html: string) => new TextEncoder().encode(html).byteLength;

/**
 * Melhorias progressivas (mobile + dark). Tudo o que é essencial vai
 * inline; clientes que removem <style> degradam para o layout claro.
 */
const STYLE_BLOCK = `<style>`
  + `@media only screen and (max-width:480px){`
  + `.k-pad{padding:20px !important;}`
  + `.k-h1{font-size:20px !important;}`
  + `.k-action{white-space:normal !important;}`
  + `.k-class-name{font-size:12px !important;}`
  + `}`
  + `@media (prefers-color-scheme:dark){`
  + `.k-bg{background:#020617 !important;}`
  + `.k-card{background:#0f172a !important;border-color:#334155 !important;}`
  + `.k-text{color:${BRANCO} !important;}`
  + `.k-muted{color:#94a3b8 !important;}`
  + `.k-verde{color:${BRANCO} !important;}`
  + `.k-metric{background:#1e293b !important;border-color:#334155 !important;}`
  + `.k-row{border-bottom-color:#334155 !important;}`
  + `.k-track{background:#334155 !important;background-color:#334155 !important;}`
  + `.k-pct-low{color:${BRANCO} !important;}`
  + `.k-fill-low{background:#DC2626 !important;background-color:#DC2626 !important;}`
  + `.k-pct-mid{color:${BRANCO} !important;}`
  + `.k-fill-mid{background:#E3B23C !important;background-color:#E3B23C !important;}`
  + `.k-pct-high{color:${BRANCO} !important;}`
  + `.k-fill-high{background:#1F6B3B !important;background-color:#1F6B3B !important;}`
  + `.k-pct-zero{color:#94A3B8 !important;}`
  + `.k-footer{border-top-color:#334155 !important;}`
  + `.k-cta-bg{background:${DOURADO} !important;background-color:${DOURADO} !important;}`
  + `.k-cta-text{color:${CASTANHO} !important;}`
  + `}`
  // Outlook.com/Outlook novo em dark marcam o que inverteram.
  + `[data-ogsc] .k-text{color:${BRANCO} !important;}`
  + `[data-ogsc] .k-muted{color:#94a3b8 !important;}`
  + `[data-ogsc] .k-verde{color:${BRANCO} !important;}`
  + `[data-ogsb] .k-card{background:#0f172a !important;}`
  + `[data-ogsb] .k-metric{background:#1e293b !important;}`
  + `[data-ogsc] .k-pct-low{color:${BRANCO} !important;}`
  + `[data-ogsb] .k-fill-low{background:#DC2626 !important;background-color:#DC2626 !important;}`
  + `[data-ogsc] .k-pct-mid{color:${BRANCO} !important;}`
  + `[data-ogsb] .k-fill-mid{background:#E3B23C !important;background-color:#E3B23C !important;}`
  + `[data-ogsc] .k-pct-high{color:${BRANCO} !important;}`
  + `[data-ogsb] .k-fill-high{background:#1F6B3B !important;background-color:#1F6B3B !important;}`
  + `[data-ogsc] .k-pct-zero{color:#94A3B8 !important;}`
  + `[data-ogsb] .k-track{background:#334155 !important;background-color:#334155 !important;}`
  + `[data-ogsb] .k-cta-bg{background:${DOURADO} !important;background-color:${DOURADO} !important;}`
  + `[data-ogsc] .k-cta-text{color:${CASTANHO} !important;}`
  + `</style>`;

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

function dataLegivel(iso: string, exclusiveCutoff = false): string {
  const date = academicDateInLuanda(iso, exclusiveCutoff);
  if (!date) return iso;
  const [ano, mes, dia] = date.split("-");
  return `${dia}/${mes}/${ano}`;
}

type ProgressTone={ text: string; fill: string; textClass: string; fillClass: string };
/** Category uses displayed percentage; text colors are contrast-safe on white. */
function classProgressTone(percent: number | null): ProgressTone {
  if (percent===null || percent===0) return {text:MUTED,fill:BORDA,textClass:"k-pct-zero",fillClass:"k-track"};
  if (percent<50) return {text:VERMELHO,fill:VERMELHO,textClass:"k-pct-low",fillClass:"k-fill-low"};
  if (percent<90) return {text:CASTANHO,fill:DOURADO,textClass:"k-pct-mid",fillClass:"k-fill-mid"};
  return {text:VERDE,fill:VERDE,textClass:"k-pct-high",fillClass:"k-fill-high"};
}
function progressBarHtml(percent: number | null, tone?: ProgressTone, compact = false): string {
  if (percent === null) return "";
  const filled = Math.max(0, Math.min(100, percent));
  // Sem célula de 0%: o &nbsp; ganhava largura mínima e mostrava uma
  // nesga da cor errada nos extremos 0%/100%.
  const cell = (width: number, color: string, cls: string, radius: string) =>
    `<td class="${cls}" width="${width}%" bgcolor="${color}" `
    + `style="background:${color};background-color:${color};height:10px;border-radius:${radius};`
    + `font-size:0;line-height:0;mso-line-height-rule:exactly;">&nbsp;</td>`;
  const cells = filled === 0
    ? cell(100, BORDA, "k-track", "5px")
    : filled === 100
      ? cell(100, tone?.fill ?? VERDE, tone?.fillClass ?? "", "5px")
      : cell(filled, tone?.fill ?? VERDE, tone?.fillClass ?? "", "5px 0 0 5px")
        + cell(100 - filled, BORDA, "k-track", "0 5px 5px 0");
  return `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border-collapse:collapse;margin:${compact?"0":"8px 0 4px"};"><tr>`
    + cells + `</tr></table>`;
}


/** Classe: barra fluida e percentagem na mesma linha (Outlook: tabela, não flex). */
function classProgressBarHtml(percent:number|null,tone:ProgressTone):string {
  if(percent===null){
    return `<div class="${tone.textClass}" style="font-size:13px;font-weight:bold;color:${tone.text};margin:7px 0 4px;">Por apurar</div>`;
  }
  return `<table class="k-class-progress" role="presentation" width="100%" cellspacing="0" cellpadding="0" style="width:100%;table-layout:fixed;border-collapse:collapse;margin:7px 0 4px;"><tr>`
    + `<td valign="middle" style="vertical-align:middle;">${progressBarHtml(percent,tone,true)}</td>`
    + `<td class="${tone.textClass}" width="52" align="right" valign="middle" style="width:52px;vertical-align:middle;text-align:right;white-space:nowrap;font-size:14px;line-height:1.2;font-weight:bold;color:${tone.text};">${percent}%</td>`
    + `</tr></table>`;
}

function metricCell(label: string, value: string): string {
  return `<td class="k-metric" align="center" bgcolor="${FUNDO}" `
    + `style="padding:10px 6px;border:1px solid ${BORDA};border-radius:12px;background:${FUNDO};">`
    + `<div class="k-verde" style="font-size:20px;font-weight:bold;color:${VERDE};">${escapeHtml(value)}</div>`
    + `<div class="k-muted" style="font-size:12px;color:${MUTED};overflow-wrap:break-word;">${escapeHtml(label)}</div></td>`;
}

function metricsTable(cells: string[][]): string {
  const rows = cells.map((row) => `<tr>${row.join("")}</tr>`).join("");
  return `<table role="presentation" width="100%" cellspacing="6" cellpadding="0" style="border-collapse:separate;">${rows}</table>`;
}

function sectionTitle(text: string): string {
  return `<h2 class="k-verde" style="font-size:16px;color:${VERDE};margin:24px 0 8px;">${escapeHtml(text)}</h2>`;
}

function paragraph(text: string): string {
  return `<p class="k-text" style="margin:0 0 12px;font-size:14px;line-height:1.6;color:${TEXTO};overflow-wrap:break-word;">${escapeHtml(text)}</p>`;
}

function ctaHtml(label: string, url: string | null): string {
  if (!url) return "";
  // Célula de tabela com bgcolor: o Outlook Word ignora padding e
  // inline-block no <a>, mas respeita padding/fundo da célula.
  return `<table role="presentation" cellspacing="0" cellpadding="0" style="margin:24px auto;"><tr>`
    + `<td align="center" bgcolor="${DOURADO}" class="k-cta-bg" style="background:${DOURADO};background-color:${DOURADO};border-radius:12px;">`
    + `<a href="${escapeHtml(url)}" class="k-cta-text" style="display:inline-block;color:${CASTANHO};text-decoration:none;`
    + `padding:12px 24px;font-weight:bold;font-size:14px;mso-padding-alt:12px 24px;">${escapeHtml(label)}</a>`
    + `</td></tr></table>`;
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
    ? `${pauta.alunosSemNotas} ${pauta.alunosSemNotas === 1 ? "aluno com notas por lançar" : "alunos com notas por lançar"}`
      + (pauta.alunosTotal !== null && pauta.alunosTotal > 0 ? ` (de ${pauta.alunosTotal})` : "")
    : "alunos com notas por lançar: por apurar";
  return `${turma} — ${pauta.disciplinaNome}: ${alunos}`;
}

type Rendered = { subject: string; html: string; text: string };

function shell(args: {
  title: string;
  subtitle: string;
  bodyHtml: string;
  bodyText: string[];
}): { html: string; text: string } {
  const html = `<!doctype html><html lang="pt" xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office"><head><meta charset="utf-8" />`
    + `<meta name="viewport" content="width=device-width,initial-scale=1" />`
    + `<meta name="color-scheme" content="light dark" />`
    + `<meta name="supported-color-schemes" content="light dark" />`
    + `<meta name="x-apple-disable-message-reformatting" />`
    + `<title>${escapeHtml(args.title)}</title>`
    + `<!--[if mso]><xml><o:OfficeDocumentSettings><o:PixelsPerInch>96</o:PixelsPerInch></o:OfficeDocumentSettings></xml><![endif]-->`
    + STYLE_BLOCK + `</head>`
    + `<body class="k-bg" style="margin:0;background:${FUNDO};color:${TEXTO};font-family:Arial,Helvetica,sans-serif;">`
    // Preheader desenhado: é o que a caixa de entrada mostra a seguir
    // ao assunto, em vez de puxar o corpo do e-mail.
    + `<div style="display:none;max-height:0;overflow:hidden;mso-hide:all;font-size:1px;line-height:1px;color:${FUNDO};">${escapeHtml(args.subtitle)}${"&zwnj;&nbsp;".repeat(30)}</div>`
    + `<table class="k-bg" role="presentation" width="100%" cellspacing="0" cellpadding="0" bgcolor="${FUNDO}" style="background:${FUNDO};"><tr>`
    + `<td align="center" style="padding:24px 12px;">`
    // Ghost table MSO: o Outlook Word ignora max-width e esticava o
    // cartão para a largura do painel; os outros clientes ignoram o
    // comentário condicional e usam a tabela fluida de 600px.
    + `<!--[if mso]><table role="presentation" width="600" cellspacing="0" cellpadding="0"><tr><td><![endif]-->`
    + `<table class="k-card" role="presentation" width="100%" cellspacing="0" cellpadding="0" bgcolor="#ffffff" style="max-width:600px;background:#ffffff;border:1px solid ${BORDA};border-radius:12px;">`
    + `<tr><td class="k-pad" style="padding:28px;">`
    + `<p style="margin:0 0 4px;"><span class="k-verde" style="color:${VERDE};font-size:24px;font-weight:bold;letter-spacing:0.5px;">KLASSE</span></p>`
    + `<h1 class="k-verde k-h1" style="font-size:22px;line-height:1.3;color:${VERDE};margin:0 0 4px;overflow-wrap:break-word;">${escapeHtml(args.title)}</h1>`
    + `<p class="k-muted" style="margin:0 0 16px;font-size:14px;color:${MUTED};overflow-wrap:break-word;">${escapeHtml(args.subtitle)}</p>`
    + args.bodyHtml
    + `<p class="k-muted k-footer" style="border-top:1px solid ${BORDA};padding-top:16px;margin:24px 0 0;color:${MUTED};font-size:12px;line-height:1.6;">`
    + `KLASSE · Plataforma de Gestão Escolar · <a class="k-verde" href="https://www.klasse.ao" style="color:${VERDE};text-decoration:none;">www.klasse.ao</a>`
    + `<br />© 2026 Moxi Soluções. Todos os direitos reservados.</p>`
    + `</td></tr></table>`
    + `<!--[if mso]></td></tr></table><![endif]-->`
    + `</td></tr></table></body></html>`;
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
    `${report.prazoOfertaEspecifica ? "Prazo geral da escola" : "Prazo"}: ${prazoLabel(report.prazoEfectivoEm, payload.todayLuanda, report.prorrogado)}`
      + (report.prazoEfectivoEm ? ` (${dataLegivel(report.prazoEfectivoEm, true)})` : ""),
  ];
  if (report.prorrogado && report.prazoOriginalEm) {
    lines.push(`Prazo original: ${dataLegivel(report.prazoOriginalEm, true)}.`);
  }
  if (report.prazoOfertaEspecifica) {
    lines.push("Há prazos específicos por oferta; vale o prazo de cada pauta no portal.");
  }
  return lines;
}


function scopeOverview(scope: AcademicScopeSummary | null | undefined, pautasConcluidas: number, pautasTotal: number, text: string[], html: string[], docente=false) {
  if(scope){
    // A Direcção só precisa do número distinto da escola; as barras já
    // mostram o estado de cada turma, sem cartões ou totais duplicados.
    const turma=scope.turmas_resumo, alunos=scope.alunos_resumo;
    const line=alunos.total==null || alunos.com_avaliacao_completa==null
      ? "Total de alunos por apurar."
      : `${num(alunos.com_avaliacao_completa)} de ${num(alunos.total)} ${alunos.total===1?"aluno":"alunos"} com avaliação completa.`;
    const exceptions=[
      ...(turma.indisponiveis>0?[`Turmas indisponíveis: ${num(turma.indisponiveis)}.`]:[]),
      ...(turma.sem_alunos>0?[`Turmas sem alunos: ${num(turma.sem_alunos)}.`]:[]),
      ...((alunos.indisponiveis??0)>0?[`Alunos por apurar: ${num(alunos.indisponiveis)}.`]:[]),
    ];
    text.push(line,...exceptions,"");
    html.push(paragraph(line),...exceptions.map(paragraph));
    return;
  }
  // O formato legado não tem contagens distintas: explicitamente por apurar.
  const metrics=[
    ["Turmas concluídas","Por apurar"],
    ["Alunos com avaliação completa","Por apurar"],
    ["Pautas concluídas",`${num(pautasConcluidas)} / ${num(pautasTotal)}`],
  ];
  if(docente){const subtitle="Nas suas turmas e disciplinas";text.push(subtitle);html.push(sectionTitle(subtitle));}
  else html.push(sectionTitle("O progresso em números"));
  html.push(metricsTable(metrics.map(([label,value])=>[metricCell(label,value)])));
  text.push(...metrics.map(([label,value])=>`${label}: ${value}`),"");
  const line="Totais de turmas e alunos distintos indisponíveis neste relatório.";
  text.push(line,"");html.push(paragraph(line));
}

const compactCourse: Record<string,string> = {
  "ciencias economicas e juridicas":"Econ. e Jurídicas",
  "ciencias fisicas e biologicas":"Físicas/Biológicas",
  "ciencias humanas":"Ciências Humanas",
  "tecnico de comunicacao social":"Téc. Com. Social",
  "curso tecnico de comunicacao social":"Téc. Com. Social",
  "tecnico profissional de comunicacao social":"Téc. Com. Social",
  "curso tecnico profissional de comunicacao social":"Téc. Com. Social",
  "comunicacao social":"Comunicação Social",
};
const turnNames:Record<string,string>={M:"Manhã",MANHA:"Manhã",MATUTINO:"Manhã",T:"Tarde",TARDE:"Tarde",VESPERTINO:"Tarde",N:"Noite",NOITE:"Noite",NOTURNO:"Noite",NOCTURNO:"Noite"};
function fold(value:string):string {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g,"").trim().replace(/\s+/g," ").toLowerCase();
}
function emailClassLabel(c: AcademicClassSummary):{short:string;full:string} {
  const letter=c.turma_letra?.trim() || "";
  const course=c.turma_curso_nome?.trim() || "";
  const rawTurn=c.turma_turno?.trim() || "";
  const turnKey=fold(rawTurn).toUpperCase();
  const turn=Object.prototype.hasOwnProperty.call(turnNames,turnKey) ? turnNames[turnKey] : rawTurn;
  // Apenas atributos explícitos e aliases conhecidos; não adivinhar uma classe/letra.
  const identity=c.turma_classe_num && letter ? `${c.turma_classe_num}.ª ${letter}` : c.turma_nome.trim();
  const full=c.turma_classe_num && letter
    ? [`${c.turma_classe_num}.ª Classe`,course,turn,`Turma ${letter}`].filter(Boolean).join(" · ")
    : [...new Set([identity,course,turn].filter(Boolean))].join(" · ");
  const courseKey=fold(course);
  const known=Object.prototype.hasOwnProperty.call(compactCourse,courseKey);
  const shortened=known ? compactCourse[courseKey] : course;
  const typical=[...new Set([identity,shortened,turn].filter(Boolean))].join(" · ");
  // Se o nome for invulgarmente longo, o turno precede o curso; o título
  // HTML e a versão texto mantêm a designação oficial completa.
  const long=(course.length>20 && !known) || typical.length>38;
  const short=long && turn
    ? [...new Set((identity.length>25 ? [turn,identity,shortened] : [identity,turn,shortened]).filter(Boolean))].join(" · ")
    : typical;
  return {short,full};
}

function classProgress(scope: AcademicScopeSummary | null | undefined, max: number, text: string[], html: string[]) {
  if (!scope) return;
  // Mapas anteriores só transportavam pendentes; não inventar linhas concluídas.
  const total=scope.turmas_mapa_total ?? scope.turmas_pendentes_total ?? scope.turmas.length;
  if (total===0) return;
  const visible=scope.turmas.slice(0,max);
  const title=scope.turmas_mapa_total===undefined ? "Turmas por concluir" : "Progresso por turma";
  text.push(title+":"); html.push(sectionTitle(title));
  const rows=visible.map(c=>{
    const name=emailClassLabel(c);
    const status=c.pautas_indisponiveis>0 ? "Indisponível" : c.pautas_pendentes>0 ? "Por concluir" : "Concluída";
    const computed=percentOf(c.alunos_com_avaliacao_completa,c.alunos_total);
    // Não anunciar 100% por arredondamento se falta um aluno.
    const percent=computed===100 && c.alunos_com_avaliacao_completa!==c.alunos_total ? 99 : computed;
    const alunos=percent==null ? "Alunos por apurar" : `${num(c.alunos_com_avaliacao_completa)} / ${num(c.alunos_total)} alunos com avaliação completa`;
    text.push(`- ${name.full}: ${percent==null?"Progresso por apurar":percent+"%"} · ${alunos} · ${status}`);
    const color=status==="Concluída"?VERDE:MUTED;
    const tone=classProgressTone(percent);
    return `<tr><td class="k-row" style="padding:14px 0;border-bottom:1px solid ${BORDA};overflow-wrap:break-word;">`
      + `<div class="k-text k-class-name" title="${escapeHtml(name.full)}" style="display:block;width:100%;max-width:100%;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font-size:13px;line-height:1.25;font-weight:bold;color:${TEXTO};">${escapeHtml(name.short)}</div>`
      + classProgressBarHtml(percent,tone)
      + `<div class="k-muted" style="font-size:13px;color:${MUTED};line-height:1.5;">${escapeHtml(alunos)} · <span class="${status==="Concluída"?"k-verde":"k-muted"}" style="color:${color};font-weight:bold;">${status}</span></div></td></tr>`;
  });
  if(rows.length) html.push(`<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="width:100%;table-layout:fixed;border-collapse:collapse;">${rows.join("")}</table>`);
  const rest=Math.max(0,total-visible.length);
  if(rest>0){const line=`E mais ${rest} ${rest===1?"turma":"turmas"} — veja no portal.`;text.push(line); html.push(paragraph(line));}
  text.push("");
}

function renderDireccao(payload: AcademicEmailPayload, maxClasses: number): Rendered {
  const report = payload.report;
  const pautasPorConcluir = report.pautas.porConcluir + report.pautas.notasPendentes;
  const totalAccionaveis = report.pautas.concluidas + pautasPorConcluir + report.pautas.indisponivel;
  const percent = percentOf(report.pautas.concluidas, totalAccionaveis);
  const restantes = Math.max(
    0,
    (report.professores.parciais ?? 0) + (report.professores.semProgresso ?? 0) + (report.professores.indeterminados ?? 0)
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
    ? `${percent}% das pautas do período estão concluídas (${num(report.pautas.concluidas)} de ${num(totalAccionaveis)}).`
    : pautasPorConcluir === 0
      ? "Sem pautas avaliáveis por concluir."
      : `${pautasPorConcluir} ${pautasPorConcluir === 1 ? "pauta por concluir" : "pautas por concluir"}.`;
  if (!report.resumoAcademico) {text.push(resumo,"");html.push(paragraph(resumo),progressBarHtml(percent));}

  const pautasLine = `Pautas: ${report.pautas.concluidas} concluídas · `
    + `${report.pautas.porConcluir} preenchidas por concluir · `
    + `${report.pautas.notasPendentes} com notas pendentes · `
    + `${report.pautas.indisponivel} indisponíveis · `
    + `${report.pautas.semAlunos} sem alunos (total ${report.pautas.total}).`;
  scopeOverview(report.resumoAcademico, report.pautas.concluidas, totalAccionaveis,text,html);
  if (!report.resumoAcademico) {text.push(pautasLine,"");html.push(paragraph(pautasLine));}
  const alunos = report.alunosUnicosSemNotas;
  const alunosLine = alunos == null ? "Alunos com notas por lançar: por apurar."
    : `${num(alunos)} ${alunos===1?"aluno":"alunos"} com notas por lançar nas pautas avaliáveis.`;
  if (!report.resumoAcademico) {text.push(alunosLine,"");html.push(paragraph(alunosLine));}
  classProgress(report.resumoAcademico,maxClasses,text,html);

  if (report.professores.completos !== null) {
    const profLine = `Professores: ${report.professores.completos} ${report.professores.completos === 1 ? "completo" : "completos"} · `
      + `${report.professores.parciais} ${report.professores.parciais === 1 ? "parcial" : "parciais"} · ${report.professores.semProgresso} sem progresso`
      + ((report.professores.indeterminados ?? 0) > 0 ? ` · ${report.professores.indeterminados} por apurar` : "") + ".";
    text.push(profLine, "");
    html.push(sectionTitle("Professores"), paragraph(profLine));
  }
  if (report.semResponsavel.pendentes !== null && report.semResponsavel.pendentes > 0) {
    const line = report.resumoAcademico ? "Há disciplinas por concluir sem professor responsável."
      : `${report.semResponsavel.pendentes} ${report.semResponsavel.pendentes === 1 ? "pauta pendente sem professor responsável" : "pautas pendentes sem professor responsável"}.`;
    text.push(line, "");
    html.push(paragraph(line));
  }

  if (report.professores.lista.length > 0) {
    text.push("Quem falta (prioritários):");
    const rows = report.professores.lista.map((prof) => {
      const nome = prof.professorNome?.trim() || "Professor sem nome registado";
      const nPautas = prof.pendentes + prof.preenchidasPorConcluir;
      const detalhe = (report.resumoAcademico ? "Por concluir" : `${nPautas} ${nPautas === 1 ? "pauta" : "pautas"} por concluir`)
        + (prof.alunosUnicosSemNotas != null
          ? ` · ${prof.alunosUnicosSemNotas} ${prof.alunosUnicosSemNotas === 1 ? "aluno" : "alunos"} com notas por lançar` : "");
      text.push(`- ${nome}: ${detalhe}`);
      return `<tr><td class="k-text k-row" style="padding:8px;border-bottom:1px solid ${BORDA};font-size:14px;color:${TEXTO};overflow-wrap:break-word;">${escapeHtml(nome)}</td>`
        + `<td class="k-muted k-row" style="padding:8px;border-bottom:1px solid ${BORDA};font-size:14px;color:${MUTED};overflow-wrap:break-word;">${escapeHtml(detalhe)}</td></tr>`;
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

  if (!report.resumoAcademico && alunos != null) {
    const nota = "Cada aluno é contado uma única vez na escola, mesmo que tenha notas por lançar em várias pautas. Pautas indisponíveis não entram nesta contagem.";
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

function renderProfessor(payload: AcademicEmailPayload, maxPendencias: number): Rendered {
  const report = payload.report;
  const prof = payload.professor as ProfessorReportRow;
  const scopedPautas=prof.resumoAcademico?.pautas_resumo;
  const totalPautas = scopedPautas ? scopedPautas.total-scopedPautas.sem_alunos : prof.pautasAccionaveis;
  const percent = percentOf(prof.concluidas, totalPautas);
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
    ? `Concluiu ${percent}% das suas pautas (${num(prof.concluidas)} de ${num(totalPautas)}).`
    : prof.pendencias.length === 0
      ? "Sem pautas avaliáveis por concluir."
      : `Tem ${prof.pendencias.length} ${prof.pendencias.length === 1 ? "pauta por concluir" : "pautas por concluir"}.`;
  if (!prof.resumoAcademico) {text.push(resumo,"");html.push(paragraph(resumo),progressBarHtml(percent));}

  const pautasLine = `As suas pautas: ${prof.concluidas} concluídas · `
    + `${prof.preenchidasPorConcluir} preenchidas por concluir · `
    + `${prof.pendentes} com notas pendentes (total ${prof.pautasAccionaveis}).`;
  if (!prof.resumoAcademico) {text.push(pautasLine,"");html.push(paragraph(pautasLine));}
  const alunos = prof.alunosUnicosSemNotas;
  const alunosLine = alunos == null
    ? "Alunos com notas por lançar: por apurar."
    : `${num(alunos)} ${alunos === 1 ? "aluno com notas por lançar" : "alunos com notas por lançar"} nas suas pautas avaliáveis.`;
  if (!prof.resumoAcademico) {
    scopeOverview(null,prof.concluidas,totalPautas,text,html,true);
    text.push(alunosLine,"");html.push(paragraph(alunosLine));
  } else {
    // A turma já mostra o seu progresso: não repetir cartões globais do docente.
    const turma=prof.resumoAcademico.turmas_resumo, estudantes=prof.resumoAcademico.alunos_resumo;
    const exceptions=[
      ...(turma.indisponiveis>0?[`Turmas indisponíveis: ${num(turma.indisponiveis)}.`]:[]),
      ...(turma.sem_alunos>0?[`Turmas sem alunos: ${num(turma.sem_alunos)}.`]:[]),
      ...((estudantes.indisponiveis??0)>0?[`Alunos por apurar: ${num(estudantes.indisponiveis)}.`]:[]),
    ];
    if(exceptions.length){text.push(...exceptions,"");html.push(...exceptions.map(paragraph));}
  }
  classProgress(prof.resumoAcademico,maxPendencias,text,html);

  if (!prof.resumoAcademico && prof.pendencias.length > 0) {
    text.push("Por concluir:");
    // Tecto anti-corte do Gmail (~102 KB): acima de 50 linhas o resto
    // fica no portal, como a Direcção já faz com os prioritários.
    const visiveis = prof.pendencias.slice(0, maxPendencias);
    const restantes = prof.pendencias.length - visiveis.length;
    const rows = visiveis.map((pauta) => {
      const line = pautaLine(pauta);
      const accao = pauta.estado === "por_concluir" ? "Concluir pauta" : "Lançar notas";
      text.push(`- ${line}${pauta.lancarUrl ? `\n  ${accao}: ${pauta.lancarUrl}` : ` (${accao})`}`);
      const link = pauta.lancarUrl
        ? `<a class="k-verde" href="${escapeHtml(pauta.lancarUrl)}" style="color:${VERDE};font-weight:bold;text-decoration:none;">${accao}</a>`
        : escapeHtml(accao);
      return `<tr><td class="k-text k-row" style="padding:8px;border-bottom:1px solid ${BORDA};font-size:14px;color:${TEXTO};overflow-wrap:break-word;">${escapeHtml(line)}</td>`
        + `<td class="k-row k-action" align="right" style="padding:8px;border-bottom:1px solid ${BORDA};font-size:14px;white-space:nowrap;">${link}</td></tr>`;
    });
    html.push(sectionTitle("Por concluir"));
    html.push(
      `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border-collapse:collapse;">${rows.join("")}</table>`,
    );
    if (restantes > 0) {
      const line = `E mais ${restantes} ${restantes === 1 ? "pauta" : "pautas"} por concluir — veja a lista completa no portal.`;
      text.push(line);
      html.push(paragraph(line));
    }
    text.push("");
  }

  if (!prof.resumoAcademico && alunos != null && prof.pendentes > 0) {
    const nota = "Cada aluno é contado uma única vez no total das suas pautas avaliáveis; nas linhas por pauta pode aparecer mais de uma vez.";
    text.push(nota, "");
    html.push(paragraph(nota));
  }
  const ctaUrl = (prof.resumoAcademico ? report.dashboardUrl : null)
    ?? prof.pendencias.find((p) => p.lancarUrl)?.lancarUrl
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
  const isDireccao = payload.audience === "direccao";
  const scope = isDireccao ? payload.report.resumoAcademico : payload.professor?.resumoAcademico;
  const size = scope ? scope.turmas.length : isDireccao ? 0 : payload.professor?.pendencias.length ?? 0;
  const render = (limit:number) => isDireccao ? renderDireccao(payload,limit) : renderProfessor(payload,limit);
  let high = Math.min(MAX_PENDENCIAS_RENDER,size);
  let result=render(high);
  if(htmlBytes(result.html)<=MAX_ACADEMIC_HTML_BYTES) return result;
  let low=0;
  result=render(0);
  if(htmlBytes(result.html)>MAX_ACADEMIC_HTML_BYTES) throw new Error("ACADEMIC_EMAIL_HTML_BUDGET_EXCEEDED");
  while(low<high){
    const mid=Math.ceil((low+high)/2);
    const candidate=render(mid);
    if(htmlBytes(candidate.html)<=MAX_ACADEMIC_HTML_BYTES){low=mid; result=candidate;}
    else high=mid-1;
  }
  return result;
}








