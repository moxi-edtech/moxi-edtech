"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { ChevronRight } from "lucide-react";
import { FinancialPortalLink as Link } from "@/components/layout/FinancialPortalLink";
import { buildPortalHref, getEscolaParamFromPath } from "@/lib/navigation";
import { useOperationalResolution } from "@/components/escola/settings/OperationalResolutionHost";
import { getSetupStateAuthEpoch, subscribeSetupStateAuthEpoch, getSetupStateRevision, subscribeSetupStateRevision } from "@/lib/setupStateClient";
import { usePathname } from "next/navigation";

import { classCourseLabel, pendingClassScope } from "@/lib/setupStateContract";
import type { MissingPricingItem as MissingItem } from "@/lib/financeiro/missing-pricing";
import { AssistEvidence } from "@/components/assist/AssistExperience";
import { readAssistDeferral, writeAssistDeferral } from "@/lib/assist-deferral-storage";
import { nextAssistDeferral } from "@/lib/assistant/operational-assist-session";
const REASON_LABELS: Record<MissingItem["missing_type"], string> = {
  sem_configuracao: "Preçário por definir",
  gratuidade_por_confirmar: "Gratuidade por confirmar",
  propina_e_vencimento: "Propina e vencimento",
  propina_ausente: "Propina por definir",
  vencimento_ausente: "Vencimento por definir",
};

