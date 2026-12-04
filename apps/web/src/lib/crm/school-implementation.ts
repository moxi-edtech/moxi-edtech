export function schoolTrackingUrl(token: unknown): string | null {
  if (typeof token !== "string") return null;
  const normalized = token.trim().toUpperCase();
  if (!/^[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(normalized)) return null;
  return `https://app.klasse.ao/onboarding/acompanhar/${normalized}`;
}

export const schoolIntakeUrl = "https://app.klasse.ao/onboarding";

export type SchoolImplementation = {
  id: string;
  status: "pendente" | "em_configuracao" | "activo" | "cancelado";
  updated_at: string | null;
  ano_letivo: string | null;
  estrutura_conferida_em: string | null;
  public_url: string | null;
  financeiro: unknown;
  condicoes_publicadas: unknown;
  cursos_curriculares: unknown;
  curso_personalizado: unknown;
  steps: { id: string; title: string; status: string }[];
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
