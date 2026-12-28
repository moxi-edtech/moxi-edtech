import assert from "node:assert/strict";
import test from "node:test";
import { buildDirectorNotificacao, filterDirectorRecipients } from "../../src/lib/notificacoes/directores";
import { groupGradeActivity, orderQueueCodes } from "../../src/lib/notificacoes/director-queue";
import { planDirectorDigest } from "../../src/lib/notificacoes/director-digest";

test("destinatários: só DG+DP, sem actor, sem duplicados, sem financeiro", () => {
  const out = filterDirectorRecipients([
    { user_id: "dg", role: "admin_financeiro" },
    { user_id: "dg", role: "diretor" },
    { user_id: "dp", role: "diretor_pedagogico" },
    { user_id: "fin", role: "financeiro" },
    { user_id: "adm", role: "admin_escola" },
    { user_id: "sec", role: "secretaria" },
    { user_id: "dg", role: "diretor" },
    { user_id: "actor", role: "diretor" },
  ], "actor");
  assert.deepEqual(out.map((r) => r.user_id), ["dg", "dp"]);
});

test("templates de notas: contagens, sem nomes de alunos, agrupamento por trimestre", () => {
  const n = buildDirectorNotificacao("NOTAS_PRAZO_PROXIMO", {
    trimestre: 2, diasParaPrazo: 3, pautasPendentes: 10, professoresFaltam: 3,
  });
  assert.match(n.titulo, /2\.º trimestre/);
  assert.match(n.corpo ?? "", /10 pautas por concluir/);
  assert.equal(n.agrupamento_chave, "notas_prazo_proximo:2");
  assert.equal(n.prioridade, "aviso");
  assert.equal(buildDirectorNotificacao("NOTAS_PRAZO_PROXIMO", { diasParaPrazo: 0 }).prioridade, "urgente");
});

test("agrupamento anti-spam: eventos de notas por professor, não por nota", () => {
  const groups = groupGradeActivity([
    { event_type: "NOTA_LANCADA_BATCH", actor_id: "p1", payload: { turma_disciplina_id: "a" }, occurred_at: "2026-12-20T10:00:00Z" },
    { event_type: "NOTA_LANCADA_BATCH", actor_id: "p1", payload: { turma_disciplina_id: "a" }, occurred_at: "2026-12-20T11:00:00Z" },
    { event_type: "NOTA_LANCADA_BATCH", actor_id: "p1", payload: { turma_disciplina_id: "b" }, occurred_at: "2026-12-20T12:00:00Z" },
    { event_type: "PAGAMENTO_REGISTRADO", actor_id: "p1", payload: {} },
  ]);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].eventos, 3);
  assert.equal(groups[0].pautas, 2);
});

test("fila: prazo de notas vencido com impacto passa à frente, empate mantém ordem", () => {
  const findings = [
    { code: "TEAM_TEACHERS_MISSING", severity: "high" },
    { code: "GRADES_LAUNCH_PENDING", severity: "high" },
    { code: "OUTRO", severity: "low" },
  ];
  const ordered = orderQueueCodes(findings, {
    prazo_efectivo_em: "2026-12-19", por_concluir: 20, notas_pendentes: 5, professores_faltam: 4,
  }, "2026-12-20");
  assert.equal(ordered[0].code, "GRADES_LAUNCH_PENDING");
  const semPrazo = orderQueueCodes(findings, {
    prazo_efectivo_em: null, por_concluir: 1, notas_pendentes: 0, professores_faltam: 0,
  }, "2026-12-20");
  assert.equal(semPrazo[0].code, "TEAM_TEACHERS_MISSING");
});

const gl = {
  periodo_id: "p1", trimestre: 2, ano: 2026, prazo_efectivo_em: "2026-12-25",
  total: 40, concluidas: 30, por_concluir: 4, notas_pendentes: 6,
  sem_alunos: 0, indisponivel: 0, professores_terminaram: 8, professores_faltam: 3, sem_professor: 0,
} as any;
const base = {
  escolaId: "e1", destinatarioId: "dg", gradeLaunch: gl,
  todayLuanda: "2026-12-20", weekdayLuanda: 0,
};

test("digest: gate desligado ou sem opt-in nunca envia", () => {
  assert.equal(planDirectorDigest({ ...base, gateEnabled: false, preference: { enabled: true, cadence: "diario" } }).reason, "gate_off");
  assert.equal(planDirectorDigest({ ...base, gateEnabled: true, preference: null }).reason, "opt_out");
  assert.equal(planDirectorDigest({ ...base, gateEnabled: true, preference: { enabled: false, cadence: "diario" } }).send, false);
});

