"use client";
import { PORTAL_PAGE_HORIZONTAL_INSET } from "@/lib/layout/portal-page";

import { useState, useEffect, use, useCallback, useSyncExternalStore } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { toast } from "sonner";

import AcademicSetupWizard from "@/components/escola/onboarding/AcademicSetupWizard";
import AuthRequiredNotice from "@/components/escola/settings/AuthRequiredNotice";
import SettingsHub from "@/components/escola/settings/SettingsHub";
import { PendencyOverview } from "@/components/escola/settings/PendencyOverview";
import { useOperationalResolution } from "@/components/escola/settings/OperationalResolutionHost";
import { useEscolaId } from "@/hooks/useEscolaId";
import {
  fetchSetupState,
  invalidateSetupStateCache,
  getSetupStateAuthEpoch, subscribeSetupStateAuthEpoch, getSetupStateRevision, subscribeSetupStateRevision,
  type SetupStateResponse,
} from "@/lib/setupStateClient";
import { buildContextualPortalHref } from "@/lib/navigation";
import { contextualQueueCodes } from "@/lib/setupContextualResolution";
import { SURFACE_ROLES, deriveModulePendencyStates, derivePendencyPresentation, type FeeVisibility } from "@/lib/config/hubStateConsolidation";
import { feeConfigurationReviews, operationalFeeConfiguration, type OperationalFeeConfiguration } from "@/lib/setupStateContract";

type Props = { params: Promise<{ id: string }> };
type SetupData = NonNullable<SetupStateResponse["data"]>;

function mapSetupActionKeyToWizardStep(actionKey?: string | null) {
  switch (actionKey) {
    case "CONFIGURE_ANO_LETIVO":
    case "CONFIGURE_PERIODOS":
      return 1;
    case "CONFIGURE_AVALIACAO":
      return 2;
    case "APPLY_PRESET":
    case "PUBLISH_CURRICULO":
      return 3;
    case "RUN_VALIDATION":
    case "GENERATE_TURMAS":
      return 5;
    default:
      return null;
  }
}

export default function ConfiguracoesPage(props: Props) {
  const { id } = use(props.params);
  const epoch = useSyncExternalStore(subscribeSetupStateAuthEpoch, getSetupStateAuthEpoch, () => 0);
  return <ConfiguracoesScope key={JSON.stringify([id, epoch])} {...props} />;
}

