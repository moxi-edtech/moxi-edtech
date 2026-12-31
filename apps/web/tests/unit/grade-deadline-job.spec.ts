import assert from "node:assert/strict";
import test from "node:test";
import {
  gradeDeadlineMarco,
  planGradeDeadlineSchool,
} from "../../src/lib/notificacoes/grade-deadline-job";

const snapshot = {
  periodo_id: "p1", trimestre: 2, ano: 2026, prazo_efectivo_em: "2026-12-23",
  total: 275, concluidas: 34, por_concluir: 20, notas_pendentes: 200,
  sem_alunos: 21, indisponivel: 0,
  professores_terminaram: 5, professores_faltam: 30, sem_professor: 0,
} as any;
const optIn = { enabled: true, cadence: "alerta_prazo" as const };
const base = {
  escolaId: "e1", gateEnabled: true, snapshot,
  directores: [
    { userId: "dg", email: "dg@escola.ao", preference: optIn },
    { userId: "dp", email: "dp@escola.ao", preference: null },
  ],
  professores: [{ professorId: "prof1", email: "p1@escola.ao", preference: optIn }],
  pendencias: [{
    professorId: "prof1", escolaId: "e1", trimestre: 2, turmaNome: "10.ª A",
    disciplinaNome: "Matemática", notasEmFalta: 12,
    prazoEfectivoEm: "2026-12-23", lancarUrl: null,
  }],
  alreadySent: new Set<string>(),
  todayLuanda: "2026-12-20", weekdayLuanda: 0,
};

test("marcos declarados 7/3/1/expirado, fora da janela nada", () => {
  assert.equal(gradeDeadlineMarco(7), "7d");
  assert.equal(gradeDeadlineMarco(4), "7d");
  assert.equal(gradeDeadlineMarco(3), "3d");
  assert.equal(gradeDeadlineMarco(1), "1d");
  assert.equal(gradeDeadlineMarco(0), "1d");
  assert.equal(gradeDeadlineMarco(-2), "expirado");
  assert.equal(gradeDeadlineMarco(8), null);
  assert.equal(gradeDeadlineMarco(null), null);
});

test("gate desligado, sem snapshot, sem prazo ou sem pendências: zero acções", () => {
  assert.equal(planGradeDeadlineSchool({ ...base, gateEnabled: false }).length, 0);
  assert.equal(planGradeDeadlineSchool({ ...base, snapshot: null }).length, 0);
  assert.equal(planGradeDeadlineSchool({
    ...base, snapshot: { ...snapshot, prazo_efectivo_em: null },
  }).length, 0);
  assert.equal(planGradeDeadlineSchool({
    ...base, snapshot: { ...snapshot, por_concluir: 0, notas_pendentes: 0 },
  }).length, 0);
  assert.equal(planGradeDeadlineSchool({
    ...base, snapshot: { ...snapshot, prazo_efectivo_em: "2027-01-20" },
  }).length, 0);
});

test("marco 3d: 1 notificação DG/DP + digest só de quem fez opt-in", () => {
  const actions = planGradeDeadlineSchool(base as any);
  assert.equal(actions.filter((a) => a.kind === "notificacao_directores").length, 1);
  const emails = actions.filter((a) => a.kind === "email") as any[];
  // DG com opt-in + professor; DP sem opt-in fica de fora.
  assert.deepEqual(emails.map((e) => e.to).sort(), ["dg@escola.ao", "p1@escola.ao"]);
});

test("idempotência: chaves já registadas não repetem", () => {
  const first = planGradeDeadlineSchool(base as any);
  const second = planGradeDeadlineSchool({
    ...base, alreadySent: new Set(first.map((a) => a.idempotencyKey)),
  } as any);
  assert.equal(second.length, 0);
});

