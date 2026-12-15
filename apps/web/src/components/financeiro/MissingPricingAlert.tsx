"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { ChevronRight } from "lucide-react";
import { FinancialPortalLink as Link } from "@/components/layout/FinancialPortalLink";
import { buildPortalHref, getEscolaParamFromPath } from "@/lib/navigation";
import { useOperationalResolution } from "@/components/escola/settings/OperationalResolutionHost";
import { getSetupStateAuthEpoch, subscribeSetupStateAuthEpoch, getSetupStateRevision, subscribeSetupStateRevision } from "@/lib/setupStateClient";
import { usePathname } from "next/navigation";

import { classCourseLabel, pendingClassScope } from "@/lib/setupStateContract";
import type { MissingPricingItem as MissingItem } from "@/lib/financeiro/missing-pricing";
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
}: {
  escolaId?: string | null;
  anoLetivo: number;
  initialItems?: MissingItem[];
  readOnly?: boolean;
}) {
  const pathname = usePathname();
  const host = useOperationalResolution();
  const epoch = useSyncExternalStore(subscribeSetupStateAuthEpoch,getSetupStateAuthEpoch,()=>0);
  const revision = useSyncExternalStore(subscribeSetupStateRevision,getSetupStateRevision,()=>0);
  const [actionError,setActionError] = useState(false);
  const [isVisible, setIsVisible] = useState(true);
  const [unavailable, setUnavailable] = useState(false);
  const [items, setItems] = useState<MissingItem[] | null>(initialItems ?? null);
  const initialItemsProvided = initialItems !== undefined;

  useEffect(() => {
    setActionError(false);
    setUnavailable(false);
    setIsVisible(true);
    setItems(null);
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
    <section className="mb-6 rounded-xl border border-border bg-card p-4 space-y-3">
      <p className="text-sm leading-relaxed text-foreground">{message}</p>
      <details className="text-sm">
        <summary className="cursor-pointer text-muted-foreground">Ver classes e cursos</summary>
        <ul className="mt-2 divide-y divide-border">
          {items.map((item,idx)=><li key={`${item.curso_nome}-${item.classe_nome}-${idx}`} className="flex flex-wrap items-center justify-between gap-2 py-2 text-xs"><span>{classCourseLabel(item)}</span><span className="text-muted-foreground">{REASON_LABELS[item.missing_type] ?? "Preçário por configurar"}</span></li>)}
        </ul>
      </details>
      <div className="flex flex-wrap items-center gap-3">
        {!readOnly && host?.available ? <button type="button" onClick={()=>{const codes=onlyFree?["FINANCE_ZERO_PRICE_REVIEW"]:["FINANCE_PRICING_MISSING","FINANCE_ZERO_PRICE_REVIEW"];setActionError(!host.open(codes));}} className="inline-flex items-center gap-2 rounded-xl bg-klasse-gold px-4 py-2 text-sm font-semibold text-klasse-gold-900 hover:brightness-95">{actionLabel}<ChevronRight size={16}/></button> : !readOnly && <Link href={buildPortalHref(getEscolaParamFromPath(pathname) ?? escolaId, "/financeiro/tabelas-mensalidade")} className="inline-flex items-center gap-2 rounded-xl bg-klasse-gold px-4 py-2 text-sm font-semibold text-klasse-gold-900 hover:brightness-95">{actionLabel}<ChevronRight size={16}/></Link>}
        <button type="button" onClick={()=>setIsVisible(false)} className="px-2 py-2 text-sm text-muted-foreground hover:text-foreground">Mais tarde</button>
      </div>
      {actionError&&<p role="status" className="text-sm text-muted-foreground">Termine a operação aberta para continuar.</p>}
    </section>
  );
}
