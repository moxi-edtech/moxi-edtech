import type { ActivityFeedItem } from "@/lib/admin/activityFeed";

export type ActivityDetailKind =
  | "person"
  | "group"
  | "money"
  | "date"
  | "document"
  | "payment"
  | "subject"
  | "status"
  | "description"
  | "operation";

export type ActivityDetail = {
  label: string;
  value: string;
  kind: ActivityDetailKind;
};

const moneyActions = new Set([
  "PAGAMENTO_REGISTRADO", "PAGAMENTO_CONCILIADO", "RECIBO_EMITIDO",
  "VENDA_AVULSA_REGISTRADA", "ESTORNO_REGISTRADO", "ESTORNO_APROVADO", "ESTORNO_REJEITADO",
]);

const countActions = new Set(["MATRICULA_MASSA", "MATRICULA_MASSA_TURMA"]);

const actionLabels: Record<string, string> = {
  NOTA_LANCADA_BATCH: "Notas lançadas",
  PAUTA_FECHADA: "Pauta fechada",
  FREQUENCIA_FECHADA: "Frequência fechada",
  FREQUENCIA_LANCADA_BATCH: "Presenças e faltas registadas",
  AVALIACAO_CRIADA: "Avaliação criada",
  AVALIACAO_EDITADA: "Avaliação actualizada",
  PAGAMENTO_REGISTRADO: "Pagamento registado",
  COMPROVATIVO_RECEBIDO: "Comprovativo recebido",
  COMPROVATIVO_PROCESSADO: "Comprovativo processado",
  COMPROVATIVO_PENDENTE_RECONCILIACAO: "Comprovativo sinalizado para conciliação",
  PAGAMENTO_CONCILIADO: "Pagamento conciliado",
  RECIBO_EMITIDO: "Recibo emitido",
  VENDA_AVULSA_REGISTRADA: "Venda avulsa registada",
  FECHO_DECLARADO: "Caixa declarado",
  FECHO_CAIXA_DECLARADO: "Caixa declarado",
  FECHO_CAIXA_ABERTO: "Caixa aberto",
  FECHO_CAIXA_FECHADO: "Caixa fechado",
  FECHO_CAIXA_APROVADO: "Fecho de caixa aprovado",
  FECHO_CAIXA_REPROVADO: "Fecho de caixa rejeitado",
  ESTORNO_REGISTRADO: "Estorno registado",
  ESTORNO_APROVADO: "Estorno aprovado",
  ESTORNO_REJEITADO: "Estorno rejeitado",
  DOCUMENTO_EMITIDO: "Documento emitido",
  MATRICULA_MASSA: "Matrículas processadas em lote",
  MATRICULA_MASSA_TURMA: "Matrículas processadas em lote",
  MATRICULA_STATUS_ATUALIZADO: "Estado da matrícula actualizado",
  MATRICULA_TRANSFERIDA: "Matrícula transferida",
  MATRICULA_CLASSE_RETIFICADA: "Classe da matrícula corrigida",
  MATRICULA_TURMA_CORRIGIDA_MANUALMENTE: "Turma da matrícula corrigida",
  MATRICULA_DEMO_RECONCILIADA: "Matrícula de demonstração reconciliada",
  MATRICULA_FINANCEIRO_SINCRONIZADO: "Propinas da matrícula sincronizadas",
  MATRICULA_ORIGEM_RECONCILIADA: "Matrícula de origem reconciliada",
  MATRICULA_ORIGEM_RESULTADO_ACADEMICO_REGISTADO: "Resultado académico anterior registado",
  ADMISSAO_APROVADA: "Admissão aprovada",
  ADMISSAO_CONVERTIDA_MATRICULA: "Admissão convertida em matrícula",
  ADMISSION_RESERVED_48H: "Vaga reservada por 48 horas",
  CANDIDATURA_CRIADA: "Candidatura criada",
  TURMAS_GERADAS_FROM_CURRICULO: "Turmas geradas a partir do currículo",
};