function ConfiguracoesScope({ params }: Props) {
  const resolvedParams = use(params);
  const escolaId = resolvedParams.id;
  const searchParams = useSearchParams();
  const pathname = usePathname();
  const { escolaSlug } = useEscolaId();
  const escolaParam = escolaId && escolaId !== "null" ? escolaId : (escolaSlug ?? escolaId);
  const host = useOperationalResolution();

  const revision = useSyncExternalStore(subscribeSetupStateRevision, getSetupStateRevision, () => 0);
  const [statusLoading, setStatusLoading] = useState(true);
  const [forceWizard, setForceWizard] = useState(false);
  const [showChecklist, setShowChecklist] = useState(false);
  const [authRequired, setAuthRequired] = useState(false);
  const [data, setData] = useState<SetupData | null>(null);

  // One canonical snapshot feeds Hub, Estado and Assist: no second diagnosis.
  const load = useCallback(async (cancelled: () => boolean = () => false) => {
    if (!escolaParam) return;
    setStatusLoading(true);
    try {
      const res = await fetchSetupState(escolaParam);
      if (cancelled()) return;
      if (!res.ok && res.error === "UNAUTHORIZED") {
        setAuthRequired(true);
        setData(null);
        return;
      }
      setAuthRequired(false);
      setData(res.ok ? res.data ?? null : null);
    } catch {
      if (!cancelled()) setData(null);
    } finally {
      if (!cancelled()) setStatusLoading(false);
    }
  }, [escolaParam]);

  useEffect(() => {
    let cancelled = false;
    void load(() => cancelled);
    return () => { cancelled = true; };
  }, [load, revision]);

  // Same optional-fee facts Estado reads, so Hub and Estado count the same
  // suggestions/visibility for the same snapshot. Permission is visibility,
  // never a pendency; unavailable is never ready.
  const [feeFacts, setFeeFacts] = useState<OperationalFeeConfiguration | null>(null);
  const [feeVisibility, setFeeVisibility] = useState<FeeVisibility>("idle");
  const feeSchool = data?.escola_id;
  const feeYear = data?.ano_letivo;
  const feeSession = data?.ano_letivo_id;
  const feeActive = data?.ano_letivo_ativo === true;
  useEffect(() => {
    setFeeFacts(null);
    setFeeVisibility("idle");
    if (!feeSchool || !feeSession || feeYear == null || !feeActive) return;
    const controller = new AbortController();
    setFeeVisibility("loading");
    const query = new URLSearchParams({ escola_id: feeSchool, session_id: feeSession, ano_letivo: String(feeYear), fee_review: "1" });
    fetch("/api/financeiro/tabelas?" + query, { cache: "no-store", signal: controller.signal })
      .then(async (response) => {
        const body = await response.json().catch(() => null);
        if (controller.signal.aborted) return;
        if (response.status === 403) { setFeeVisibility("denied"); return; }
        const facts = response.ok ? operationalFeeConfiguration(body, feeSchool, feeYear) : null;
        setFeeFacts(facts);
        setFeeVisibility(facts ? "ready" : "unavailable");
      })
      .catch(() => { if (!controller.signal.aborted) setFeeVisibility("unavailable"); });
    return () => controller.abort();
  }, [feeSchool, feeSession, feeYear, feeActive, revision]);
  const feeSuggestionCount = feeVisibility === "ready" ? feeConfigurationReviews(feeFacts).length : 0;

  const cameFromPublicOnboarding = searchParams?.get("source") === "public-onboarding";
  const requestedWizardView = searchParams?.get("setup") === "wizard";
  const requestedStep = Number(searchParams?.get("step") || "");
  const setupComplete = Boolean(data && (data.onboarding_finalizado || data.needs_academic_setup === false));
  const readOnly = data?.ano_letivo_id != null && data.ano_letivo_ativo !== true;
  const presentation = derivePendencyPresentation({
    badges: data?.badges,
    blockers: data?.blockers,
    readiness: data?.operational_readiness,
    readOnly,
    feeVisibility,
    feeSuggestionCount,
  });
  const moduleStates = deriveModulePendencyStates(presentation);
  const queueCodes = host?.available && !readOnly ? contextualQueueCodes(data ?? undefined) : [];
  const nextActionWizardStep = mapSetupActionKeyToWizardStep(data?.next_action?.key);
  const suggestedWizardStep =
    Number.isFinite(requestedStep) && requestedStep >= 1 && requestedStep <= 5
      ? requestedStep
      : nextActionWizardStep ?? 1;
  const nextActionHref = data?.next_action?.href
    ? buildContextualPortalHref(escolaParam, data.next_action.href, pathname)
    : null;
  const stepLabel = `${presentation.steps.completed} de ${presentation.steps.total} passos`;
  const estadoHref = buildContextualPortalHref(escolaParam, "/admin/configuracoes/sistema", pathname);

  useEffect(() => {
    if (data && (cameFromPublicOnboarding || requestedWizardView) && !setupComplete) {
      setForceWizard(true);
    }
  }, [cameFromPublicOnboarding, requestedWizardView, setupComplete, data]);

  if (authRequired) {
    const nextPath = buildContextualPortalHref(escolaParam, "/admin/configuracoes", pathname);
    return (
      <div className="flex min-h-full items-center justify-center bg-background px-6">
        <AuthRequiredNotice
          nextPath={nextPath}
          description="Não foi possível carregar as configurações porque você não está autenticado."
        />
      </div>
    );
  }

  if (forceWizard) {
    return (
      <div className="min-h-full bg-muted">
        {cameFromPublicOnboarding && (
          <div className={`${PORTAL_PAGE_HORIZONTAL_INSET} pt-6`}>
            <div className="mb-4 rounded-2xl border border-emerald-100 bg-emerald-50 p-5 text-foreground shadow-sm">
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <div className="text-[11px] font-bold uppercase tracking-[0.18em] text-emerald-700">Continuação do onboarding</div>
                  <div className="mt-1 text-base font-semibold text-foreground">Você já caiu no passo certo do setup interno.</div>
                  <div className="mt-1 text-sm text-foreground/80">
                    Siga o assistente abaixo para concluir o próximo passo real da escola sem voltar ao portal público.
                  </div>
                </div>
                <div className="rounded-full bg-card px-3 py-1.5 text-xs font-semibold text-emerald-700 shadow-sm dark:text-emerald-300">
                  {statusLoading ? "A carregar progresso..." : `Setup interno: ${stepLabel}`}
                </div>
              </div>
            </div>
          </div>
        )}
        {setupComplete && (
          <div className={`${PORTAL_PAGE_HORIZONTAL_INSET} pt-6`}>
            <button
              type="button"
              onClick={() => setForceWizard(false)}
              className="flex min-h-11 items-center gap-2 text-xs font-bold text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-klasse-gold/30"
            >
              ← Voltar ao menu
            </button>
          </div>
        )}
        <AcademicSetupWizard
          escolaId={escolaParam}
          initialStep={suggestedWizardStep}
          onComplete={async () => {
            invalidateSetupStateCache(escolaParam);
            setForceWizard(false);
            await load();
          }}
        />
      </div>
    );
  }

  // Primary action: resolve in place when the Assist queue can, continue the
  // guided setup while onboarding is incomplete, otherwise no fake action.
  const primary = readOnly
    ? {}
    : queueCodes.length > 0
      ? {
          primaryLabel: queueCodes.length > 1 ? `Resolver em sequência com o Assist (${queueCodes.length})` : "Resolver agora com o Assist",
          onPrimary: () => {
            if (!host?.open(queueCodes, { queue: queueCodes.length > 1 })) {
              toast.info("Conclua a operação aberta antes de resolver estas pendências.");
            }
          },
        }
      : !setupComplete
        ? nextActionWizardStep !== null || !nextActionHref
          ? { primaryLabel: data?.next_action?.label ?? "Continuar configuração", onPrimary: () => setForceWizard(true) }
          : { primaryLabel: data?.next_action?.label ?? "Continuar configuração", primaryHref: nextActionHref }
        : {};

  return (
    <div className="min-h-full bg-muted">
      <div className={`${PORTAL_PAGE_HORIZONTAL_INSET} pt-6`}>
        <header className="mb-4">
          <h1 className="text-3xl font-bold tracking-tight text-foreground">{SURFACE_ROLES.hub.title}</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {SURFACE_ROLES.hub.purpose} O {SURFACE_ROLES.estado.title} diagnostica o que falta e porquê; o {SURFACE_ROLES.assist.title} resolve no lugar.
          </p>
        </header>
        {cameFromPublicOnboarding && (
          <div className="mb-4 rounded-2xl border border-emerald-100 bg-emerald-50 p-5 text-foreground shadow-sm">
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <div className="text-[11px] font-bold uppercase tracking-[0.18em] text-emerald-700">Continuação do onboarding</div>
                <div className="mt-1 text-base font-semibold text-foreground">Você saiu do portal público e entrou no hub interno da escola.</div>
                <div className="mt-1 text-sm text-foreground/80">
                  A partir daqui, conclua o setup académico e operacional usando o próximo passo guiado abaixo.
                </div>
              </div>
              <div className="rounded-full bg-card px-3 py-1.5 text-xs font-semibold text-emerald-700 shadow-sm">
                {statusLoading ? "A carregar progresso..." : `Setup interno: ${stepLabel}`}
              </div>
            </div>
          </div>
        )}
        <PendencyOverview
          presentation={presentation}
          loading={statusLoading && !data}
          secondaryHref={estadoHref}
          secondaryLabel={SURFACE_ROLES.estado.actionLabel}
          secondaryTitle={SURFACE_ROLES.estado.purpose}
          showChecklist={showChecklist}
          onToggleChecklist={() => setShowChecklist((prev) => !prev)}
          {...primary}
        />
      </div>
      <SettingsHub escolaId={escolaParam} onOpenWizard={() => setForceWizard(true)} moduleStates={moduleStates} />
    </div>
  );
}