test("digest: idempotência estável, alerta só dentro de 7 dias, semanal só segunda", () => {
  const a = planDirectorDigest({ ...base, gateEnabled: true, preference: { enabled: true, cadence: "diario" } });
  const b = planDirectorDigest({ ...base, gateEnabled: true, preference: { enabled: true, cadence: "diario" } });
  assert.equal(a.send, true);
  assert.equal(a.idempotencyKey, b.idempotencyKey);
  assert.match(a.subject ?? "", /10 pautas por concluir/);
  assert.equal(planDirectorDigest({ ...base, gateEnabled: true, preference: { enabled: true, cadence: "semanal" } }).reason, "fora_da_janela");
  assert.equal(planDirectorDigest({ ...base, weekdayLuanda: 1, gateEnabled: true, preference: { enabled: true, cadence: "semanal" } }).send, true);
  assert.equal(planDirectorDigest({
    ...base, gateEnabled: true, preference: { enabled: true, cadence: "alerta_prazo" },
    gradeLaunch: { ...gl, prazo_efectivo_em: "2027-01-20" },
  }).reason, "fora_da_janela");
  assert.equal(planDirectorDigest({
    ...base, gateEnabled: true, preference: { enabled: true, cadence: "diario" },
    gradeLaunch: { ...gl, por_concluir: 0, notas_pendentes: 0 },
  }).reason, "sem_pendencias");
});

import { planProfessorDigest, planProfessorDigests } from "../../src/lib/notificacoes/professor-digest";

const pend = (over: Record<string, unknown> = {}) => ({
  professorId: "prof1", escolaId: "e1", trimestre: 2,
  turmaNome: "10.ª A", disciplinaNome: "Matemática", notasEmFalta: 5,
  prazoEfectivoEm: "2026-12-23", lancarUrl: "https://app.klasse.ao/lancar/1",
  ...over,
});
const profBase = {
  gateEnabled: true, preference: { enabled: true, cadence: "alerta_prazo" as const },
  escolaId: "e1", professorId: "prof1", email: "prof1@escola.ao",
  trimestre: 2, todayLuanda: "2026-12-20",
};

test("professor: só as suas pendências, agrupadas num e-mail, com link", () => {
  const plan = planProfessorDigest({ ...profBase, pendencias: [
    pend(), pend({ turmaNome: "11.ª B", disciplinaNome: "Física", notasEmFalta: 2 }),
    pend({ professorId: "outro", turmaNome: "12.ª C", disciplinaNome: "Química", notasEmFalta: 9 }),
    pend({ escolaId: "outra-escola", turmaNome: "9.ª D" }),
    pend({ trimestre: 1, turmaNome: "8.ª E" }),
  ] as any });
  assert.equal(plan.send, true);
  assert.equal(plan.marco, "3d");
  assert.match(plan.subject ?? "", /2 pautas/);
  assert.match(plan.text ?? "", /10\.ª A — Matemática: alunos com notas por lançar: por apurar/);
  assert.match(plan.text ?? "", /Lançar: https:\/\/app\.klasse\.ao\/lancar\/1/);
  assert.doesNotMatch(plan.text ?? "", /Química|9\.ª D|8\.ª E/);
});

test("professor: escalonamento 7/3/1/hoje/expirado com idempotência por prazo e marco", () => {
  const at = (prazo: string) => planProfessorDigest({ ...profBase, pendencias: [pend({ prazoEfectivoEm: prazo })] as any });
  assert.equal(at("2026-12-27").marco, "7d");
  assert.equal(at("2026-12-24").marco, "7d");
  assert.equal(at("2026-12-23").marco, "3d");
  assert.equal(at("2026-12-21").marco, "1d");
  assert.equal(at("2026-12-20").marco, "hoje");
  assert.equal(at("2026-12-19").marco, "expirado");
  assert.equal(at("2026-12-28").reason, "fora_da_janela");
  // Mesmo marco com prazo diferente é um novo aviso; o mesmo prazo
  // e marco em dias diferentes não duplica.
  assert.notEqual(at("2026-12-27").idempotencyKey, at("2026-12-25").idempotencyKey);
  assert.equal(at("2026-12-27").idempotencyKey,
    planProfessorDigest({...profBase,todayLuanda:"2026-12-21",pendencias:[pend({prazoEfectivoEm:"2026-12-27"})] as any}).idempotencyKey);
  assert.notEqual(at("2026-12-23").idempotencyKey, at("2026-12-21").idempotencyKey);
  assert.match(at("2026-12-19").subject ?? "", /expirado/);
});