const namedCodeLabels: Record<string, string> = {
  declarado: "Declarado",
  transferencia: "Transferência bancária",
  transferencia_bancaria: "Transferência bancária",
  especie: "Numerário",
  dinheiro: "Numerário",
  multicaixa: "Multicaixa",
  multicaixa_express: "Multicaixa Express",
  deposito: "Depósito",
  declaracao: "Declaração",
  boletim: "Boletim",
  comprovante_matricula: "Comprovativo de matrícula",
  certificado: "Certificado",
  mini_pauta: "Mini-pauta",
  pauta_trimestral: "Pauta trimestral",
  pauta_anual: "Pauta anual",
};

function formatValue(value: unknown): string | null {
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed || /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(trimmed)) return null;
    return trimmed;
  }
  if (typeof value === "number" && Number.isFinite(value)) return value.toLocaleString("pt-PT");
  return null;
}

function formatCode(value: unknown): string | null {
  const text = formatValue(value);
  if (!text) return null;
  const key = text.toLowerCase();
  if (Object.prototype.hasOwnProperty.call(namedCodeLabels, key)) return namedCodeLabels[key];
  const normalized = text.replace(/_/g, " ").replace(/\s+/g, " ").trim();
  return /^[A-Z\d _-]+$/.test(text) && !text.includes("_")
    ? normalized
    : normalized.charAt(0).toUpperCase() + normalized.slice(1);
}

function formatCount(value: unknown): string | null {
  const numeric = typeof value === "string" && /^\d+$/.test(value.trim()) ? Number(value) : value;
  return typeof numeric === "number" && Number.isSafeInteger(numeric) && numeric >= 0
    ? formatValue(numeric)
    : null;
}

function formatTerm(value: unknown): string | null {
  const numeric = formatCount(value);
  return numeric && /^[1-3]$/.test(numeric) ? `${numeric}.º trimestre` : null;
}

function parseDecimal(value: unknown): number | null {
  const raw = typeof value === "string" ? value.trim() : "";
  const numeric = typeof value === "number" ? value : /^-?\d+(?:[.,]\d+)?$/.test(raw) ? Number(raw.replace(",", ".")) : NaN;
  return Number.isFinite(numeric) ? numeric : null;
}

function formatMoney(value: unknown): string | null {
  const numeric = parseDecimal(value);
  if (numeric === null) return null;
  return `${numeric.toLocaleString("pt-PT", { minimumFractionDigits: 0, maximumFractionDigits: 2 })} Kz`;
}

