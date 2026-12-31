import assert from "node:assert/strict";
import test from "node:test";
import {
  buildAcademicReport,
  parseAcademicEmailPayload,
  percentOf,
  prazoLabel,
  reportForDireccao,
  reportForProfessor,
  type AcademicPautaRow,
} from "../../src/lib/notificacoes/academic-email-report";
import { renderAcademicEmail } from "../../src/lib/notificacoes/academic-email-render";
import { planGradeDeadlineSchool } from "../../src/lib/notificacoes/grade-deadline-job";
import { planProfessorDigest } from "../../src/lib/notificacoes/professor-digest";
import { executeAndClaimGradeDeadlineAction } from "../../src/lib/notificacoes/grade-deadline-action";

const pauta = (over: Partial<AcademicPautaRow> = {}): AcademicPautaRow => ({
  professorId: "prof1",
  professorNome: "Edite Máquina",
  turmaNome: "CCH-12-M-C",
  turmaClasseNum: 12,
  turmaCursoNome: "Ciências Humanas",
  turmaTurno: "M",
  turmaLetra: "C",
  disciplinaNome: "História",
  estado: "notas_pendentes",
  componentesPrevistos: 64,
  componentesPreenchidos: 43,
  notasEmFalta: 21,
  alunosSemNotas: 8,
  alunosTotal: 32,
  lancarUrl: "https://app.klasse.ao/professor/notas",
  ...over,
});

const input = (pautas: AcademicPautaRow[] | null) => ({
  escolaId: "e1",
  escolaNome: "Colégio Exemplo",
  anoLetivoId: "ano1",
  ano: 2026,
  periodoId: "p1",
  trimestre: 2,
  dataSnapshot: "2026-12-20T06:00:00.000Z",
  prazoEfectivoEm: "2026-12-23T23:00:00.000Z",
  pautas,
  resumo: {
    total: pautas?.length ?? 3000,
    concluidas: pautas?.filter((p) => p.estado === "concluida").length ?? 2000,
    porConcluir: pautas?.filter((p) => p.estado === "por_concluir").length ?? 100,
    notasPendentes: pautas?.filter((p) => p.estado === "notas_pendentes").length ?? 800,
    semAlunos: pautas?.filter((p) => p.estado === "sem_alunos").length ?? 50,
    indisponivel: pautas?.filter((p) => p.estado === "indisponivel").length ?? 50,
  },
  dashboardUrl: "https://app.klasse.ao/direccao/notas",
});

test("snapshot: componentes, estados, professores e sem responsável", () => {
  const report = buildAcademicReport(input([
    pauta(),
    pauta({ estado: "por_concluir", componentesPreenchidos: 64, notasEmFalta: 0, alunosSemNotas: 0 }),
    pauta({ professorId: "prof2", professorNome: "Completo", estado: "concluida", componentesPreenchidos: 64, notasEmFalta: null, alunosSemNotas: 0 }),
    pauta({ professorId: "prof3", professorNome: "Sem Progresso", componentesPreenchidos: 0, notasEmFalta: 64 }),
    pauta({ professorId: null, professorNome: null }),
    pauta({ professorId: null, professorNome: null, estado: "indisponivel", componentesPrevistos: null, componentesPreenchidos: null, notasEmFalta: null, alunosSemNotas: null }),
  ]));
  assert.equal(report.componentes.previstos, 64 * 5);
  assert.equal(report.componentes.emFalta, 21 + 0 + 64 + 21);
  assert.equal(report.professores.completos, 1);
  assert.equal(report.professores.parciais, 1);
  assert.equal(report.professores.semProgresso, 1);
  assert.equal(report.semResponsavel.pendentes, 1);
  // Alunos sem notas é soma por pauta, declarada — não únicos.
  assert.equal(report.alunosSemNotasPautas, 8 + 0 + 8 + 8);
});

test("desconhecido não é zero; sem denominador não há percentagem", () => {
  assert.equal(percentOf(0, 0), null);
  assert.equal(percentOf(5, null), null);
  assert.equal(percentOf(null, 10), null);
  assert.equal(percentOf(99, 100), 99);
  const report = buildAcademicReport(input([
    pauta({ componentesPrevistos: null, componentesPreenchidos: null, notasEmFalta: null, alunosSemNotas: null }),
  ]));
  assert.equal(report.componentes.previstos, null);
  assert.equal(report.componentes.emFalta, null);
  assert.equal(report.alunosSemNotasPautas, null);
  // Zero válido continua zero.
  const zero = buildAcademicReport(input([
    pauta({ estado: "por_concluir", componentesPreenchidos: 64, notasEmFalta: 0, alunosSemNotas: 0 }),
  ]));
  assert.equal(zero.componentes.emFalta, 0);
  assert.equal(zero.alunosSemNotasPautas, 0);
});

