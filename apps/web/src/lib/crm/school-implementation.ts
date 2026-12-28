export { schoolTrackingUrl, SCHOOL_APPLICATION_URL as schoolIntakeUrl } from "./school-links";

import type { SchoolContact } from "./school-contacts";

export type SchoolImplementation = {
  contactos?: SchoolContact[];
  id: string;
  crm_intake_only?: boolean;
  status: "pendente" | "em_configuracao" | "activo" | "cancelado";
  updated_at: string | null;
  ano_letivo: string | null;
  estrutura_conferida_em: string | null;
  estrutura_revisao_obrigatoria?: boolean;
  escola_id?: string | null;
  escola_nome?: string | null;
  escola_nif?: string | null;
  escola_provincia?: string | null;
  public_url: string | null;
  financeiro: unknown;
  condicoes_publicadas: unknown;
  cursos_curriculares: unknown;
  curso_personalizado: unknown;
  steps: { id: string; step_code: string; title: string; status: string }[];
  documents: { id: string; name: string | null; status: string; category: string | null }[];
};

export function angolaDateTimeInput(value: string | null): string {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const fields = new Intl.DateTimeFormat("en-GB", { timeZone: "Africa/Luanda", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(date);
  const read = (type: Intl.DateTimeFormatPartTypes) => fields.find(part => part.type === type)?.value;
  return `${read("year")}-${read("month")}-${read("day")}T${read("hour")}:${read("minute")}`;
}

export function parseAngolaDateTimeInput(value: string): string | null | undefined {
  if (!value) return null;
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) return undefined;
  const date = new Date(`${value}:00+01:00`);
  if (Number.isNaN(date.getTime()) || angolaDateTimeInput(date.toISOString()) !== value) return undefined;
  return date.toISOString();
}
