import assert from "node:assert/strict";
import test from "node:test";

import { buildActivityDetails } from "../../src/lib/admin/activityFeedDetails";
import type { ActivityFeedItem } from "../../src/lib/admin/activityFeed";

function item(overrides: Partial<ActivityFeedItem> = {}): ActivityFeedItem {
  return {
    id: "event-id-interno",
    escola_id: "escola-id-interno",
    occurred_at: "2026-09-26T12:30:00.000Z",
    event_family: "secretaria",
    event_type: "MATRICULA_STATUS_ATUALIZADO",
    actor_name: "Operador KLASSE",
    headline: "Matrícula atualizada",
    subline: null,
    amount_kz: null,
    turma_nome: null,
    aluno_nome: null,
    priority: "importante",
    action_label: null,
    action_url: null,
    payload: {},
    ...overrides,
  };
}

test("produz detalhes úteis mesmo quando o payload está vazio", () => {
  const details = buildActivityDetails(item());
  const labels = details.map((detail) => detail.label);

  assert.ok(labels.includes("Operação"));
  assert.ok(labels.includes("Responsável"));
  assert.ok(labels.includes("Data e hora"));
  assert.ok(details.length >= 3);
});

test("transforma campos funcionais em linguagem legível", () => {
  const details = buildActivityDetails(item({
    aluno_nome: "Ana Manuel",
    turma_nome: "7.ª A",
    payload: {
      from_status: "pendente",
      to_status: "ativo",
      motivo: "Documentação validada pela secretaria",
      aluno_id: "uuid-que-nao-deve-aparecer",
      turma_id: "outro-uuid-interno",
    },
  }));

  assert.ok(details.some((detail) => detail.label === "Aluno" && detail.value === "Ana Manuel"));
  assert.ok(details.some((detail) => detail.label === "Estado" && detail.value === "Pendente → Ativo"));
  assert.ok(details.some((detail) => detail.label === "Motivo"));
});

test("não expõe IDs nem chaves técnicas do payload", () => {
  const details = buildActivityDetails(item({
    payload: {
      aluno_id: "aluno-interno",
      escola_id: "escola-interna",
      source_audit_log_id: 123,
      dedupe_key: "chave-tecnica",
    },
  }));
  const rendered = JSON.stringify(details);

  assert.doesNotMatch(rendered, /aluno-interno|escola-interna|source_audit|dedupe/i);
});

test("contextualiza o lançamento de notas com o payload do escritor e sem valor monetário", () => {
  const details = buildActivityDetails(item({
    event_family: "academico",
    event_type: "NOTA_LANCADA_BATCH",
    actor_name: "Operador KLASSE",
    turma_nome: "11.ª A",
    amount_kz: 0,
    payload: {
      professor_nome: "Alda Manuel",
      disciplina_nome: "Matemática",
      tipo: "MAC",
      trimestre: 2,
      nota_max: 10,
      inserted: 4,
      updated: 2,
      nota: 10,
      turma_id: "turma-interna",
      avaliacao_id: "avaliacao-interna",
    },
  }));

  const data = Object.fromEntries(details.map(({ label, value }) => [label, value]));
  assert.deepEqual(data, {
    "Operação": "Notas lançadas",
    Turma: "11.ª A",
    Disciplina: "Matemática",
    "Período": "2.º trimestre",
    "Avaliação": "MAC",
    "Cotação máxima": "10",
    "Notas lançadas": "4",
    "Notas actualizadas": "2",
    Professor: "Alda Manuel",
    "Registado por": "Operador KLASSE",
    "Data e hora": data["Data e hora"],
  });
  assert.match(data["Data e hora"], /13:30/);
  assert.doesNotMatch(JSON.stringify(details), /Kz|turma-interna|avaliacao-interna/);
});

test("não inventa disciplina, cotação ou contagens quando não existem", () => {
  const details = buildActivityDetails(item({
    event_family: "academico",
    event_type: "NOTA_LANCADA_BATCH",
    actor_name: "Operador KLASSE",
    payload: {
      disciplina_id: "00000000-0000-0000-0000-000000000123",
      trimestre: " ",
      nota_max: 0,
      inserted: null,
      updated: "",
    },
  }));
  assert.deepEqual(details.map(({ label }) => label), ["Operação", "Responsável", "Data e hora"]);
});

test("usa o valor pago e método do escritor canónico de propinas", () => {
  const details = buildActivityDetails(item({
    event_family: "financeiro",
    event_type: "PAGAMENTO_REGISTRADO",
    aluno_nome: "Ana Manuel",
    payload: { valor_pago: "15000,50", metodo: "transferencia_bancaria", novo_total_pago: 32000, referencia: "Referência 54" },
  }));
  const data = Object.fromEntries(details.map(({ label, value }) => [label, value]));
  assert.match(data["Valor"], /^15\s?000,5 Kz$/);
  assert.equal(data["Método de pagamento"], "Transferência bancária");
  assert.equal(data["Referência"], "Referência 54");
  assert.doesNotMatch(JSON.stringify(details), /32000|Disciplina|Avaliação/);
});

test("distingue valor financeiro ausente de zero financeiro real", () => {
  for (const value of [null, "", " ", "indisponível", false, {}, [], NaN]) {
    const details = buildActivityDetails(item({
      event_family: "financeiro",
      event_type: "PAGAMENTO_CONCILIADO",
      payload: { valor_pago: value },
    }));
    assert.equal(details.some((detail) => detail.kind === "money"), false, String(value));
  }
  const details = buildActivityDetails(item({
    event_family: "financeiro",
    event_type: "PAGAMENTO_CONCILIADO",
    amount_kz: 0,
  }));
  assert.ok(details.some(({ label, value }) => label === "Valor" && value === "0 Kz"));
});

test("caixa mostra os montantes específicos de conferência, incluindo diferença zero", () => {
  const details = buildActivityDetails(item({
    event_family: "financeiro",
    event_type: "FECHO_CAIXA_APROVADO",
    payload: { declarado_especie: 1200, sistema_especie: 1200, diferenca_especie: 0 },
  }));
  assert.deepEqual(details.filter((entry) => entry.kind === "money").map((entry) => entry.label), [
    "Declarado em numerário", "Registado no sistema", "Diferença",
  ]);
  assert.ok(details.some(({ label, value }) => label === "Diferença" && value === "0 Kz"));
});

test("documentos usam o tipo da emissão sem mostrar o valor ou a chave interna", () => {
  const details = buildActivityDetails(item({
    event_family: "documentos",
    event_type: "DOCUMENTO_EMITIDO",
    amount_kz: 0,
    aluno_nome: "Ana Manuel",
    payload: { tipoDocumento: "comprovante_matricula", alunoId: "id-interno", valor: 0 },
  }));
  assert.ok(details.some(({ label, value }) => label === "Documento" && value === "Comprovativo de matrícula"));
  assert.equal(details.some((detail) => detail.kind === "money"), false);
  assert.doesNotMatch(JSON.stringify(details), /id-interno/);
});

test("matrículas em lote mostram os resultados do processamento sem expor detalhes técnicos", () => {
  const details = buildActivityDetails(item({
    event_family: "secretaria",
    event_type: "MATRICULA_MASSA_TURMA",
    turma_nome: "10.ª A",
    payload: { success_count: 12, error_count: 0, import_id: "importação-interna" },
  }));
  assert.ok(details.some(({ label, value }) => label === "Matrículas concluídas" && value === "12"));
  assert.ok(details.some(({ label, value }) => label === "Matrículas por corrigir" && value === "0"));
  assert.doesNotMatch(JSON.stringify(details), /importação-interna|Kz/);
});
