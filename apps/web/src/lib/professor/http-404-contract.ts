export const HTTP_404_ACTIONS = ["HTTP_404_PAGE", "HTTP_404_API_ENDPOINT", "HTTP_404_API_RESOURCE"] as const;
export type Http404Action = typeof HTTP_404_ACTIONS[number];
export const PROFESSOR_RESOURCE_404_ROUTES = [
  "/api/professor/atividades/[id]",
  "/api/professor/atividades/[id]/entregas/[entregaId]",
  "/api/professor/materiais-pedagogicos/[id]",
  "/api/professor/pedagogia/interventions",
  "/api/professor/aulas/finalizar",
  "/api/professor/aulas/iniciar",
  "/api/professor/pauta",
  "/api/professor/periodos",
  "/api/professor/planos-aula",
  "/api/professor/presencas",
  "/api/professor/profile",
  "/api/professor/turmas/[id]/horario"
] as const;
export const HTTP_404_PAGE_ROUTES = ["/professor/[...unmatched]", "/escola/[id]/professor/[...unmatched]"] as const;
export const HTTP_404_API_FALLBACK = "/api/professor/[...unmatched]";
export function isHttp404Route(action: unknown, route: unknown): action is Http404Action {
  if (typeof route !== "string") return false;
  if (action === "HTTP_404_PAGE") return HTTP_404_PAGE_ROUTES.some(r => r === route);
  if (action === "HTTP_404_API_ENDPOINT") return route === HTTP_404_API_FALLBACK;
  if (action === "HTTP_404_API_RESOURCE") return PROFESSOR_RESOURCE_404_ROUTES.some(r => r === route);
  return false;
}
export const HTTP_404_LABELS: Record<Http404Action, string> = {
  HTTP_404_PAGE: "Página inexistente",
  HTTP_404_API_ENDPOINT: "Endpoint inexistente",
  HTTP_404_API_RESOURCE: "Recurso não encontrado ou não visível",
};
export const isCorrelationId = (value: unknown): value is string =>
  typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
