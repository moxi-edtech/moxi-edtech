/** Leitura do pedido feito no site (marketing_leads) para a ficha comercial. Só apresentação. */
const SCHOOL_TYPES = { privada: "Privada", publica: "Pública", comparticipada: "Comparticipada" } as const;
const ORIGINS: Record<string, string> = { demonstracao: "Pedido de demonstração", diagnostico_gestao: "Diagnóstico de gestão" };
const GOOGLE_CLICK = ["gclid", "gbraid", "wbraid", "gad_campaignid"];

export type LeadRequest = {
  recebido_em: string | null;
  formulario: string;
  canal: string | null;
  campanha: string | null;
  cargo: string | null;
  provincia: string | null;
  segmento: keyof typeof SCHOOL_TYPES | null;
  segmento_label: string | null;
  alunos_faixa: string | null;
};
export type RelatedLead = { id: string; nome_escola: string; created_at: string | null; archived: boolean };

const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
const text = (value: unknown) => (typeof value === "string" && value.trim() ? value.trim().slice(0, 256) : null);

export function readLeadRequest(row: { created_at?: string | null; origem?: string | null; metadata_json?: unknown } | null | undefined): LeadRequest | null {
  if (!row) return null;
  const metadata = record(row.metadata_json);
  const utm = record(metadata.utm);
  const profile = record(metadata.perfil);
  const source = text(utm.utm_source);
  const medium = text(utm.utm_medium);
  const type = text(profile.segmento);
  const segmento = type && Object.keys(SCHOOL_TYPES).includes(type) ? (type as keyof typeof SCHOOL_TYPES) : null;
  return {
    recebido_em: row.created_at ?? null,
    formulario: ORIGINS[row.origem ?? ""] ?? "Pedido pelo site",
    canal: GOOGLE_CLICK.some((key) => text(utm[key])) ? "Google Ads" : source ? [source, medium].filter(Boolean).join(" / ") : null,
    campanha: text(utm.utm_campaign) ?? text(utm.gad_campaignid) ?? text(utm.utm_id),
    cargo: text(profile.cargo),
    provincia: text(profile.provincia),
    segmento,
    segmento_label: segmento ? SCHOOL_TYPES[segmento] : null,
    alunos_faixa: text(profile.alunos_faixa),
  };
}

/** Últimos 9 dígitos: iguala 9XXXXXXXX, 2449XXXXXXXX e +2449XXXXXXXX. */
export function phoneKey(phone: string | null | undefined): string | null {
  const digits = (phone ?? "").replace(/\D/g, "");
  return digits.length >= 9 ? digits.slice(-9) : null;
}

/** Padrão LIKE tolerante a espaços e hífenes; o resultado tem de ser confirmado com phoneKey. */
export const phonePattern = (key: string) => "%" + [...key].join("%") + "%";

export function mergeRelatedLeads(...groups: Array<Array<{ id: string; nome_escola: string; created_at: string | null; archived_at: string | null }>>): RelatedLead[] {
  const unique = new Map(groups.flat().map((row) => [row.id, row]));
  return [...unique.values()]
    .sort((a, b) => (b.created_at ?? "").localeCompare(a.created_at ?? ""))
    .slice(0, 5)
    .map(({ id, nome_escola, created_at, archived_at }) => ({ id, nome_escola, created_at, archived: !!archived_at }));
}
