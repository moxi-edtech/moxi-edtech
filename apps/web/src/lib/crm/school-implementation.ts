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