export function MissingPricingAlert({
  escolaId,
  anoLetivo,
  initialItems,
  readOnly = false,
  onResolver,
}: {
  escolaId?: string | null;
  anoLetivo: number;
  initialItems?: MissingItem[];
  readOnly?: boolean;
  /** Abre o preçário no próprio painel; o papel Financeiro não lê o estado geral da escola. */
  onResolver?: (foco?: "gratuidade") => void;
}) {
  const pathname = usePathname();
  const host = useOperationalResolution();
  const epoch = useSyncExternalStore(subscribeSetupStateAuthEpoch,getSetupStateAuthEpoch,()=>0);
  const revision = useSyncExternalStore(subscribeSetupStateRevision,getSetupStateRevision,()=>0);
  const [actionError,setActionError] = useState(false);
  const [isVisible, setIsVisible] = useState(true);
  const [unavailable, setUnavailable] = useState(false);
  const [items, setItems] = useState<MissingItem[] | null>(initialItems ?? null);
  const deferralScope = host?.deferralScope ?? null;
  const loadedScope = useRef<string | null>(null);
  const initialItemsProvided = initialItems !== undefined;

  useEffect(() => {
    setActionError(false);
    setUnavailable(false);
    // Ao guardar um preço o aviso mantém-se até chegar a nova leitura, para a página não saltar.
    const scope = `${escolaId}:${anoLetivo}:${epoch}`;
    if (loadedScope.current !== scope) {
      loadedScope.current = scope;
      setIsVisible(true);
      setItems(null);
    }
    if (!escolaId || !anoLetivo) return;
    if (initialItemsProvided) {
      setItems(initialItems ?? []);
      return;
    }

    let active = true;

    const load = async () => {
      try {
        const res = await fetch(
          `/api/financeiro/missing-pricing?escola_id=${escolaId}&ano_letivo=${anoLetivo}`,
          { cache: "no-store" }
        );

        if (!res.ok) throw new Error(`Request failed (${res.status})`);

        const json = await res.json();
        if (!active) return;

        if (json?.ok && Array.isArray(json.items)) {
          setItems(json.items as MissingItem[]);
        } else {
          setUnavailable(true);
        }
      } catch (err) {
        console.error("Erro ao carregar gaps de preços", err);
        if (active) setUnavailable(true);
      }
    };

    load();

    return () => {
      active = false;
    };
  }, [escolaId, anoLetivo, initialItemsProvided, initialItems, epoch, revision]);

  if (!isVisible || !escolaId || !anoLetivo) return null;
  // «Mais tarde» persistente: o mesmo adiamento (actor/escola/ano/pendência)
  // que a sugestão ambiente usa. Sobrevive ao refresh neste navegador e não
  // altera a pendência — o Estado da escola continua a mostrá-la.
  const pricingCodes = items?.length && items.every(item=>item.missing_type==="gratuidade_por_confirmar")
    ? ["FINANCE_ZERO_PRICE_REVIEW"] : ["FINANCE_PRICING_MISSING","FINANCE_ZERO_PRICE_REVIEW"];
  if (items?.length && deferralScope && pricingCodes.every(code=>readAssistDeferral(deferralScope.actor,deferralScope.school,deferralScope.sessionId,code))) return null;
  const defer = () => {
    if (deferralScope) for (const code of pricingCodes) {
      const previous = readAssistDeferral(deferralScope.actor,deferralScope.school,deferralScope.sessionId,code);
      writeAssistDeferral(deferralScope.actor,deferralScope.school,deferralScope.sessionId,code,nextAssistDeferral(previous?.count ?? 0,Date.now()));
    }
    setIsVisible(false);
  };
  if (unavailable) return <p role="status" className="rounded-xl border border-border bg-card p-4 text-sm text-muted-foreground">Não foi possível verificar o preçário deste ano lectivo.</p>;
  if (!items || items.length === 0) return null;

  const onlyFree = items.every(item=>item.missing_type==="gratuidade_por_confirmar");
  const onlyDue = items.every(item=>item.missing_type==="vencimento_ausente");
  const scope = pendingClassScope(items,items.length);
  const message = onlyFree
    ? (scope ? `Reparei que há propinas a 0 Kz por confirmar: ${scope}. Pode confirmar a gratuitidade.` : "Reparei que há propinas a 0 Kz por confirmar. Pode confirmar a gratuitidade.")
    : onlyDue
      ? (scope ? `As propinas estão definidas, mas falta o vencimento para: ${scope}. Pode configurá-lo para organizar as cobranças.` : "As propinas estão definidas, mas ainda faltam dias de vencimento.")
       : (scope ? `Reparei que falta definir a propina ou o vencimento para: ${scope}. Pode completar o preçário.` : "Reparei que ainda faltam valores de propina ou dias de vencimento. Pode completar o preçário.");
  const actionLabel = onlyFree ? "Confirmar gratuidade" : onlyDue ? "Definir vencimento" : "Configurar preços";
  return (
    <section {...(!readOnly && (onResolver || host?.available) ? {"data-assist-pricing-panel": true} : {})} className="mb-6 rounded-xl border border-border bg-card p-4 space-y-3">
      <p className="text-sm leading-relaxed text-foreground">{message}</p>
      <AssistEvidence items={items.map(item=>({label:classCourseLabel(item),value:REASON_LABELS[item.missing_type] ?? "Preçário por configurar"}))}/>
      <div className="flex flex-wrap items-center gap-3">
        {!readOnly && onResolver ? <button type="button" aria-haspopup="dialog" onClick={()=>onResolver(onlyFree?"gratuidade":undefined)} className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-klasse-gold px-4 py-2 text-sm font-semibold text-klasse-gold-900 transition hover:brightness-95 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-klasse-gold/30 motion-reduce:transition-none">{actionLabel}<ChevronRight size={16} aria-hidden="true"/></button> : !readOnly && host?.available ? <button type="button" onClick={()=>{const codes=onlyFree?["FINANCE_ZERO_PRICE_REVIEW"]:["FINANCE_PRICING_MISSING","FINANCE_ZERO_PRICE_REVIEW"];setActionError(!host.open(codes));}} className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-klasse-gold px-4 py-2 text-sm font-semibold text-klasse-gold-900 transition hover:brightness-95 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-klasse-gold/30 motion-reduce:transition-none">{actionLabel}<ChevronRight size={16} aria-hidden="true"/></button> : !readOnly && <Link href={buildPortalHref(getEscolaParamFromPath(pathname) ?? escolaId, "/financeiro/tabelas-mensalidade")} className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-klasse-gold px-4 py-2 text-sm font-semibold text-klasse-gold-900 transition hover:brightness-95 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-klasse-gold/30 motion-reduce:transition-none">{actionLabel}<ChevronRight size={16} aria-hidden="true"/></Link>}
        <button type="button" onClick={defer} className="inline-flex min-h-11 items-center rounded-xl px-2 py-2 text-sm text-muted-foreground transition hover:text-foreground focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-klasse-gold/30 motion-reduce:transition-none">Mais tarde</button>
      </div>
      {actionError&&<p role="status" className="text-sm text-muted-foreground">Termine a operação aberta para continuar.</p>}
    </section>
  );
}
