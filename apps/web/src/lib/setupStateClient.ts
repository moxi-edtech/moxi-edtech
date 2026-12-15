"use client";

import { buildContextualPortalHref } from "@/lib/navigation";

import type { SetupBadges, OperationalReadiness, SetupBlocker } from "@/lib/setupStateContract";
export type { SetupBadges, OperationalReadiness } from "@/lib/setupStateContract";
export { setupProgressFromBadges } from "@/lib/setupStateContract";

export type OperationalBlockerAction =
  | { kind: "link"; label: string; href: string }
  | { kind: "auto"; label: string; action: "teachers" | "horarios" };

export type SetupStateResponse = {
  ok: boolean;
  data?: {
    escola_id?: string;
    actor_id?: string;
    ano_letivo_id?: string | null;
    ano_letivo_ativo?: boolean;
    stage?: string;
    next_action?: { key?: string; label?: string; href?: string };
    blockers?: SetupBlocker[];
    ano_letivo?: number | null;
    badges?: SetupBadges;
    completion_percent?: number;
    onboarding_finalizado?: boolean;
    needs_academic_setup?: boolean;
    operational_readiness?: OperationalReadiness | null;
    operational_readiness_unavailable?: boolean;
  };
  error?: string;
};

const inFlight = new Map<string, Promise<SetupStateResponse>>();
const cache = new Map<string, { expiresAt: number; value: SetupStateResponse }>();
const SETUP_STATE_TTL_MS = 10_000;
const MAX_CACHE_ENTRIES = 24;
const schoolAliases = new Map<string, string>();
let actorScope: string | null | undefined;
let actorId: string | null = null;
let authEpoch = 0;
let revision = 0;
const authListeners = new Set<() => void>();
const stateListeners = new Set<() => void>();
export const getSetupStateAuthEpoch = () => authEpoch;
export const getSetupStateRevision = () => revision;
export function subscribeSetupStateAuthEpoch(listener: () => void) {
  authListeners.add(listener);
  return () => { authListeners.delete(listener); };
}
export function subscribeSetupStateRevision(listener: () => void) {
  stateListeners.add(listener);
  return () => { stateListeners.delete(listener); };
}
/** Driven by the existing AppShell auth listener; no extra identity lookup. */
export function setSetupStateAuthScope(scope: string | null, force = false, verifiedActorId: string | null = null) {
  if (scope === actorScope && verifiedActorId === actorId && !force) return false;
  actorScope = scope;
  actorId = verifiedActorId;
  authEpoch += 1;
  invalidateSetupStateCache();
  for (const listener of authListeners) listener();
  return true;
}
function cacheKey(school: string, session: string | null) {
  return JSON.stringify([actorScope ?? null, school, session]);
}
function remember(key: string, value: SetupStateResponse, ttl: number) {
  if (actorScope == null) return; // never retain a pre-authentication response
  cache.delete(key);
  cache.set(key, { value, expiresAt: Date.now() + ttl });
  while (cache.size > MAX_CACHE_ENTRIES) cache.delete(cache.keys().next().value!);
}

/** Explicit session identity is never aliased to the active-year default. */
export async function fetchSetupState(escolaIdOrSlug: string, anoLetivoId: string | null = null): Promise<SetupStateResponse> {
  const requestedSchool = String(escolaIdOrSlug ?? "").trim();
  const school = schoolAliases.get(requestedSchool) ?? requestedSchool;
  const session = anoLetivoId?.trim().toLowerCase() || null;
  if (!school) return { ok: false, error: "Missing escola id" };
  if (actorScope === null) return { ok: false, error: "UNAUTHORIZED" };
  const key = cacheKey(school, session);
  const cached = cache.get(key);
  if (cached && cached.expiresAt > Date.now()) return cached.value;
  const current = inFlight.get(key);
  if (current) return current;
  const requestEpoch = authEpoch;
  const expectedActor = actorId;
  const query = session ? "?" + new URLSearchParams({ ano_letivo_id: session }) : "";
  const request: Promise<SetupStateResponse> = fetch(`/api/escola/${encodeURIComponent(school)}/admin/setup/state${query}`, { cache: "no-store" })
    .then(async res => {
      const json = (await res.json().catch(() => null)) as SetupStateResponse | null;
      if (requestEpoch !== authEpoch) return { ok: false, error: "UNAUTHORIZED" };
      if (inFlight.get(key) !== request) return { ok: false, error: "STALE_SCOPE" };
      if (res.status === 401) return { ok: false, error: "UNAUTHORIZED" };
      if (!res.ok || !json?.ok || !json.data) {
        const result: SetupStateResponse = { ok: false, error: json?.error ?? "Erro ao carregar setup" };
        remember(key, result, 1_000);
        return result;
      }
      const canonical = json.data.escola_id;
      if (!canonical || ((schoolAliases.has(requestedSchool) || /^[0-9a-f-]{36}$/i.test(school)) && canonical.toLowerCase() !== school.toLowerCase()) ||
          (expectedActor !== null && json.data.actor_id !== expectedActor) ||
          (session !== null && json.data.ano_letivo_id !== session)) return { ok: false, error: "STALE_SCOPE" };
      const result: SetupStateResponse = { ok: true, data: json.data };
      if (actorScope !== undefined) {
        schoolAliases.set(requestedSchool, canonical);
        schoolAliases.set(school, canonical);
        remember(key, result, SETUP_STATE_TTL_MS);
        remember(cacheKey(canonical, session), result, SETUP_STATE_TTL_MS);
      }
      return result;
    }).finally(() => { if (inFlight.get(key) === request) inFlight.delete(key); });
  inFlight.set(key, request);
  return request;
}