test("detalhe indisponível (>2000 sem pautas): resumo conta, resto desconhecido", () => {
  const report = buildAcademicReport(input(null));
  assert.equal(report.detalheDisponivel, false);
  assert.equal(report.pautas.total, 3000);
  assert.equal(report.componentes.previstos, null);
  assert.equal(report.professores.completos, null);
  assert.equal(report.semResponsavel.pautas, null);
});

test("prazo: assunto e corpo derivam do prazo efectivo, sem «3 dias» fixo", () => {
  assert.match(prazoLabel("2026-12-27", "2026-12-20"), /faltam 7 dias/);
  assert.match(prazoLabel("2026-12-21", "2026-12-20"), /falta 1 dia/);
  assert.match(prazoLabel("2026-12-20", "2026-12-20"), /termina hoje/);
  assert.match(prazoLabel("2026-12-19", "2026-12-20"), /expirado há 1 dia/);
  assert.match(prazoLabel(null, "2026-12-20"), /sem prazo/);
  assert.match(prazoLabel("2026-12-27", "2026-12-20", true), /prorrogado/);
  // Meia-noite Luanda: 23:00Z = 00:00 do dia seguinte em Luanda.
  assert.match(prazoLabel("2026-12-23T23:00:00.000Z", "2026-12-23"), /termina hoje/);
});

const profBase = {
  gateEnabled: true,
  preference: { enabled: true, cadence: "alerta_prazo" as const },
  escolaId: "e1",
  professorId: "prof1",
  email: "prof1@escola.ao",
  trimestre: 2,
  periodoId: "p1",
  todayLuanda: "2026-12-20",
};
const pend = (over: Record<string, unknown> = {}) => ({
  professorId: "prof1", escolaId: "e1", trimestre: 2,
  turmaNome: "10.ª A", disciplinaNome: "Matemática", notasEmFalta: 5,
  prazoEfectivoEm: "2026-12-27", lancarUrl: "https://app.klasse.ao/notas",
  ...over,
});

test("professor: marco 7d já não diz «em 3 dias»; preenchida pede Concluir pauta", () => {
  const plan = planProfessorDigest({ ...profBase, pendencias: [pend()] as any });
  assert.match(plan.subject ?? "", /faltam 7 dias/);
  assert.doesNotMatch(plan.subject ?? "", /3 dias/);
  const filled = planProfessorDigest({
    ...profBase,
    pendencias: [pend({ notasEmFalta: 0, estado: "por_concluir" })] as any,
  });
  assert.equal(filled.send, true);
  assert.match(filled.text ?? "", /preenchida, por concluir/);
  assert.match(filled.text ?? "", /Concluir pauta:/);
});

test("idempotência: chave nova com período, antiga suprime reenvio", () => {
  const plan = planProfessorDigest({ ...profBase, pendencias: [pend()] as any });
  assert.match(plan.idempotencyKey ?? "", /:p1:7d:prazo:2026-12-27T00:00:00\.000Z$/);
  assert.match(plan.legacyIdempotencyKey ?? "", /:2:7d$/);
  const snapshot = {
    periodo_id: "p1", trimestre: 2, ano: 2026, prazo_efectivo_em: "2026-12-23",
    total: 10, concluidas: 2, por_concluir: 1, notas_pendentes: 7,
    sem_alunos: 0, indisponivel: 0,
    professores_terminaram: 0, professores_faltam: 1, sem_professor: 0,
  } as any;
  const base = {
    escolaId: "e1", gateEnabled: true, snapshot,
    directores: [{ userId: "dg", email: "dg@escola.ao", preference: profBase.preference }],
    professores: [{ professorId: "prof1", email: "p1@escola.ao", preference: profBase.preference }],
    pendencias: [{
      professorId: "prof1", escolaId: "e1", trimestre: 2, turmaNome: "10.ª A",
      disciplinaNome: "Matemática", notasEmFalta: 5,
      prazoEfectivoEm: "2026-12-23", lancarUrl: null,
    }],
    todayLuanda: "2026-12-20", weekdayLuanda: 0,
  };
  const first = planGradeDeadlineSchool({ ...base, alreadySent: new Set() } as any);
  assert.ok(first.length >= 3);
  // Chaves antigas registadas: nada reenvia na transição.
  const legacy = new Set(first.map((a) => a.legacyIdempotencyKey));
  assert.equal(planGradeDeadlineSchool({ ...base, alreadySent: legacy } as any).length, 0);
  const current = new Set(first.map((a) => a.idempotencyKey));
  assert.equal(planGradeDeadlineSchool({ ...base, alreadySent: current } as any).length, 0);
});