test("custo: 275 pautas nunca viram e-mail por pauta nem por nota", () => {
  // 30 professores × ~9 pautas pendentes cada = 270 pautas, milhares de notas.
  const professores = Array.from({ length: 30 }, (_, i) => ({
    professorId: `prof${i}`, email: `p${i}@escola.ao`, preference: optIn,
  }));
  const pendencias = professores.flatMap((p) =>
    Array.from({ length: 9 }, (_, j) => ({
      professorId: p.professorId, escolaId: "e1", trimestre: 2,
      turmaNome: `Turma ${j}`, disciplinaNome: `Disciplina ${j}`,
      notasEmFalta: 40, prazoEfectivoEm: "2026-12-23", lancarUrl: null,
    })));
  const actions = planGradeDeadlineSchool({ ...base, professores, pendencias } as any);
  const emails = actions.filter((a) => a.kind === "email");
  // 30 professores + 1 director com opt-in. Nunca 270, nunca 10 800.
  assert.equal(emails.length, 31);
  assert.equal(actions.filter((a) => a.kind === "notificacao_directores").length, 1);
  // Por prazo: até cinco marcos por professor; nunca por pauta.
  assert.ok(emails.length * 5 <= 155);
});

test("candidato SQL: núcleo partilhado, job só service_role, gate fechado", async () => {
  const { readFileSync } = await import("node:fs");
  const sql = readFileSync(new URL(
    "../../../../supabase/ops/candidates/grade_deadline_digest_job_v1.sql",
    import.meta.url), "utf8");
  // Um só núcleo: leitor de sessão delega, job reutiliza.
  assert.match(sql, /school_grade_progress_core_v1/);
  assert.match(sql, /RETURN klasse_private\.school_grade_progress_core_v1/);
  assert.match(sql, /v_first := klasse_private\.school_grade_progress_core_v1/);
  // Autorização de sessão intacta no wrapper.
  assert.match(sql, /klasse_auth_session_live/);
  assert.match(sql, /pedagogical_grade_allowed\(p_school,'grades\.read'\)/);
  // Snapshot do job: só service_role, escola gated, sem nomes de alunos.
  assert.match(sql, /current_setting\('role',true\) IS DISTINCT FROM 'service_role'/);
  assert.match(sql, /GRANT EXECUTE ON FUNCTION public\.grade_deadline_job_snapshot_v1\(uuid\) TO service_role/);
  assert.match(sql, /REVOKE ALL ON FUNCTION public\.grade_deadline_job_snapshot_v1\(uuid\) FROM PUBLIC,anon,authenticated/);
  assert.match(sql, /grade_deadline_digest_gates g[\s\S]*g\.enabled/);
  assert.doesNotMatch(sql, /aluno_nome|nome_aluno/);
  // Gate/opt-in desligados por omissão; predecessor guardado.
  assert.match(sql, /enabled boolean NOT NULL DEFAULT false/);
  assert.match(sql, /GRADE_DEADLINE_JOB_BASELINE_CHANGED/);
  assert.match(sql, /937d6cc3aa94f53051fe46e9da0ec63f/);
  // Allowlist de destinatários passa a aceitar o Director Pedagógico.
  assert.match(sql, /'diretor','diretor_pedagogico','financeiro'/);
});

test("digest professor: nome completo da turma e alunos sem notas, não código nem componentes", () => {
  const actions = planGradeDeadlineSchool({
    ...base,
    pendencias: [{
      professorId: "prof1", escolaId: "e1", trimestre: 2,
      turmaNome: "CCH-12-M-C", turmaClasseNum: 12,
      turmaCursoNome: "Ciências Humanas", turmaTurno: "M", turmaLetra: "C",
      disciplinaNome: "História", professorNome: "Edite Máquina",
      alunosSemNotas: 8, alunosTotal: 32, notasEmFalta: 21,
      prazoEfectivoEm: "2026-12-23", lancarUrl: null,
    }],
  } as any);
  const prof = (actions.filter((a) => a.kind === "email") as any[])
    .find((e) => e.to === "p1@escola.ao");
  assert.match(prof.text, /12\.ª Classe · Ciências Humanas · Manhã · Turma C — História: 8 alunos com notas por lançar \(de 32\)/);
  assert.doesNotMatch(prof.text, /CCH-12-M-C/);
  assert.doesNotMatch(prof.text, /21 notas em falta/);
  assert.match(prof.text, /pelo menos uma nota obrigatória/);
  // Director nomeia quem falta, turmas legíveis e alunos sem notas.
  const dg = (actions.filter((a) => a.kind === "email") as any[])
    .find((e) => e.to === "dg@escola.ao");
  assert.match(dg.text, /Edite Máquina: 1 pauta por concluir/);
  assert.match(dg.text, /Turmas: 12\.ª Classe · Ciências Humanas · Manhã · Turma C/);
  assert.doesNotMatch(dg.text, /CCH-12-M-C/);
});

