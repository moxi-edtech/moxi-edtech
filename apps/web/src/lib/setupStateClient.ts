"use client";

import { buildContextualPortalHref } from "@/lib/navigation";

import type { SetupBadges, OperationalReadiness, SetupBlocker } from "@/lib/setupStateContract";
export type { SetupBadges, OperationalReadiness } from "@/lib/setupStateContract";
export { setupProgressFromBadges } from "@/lib/setupStateContract";

export type OperationalBlockerAction =
  | { kind: "link"; label: string; href: string }
  | { kind: "auto"; label: string; action: "teachers" | "horarios" };

type SetupStateResponse = {
  ok: boolean;
  data?: {
    escola_id?: string;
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
const schoolAliases = new Map<string, string>();
let actorScope: string | null | undefined;
let authEpoch = 0;
const authListeners = new Set<() => void>();
export const getSetupStateAuthEpoch = () => authEpoch;
export function subscribeSetupStateAuthEpoch(listener: () => void) {
  authListeners.add(listener);
  return () => { authListeners.delete(listener); };
}
/** Driven by the existing AppShell auth listener, not another auth request. */
export function setSetupStateAuthScope(scope: string | null, force = false) {
  if (scope === actorScope && !force) return false;
  const previouslyKnown = actorScope !== undefined;
  actorScope = scope;
  invalidateSetupStateCache();
  if (previouslyKnown || force) {
    authEpoch += 1;
    for (const listener of authListeners) listener();
  }
  return true;
}

export async function fetchSetupState(escolaIdOrSlug: string): Promise<SetupStateResponse> {
  const requestedKey = String(escolaIdOrSlug ?? "").trim();
  const key = schoolAliases.get(requestedKey) ?? requestedKey;
  if (!key) return { ok: false, error: "Missing escola id" };

  const cached = cache.get(key);
  if (cached && cached.expiresAt > Date.now()) return cached.value;

  const current = inFlight.get(key);
  if (current) return current;

  const requestEpoch = authEpoch;
  const request: Promise<SetupStateResponse> = fetch(`/api/escola/${encodeURIComponent(key)}/admin/setup/state`, { cache: "no-store" })
    .then(async (res) => {
      const json = (await res.json().catch(() => null)) as SetupStateResponse | null;
      if (requestEpoch !== authEpoch) return { ok: false, error: "UNAUTHORIZED" };
      if (res.status === 401) return { ok: false, error: "UNAUTHORIZED" };
      if (!res.ok) {
        const result = { ok: false, error: json?.error ?? "Erro ao carregar setup" } as SetupStateResponse;
        if (inFlight.get(key) === request) cache.set(key, { value: result, expiresAt: Date.now() + 1_000 });
        return result;
      }
      const result = { ok: true, data: json?.data } as SetupStateResponse;
      if (inFlight.get(key) === request) {
        cache.set(key, { value: result, expiresAt: Date.now() + SETUP_STATE_TTL_MS });
        const canonical = result.data?.escola_id;
        if (canonical) {
          schoolAliases.set(requestedKey, canonical);
          schoolAliases.set(key, canonical);
          cache.set(canonical, { value: result, expiresAt: Date.now() + SETUP_STATE_TTL_MS });
        }
      }
      return result;
    })
    .finally(() => {
      if (inFlight.get(key) === request) inFlight.delete(key);
    });

  inFlight.set(key, request);
  return request;
}

export function invalidateSetupStateCache(escolaIdOrSlug?: string) {
  const key = String(escolaIdOrSlug ?? "").trim();
  if (!key) {
    cache.clear();
    inFlight.clear();
    schoolAliases.clear();
    return;
  }
  const canonical = schoolAliases.get(key) ?? key;
  const keys = new Set([key, canonical]);
  for (const [alias, id] of schoolAliases) if (id === canonical) keys.add(alias);
  for (const alias of keys) {
    cache.delete(alias);
    inFlight.delete(alias);
  }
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
