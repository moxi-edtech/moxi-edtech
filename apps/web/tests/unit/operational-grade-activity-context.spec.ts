import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import type { ActivityFeedItem } from "../../src/lib/admin/activityFeed";
import { getGradeActivityContextIds, withGradeActivityContext } from "../../src/lib/admin/operationalGradeActivityContext";

const event = "01234567-0001-0002-0003-0123456789ab";
const subject = "01234567-0001-0002-0003-0123456789ac";
const assessment = "01234567-0001-0002-0003-0123456789ad";
const turma = "01234567-0001-0002-0003-0123456789ae";

const item = (event_type = "NOTA_LANCADA_BATCH", payload: Record<string, unknown> = { turma_id: turma, disciplina_id: subject }): ActivityFeedItem => ({
  id: event, escola_id: "school", occurred_at: "", event_family: "academico", event_type,
  actor_name: null, headline: "", subline: null, amount_kz: null, turma_nome: null, aluno_nome: null,
  priority: "informativa", action_label: null, action_url: null, payload,
});

test("obtém só os IDs ausentes dos lotes de notas, sem duplicar consultas", () => {
  assert.deepEqual(getGradeActivityContextIds([item(), item(), item("PAUTA_FECHADA")]), {
    eventIds: [event], subjectIds: [subject],
  });
  assert.deepEqual(getGradeActivityContextIds([item("PAGAMENTO_REGISTRADO"), item(undefined, {
    avaliacao_id: assessment, disciplina_id: subject, disciplina_nome: "Matemática",
  })]), { eventIds: [], subjectIds: [] });
});

test("usa a avaliação do registo de auditoria e preserva o contexto da turma", () => {
  const rows = withGradeActivityContext([item()], [{ id: event, entity_id: assessment }], [{ id: subject, nome: "Matemática" }]);
  assert.deepEqual(rows[0].payload, {
    turma_id: turma, disciplina_id: subject, avaliacao_id: assessment, disciplina_nome: "Matemática",
  });
});

test("nenhuma avaliação é fabricada a partir de outro evento ou de um ID inválido", () => {
  const unrelated = item("PAUTA_FECHADA");
  const original = item();
  const rows = withGradeActivityContext([original, unrelated], [{ id: event, entity_id: "não é uma avaliação" }], []);
  assert.equal(rows[0], original);
  assert.equal(rows[1], unrelated);
});

test("a API de operações limita o enriquecimento à própria escola e à página autorizada", () => {
  const route = readFileSync(new URL("../../src/app/api/escola/[id]/operacoes/activity-feed/route.ts", import.meta.url), "utf8");
  assert.match(route, /requireRoleInSchool[\s\S]+hasNextPage\s*\?\s*rows\.slice\(0, limit\)\s*:\s*rows[\s\S]+getGradeActivityContextIds\(items\)/);
  assert.match(route, /from\("admin_activity_events"\)\s*\.select\("id, entity_id"\)\s*\.eq\("escola_id", resolvedEscolaId\)\s*\.eq\("event_type", "NOTA_LANCADA_BATCH"\)\s*\.in\("id", eventIds\)/);
  assert.match(route, /from\("disciplinas_catalogo"\)\s*\.select\("id, nome"\)\s*\.eq\("escola_id", resolvedEscolaId\)\s*\.in\("id", subjectIds\)/);
});