export function invalidateSetupStateCache(escolaIdOrSlug?: string) {
  const school = String(escolaIdOrSlug ?? "").trim();
  if (!school) {
    cache.clear(); inFlight.clear(); schoolAliases.clear();
  } else {
    const canonical = schoolAliases.get(school) ?? school;
    // Remove every annual scope for this school, including alias requests in flight.
    for (const map of [cache, inFlight]) for (const key of map.keys()) {
      const [, entrySchool] = JSON.parse(key) as [string | null,string,string | null];
      if ((schoolAliases.get(entrySchool) ?? entrySchool) === canonical || (map === inFlight && !schoolAliases.has(entrySchool))) map.delete(key);
    }
  }
  revision += 1;
  for (const listener of stateListeners) listener();
}

export function getOperationalBlockerAction(
  escolaParam: string | null | undefined,
  blocker?: NonNullable<OperationalReadiness["blockers"]>[number],
  pathname?: string | null
): OperationalBlockerAction | null {
  if (!blocker || !escolaParam) return null;
  const portalHref = (path: string) => buildContextualPortalHref(escolaParam, path, pathname);

  if (blocker.fix_cta?.href) {
    return {
      kind: "link",
      label: blocker.fix_cta.label || "Abrir correção",
      href: portalHref(blocker.fix_cta.href),
    };
  }

  switch (blocker.code) {
    case "TEAM_ADMIN_MISSING":
      return { kind: "link", label: "Gerir funcionários", href: portalHref("/admin/funcionarios") };
    case "TEAM_TEACHERS_MISSING":
      return { kind: "link", label: "Cadastrar professores", href: portalHref("/admin/professores") };
    case "TEAM_TEACHER_CONSISTENCY":
    case "TEACHER_ASSIGNMENT_INCONSISTENCY":
    case "PORTAL_PROFESSOR_BLOCKED":
      return { kind: "auto", label: "Auto-atribuir professores", action: "teachers" };
    case "HORARIOS_SLOTS_MISSING":
    case "HORARIOS_PUBLISH_MISSING":
      return { kind: "auto", label: "Auto-gerar horários", action: "horarios" };
    case "FINANCE_START_PENDING":
    case "FINANCE_ZERO_PRICE_REVIEW":
    case "FINANCE_PRICING_MISSING":
      return { kind: "link", label: "Configurar taxas e propinas", href: portalHref("/financeiro/tabelas-mensalidade") };
    case "FINANCE_IBAN_MISSING":
      return { kind: "link", label: "Configurar dados bancários", href: portalHref("/admin/configuracoes/identidade") };
    case "FINANCE_CONFIG_MISSING":
      return { kind: "link", label: "Abrir financeiro", href: portalHref("/admin/configuracoes/financeiro") };
    case "PORTAL_ALUNO_DISABLED":
    case "SCHOOL_STATUS_BLOCKED":
      return null; // School-wide enablement remains a platform-admin action.
    case "ONBOARDING_NOT_FINISHED":
      return { kind: "link", label: "Concluir configuração", href: portalHref("/admin/configuracoes?setup=wizard") };
    case "STUDENTS_MISSING":
      return { kind: "link", label: "Importar alunos", href: portalHref("/admin/migracao") };
    case "ACADEMIC_COURSES_MISSING":
      return { kind: "link", label: "Gerir oferta formativa", href: portalHref("/admin/configuracoes/estrutura") };
    case "ACADEMIC_ROOMS_REVIEW":
      return { kind: "link", label: "Conferir turmas e salas", href: portalHref("/admin/turmas") };
    case "ACADEMIC_OFFER_CURRICULUM_MISSING":
    case "NO_CURRICULO_DRAFT":
    case "NO_CURRICULO_PUBLISHED":
    case "NO_TURMAS":
    case "TURMAS_MISSING_DISCIPLINAS":
    case "ACADEMIC_CURRICULUM_UNPUBLISHED":
    case "ACADEMIC_TURMAS_INVALID":
      return { kind: "link", label: "Abrir turmas e currículo", href: portalHref("/admin/configuracoes/turmas") };
    case "CONFIGURE_ANO_LETIVO":
    case "NO_ACTIVE_ANO_LETIVO":
    case "PERIODOS_INVALID":
    case "PERIODOS_OVERLAP":
    case "PESOS_NOT_100":
    case "ACADEMIC_YEAR_MISSING":
    case "ACADEMIC_PERIODS_INVALID":
      return { kind: "link", label: "Abrir calendário", href: portalHref("/admin/configuracoes/calendario") };
    case "NO_AVALIACAO_MODEL":
    case "ACADEMIC_EVALUATION_MISSING":
      return { kind: "link", label: "Abrir avaliação", href: portalHref("/admin/configuracoes/avaliacao") };
    default:
      return { kind: "link", label: "Ver painel do sistema", href: portalHref("/admin/configuracoes/sistema") };
  }
}

/** Navigation for a blocker, without triggering any write or auto-resolution. */
export function getOperationalBlockerLink(escolaParam: string | null | undefined, blocker: SetupBlocker, pathname?: string | null) {
  const action = getOperationalBlockerAction(escolaParam, blocker, pathname);
  if (action?.kind === "link") return action;
  if (action?.kind !== "auto") return null;
  const path = action.action === "teachers" ? "/admin/professores" : blocker.code === "HORARIOS_SLOTS_MISSING" ? "/horarios/slots" : "/horarios/quadro";
  return { kind: "link" as const, label: action.action === "teachers" ? "Gerir professores" : "Gerir horários", href: buildContextualPortalHref(escolaParam, path, pathname) };
}