test("payload: validação runtime, isolamento e links autorizados", () => {
  const report = buildAcademicReport(input([pauta(), pauta({ professorId: "prof2" })]));
  const prof = report.professores.lista.find((p) => p.professorId === "prof1")!;
  const payload = {
    kind: "academic_email_report", version: 1, audience: "professor",
    to: "prof1@escola.ao", subject: "KLASSE — teste", todayLuanda: "2026-12-20",
    report: reportForProfessor(report), professor: prof,
  };
  assert.ok(parseAcademicEmailPayload(payload));
  // Lista de colegas no payload do professor invalida.
  assert.equal(parseAcademicEmailPayload({ ...payload, report }), null);
  // Pendência de outro professor invalida.
  assert.equal(parseAcademicEmailPayload({
    ...payload,
    professor: { ...prof, pendencias: [pauta({ professorId: "outro" })] },
  }), null);
  // Link fora das origens autorizadas invalida.
  assert.equal(parseAcademicEmailPayload({
    ...payload,
    professor: { ...prof, pendencias: [pauta({ lancarUrl: "https://evil.example/x" })] },
  }), null);
  assert.equal(parseAcademicEmailPayload({
    ...payload,
    professor: { ...prof, pendencias: [pauta({ lancarUrl: "javascript:alert(1)" })] },
  }), null);
  // Campo de aluno não entra.
  assert.equal(parseAcademicEmailPayload({
    ...payload,
    professor: { ...prof, pendencias: [{ ...pauta(), alunoNome: "X" }] },
  }), null);
  // Legado genérico não é payload académico.
  assert.equal(parseAcademicEmailPayload({ to: "a@b.ao", subject: "s", text: "t" }), null);
  // Versão desconhecida não envia.
  assert.equal(parseAcademicEmailPayload({ ...payload, version: 2 }), null);
});

