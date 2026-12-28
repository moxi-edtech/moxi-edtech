import { PROVINCE_NAMES } from "@/lib/documentos/institutionalHeader";

export const schoolTypes = { privada: "Privada", publica: "Pública", comparticipada: "Comparticipada" } as const;
export const leadOrigins = { google_ads: "Google Ads", outra_campanha: "Outra campanha", site: "Site, sem campanha" } as const;
export { PROVINCE_NAMES };

export type LeadFilters = { segmento?: string; provincia?: string; origem?: string; campanha?: string };
export type LeadQualification = {
  segmento?: string | null; provincia?: string | null; contacto_cargo?: string | null;
  alunos_faixa?: string | null; origem_canal?: string | null; origem_campanha?: string | null;
};
/** Filtro da interface para coluna de crm_leads. */
export const leadFilterColumns = { segmento: "segmento", provincia: "provincia", origem: "origem_canal", campanha: "origem_campanha" } as const;

/** null quando um filtro é inválido: a API recusa em vez de devolver uma lista sem filtro. */
export function parseLeadFilters(params: URLSearchParams): LeadFilters | null {
  const allowed: Record<"segmento" | "provincia" | "origem", string[]> = {
    segmento: Object.keys(schoolTypes), provincia: PROVINCE_NAMES, origem: Object.keys(leadOrigins),
  };
  const filters: LeadFilters = {};
  for (const key of ["segmento", "provincia", "origem"] as const) {
    const value = params.get(key);
    if (!value) continue;
    if (!allowed[key].includes(value)) return null;
    filters[key] = value;
  }
  const campaign = params.get("campanha")?.trim();
  if (campaign) {
    if (campaign.length > 256) return null;
    filters.campanha = campaign;
  }
  return filters;
}
const label = (map: Record<string, string>, key: string | null | undefined) => (key && Object.keys(map).includes(key) ? map[key] : null);

export function qualificationText(lead: LeadQualification): string {
  return [label(schoolTypes, lead.segmento), lead.provincia, lead.alunos_faixa ? lead.alunos_faixa + " alunos" : null, lead.contacto_cargo].filter(Boolean).join(" · ");
}
export function originText(lead: LeadQualification): string {
  const origin = label(leadOrigins, lead.origem_canal);
  return origin ? origin + (lead.origem_campanha ? " · " + lead.origem_campanha : "") : "";
}
