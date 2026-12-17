/** Canonical locations for institutional academic navigation.
 * Legacy links resolve to these same workspaces; this registry never grants access.
 */
export const ACADEMIC_WORKSPACE_ROUTES = {
  agenda: "/operacoes/calendario",
  calendario: "/operacoes/configuracoes/calendario",
  avaliacao: "/operacoes/configuracoes/avaliacao",
  fluxos: "/operacoes/configuracoes/fluxos",
  notas: "/operacoes/notas",
  fecho: "/operacoes/academico/fechamento-academico",
  prontidao: "/operacoes/academico/fechamento-academico/cockpit",
  pendencias: "/operacoes/academico/fechamento-academico/sanidade",
  anual: "/admin/operacoes-academicas/wizard",
} as const;

export const academicWorkspaceHref = (school: string, route: keyof typeof ACADEMIC_WORKSPACE_ROUTES) =>
  "/escola/" + school + ACADEMIC_WORKSPACE_ROUTES[route];
