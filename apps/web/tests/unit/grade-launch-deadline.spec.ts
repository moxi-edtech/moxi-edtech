import assert from "node:assert/strict";
import { test } from "node:test";
import { gradeLaunchDeadlineLabel, gradeLaunchSummaryLabel } from "../../src/lib/academico/grade-launch-deadline";

test("summary label uses canonical counts only, with plain plurals", () => {
  assert.equal(
    gradeLaunchSummaryLabel({ concluida: 12, por_concluir: 3, notas_pendentes: 5 }),
    "3 pautas por concluir · 5 com notas por lançar · 12 concluídas.",
  );
  assert.equal(gradeLaunchSummaryLabel({ concluida: 1, por_concluir: 1, notas_pendentes: 0 }), "1 pauta por concluir · 1 concluída.");
  assert.equal(gradeLaunchSummaryLabel({ concluida: 0, por_concluir: 0, notas_pendentes: 0 }), "Sem pautas neste trimestre.");
  assert.equal(gradeLaunchSummaryLabel(null), "");
});

test("deadline countdown is factual before, near and after the trava", () => {
  const prazo = "2026-12-26T23:00:00.000Z"; // 27/12 00:00 Luanda; last launch day 26/12
  assert.match(gradeLaunchDeadlineLabel(prazo, new Date("2026-12-20T12:00:00.000Z")) ?? "", /^Faltam 6 dias para fechar o lançamento \(até 26\/12\)\.$/);
  assert.match(gradeLaunchDeadlineLabel(prazo, new Date("2026-12-25T12:00:00.000Z")) ?? "", /^Falta 1 dia /);
  assert.match(gradeLaunchDeadlineLabel(prazo, new Date("2026-12-26T20:00:00.000Z")) ?? "", /^O lançamento fecha dentro de 3 horas /);
  assert.match(gradeLaunchDeadlineLabel(prazo, new Date("2026-12-27T01:00:00.000Z")) ?? "", /^Prazo de lançamento terminado \(até 26\/12\)\.$/);
});

test("no configured deadline means no invented date", () => {
  assert.equal(gradeLaunchDeadlineLabel(null), null);
  assert.equal(gradeLaunchDeadlineLabel(undefined), null);
  assert.equal(gradeLaunchDeadlineLabel("não é data"), null);
});


test("only unavailable or no-enrolment records do not imply an empty or complete trimester", () => {
  const zero = { concluida: 0, por_concluir: 0, notas_pendentes: 0 };
  assert.equal(gradeLaunchSummaryLabel({ ...zero, sem_alunos: 2, indisponivel: 0 }), "2 pautas sem alunos elegíveis.");
  assert.equal(gradeLaunchSummaryLabel({ ...zero, sem_alunos: 0, indisponivel: 1 }), "1 pauta por verificar.");
  assert.equal(gradeLaunchSummaryLabel({ ...zero, concluida: 1, indisponivel: 2 }), "1 concluída · 2 pautas por verificar.");
});
