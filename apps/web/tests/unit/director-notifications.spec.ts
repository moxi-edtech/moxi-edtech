import assert from "node:assert/strict";
import test from "node:test";
import { buildDirectorNotificacao, filterDirectorRecipients } from "../../src/lib/notificacoes/directores";
import { groupGradeActivity, orderQueueCodes } from "../../src/lib/notificacoes/director-queue";
import { planDirectorDigest } from "../../src/lib/notificacoes/director-digest";

test("destinatários: só DG+DP, sem actor, sem duplicados, sem financeiro", () => {
  const out = filterDirectorRecipients([
    { user_id: "dg", role: "diretor" },
    { user_id: "dp", role: "diretor_pedagogico" },
    { user_id: "fin", role: "admin_financeiro" },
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
