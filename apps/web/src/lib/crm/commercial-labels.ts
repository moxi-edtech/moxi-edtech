/** User-facing language only. Persisted stages and statuses must not change. */
export const commercialStages = {
  prospeccao: "A contactar",
  contacto: "Em contacto",
  apresentacao: "Apresentação do sistema",
  negociacao: "Em negociação",
  ganho: "Adesão confirmada",
  perdido: "Não avançou",
} as const;

const statusLabels: Readonly<Record<string, string>> = {
  ...commercialStages,
  pendente: "Pendente",
  em_configuracao: "Em preparação",
  activo: "Activo",
  activa: "Activa",
  suspensa: "Suspensa",
  cancelada: "Cancelada",
  pending: "Pendente",
  approved: "Aprovada",
  blocked: "Bloqueada",
  paid: "Paga",
  cancelled: "Cancelada",
  baixo: "Baixo",
  medio: "Médio",
  alto: "Alto",
};

export function commercialStatusLabel(status: string | null | undefined): string {
  return status && Object.prototype.hasOwnProperty.call(statusLabels, status)
    ? statusLabels[status]
    : "Por definir";
}
