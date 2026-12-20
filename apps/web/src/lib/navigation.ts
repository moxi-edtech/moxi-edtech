/**
 * Helper to build canonical portal URLs.
 * Ensures we stay within the /escola/[slug] tree to avoid remounts.
 */
export function buildPortalHref(escolaSlug: string | null | undefined, path: string) {
  if (!escolaSlug) return path;

  // APIs legadas/SQL podem devolver um caminho já prefixado com /escola/{uuid},
  // enquanto a navegação web usa o slug. Normalizamos ambos para um único
  // prefixo antes de aplicar o contexto do portal.
  const prefixedSchoolPath = path.match(/^\/escola\/[^/]+(\/.*)?$/);
  if (prefixedSchoolPath) {
    path = prefixedSchoolPath[1] || "/";
  }
  
  // If path already starts with /escola/[slug], return it
  if (path.startsWith(`/escola/${escolaSlug}`)) {
    return path;
  }

  // Ensure path starts with /
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  
  return `/escola/${escolaSlug}${normalizedPath}`;
}

export function isOperacoesContext(pathname: string | null | undefined) {
  return /^\/(?:escola\/[^/]+\/)?operacoes(?:\/|$)/.test(pathname ?? "");
}

export function toContextualPortalPath(path: string, pathname: string | null | undefined) {
  if (!isOperacoesContext(pathname)) return path;

  const [rawPath, query = ""] = path.split("?");
  const suffix = query ? `?${query}` : "";

  const directPrefixes: Array<[string, string]> = [
    ["/admin/dashboard", "/operacoes/dashboard"],
    ["/admin/configuracoes", "/operacoes/configuracoes"],
    ["/admin/professores", "/operacoes/professores"],
    ["/secretaria/professores", "/operacoes/professores"],
    ["/admin/turmas", "/operacoes/turmas"],
    ["/admin/alunos", "/operacoes/alunos"],
    ["/admin/avisos", "/operacoes/avisos"],
    ["/admin/comunicacao/whatsapp", "/operacoes/comunicacao/whatsapp"],
    ["/admin/comunicacao", "/operacoes/comunicacao"],
    ["/admin/migracao/pautas", "/operacoes/migracao/pautas"],
    ["/admin/migracao", "/operacoes/migracao/alunos"],
    ["/admin/operacoes-academicas", "/operacoes/academico"],
    ["/secretaria/admissoes", "/operacoes/admissoes"],
    ["/secretaria/alunos", "/operacoes/alunos"],
    ["/secretaria/turmas", "/operacoes/turmas"],
    ["/secretaria/classes", "/operacoes/classes"],
    ["/secretaria/matriculas", "/operacoes/matriculas"],
    ["/secretaria/rematricula", "/operacoes/rematricula"],
    ["/secretaria/calendario", "/operacoes/calendario"],
    ["/secretaria/documentos-oficiais", "/operacoes/documentos-oficiais"],
    ["/secretaria/documentos", "/operacoes/documentos"],
    ["/secretaria/provas", "/operacoes/provas"],
    ["/secretaria/operacoes-academicas", "/operacoes/academico"],
    ["/secretaria/importacoes", "/operacoes/importacoes"],
    ["/secretaria/exportacoes", "/operacoes/exportacoes"],
    ["/secretaria/relatorios", "/operacoes/relatorios"],
    ["/secretaria/fecho", "/operacoes/fecho"],
    ["/secretaria/recebimentos", "/operacoes/recebimentos"],
    ["/secretaria/acesso-alunos", "/operacoes/acesso-alunos"],
    ["/secretaria/acesso", "/operacoes/acessos"],
    ["/secretaria/alertas", "/operacoes/alertas"],
    ["/secretaria/migracao", "/operacoes/migracao"],
    ["/horarios", "/operacoes/horarios"],
    ["/financeiro/radar", "/operacoes/radar"],
    ["/financeiro/turmas-alunos", "/operacoes/turmas-alunos"],
    ["/financeiro", "/operacoes/financeiro"],
  ];

  for (const [from, to] of directPrefixes) {
    if (rawPath === from || rawPath.startsWith(`${from}/`)) {
      return `${rawPath.replace(from, to)}${suffix}`;
    }
  }

  if (rawPath === "/secretaria") {
    return `/operacoes/dashboard${suffix}`;
  }

  if (rawPath === "/admin") {
    return `/operacoes/dashboard${suffix}`;
  }

  return path;
}

export function buildContextualPortalHref(
  escolaSlug: string | null | undefined,
  path: string,
  pathname: string | null | undefined,
) {
  const prefixedSchoolPath = path.match(/^\/escola\/[^/]+(\/.*)?$/);
  const normalizedPath = prefixedSchoolPath ? (prefixedSchoolPath[1] || "/") : path;
  return buildPortalHref(escolaSlug, toContextualPortalPath(normalizedPath, pathname));
}

export function getEscolaParamFromPath(pathname: string | null | undefined) {
  if (!pathname) return null;
  const match = pathname.match(/^\/escola\/([^/]+)/);
  return match?.[1] ?? null;
}

/**
 * Preserva escola, educando e ano letivo ao navegar entre módulos do aluno.
 * Não transporta parâmetros operacionais de outras páginas nem o studentId de APIs.
 */
export function buildStudentPortalHref(
  pathname: string | null | undefined,
  search: string | null | undefined,
  target: string,
): string {
  const separator = target.indexOf("?");
  const path = separator >= 0 ? target.slice(0, separator) : target;
  const params = new URLSearchParams(separator >= 0 ? target.slice(separator + 1) : "");
  const current = new URLSearchParams((search ?? "").replace(/^\?/, ""));

  for (const key of ["aluno", "ano_letivo_id"] as const) {
    const value = current.get(key);
    if (value && !params.has(key)) params.set(key, value);
  }

  const href = buildPortalHref(getEscolaParamFromPath(pathname), path);
  const query = params.toString();
  return query ? `${href}?${query}` : href;
}

/** Navigation between the existing financial workspaces. Only carry the academic
 * year, never unrelated filters, IDs or a relative path from the current URL. */
export function buildFinancialWorkspaceHref(
  escola: string | null | undefined,
  workspace: "radar" | "turmas-alunos" | "cobrancas",
  pathname: string | null | undefined,
  academicYearId?: string | null,
): string {
  const secretary = /^\/(?:escola\/[^/]+\/)?secretaria(?:\/|$)/.test(pathname ?? "");
  const href = secretary
    ? buildPortalHref(escola, workspace === "radar" ? "/secretaria/radar" : workspace === "cobrancas" ? "/secretaria/propinas" : "/secretaria/turmas-alunos")
    : buildContextualPortalHref(escola, "/financeiro/" + workspace, pathname);
  if (!academicYearId) return href;
  return href + "?" + new URLSearchParams({ ano_letivo_id: academicYearId }).toString();
}
