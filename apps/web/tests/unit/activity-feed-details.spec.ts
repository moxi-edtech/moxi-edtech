import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { DIRECTION_ACTIVITY_EXCLUDED_TYPES } from "../../src/lib/admin/activityFeed";

import { activityDetailTitle, buildActivityDetails } from "../../src/lib/admin/activityFeedDetails";
import { getOperationalEnrollmentClassIds, withOperationalEnrollmentClassNames } from "../../src/lib/admin/operationalEnrollmentActivityContext";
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

const labels = (overrides: Partial<ActivityFeedItem>) => Object.fromEntries(
  buildActivityDetails(item(overrides)).map(({ label, value }) => [label, value]),
);

test("comprovativos mostram a acção real e não tratam processamento como pagamento", () => {
  for (const [event_type, expected] of [
    ["COMPROVATIVO_RECEBIDO", "Comprovativo recebido"],
    ["COMPROVATIVO_PROCESSADO", "Comprovativo processado"],
  ]) {
    const fields = labels({ event_type, event_family: "financeiro", payload: { headline: expected } });
    assert.equal(fields["Operação"], expected);
    assert.equal(fields["Valor indicado"], undefined);
    assert.equal(fields["Estado"], undefined);
    assert.equal(fields["Próximo passo"], undefined);
  }
  const pending = labels({
    event_type: "COMPROVATIVO_PENDENTE_RECONCILIACAO", event_family: "financeiro",
    subline: "Aluno de teste · Propina",
    payload: { idade_horas: 47, next_action: { href: "https://example.invalid" }, pagamento_id: "não-expor" },
  });
  assert.equal(pending["Estado ao sinalizar"], "Por conciliar");
  assert.equal(pending["Tempo pendente ao sinalizar"], "47 h");
  assert.equal(pending["Aluno e cobrança"], "Aluno de teste · Propina");
  assert.equal(pending["Próximo passo"], "Conferir o comprovativo em Recebimentos");
  assert.doesNotMatch(JSON.stringify(pending), /não-expor|example\.invalid|0 Kz/);
});

test("admissão aprovada e conversão mostram estados e dados distintos", () => {
  assert.equal(labels({ event_type: "ADMISSAO_APROVADA", payload: { status: "aprovada" } })["Estado"], "Aprovada");
  const confirmation = labels({
    event_type: "ADMISSAO_CONVERTIDA_MATRICULA", turma_nome: "11.ª A",
    payload: { matriculados_antes: 23, capacidade_maxima: 30, metodo_pagamento: "dinheiro", candidatura_id: "privado" },
  });
  assert.equal(confirmation["Turma"], "11.ª A");
  assert.equal(confirmation["Alunos antes da matrícula"], "23");
  assert.equal(confirmation["Método de pagamento"], "Numerário");
  assert.equal(confirmation["Capacidade da turma"], "30");
  assert.doesNotMatch(JSON.stringify(confirmation), /privado/);
});

test("turmas criadas e regularizações revelam os resultados efectivamente registados", () => {
  const generated = labels({ event_type: "TURMAS_GERADAS_FROM_CURRICULO",
    payload: { ano_letivo: 2026, turmas_count: 3, turma_disciplinas_count: 18, turmas: [{ id: "privado" }] },
  });
  assert.equal(generated["Ano lectivo"], "2026");
  assert.equal(generated["Turmas criadas"], "3");
  assert.equal(generated["Disciplinas nas turmas"], "18");
  assert.doesNotMatch(JSON.stringify(generated), /privado/);
  const retification = labels({
    event_type: "MATRICULA_CLASSE_RETIFICADA",
    payload: { mensalidades_reprecificadas: 0, mensalidades_para_revisao: 2, motivo: "Corrigir a classe" },
  });
  assert.equal(retification["Propinas actualizadas"], "0");
  assert.equal(retification["Propinas por rever"], "2");
  assert.equal(retification["Motivo"], "Corrigir a classe");
  const corrected = labels({
    event_type: "MATRICULA_TURMA_CORRIGIDA_MANUALMENTE",
    payload: { turma_antiga_nome: "10.ª A", turma_nova_nome: "10.ª B", mensalidades_abertas_reprecificadas: 2 },
  });
  assert.equal(corrected["Turma de origem"], "10.ª A");
  assert.equal(corrected["Turma de destino"], "10.ª B");
  assert.equal(corrected["Propinas actualizadas"], "2");
});

