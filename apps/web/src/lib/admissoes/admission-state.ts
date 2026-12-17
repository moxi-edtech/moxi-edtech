type RecordValue = Record<string, unknown>;

const asRecord = (value: unknown): RecordValue =>
  value !== null && typeof value === "object" && !Array.isArray(value) ? value as RecordValue : {};

const asText = (value: unknown) => typeof value === "string" && value.trim() ? value.trim() : undefined;

export function admissionDocumentRequests(value: unknown) {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    const record = asRecord(item);
    const id = asText(typeof item === "string" ? item : record.id);
    return id ? [{ id, label: asText(record.label), motivo: asText(record.motivo) }] : [];
  });
}

/** Old public submissions used 'pendente' even with no request from the school. */
export function resolveAdmissionState(status: string | null | undefined, dados?: unknown) {
  const raw = status?.trim().toLowerCase() || "desconhecido";
  if (raw === "pendente" && admissionDocumentRequests(asRecord(dados).pendencias).length === 0) return "submetida";
  if (raw === "convertida") return "matriculado";
  if (raw === "arquivado") return "arquivada";
  return raw;
}

export function initialAdmissionState(preAdmission: boolean, waitlisted: boolean) {
  return preAdmission ? "pre_candidatura" : waitlisted ? "lista_espera" : "submetida";
}

export function isAdmissionDocumentCorrectionEvent(event: { from_status?: string | null; to_status?: string | null; metadata?: unknown }) {
  const metadata = asRecord(event.metadata);
  return metadata.tipo === "DOCUMENTOS_PENDENTES" ||
    (Boolean(event.from_status) && event.to_status === "pendente" && admissionDocumentRequests(metadata.pendencias).length > 0);
}

const COPY: Record<string, { label: string; family: string }> = {
  rascunho: { label: "Rascunho", family: "O pedido ainda não foi enviado." },
  pre_candidatura: { label: "Pré-inscrição recebida", family: "A escola avisará quando for possível avançar." },
  submetida: { label: "Pedido recebido", family: "A aguardar análise da secretaria. Não precisa de fazer nada agora." },
  em_analise: { label: "Em análise", family: "A secretaria está a analisar o pedido." },
  pendente: { label: "Correcção solicitada", family: "Consulte os documentos assinalados e reenvie apenas o que a secretaria pediu." },
  documentos_reenviados: { label: "Documentos reenviados", family: "A secretaria vai conferir os ficheiros reenviados." },
  lista_espera: { label: "Lista de espera", family: "Ainda não há uma vaga confirmada." },
  aprovada: { label: "Pedido aprovado", family: "A matrícula ainda não foi concluída. Aguarde a confirmação da secretaria." },
  aguardando_pagamento: { label: "A aguardar pagamento", family: "Consulte as instruções de pagamento da escola." },
  aguardando_compensacao: { label: "Comprovativo em análise", family: "A escola está a validar o comprovativo. Não precisa de pagar novamente." },
  matriculado: { label: "Matrícula concluída", family: "A secretaria confirmou a matrícula." },
  rejeitada: { label: "Pedido não aprovado", family: "Pode contactar a secretaria para mais informações." },
  arquivada: { label: "Pedido arquivado", family: "O pedido já não está em andamento." },
};

export function admissionStateCopy(status: string) {
  return Object.prototype.hasOwnProperty.call(COPY, status)
    ? COPY[status]
    : { label: "Estado indisponível", family: "Volte a consultar mais tarde ou contacte a secretaria." };
}

const ALIASES: Record<string, string> = { bi_aluno: "bi_candidato", notas: "certificado_habilitacoes" };
const canonical = (id: string) => Object.prototype.hasOwnProperty.call(ALIASES, id) ? ALIASES[id] : id;

function isAttachmentPath(path: string | undefined): path is string {
  return !!path && path.split("/").length === 3 && !path.includes("://") && !path.startsWith("/") && !path.includes("..");
}

function attachmentVersion(path: string) {
  return Number(path.match(/_(\d{13})\.[a-z0-9]+$/i)?.[1] ?? 0);
}

export function buildAdmissionDossier(catalog: ReadonlyArray<{ id: string; label: string }>, dados: unknown, status: string) {
  const record = asRecord(dados);
  const requests = status === "pendente" ? admissionDocumentRequests(record.pendencias) : [];
  const files = asRecord(record.documentos);
  const entries = new Map<string, { id: string; label: string; path?: string; motivo?: string; status: "upload" | "review" | "rejected" }>();
  for (const doc of catalog) {
    const key = canonical(doc.id);
    if (!entries.has(key)) entries.set(key, { ...doc, id: key, status: "upload" });
  }
  for (const [id, rawPath] of Object.entries(files)) {
    // This JSON can also contain legacy metadata. Only storage object paths are attachments.
    const path = asText(rawPath);
    if (!isAttachmentPath(path)) continue;
    const key = canonical(id);
    const existing = entries.get(key);
    if (!existing?.path || attachmentVersion(path) > attachmentVersion(existing.path) ||
        (attachmentVersion(path) === attachmentVersion(existing.path) && id === key)) entries.set(key, {
      id: key, label: existing?.label ?? key.replace(/_/g, " "), path, status: "review",
    });
  }
  for (const request of requests) {
    const key = canonical(request.id);
    const existing = entries.get(key);
    const exactPath = asText(files[request.id]);
    const path = isAttachmentPath(exactPath) ? exactPath : existing?.path;
    entries.set(key, {
      id: request.id,
      label: request.label ?? existing?.label ?? key.replace(/_/g, " "),
      path,
      motivo: request.motivo,
      status: "rejected",
    });
  }
  return [...entries.values()];
}