test("professor: vazio, sem e-mail, sem prazo, gate/opt-out não enviam", () => {
  assert.equal(planProfessorDigest({ ...profBase, pendencias: [] }).reason, "sem_pendencias");
  assert.equal(planProfessorDigest({ ...profBase, pendencias: [pend({ notasEmFalta: 0 })] as any }).reason, "sem_pendencias");
  assert.equal(planProfessorDigest({ ...profBase, email: null, pendencias: [pend()] as any }).reason, "sem_email");
  assert.equal(planProfessorDigest({ ...profBase, email: "  ", pendencias: [pend()] as any }).reason, "sem_email");
  assert.equal(planProfessorDigest({ ...profBase, pendencias: [pend({ prazoEfectivoEm: null })] as any }).reason, "sem_prazo");
  assert.equal(planProfessorDigest({ ...profBase, gateEnabled: false, pendencias: [pend()] as any }).reason, "gate_off");
  assert.equal(planProfessorDigest({ ...profBase, preference: null, pendencias: [pend()] as any }).reason, "opt_out");
});

test("professores: um plano por professor com pendência, resto fica de fora", () => {
  const plans = planProfessorDigests({
    gateEnabled: true, escolaId: "e1", trimestre: 2, todayLuanda: "2026-12-20",
    professores: [
      { professorId: "prof1", email: "p1@escola.ao", preference: { enabled: true, cadence: "alerta_prazo" } },
      { professorId: "sem-pendencia", email: "p2@escola.ao", preference: { enabled: true, cadence: "alerta_prazo" } },
      { professorId: "sem-email", email: null, preference: { enabled: true, cadence: "alerta_prazo" } },
    ],
    pendencias: [pend(), pend({ professorId: "sem-email" })] as any,
  });
  assert.equal(plans.length, 1);
  assert.equal(plans[0].to, "p1@escola.ao");
});


test("director: prazo prorrogado reabre o marco sem duplicar a mesma janela", () => {
  const args = { ...base, gateEnabled: true, preference: { enabled: true, cadence: "alerta_prazo" as const },
    todayLuanda: "2026-12-28" };
  const plan = (prazo: string, today = args.todayLuanda) => planDirectorDigest({
    ...args, todayLuanda: today, gradeLaunch: { ...base.gradeLaunch, prazo_efectivo_em: prazo },
  });
  const newDeadline = plan("2026-12-30T23:00:00.000Z");
  const oldDeadline = plan("2026-12-28T23:00:00.000Z","2026-12-26");
  assert.equal(newDeadline.send,true);
  assert.match(newDeadline.idempotencyKey!, /:3d:prazo:2026-12-30T23:00:00.000Z$/);
  assert.notEqual(newDeadline.idempotencyKey,oldDeadline.idempotencyKey);
  assert.equal(newDeadline.idempotencyKey,plan("2026-12-30T23:00:00.000Z","2026-12-27").idempotencyKey);
  assert.notEqual(newDeadline.idempotencyKey,plan("2026-12-30T23:00:00.000Z","2026-12-29").idempotencyKey);
  assert.ok(newDeadline.previousDeadline?.keys.includes(newDeadline.legacyIdempotencyKey!));
});

test("director: recibos legados anteriores, fila em curso e o novo prazo", async () => {
  const { excludeClaimedGradeDeadlineActions } = await import("../../src/lib/notificacoes/grade-deadline-action");
  const plan = planDirectorDigest({ ...base, gateEnabled:true,
    preference:{enabled:true,cadence:"alerta_prazo"}, todayLuanda:"2026-12-28",
    gradeLaunch:{...gl,prazo_efectivo_em:"2026-12-30T23:00:00.000Z"} });
  const action = {kind:"email" as const,idempotencyKey:plan.idempotencyKey!,
    legacyIdempotencyKey:plan.legacyIdempotencyKey!, previousDeadline:plan.previousDeadline,
    to:"direccao@example.invalid",subject:"s",text:"t"};
  const legacy = plan.previousDeadline!.keys[0];
  const run = (receipt: {key:string;createdAt?:string;effectiveDeadline?:string;status?:string}) =>
    excludeClaimedGradeDeadlineActions([action],async keys=>keys.includes(receipt.key)?[receipt]:[]);
  assert.equal((await run({key:legacy,createdAt:"2026-12-24T06:00:00Z",status:"sent"})).length,1);
  assert.equal((await run({key:legacy,createdAt:"2026-12-28T06:00:00Z",status:"sent"})).length,0);
  assert.equal((await run({key:legacy,createdAt:"2026-12-28T06:00:00Z",effectiveDeadline:"2026-12-27T23:00:00Z",status:"sent"})).length,1);
  assert.equal((await run({key:legacy,createdAt:"2026-12-24T06:00:00Z",status:"pending"})).length,0);
  assert.equal((await run({key:legacy})).length,0);
  assert.equal((await run({key:action.idempotencyKey})).length,0);
});