test("snapshot antigo sem alunos_sem_notas: fallback honesto, sem inventar alunos", () => {
  const actions = planGradeDeadlineSchool(base as any);
  const prof = (actions.filter((a) => a.kind === "email") as any[])
    .find((e) => e.to === "p1@escola.ao");
  assert.match(prof.text, /alunos com notas por lançar: por apurar/);
  assert.doesNotMatch(prof.text, /12 notas em falta/);
});

test("candidato SQL v2: alunos distintos e partes da turma, predecessor guardado", async () => {
  const { readFileSync } = await import("node:fs");
  const sql = readFileSync(new URL(
    "../../../../supabase/ops/candidates/grade_deadline_digest_info_v2.sql",
    import.meta.url), "utf8");
  assert.match(sql, /count\(DISTINCT r\.aluno_id\) FILTER \(WHERE rec\.matricula_id IS NULL\)/);
  assert.match(sql, /turma_classe_num/);
  assert.match(sql, /turma_curso_nome/);
  assert.match(sql, /'alunos_sem_notas',r\.alunos_sem_notas/);
  assert.match(sql, /GRADE_DEADLINE_DIGEST_V2_BASELINE_CHANGED/);
  assert.match(sql, /aae7517802893a9a8314928760daf6d4/);
  assert.match(sql, /def1d321777fbb6354f65dd89c0931fb/);
  assert.doesNotMatch(sql, /aluno_nome|nome_aluno/);
});



test("prazo prorrogado: avisos de ontem e do prazo antigo não bloqueiam hoje, sem duplicar quem já recebeu", async () => {
  const {excludeClaimedGradeDeadlineActions} = await import("../../src/lib/notificacoes/grade-deadline-action");
  const deadline = "2026-12-27T23:00:00.000Z"; // 28/12 00h Angola, termina dia 27
  const input = {...base, todayLuanda:"2026-12-27", snapshot:{...snapshot,prazo_efectivo_em:deadline},
    pendencias:base.pendencias.map(p=>({...p,prazoEfectivoEm:deadline})), prorrogado:true};
  const all = planGradeDeadlineSchool(input as any);
  const prof = all.find(a=>a.kind==="email" && a.previousDeadline)!;
  assert.equal(prof.kind,"email");
  assert.ok(prof.idempotencyKey.includes(":hoje:prazo:"));
  const oldKey="professor-digest:e1:prof1:p1:1d";
  for(const [createdAt,keep] of [["2026-12-22T06:00:00Z",true],["2026-12-26T06:00:00Z",true],["2026-12-27T06:00:00Z",false]] as const) {
    const result = await excludeClaimedGradeDeadlineActions(all,async keys=>keys.includes(oldKey)?[{key:oldKey,createdAt}]:[]);
    assert.equal(result.some(a=>a.idempotencyKey===prof.idempotencyKey),keep);
  }
  const result = await excludeClaimedGradeDeadlineActions(all,async keys=>keys.includes(prof.idempotencyKey)?[prof.idempotencyKey]:[]);
  assert.ok(!result.some(a=>a.idempotencyKey===prof.idempotencyKey));
  const old = await excludeClaimedGradeDeadlineActions(all,async keys=>keys.includes(oldKey)?[{key:oldKey}]:[]);
  assert.ok(!old.some(a=>a.idempotencyKey===prof.idempotencyKey)); // falta de data -> não reenviar
  const withoutPending = planGradeDeadlineSchool({...input,pendencias:[]} as any);
  assert.ok(!withoutPending.some(a=>a.kind==="email" && a.previousDeadline));
  const other = planGradeDeadlineSchool({...input,escolaId:"other"} as any);
  assert.ok(!other.some(a=>a.kind==="email" && a.previousDeadline));
});