function formatDateTime(value: string): string | null {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleString("pt-PT", {
    timeZone: "Africa/Luanda",
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function activityDetailTitle(item: Pick<ActivityFeedItem, "event_type" | "headline">): string {
  const action = item.event_type.toUpperCase();
  return Object.prototype.hasOwnProperty.call(actionLabels, action) ? actionLabels[action] : item.headline;
}

export function buildActivityDetails(item: ActivityFeedItem): ActivityDetail[] {
  const payload = item.payload ?? {};
  const details: ActivityDetail[] = [];
  const action = item.event_type.toUpperCase();
  const add = (
    label: string,
    kind: ActivityDetailKind,
    candidates: readonly unknown[],
    format: (value: unknown) => string | null = formatValue,
  ) => {
    for (const candidate of candidates) {
      const value = format(candidate);
      if (value) {
        details.push({ label, value, kind });
        break;
      }
    }
  };
  const fields = (...keys: string[]) => keys.map((key) => payload[key]);
  const student = () => add("Aluno", "person", [item.aluno_nome, ...fields("aluno_nome", "nome_aluno")]);
  const group = () => add("Turma", "group", [item.turma_nome, ...fields("turma_nome", "nome_turma")]);
  const reason = () => add("Motivo", "description", fields("motivo", "reason"));
  const count = (label: string, ...keys: string[]) => add(label, "operation", fields(...keys), formatCount);
  const year = () => add("Ano lectivo", "date", fields("ano_letivo"), (value) => {
    const candidate = typeof value === "number" ? String(value) : formatValue(value);
    return candidate && /^\d{4}(?:\s*[/–-]\s*\d{4})?$/.test(candidate) ? candidate : null;
  });
  const status = () => {
    const from = fields("from_status", "status_anterior", "estado_anterior").map(formatCode).find(Boolean);
    const to = fields("to_status", "status_novo", "estado_novo", "status", "estado").map(formatCode).find(Boolean);
    add("Estado", "status", [from && to && from !== to ? `${from} → ${to}` : to]);
  };

  add("Operação", "operation", [activityDetailTitle(item)]);

  if (item.event_family === "financeiro" && moneyActions.has(action)) {
    student();
    add("Valor", "money", [item.amount_kz, ...fields("valor_pago", "valor_numeric", "valor", "amount", "montante")], formatMoney);
    add("Método de pagamento", "payment", fields("metodo_pagamento", "metodo", "pago_via", "forma_pagamento"), formatCode);
    add("Referência", "date", fields("mes_referencia", "referencia", "competencia"));
    if (action === "RECIBO_EMITIDO") add("Recibo", "document", fields("numero_recibo", "numero_documento", "recibo_numero"));
    status();
    if (action.startsWith("ESTORNO_")) reason();
  } else if (item.event_family === "financeiro" && (
    action === "COMPROVATIVO_RECEBIDO" || action === "COMPROVATIVO_PROCESSADO" ||
    action === "COMPROVATIVO_PENDENTE_RECONCILIACAO"
  )) {
    student();
    add("Referência", "date", fields("mes_referencia", "referencia", "competencia"));
    add("Valor indicado", "money", [item.amount_kz, ...fields("valor_numeric", "valor", "montante")], formatMoney);
    if (action === "COMPROVATIVO_PENDENTE_RECONCILIACAO") {
      if (!details.some((detail) => detail.label === "Aluno")) {
        add("Aluno e cobrança", "description", [item.subline]);
      }
      add("Estado ao sinalizar", "status", ["Por conciliar"]);
      add("Tempo pendente ao sinalizar", "date", fields("idade_horas"), (value) => {
        const hours = parseDecimal(value);
        return hours !== null && hours >= 0 ? `${hours.toLocaleString("pt-PT", { maximumFractionDigits: 1 })} h` : null;
      });
      add("Próximo passo", "description", ["Conferir o comprovativo em Recebimentos"]);
    } else {
      add("Estado", "status", fields("to_status", "estado_novo", "status", "estado"), formatCode);
    }
  } else if (action.startsWith("FECHO_CAIXA_") || action === "FECHO_DECLARADO") {
    add("Data do caixa", "date", fields("data_referencia", "data", "dia"));
    add("Declarado em numerário", "money", fields("declarado_especie", "valor_declarado_especie"), formatMoney);
    add("Declarado em TPA", "money", fields("declarado_tpa", "valor_declarado_tpa"), formatMoney);
    add("Declarado em transferência", "money", fields("declarado_transferencia", "valor_declarado_transferencia"), formatMoney);
    add("Registado no sistema", "money", fields("sistema_especie"), formatMoney);
    add("Diferença", "money", fields("diferenca_especie"), formatMoney);
    status();
    reason();
  } else if (item.event_family === "academico") {
    group();
    add("Disciplina", "subject", fields("disciplina_nome", "disciplina", "materia"));
    add("Período", "date", fields("periodo_nome"));
    if (!details.some((detail) => detail.label === "Período")) {
      add("Período", "date", fields("trimestre"), formatTerm);
    }
    if (action === "NOTA_LANCADA_BATCH" || action.startsWith("AVALIACAO_")) {
      add("Avaliação", "subject", fields("avaliacao_nome", "avaliacao", "tipo_avaliacao", "tipo"), formatCode);
      const max = parseDecimal(payload.nota_max);
      if (max !== null && max > 0) add("Cotação máxima", "subject", [max]);
    }
    if (action === "NOTA_LANCADA_BATCH") {
      add("Notas lançadas", "operation", fields("inserted"), formatCount);
      add("Notas actualizadas", "operation", fields("updated"), formatCount);
      if (!details.some((detail) => detail.label === "Notas lançadas" || detail.label === "Notas actualizadas")) {
        add("Notas registadas", "operation", fields("quantidade", "total", "count", "registos"), formatCount);
      }
    }
    status();
    reason();
  } else if (item.event_family === "documentos") {
    student();
    add("Documento", "document", fields("documento_nome", "tipo_documento", "tipoDocumento", "documento"), formatCode);
    add("Número do documento", "document", fields("numero_documento"));
    status();
    reason();
  } else if (item.event_family === "secretaria" || action === "ADMISSION_RESERVED_48H") {
    if (action === "CANDIDATURA_CRIADA") {
      add("Candidato", "person", [item.aluno_nome, ...fields("aluno_nome", "nome_aluno", "nome")]);
    } else if (!countActions.has(action)) {
      student();
    }
    group();
    if (action === "MATRICULA_TRANSFERIDA" || action === "MATRICULA_TURMA_CORRIGIDA_MANUALMENTE" ||
        action === "MATRICULA_FINANCEIRO_SINCRONIZADO") {
      add("Turma de origem", "group", fields("turma_origem_nome", "origem_turma_nome", "turma_antiga_nome"));
      add("Turma de destino", "group", fields("turma_destino_nome", "destino_turma_nome", "turma_nova_nome"));
    }
    if (countActions.has(action)) {
      count("Matrículas concluídas", "success_count");
      count("Matrículas por corrigir", "error_count");
    }
    if (action === "TURMAS_GERADAS_FROM_CURRICULO") {
      year();
      add("Curso", "group", fields("curso_nome"));
      count("Turmas criadas", "turmas_count");
      count("Disciplinas nas turmas", "turma_disciplinas_count");
    }
    if (action === "ADMISSAO_CONVERTIDA_MATRICULA") {
      add("Método de pagamento", "payment", fields("metodo_pagamento"), formatCode);
      count("Alunos antes da matrícula", "matriculados_antes");
      count("Capacidade da turma", "capacidade_maxima");
    }
    if (action === "MATRICULA_TURMA_CORRIGIDA_MANUALMENTE" || action === "MATRICULA_CLASSE_RETIFICADA") {
      count("Propinas actualizadas", "mensalidades_reprecificadas", "mensalidades_abertas_reprecificadas");
      count("Propinas por rever", "mensalidades_para_revisao");
    }
    if (action === "MATRICULA_FINANCEIRO_SINCRONIZADO") {
      count("Propinas sincronizadas", "sincronizadas");
      count("Propinas pendentes protegidas", "pendentes_protegidas");
      add("Ajuste total", "money", fields("ajuste_total"), formatMoney);
      add("Nova propina", "money", fields("propina_destino"), formatMoney);
    }
    if (action === "MATRICULA_DEMO_RECONCILIADA") year();
    if (action === "MATRICULA_ORIGEM_RECONCILIADA") count("Notas alteradas", "notas_alteradas");
    if (action === "MATRICULA_ORIGEM_RESULTADO_ACADEMICO_REGISTADO") {
      add("Resultado registado", "status", fields("resultado_final"), formatCode);
      add("Estado da matrícula", "status", fields("matricula_status"), formatCode);
      add("Referência documental", "document", fields("referencia_documental"));
    }
    status();
    reason();
  } else {
    status();
    reason();
  }

  const teacherName = action === "NOTA_LANCADA_BATCH" ? formatValue(payload.professor_nome) : null;
  // Even academic entries can be made by a secretary or administrator.
  add("Professor", "person", [teacherName]);
  if (formatValue(item.actor_name) !== teacherName) {
    add(teacherName ? "Registado por" : "Responsável", "person", [item.actor_name]);
  }
  add("Data e hora", "date", [formatDateTime(item.occurred_at)]);
  return details;
}
