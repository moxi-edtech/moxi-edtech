"use client";

/**
 * Population preview for new price rules in the general price list, shown
 * in place before saving. Facts come only from the existing
 * fetchFinanceiroNewRuleImpact client (get_school_new_price_rule_impact);
 * this component adds no diagnosis, writer or polling. A slow or failed
 * check degrades to a calm message and never blocks saving: the existing
 * create-only writer revalidates scope and values when saving.
 */

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { getSetupStateAuthEpoch, getSetupStateRevision, subscribeSetupStateAuthEpoch, subscribeSetupStateRevision } from "@/lib/setupStateClient";
import {
  AssistErrorState,
  AssistImpactPreview,
  AssistLoading,
} from "@/components/assist/AssistExperience";
import { fetchFinanceiroNewRuleImpact } from "@/lib/financeiroTabelasClient";
import type { PriceRuleImpact } from "@/lib/financeiro/price-rule-impact";
import {
  newPriceRuleAssistImpact,
  newPriceRulePreviewKey,
  newPriceRulePreviewSummary,
  newPriceRulePreviewView,
  type NewPriceRulePreviewScope,
  type NewPriceRulePreviewStatus,
} from "@/lib/financeiro/new-price-rule-preview";

type PreviewResult = {
  status: NewPriceRulePreviewStatus;
  value?: PriceRuleImpact;
};

export default function NewPriceRuleImpactPreview({
  escolaId,
  sessionId,
  year,
  scopes,
}: {
  escolaId: string;
  sessionId: string;
  year: number;
  scopes: readonly NewPriceRulePreviewScope[];
}) {
  const [results, setResults] = useState<Record<string, PreviewResult>>({});
  const [attempt, setAttempt] = useState(0);
  const requestToken = useRef(0);
  const epoch=useSyncExternalStore(subscribeSetupStateAuthEpoch,getSetupStateAuthEpoch,()=>0);
  const revision=useSyncExternalStore(subscribeSetupStateRevision,getSetupStateRevision,()=>0);
  const scopesKey=JSON.stringify(scopes.map(({cursoId,classeId,label})=>({cursoId,classeId,label})));
  const [resultScope,setResultScope]=useState("");
  const queryScope=JSON.stringify([epoch,revision,escolaId,sessionId,year,scopesKey,attempt]);

  useEffect(() => {
    const token = ++requestToken.current;
    const current=JSON.parse(scopesKey) as NewPriceRulePreviewScope[];
    setResultScope(queryScope);
    if (!current.length || !sessionId) return;
    setResults(
      Object.fromEntries(
        current.map((scope) => [
          newPriceRulePreviewKey({ escolaId, sessionId, year, ...scope }),
          { status: "loading" as const },
        ]),
      ),
    );
    // Sequential, like the existing bulk save: one explicit check per new
    // rule, no burst and no polling. Each line settles on its own fact.
    void (async () => {
      for (const scope of current) {
        if (requestToken.current !== token || epoch!==getSetupStateAuthEpoch() || revision!==getSetupStateRevision()) return;
        const key = newPriceRulePreviewKey({ escolaId, sessionId, year, ...scope });
        let result: PreviewResult;
        try {
          const value = await fetchFinanceiroNewRuleImpact({
            escolaId,
            sessionId,
            year,
            cursoId: scope.cursoId,
            classeId: scope.classeId,
          });
          result = value ? { status: "ready", value } : { status: "unavailable" };
        } catch {
          result = { status: "unavailable" };
        }
        if (requestToken.current !== token || epoch!==getSetupStateAuthEpoch() || revision!==getSetupStateRevision()) return;
        setResults((old) => ({ ...old, [key]: result }));
      }
    })();
    return () => {
      requestToken.current++;
    };
  }, [escolaId, sessionId, year, scopesKey, epoch, revision, queryScope]);

  if (!scopes.length || !sessionId) return null;

  const lines = scopes.map((scope) => {
    const result = (resultScope===queryScope?results[
      newPriceRulePreviewKey({ escolaId, sessionId, year, ...scope })
    ]:undefined) ?? { status: "loading" as const };
    return { scope, result, view: newPriceRulePreviewView(result.status, result.value) };
  });
  const retry = () => setAttempt((value) => value + 1);

  if (lines.length === 1) {
    const { scope, result, view } = lines[0];
    if (view.kind === "loading") return <AssistLoading message={view.message} />;
    if (view.kind === "unavailable") {
      return (
        <AssistErrorState
          message={view.message}
          onRetry={retry}
          retryLabel="Verificar novamente"
        />
      );
    }
    const impact = newPriceRuleAssistImpact(scope.label, result.status, result.value);
    return impact ? (
      <div aria-live="polite">
        <AssistImpactPreview impact={impact} />
      </div>
    ) : null;
  }

  const anyUnavailable = lines.some((line) => line.view.kind === "unavailable");
  const anyLoading = lines.some((line) => line.view.kind === "loading");
  return (
    <div className="space-y-3" aria-live="polite">
      <AssistImpactPreview
        impact={{
          scope: "Regras novas",
          changes: [],
          note: newPriceRulePreviewSummary(lines.map((line) => line.view)),
        }}
      />
      <dl className="max-h-40 space-y-1.5 overflow-auto rounded-xl border border-border p-3 text-sm">
        {lines.map(({ scope, view }) => (
          <div
            key={scope.label + String(scope.cursoId) + String(scope.classeId)}
            className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5"
          >
            <dt className="min-w-0 break-words text-muted-foreground">{scope.label}</dt>
            <dd className="min-w-0 break-words text-right font-medium text-foreground">
              {view.kind === "ready"
                ? `${view.classesLabel} · ${view.enrollmentsLabel}`
                : view.kind === "empty"
                  ? "Sem classes abrangidas neste momento"
                  : view.kind === "loading"
                    ? "A verificar…"
                    : "Não foi possível confirmar"}
            </dd>
          </div>
        ))}
      </dl>
      {anyUnavailable && !anyLoading ? (
        <AssistErrorState
          message="As regras sem confirmação podem ser guardadas na mesma; os valores são confirmados ao guardar."
          onRetry={retry}
          retryLabel="Verificar novamente"
        />
      ) : null}
    </div>
  );
}