test("reconciliações distinguem financeiro, origem e resultado académico anterior", () => {
  const finance = labels({ event_type: "MATRICULA_FINANCEIRO_SINCRONIZADO", payload: { ajuste_total: -100, sincronizadas: 3, pendentes_protegidas: 1 } });
  assert.equal(finance["Ajuste total"], "-100 Kz");
  assert.equal(finance["Propinas sincronizadas"], "3");
  assert.equal(finance["Propinas pendentes protegidas"], "1");
  assert.equal(finance["Nova propina"], undefined);
  assert.equal(labels({ event_type: "MATRICULA_ORIGEM_RECONCILIADA", payload: { notas_alteradas: 0 } })["Notas alteradas"], "0");
  const prior = labels({ event_type: "MATRICULA_ORIGEM_RESULTADO_ACADEMICO_REGISTADO", payload: { resultado_final: "transitou", matricula_status: "concluida", referencia_documental: "Pauta de 2025" } });
  assert.equal(prior["Resultado registado"], "Transitou");
  assert.equal(prior["Referência documental"], "Pauta de 2025");
  assert.equal(labels({ event_type: "MATRICULA_DEMO_RECONCILIADA", payload: { ano_letivo: "2026/2027" } })["Ano lectivo"], "2026/2027");
});

test("os 18 tipos observados têm título próprio ou exclusão técnica explícita", () => {
  const observed = [
    "NOTA_LANCADA_BATCH", "DOCUMENTO_EMITIDO", "COMPROVATIVO_PENDENTE_RECONCILIACAO", "COMPROVATIVO_PROCESSADO",
    "COMPROVATIVO_RECEBIDO", "PAGAMENTO_REGISTRADO", "ADMISSAO_APROVADA", "ADMISSAO_CONVERTIDA_MATRICULA",
    "ADMISSAO.DRAFT.UPSERT", "ADMISSAO.DRAFT.UPSERT_FAILED", "MATRICULA_CLASSE_RETIFICADA", "MATRICULA_DEMO_RECONCILIADA",
    "MATRICULA_FINANCEIRO_SINCRONIZADO", "MATRICULA_ORIGEM_RECONCILIADA", "MATRICULA_ORIGEM_RESULTADO_ACADEMICO_REGISTADO",
    "MATRICULA_TRANSFERIDA", "MATRICULA_TURMA_CORRIGIDA_MANUALMENTE", "TURMAS_GERADAS_FROM_CURRICULO",
  ];
  const excluded = new Set<string>(DIRECTION_ACTIVITY_EXCLUDED_TYPES);
  for (const event_type of observed) {
    if (excluded.has(event_type)) continue;
    assert.notEqual(activityDetailTitle({ event_type, headline: "Evento genérico" }), "Evento genérico", event_type);
  }
  assert.deepEqual([...excluded], observed.filter((event) => event.startsWith("ADMISSAO.DRAFT.")));
});

test("Direção oculta rascunhos antes de paginar e consulta a fila canónica sem usar links do payload", () => {
  const read = (path: string) => readFileSync(new URL("../../src/" + path, import.meta.url), "utf8");
  const api = read("app/api/escola/[id]/operacoes/activity-feed/route.ts");
  const legacy = read("app/api/escola/[id]/admin/activity-feed/route.ts");
  const hook = read("components/layout/escola-admin/useOperationalActivityFeed.ts");
  const ui = read("components/layout/escola-admin/OperationalFeedSection.tsx");
  assert.match(api, /\.not\("event_type", "in", .+DIRECTION_ACTIVITY_EXCLUDED_TYPES[\s\S]+\.limit\(limit \+ 1\)/);
  assert.doesNotMatch(legacy, /DIRECTION_ACTIVITY_EXCLUDED_TYPES/);
  assert.match(hook, /excludedEventTypes\.has\(String\(activity\.event_type\)\)/);
  assert.match(ui, /COMPROVATIVO_PENDENTE_RECONCILIACAO[\s\S]+buildPortalHref\(escolaParam, "\/operacoes\/recebimentos"\)/);
  assert.doesNotMatch(ui, /payload\.next_action/);
});

test("nomes das turmas são enriquecidos só para os eventos certos, na escola e sem expor identificadores", () => {
  const origin = "00000000-0000-0000-0000-111111111111";
  const dest = "00000000-0000-0000-0000-222222222222";
  const event = item({
    event_type: "MATRICULA_TURMA_CORRIGIDA_MANUALMENTE",
    payload: { turma_antiga_id: origin, turma_nova_id: dest, turma_nova_nome: "Nome guardado na altura" },
  });
  const other = item({ event_family: "academico", payload: { turma_antiga_id: origin } });
  assert.deepEqual(getOperationalEnrollmentClassIds([event, event, other]), [origin]);
  const [enriched, preserved] = withOperationalEnrollmentClassNames([event, other], [
    { id: origin, nome: "10.ª A" }, { id: dest, nome: "Nome actual" },
  ]);
  const details = labels(enriched);
  assert.equal(details["Turma de origem"], "10.ª A");
  assert.equal(details["Turma de destino"], "Nome guardado na altura");
  assert.equal(preserved, other);
  assert.doesNotMatch(JSON.stringify(details), /111111111111|222222222222/);
  const api = readFileSync(new URL("../../src/app/api/escola/[id]/operacoes/activity-feed/route.ts", import.meta.url), "utf8");
  assert.match(api, /getOperationalEnrollmentClassIds\(items\)/);
  assert.match(api, /from\("turmas"\)\s*\.select\("id, nome"\)\s*\.eq\("escola_id", resolvedEscolaId\)\s*\.in\("id", classIds\)/);
});