test("renderer: DS, escape, sem JS/SVG, único logo institucional e texto equivalente", () => {
  const report = buildAcademicReport(input([
    pauta({ professorNome: "<script>alert(1)</script>", disciplinaNome: "História & Geografia" }),
  ]));
  const { report: direccao } = reportForDireccao(report);
  const rendered = renderAcademicEmail({
    kind: "academic_email_report", version: 1, audience: "direccao",
    to: "dg@escola.ao", subject: "KLASSE — teste", todayLuanda: "2026-12-20",
    report: direccao,
  });
  assert.match(rendered.html, /max-width:600px/);
  assert.match(rendered.html, /#1F6B3B/);
  assert.match(rendered.html, /#E3B23C/);
  assert.doesNotMatch(rendered.html, /<script|<svg|tailwind/i);
  assert.equal((rendered.html.match(/<img\b/g) ?? []).length, 1);
  assert.match(rendered.html, /data-klasse-signature="institutional-v1"/);
  assert.match(rendered.html, /https:\/\/app\.klasse\.ao\/logo-klasse-ui\.png/);
  assert.match(rendered.text, /contato@klasse\.ao/);
  assert.doesNotMatch(rendered.html, /<script>alert/);
  assert.match(rendered.html, /&lt;script&gt;/);
  assert.match(rendered.text, /Pautas:/);
  assert.match(rendered.text, /Quem falta/);
  assert.doesNotMatch(rendered.text, /CCH-12-M-C/);
});

test("direcção: até 5 prioritários, restantes ficam no portal", () => {
  const pautas = Array.from({ length: 8 }, (_, i) =>
    pauta({ professorId: `prof${i}`, professorNome: `Professor ${i}`, notasEmFalta: 100 - i }));
  const report = buildAcademicReport(input(pautas));
  const { report: direccao, restantes } = reportForDireccao(report);
  assert.equal(direccao.professores.lista.length, 5);
  assert.equal(restantes, 3);
  const rendered = renderAcademicEmail({
    kind: "academic_email_report", version: 1, audience: "direccao",
    to: "dg@escola.ao", subject: "s", todayLuanda: "2026-12-20", report: direccao,
  });
  assert.match(rendered.text, /E mais 3 professores/);
});

test("professor: percentagem é de pautas concluídas, não componentes", () => {
  const report = buildAcademicReport(input([
    pauta({ componentesPrevistos: 100, componentesPreenchidos: 99, notasEmFalta: 1, alunosSemNotas: 1 }),
  ]));
  const prof = report.professores.lista[0];
  const rendered = renderAcademicEmail({
    kind: "academic_email_report", version: 1, audience: "professor",
    to: "p@escola.ao", subject: "s", todayLuanda: "2026-12-20",
    report: reportForProfessor(report), professor: prof,
  });
  assert.match(rendered.text, /Concluiu 0% das suas pautas/);
  assert.doesNotMatch(rendered.text, /99%|99 de 100|notas em falta/);
  assert.match(rendered.text, /12\.ª Classe · Ciências Humanas · Manhã · Turma C/);
});

test("candidato SQL v4: guard exacto, sem alunos, service_role, sem tecto", async () => {
  const { readFileSync } = await import("node:fs");
  const sql = readFileSync(new URL(
    "../../../../supabase/ops/candidates/grade_deadline_academic_report_v4.sql",
    import.meta.url), "utf8");
  assert.match(sql, /5a5d859d403fc1ed44bd0436182e8768/);
  assert.match(sql, /6e16b2cefcc84d30c1400faec3dc6c6c/);
  assert.match(sql, /GRADE_DEADLINE_ACADEMIC_REPORT_V4_BASELINE_CHANGED/);
  assert.match(sql, /'pautas',v_pautas/);
  assert.match(sql, /componentes_previstos/);
  assert.match(sql, /current_setting\('role',true\) IS DISTINCT FROM 'service_role'/);
  assert.match(sql, /GRANT EXECUTE ON FUNCTION public\.grade_deadline_job_snapshot_v1\(uuid\) TO service_role/);
  assert.doesNotMatch(sql, /aluno_nome|nome_aluno/);
  assert.doesNotMatch(sql, /v_total>2000|v_total <= 2000/);
  assert.match(sql, /school_grade_progress_impl_v2\(p_school,p_year,p_period,p_q,p_state,p_offset,p_teacher,p_all_visible,50\)/);
  assert.match(sql, /school_grade_progress_impl_v2\(p_escola_id,v_year,v_period,'','todos',0,NULL,true,NULL\)/);
  assert.doesNotMatch(sql, /v_offset := v_offset \+ 50/);
  assert.match(sql, /SCHOOL_GRADE_PROGRESS_LIMIT_DENIED/);
  assert.match(sql, /grade_deadline_email_recipient_allowed_v1/);
  assert.match(sql, /alunos_unicos_sem_notas_por_professor/);
  assert.match(sql, /missing_student_rows/);
});

test("outbox: ramo académico valida; legado genérico intacto", async () => {
  const { readFileSync } = await import("node:fs");
  const route = readFileSync(new URL(
    "../../src/app/api/jobs/outbox/route.ts", import.meta.url), "utf8");
  assert.match(route, /parseAcademicEmailPayload\(event\.payload\)/);
  assert.match(route, /ACADEMIC_EMAIL_PAYLOAD_INVALID/);
  assert.match(route, /buildKlasseEmailHtml\(\{title:subject\.replace/);
  const job = readFileSync(new URL(
    "../../src/app/api/jobs/grade-deadlines/route.ts", import.meta.url), "utf8");
  // Executar antes do claim; gate/opt-in relidos antes de enfileirar.
  assert.match(job, /executeAndClaimGradeDeadlineAction\(action/);
  assert.match(job, /gate_desligado/);
});

test("claim: falha DG/DP não reclama; sucesso e notified:0 reclamam", async () => {
  const action = {
    kind: "notificacao_directores" as const,
    idempotencyKey: "k1", legacyIdempotencyKey: "legacy",
    notificacaoKey: "NOTAS_PRAZO_PROXIMO" as const,
    agrupamentoSufixo: "s1", trimestre: 1, diasParaPrazo: 3,
    pautasPendentes: 2, professoresFaltam: 1,
  };
  for (const [result, shouldClaim] of [
    [{ ok: false as const, reason: "insert_error" }, false],
    [{ ok: true as const, notified: 2 }, true],
    [{ ok: true as const, notified: 0 }, true],
  ]) {
    let claims = 0;
    const run = executeAndClaimGradeDeadlineAction(action, {
      enqueueEmail: async () => { throw new Error("não deve enfileirar"); },
      dispatchDirector: async () => result,
      claim: async () => { claims += 1; },
    });
    if (shouldClaim) await run;
    else await assert.rejects(run, /director_dispatch_failed:insert_error/);
    assert.equal(claims, shouldClaim ? 1 : 0);
  }
});

test("renderer clientes: ghost MSO, bgcolor, CTA em célula, preheader", () => {
  const report = buildAcademicReport(input([pauta()]));
  const rendered = renderAcademicEmail({
    kind: "academic_email_report", version: 1, audience: "professor",
    to: "p@escola.ao", subject: "s", todayLuanda: "2026-12-20",
    report: reportForProfessor(report), professor: report.professores.lista[0],
  });
  // Outlook Windows (Word) ignora max-width: ghost table fixa 600px.
  assert.match(rendered.html, /<!--\[if mso\]><table role="presentation" width="600"/);
  assert.match(rendered.html, /<!--\[if mso\]><\/td><\/tr><\/table><!\[endif\]-->/);
  assert.match(rendered.html, /bgcolor="#ffffff"/);
  assert.match(rendered.html, /bgcolor="#E3B23C"/);
  assert.match(rendered.html, /mso-padding-alt:12px 24px/);
  assert.match(rendered.html, /<title>As suas notas do 2\.º trimestre<\/title>/);
  assert.match(rendered.html, /mso-hide:all/);
  assert.match(rendered.html, /x-apple-disable-message-reformatting/);
});

test("renderer dark/mobile: color-scheme, media queries, métricas 3×1", () => {
  const report = buildAcademicReport(input([pauta()]));
  const { report: direccao } = reportForDireccao(report);
  const rendered = renderAcademicEmail({
    kind: "academic_email_report", version: 1, audience: "direccao",
    to: "dg@escola.ao", subject: "s", todayLuanda: "2026-12-20", report: direccao,
  });
  assert.match(rendered.html, /name="color-scheme" content="light dark"/);
  assert.match(rendered.html, /name="supported-color-schemes" content="light dark"/);
  assert.match(rendered.html, /@media \(prefers-color-scheme:dark\)/);
  assert.match(rendered.html, /\[data-ogsc\] \.k-text/);
  assert.match(rendered.html, /@media only screen and \(max-width:480px\)/);
  // Três métricas em três linhas de largura integral (também no telemóvel).
  const metricRows = rendered.html.match(/<tr>(?:<td class="k-metric"[^>]*>.*?<\/td>)+<\/tr>/g) ?? [];
  assert.equal(metricRows.length, 3);
  for (const row of metricRows) {
    assert.equal((row.match(/class="k-metric"/g) ?? []).length, 1);
  }
  assert.match(rendered.html, /overflow-wrap:break-word/);
});

test("renderer clipping: 500 pendências ficam abaixo do corte do Gmail", () => {
  const pautas = Array.from({ length: 500 }, () => pauta());
  const report = buildAcademicReport(input(pautas));
  const rendered = renderAcademicEmail({
    kind: "academic_email_report", version: 1, audience: "professor",
    to: "p@escola.ao", subject: "s", todayLuanda: "2026-12-20",
    report: reportForProfessor(report), professor: report.professores.lista[0],
  });
  // Gmail corta aos ~102 KB; sem tecto seriam ~221 KB e o CTA sumia.
  assert.ok(Buffer.byteLength(rendered.html) < 90_000,
    `html ${Buffer.byteLength(rendered.html)} bytes`);
  assert.equal((rendered.html.match(/<td class="k-row k-action"/g) ?? []).length, 50);
  assert.equal((rendered.text.match(/^- /gm) ?? []).length, 50);
  assert.match(rendered.html, /E mais 450 pautas por concluir/);
  assert.match(rendered.text, /E mais 450 pautas por concluir/);
  // CTA e rodapé sobrevivem (ficam depois das linhas).
  assert.match(rendered.html, /www\.klasse\.ao/);
});

test("renderer barra: extremos 0%/100% sem célula de largura zero", () => {
  for (const [preenchidos, cor] of [[0, "#e2e8f0"], [64, "#1F6B3B"]] as const) {
    const report = buildAcademicReport(input([
      pauta({ estado: preenchidos===64?"concluida":"notas_pendentes", componentesPreenchidos: preenchidos, notasEmFalta: 64 - preenchidos }),
    ]));
    const rendered = renderAcademicEmail({
      kind: "academic_email_report", version: 1, audience: "professor",
      to: "p@escola.ao", subject: "s", todayLuanda: "2026-12-20",
      report: reportForProfessor(report), professor: report.professores.lista[0],
    });
    assert.doesNotMatch(rendered.html, /width="0%"/);
    assert.match(rendered.html, new RegExp(`width="100%" bgcolor="${cor}"`));
  }
});


test("payload cortante UTF-8: URLs e nomes longos mantêm CTA, rodapé e contagem", () => {
  const pautas = Array.from({length: 50}, () => pauta({
    turmaNome: "&".repeat(300), turmaCursoNome: "&".repeat(300),
    disciplinaNome: "&".repeat(300),
    lancarUrl: "https://app.klasse.ao/notas?a=" + "&".repeat(2010),
  }));
  const report = buildAcademicReport(input(pautas));
  const payload = parseAcademicEmailPayload({
    kind: "academic_email_report", version: 1, audience: "professor",
    to: "p@escola.ao", subject: "s", todayLuanda: "2026-12-20",
    report: reportForProfessor(report), professor: report.professores.lista[0],
  });
  assert.ok(payload);
  const rendered = renderAcademicEmail(payload);
  const visible = (rendered.html.match(/<td class="k-row k-action"/g) ?? []).length;
  assert.ok(visible > 0 && visible < 50);
  assert.ok(Buffer.byteLength(rendered.html) <= 80_000);
  assert.equal((rendered.text.match(/^- /gm) ?? []).length, visible);
  assert.match(rendered.text, new RegExp(`E mais ${50 - visible} pautas`));
  assert.match(rendered.html, /www\.klasse\.ao/);
  assert.match(rendered.html, /Lançar notas/);
});

test("data local de Luanda: snapshot depois das 23Z e prazo exclusivo de meia-noite", () => {
  const r = buildAcademicReport({...input([pauta()]),
    dataSnapshot: "2026-12-23T23:40:00.000Z",
    prazoEfectivoEm: "2026-12-28T23:00:00.000Z"});
  const {report} = reportForDireccao(r);
  const rendered = renderAcademicEmail({
    kind: "academic_email_report", version: 1, audience: "direccao",
    to: "dg@escola.ao", subject: "s", todayLuanda: "2026-12-28", report,
  });
  assert.match(rendered.text, /24\/12\/2026/);
  assert.match(rendered.text, /prazo termina hoje \(28\/12\/2026\)/);
  assert.match(prazoLabel("2026-12-28T23:30:00.000Z","2026-12-28"), /falta 1 dia/);
  assert.match(prazoLabel("2026-12-28T23:00:00.000Z","2026-12-29"), /expirado há 1 dia/);
});

test("detalhe incompleto não gera totais e percentagens de escola", () => {
  const source = input([pauta()]);
  assert.throws(() => buildAcademicReport({...source,resumo:{...source.resumo,total:2}}), /DETAIL_MISMATCH/);
  assert.throws(() => buildAcademicReport({...source,resumo:{...source.resumo,notasPendentes:0,porConcluir:1}}), /DETAIL_MISMATCH/);
  assert.equal(percentOf(11,10),null);
});

test("payload: destinatário singular, assunto sem injecção e lista da direcção limitada", () => {
  const r = buildAcademicReport(input(Array.from({length:6},(_,i) => pauta({professorId:`p${i}` }))));
  const {report} = reportForDireccao(r);
  const payload = {kind:"academic_email_report",version:1,audience:"direccao",
    to:"director@escola.ao",subject:"s",todayLuanda:"2026-12-20",report};
  assert.ok(parseAcademicEmailPayload(payload));
  assert.equal(parseAcademicEmailPayload({...payload,to:"director@escola.ao,other@escola.ao"}),null);
  assert.equal(parseAcademicEmailPayload({...payload,subject:"s\r\nBcc:x"}),null);
  assert.equal(parseAcademicEmailPayload({...payload,report:r}),null);
  assert.equal(parseAcademicEmailPayload({...payload,report:{...report,professores:{...report.professores,
    lista:[{...report.professores.lista[0],pendencias:[pauta()]}]}}}),null);
});

test("dedupe consulta apenas chaves exactas, incluindo antigas, sem limite silencioso e falha fechada", async () => {
  const {excludeClaimedGradeDeadlineActions,filterCurrentlyOptedIn} = await import("../../src/lib/notificacoes/grade-deadline-action");
  const actions = Array.from({length:125},(_,i) => ({
    kind:"email" as const,idempotencyKey:`new${i}`,legacyIdempotencyKey:`old${i}`,
    to:"same@escola.ao",recipientUserId:`user${i}`,subject:"s",text:"t",
  }));
  const calls: string[][] = [];
  const filtered = await excludeClaimedGradeDeadlineActions(actions,async keys=>{
    calls.push(keys);
    return keys.filter(k=> k==="old124" || k==="new0");
  });
  assert.equal(calls.flat().length,250);
  assert.ok(calls.every(c=>c.length<=40));
  assert.equal(filtered.length,123);
  assert.ok(!filtered.some(a=>a.idempotencyKey==="new124"||a.idempotencyKey==="new0"));
  await assert.rejects(excludeClaimedGradeDeadlineActions(actions,async()=>{throw new Error("DB");}),/DB/);
  assert.deepEqual(filterCurrentlyOptedIn(actions,new Set(["user90"])).map(a=>a.idempotencyKey),["new90"]);
});

test("plano v4: identidades de entrega não dependem do e-mail compartilhado e CTA do docente é próprio", () => {
  const rows=[pauta(),pauta({professorId:"prof2",professorNome:"Outro"})];
  const snapshot={periodo_id:"p1",trimestre:2,ano:2026,prazo_efectivo_em:"2026-12-23",
    total:2,concluidas:0,por_concluir:0,notas_pendentes:2,sem_alunos:0,indisponivel:0,
    professores_terminaram:0,professores_faltam:2,sem_professor:0};
  const actions=planGradeDeadlineSchool({
    escolaId:"e1",gateEnabled:true,snapshot,
    directores:[{userId:"dg",email:"same@escola.ao",preference:profBase.preference}],
    professores:[
      {professorId:"prof1",userId:"u1",email:"same@escola.ao",preference:profBase.preference},
      {professorId:"prof2",userId:"u2",email:"p2@escola.ao",preference:profBase.preference},
    ],
    pautas:rows,pendencias:rows.map(p=>({
      professorId:p.professorId!,escolaId:"e1",trimestre:2,turmaNome:p.turmaNome,
      disciplinaNome:p.disciplinaNome,notasEmFalta:p.notasEmFalta!,prazoEfectivoEm:"2026-12-23",
    })),
    dashboardUrl:"https://app.klasse.ao/escola/e1/direccao?area=notas",
    professorDashboardUrl:"https://app.klasse.ao/escola/e1/professor/notas",
    todayLuanda:"2026-12-20",weekdayLuanda:0,alreadySent:new Set(),
  });
  const emails=actions.flatMap(a=>a.kind==="email"?[a]:[]);
  assert.equal(emails.length,3);
  assert.ok(emails.every(a=>a.recipientUserId===a.payload?.recipientUserId));
  const professor=emails.find(a=>a.recipientUserId==="u1")!;
  assert.equal(professor.payload?.professor?.professorId,"prof1");
  assert.equal(professor.payload?.professor?.notasEmFalta,null);
  assert.equal(professor.payload?.professor?.pendencias[0].notasEmFalta,null);
  assert.equal(professor.payload?.report.pautas.total,1);
  assert.equal(professor.payload?.report.professores.lista.length,0);
  assert.equal(professor.payload?.report.dashboardUrl,"https://app.klasse.ao/escola/e1/professor/notas");
  assert.equal(emails.find(a=>a.recipientUserId==="dg")?.payload?.report.dashboardUrl,
    "https://app.klasse.ao/escola/e1/direccao?area=notas");
});

test("job e outbox ligam o novo relatório ao destinatário, escola, consentimento e terminal sem entrega", async () => {
  const {readFileSync}=await import("node:fs");
  const job=readFileSync(new URL("../../src/app/api/jobs/grade-deadlines/route.ts",import.meta.url),"utf8");
  const outbox=readFileSync(new URL("../../src/app/api/jobs/outbox/route.ts",import.meta.url),"utf8");
  assert.match(job,/if \(claimsError\) throw/);
  assert.match(job,/if \(!eventId\) throw/);
  assert.match(job,/filterCurrentlyOptedIn\(actions, optInNow\)/);
  assert.doesNotMatch(job,/userByEmail/);
  assert.match(outbox,/payload\.report\.escolaId !== event\.escola_id/);
  assert.match(outbox,/grade_deadline_email_recipient_allowed_v1/);
  assert.match(outbox,/if \(!recipient\.data\) return "suppressed"/);
  assert.match(outbox,/status: "dead", processed_at: null, last_error: "ACADEMIC_EMAIL_SUPPRESSED"/);
});

test("progresso desconhecido nunca é classificado como zero", () => {
  const unknown=pauta({componentesPrevistos:null,componentesPreenchidos:null,notasEmFalta:null,alunosSemNotas:null});
  const r=buildAcademicReport(input([unknown]));
  assert.equal(r.professores.lista[0].estado,"indeterminado");
  assert.equal(r.professores.semProgresso,0);
  assert.equal(r.professores.indeterminados,1);
  assert.equal(buildAcademicReport(input([unknown,pauta()])).professores.lista[0].estado,"parcial");
});

test("rollback captura MD5 exacto do corpo instalado (btrim PostgreSQL preserva newlines)", async()=>{
  const {readFileSync}=await import("node:fs");
  const {createHash}=await import("node:crypto");
  const sql=readFileSync(new URL("../../../../supabase/ops/candidates/grade_deadline_academic_report_v4.sql",import.meta.url),"utf8");
  const rollback=readFileSync(new URL("../../../../docs/qa/academic-email-reports/rollback-v4.sql",import.meta.url),"utf8");
  const defs=[...sql.matchAll(/CREATE (?:OR REPLACE )?FUNCTION ([^(]+)\([\s\S]*?\nAS \$function\$([\s\S]*?)\$function\$/g)];
  assert.equal(defs.length,4);
  for(const [,name,body] of defs){
    const hash=createHash("md5").update(body.replace(/^ +| +$/g,"")).digest("hex");
    assert.ok(rollback.includes(hash),name+" rollback hash "+hash);
  }
});

test("Direcção e professor: alunos distintos e pautas, nunca componentes em falta nem soma duplicada", () => {
  const rows = [
    pauta({alunosSemNotas:8,notasEmFalta:21}),
    pauta({disciplinaNome:"Filosofia",alunosSemNotas:8,notasEmFalta:22}),
    pauta({estado:"concluida",componentesPreenchidos:64,notasEmFalta:0,alunosSemNotas:0}),
  ];
  const report=buildAcademicReport({...input(rows),alunosUnicosSemNotas:9,alunosUnicosSemNotasPorProfessor:{prof1:9}});
  assert.equal(report.alunosSemNotasPautas,16); // soma por pauta não pode ser o indicador público
  assert.equal(report.alunosUnicosSemNotas,9);
  const prof=report.professores.lista[0];
  const d=renderAcademicEmail({kind:"academic_email_report",version:1,audience:"direccao",to:"dg@escola.ao",
    subject:"teste",todayLuanda:"2026-12-20",report:reportForDireccao(report).report});
  const p=renderAcademicEmail({kind:"academic_email_report",version:1,audience:"professor",to:"p@escola.ao",
    subject:"teste",todayLuanda:"2026-12-20",report:reportForProfessor(report),professor:prof});
  for(const r of [d,p]){
    assert.match(r.text,/33% das (suas )?pautas(?: do período)?/);
    assert.match(r.text,/9 alunos com notas por lançar/);
    assert.doesNotMatch(r.text,/16 alunos|43 notas|notas previstas|notas em falta/);
    assert.doesNotMatch(r.html,/16 alunos|43 notas|notas previstas|notas em falta/);
  }
  assert.match(p.text,/História: 8 alunos com notas por lançar \(de 32\)/);
  assert.match(p.text,/Filosofia: 8 alunos com notas por lançar \(de 32\)/);
});

test("contagem distinta ausente nunca substitui soma por pauta", () => {
  const report=buildAcademicReport(input([pauta(),pauta()]));
  const d=renderAcademicEmail({kind:"academic_email_report",version:1,audience:"direccao",to:"dg@escola.ao",
    subject:"teste",todayLuanda:"2026-12-20",report:reportForDireccao(report).report});
  assert.match(d.text,/Alunos com notas por lançar: por apurar/);
  assert.doesNotMatch(d.text,/16 alunos/);
});
