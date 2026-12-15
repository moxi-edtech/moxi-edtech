"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { AlertTriangle, ChevronRight, X } from "lucide-react";
import { FinancialPortalLink as Link } from "@/components/layout/FinancialPortalLink";
import { buildPortalHref, getEscolaParamFromPath } from "@/lib/navigation";
import { useOperationalResolution } from "@/components/escola/settings/OperationalResolutionHost";
import { getSetupStateAuthEpoch, subscribeSetupStateAuthEpoch, getSetupStateRevision, subscribeSetupStateRevision } from "@/lib/setupStateClient";
import { usePathname } from "next/navigation";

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

  return (
    <div className="mb-6 rounded-xl border border-amber-200 bg-amber-50 dark:border-amber-900 dark:bg-amber-950/40 p-4 shadow-sm animate-in slide-in-from-top-2">
      <div className="flex items-start gap-4">
        <div className="p-2 bg-amber-100 dark:bg-amber-900/50 rounded-full text-amber-600 dark:text-amber-300">
          <AlertTriangle className="w-5 h-5" />
        </div>

        <div className="flex-1">
          <h3 className="text-sm font-bold text-amber-900 dark:text-amber-100 mb-1">Propinas ou vencimentos por rever</h3>
          <p className="text-xs text-amber-700 dark:text-amber-200 mb-3">
            Confirme o valor mensal, a gratuidade ou o dia de vencimento destas ofertas no ano {anoLetivo}.
          </p>

          <div className="bg-card/60 rounded-lg p-3 border border-amber-100 dark:border-amber-900/60 mb-3 max-h-40 overflow-y-auto custom-scrollbar">
            <ul className="space-y-2">
              {items.map((item, idx) => (
                <li
                  key={`${item.curso_nome}-${item.classe_nome}-${idx}`}
                  className="text-xs flex justify-between items-center text-amber-800 dark:text-amber-200 border-b border-amber-100 dark:border-amber-900/60 last:border-0 pb-1 last:pb-0"
                >
                  <span className="font-medium">
                    {item.curso_nome} <span className="text-amber-500">•</span> {item.classe_nome}
                  </span>
                  <span className="px-2 py-0.5 bg-amber-100 dark:bg-amber-900/50 rounded text-[10px] font-bold uppercase tracking-wide">
                    {REASON_LABELS[item.missing_type] ?? "Preçário por rever"}
                  </span>
                </li>
              ))}
            </ul>
          </div>

          <div className="flex gap-3">
            {!readOnly && host?.available ? <button type="button" onClick={()=>{const codes=items.some(i=>i.missing_type!=="gratuidade_por_confirmar")?["FINANCE_PRICING_MISSING","FINANCE_ZERO_PRICE_REVIEW"]:["FINANCE_ZERO_PRICE_REVIEW"];setActionError(!host.open(codes));}} className="inline-flex items-center gap-2 rounded-xl bg-klasse-gold px-4 py-2 text-xs font-semibold text-klasse-gold-900 hover:brightness-95">Configurar preços <ChevronRight size={16}/></button> : !readOnly && <Link
              href={buildPortalHref(getEscolaParamFromPath(pathname) ?? escolaId, "/financeiro/tabelas-mensalidade")}
              className="inline-flex items-center gap-1 text-xs font-bold text-klasse-gold-900 bg-klasse-gold hover:brightness-95 px-4 py-2 rounded-lg transition-colors shadow-sm"
            >
              Configurar preços <ChevronRight className="w-3 h-3" />
            </Link>}
            <button
              onClick={() => setIsVisible(false)}
              className="text-xs font-bold text-amber-700 dark:text-amber-300 hover:text-amber-900 dark:hover:text-amber-100 px-2 py-2"
            >
              Lembrar depois
            </button>
          </div>
          {actionError&&<p role="status" className="mt-2 text-xs text-muted-foreground">Conclua a operação aberta antes de configurar os preços.</p>}
        </div>

        <button onClick={() => setIsVisible(false)} className="text-amber-700 dark:text-amber-300 hover:text-amber-900 dark:hover:text-amber-100">
          <X className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
}
