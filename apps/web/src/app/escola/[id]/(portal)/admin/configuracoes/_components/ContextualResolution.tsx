"use client";
import dynamic from "next/dynamic";
import { useEffect, useState } from "react";
import { academicResolutionStep, type ResolutionKind } from "@/lib/setupContextualResolution";
import type { SetupResolutionSnapshot } from "@/lib/setupStateContract";
import type { BankingData } from "../identidade/BankingDataForm";
const loading = () => <p role="status" className="text-sm text-muted-foreground">A carregar configuração...</p>;
const Prices = dynamic(() => import("@/components/financeiro/PendingPriceResolution"), { loading });
const Evaluation = dynamic(() => import("../avaliacao/AvaliacaoUnificadaClient"), { loading });
const Banking = dynamic(() => import("../identidade/BankingDataForm"), { loading });
const Academic = dynamic(() => import("@/components/escola/onboarding/AcademicSetupWizard"), { loading });

function BankingResolution({ escolaId, onSaved }: { escolaId: string; onSaved: () => void }) {
  const [data, setData] = useState<BankingData | null>(null);
  const [failure, setFailure] = useState("");
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setData(null); setFailure("");
    void (async () => {
      try {
        const res = await fetch(`/api/escola/${encodeURIComponent(escolaId)}/admin/configuracoes/identidade`, { cache: "no-store", signal: controller.signal });
        const json = await res.json();
        if (!res.ok || !json?.data) throw new Error(json?.error || "Não foi possível consultar os dados bancários.");
        if (controller.signal.aborted) return;
        const bank = json.data.dados_pagamento;
        setData({ banco: bank?.banco ?? "", titular_conta: bank?.titular_conta ?? "", iban: bank?.iban ?? "", numero_conta: bank?.numero_conta ?? "", kwik_chave: bank?.kwik_chave ?? "" });
      } catch (e) {
        if (!controller.signal.aborted) setFailure(e instanceof Error ? e.message : "Erro ao consultar dados bancários.");
      }
    })();
    return () => controller.abort();
  }, [escolaId, retry]);
  if (failure) return <div role="alert" className="space-y-3"><p>{failure}</p><button type="button" className="rounded-xl border border-border px-3 py-2 text-sm" onClick={()=>setRetry(n=>n+1)}>Tentar novamente</button></div>;
  if (!data) return loading();
  return <Banking escolaParam={escolaId} data={data} onChange={setData} onSaved={onSaved} compact />;
}
export function ContextualResolution({ kind, code, escolaId, year, expectedCount, snapshot, onSaved, onComplete }: { kind: ResolutionKind; code?: string; escolaId: string; year?: number | null; expectedCount?: number | null; snapshot?: SetupResolutionSnapshot; onSaved: () => void; onComplete: () => void }) {
  switch (kind) {
    case "prices": return <Prices key={escolaId} escolaId={escolaId} reason={code === "FINANCE_ZERO_PRICE_REVIEW" ? "gratuidade" : "preco"} year={year} snapshot={snapshot} expectedCount={expectedCount} onSaved={onComplete} onRefresh={onComplete} />;
    case "banking": return <BankingResolution key={escolaId} escolaId={escolaId} onSaved={onComplete} />;
    case "evaluation": return <Evaluation key={escolaId} escolaId={escolaId} contextual onSaved={onSaved} />;
    case "academic": return <Academic key={escolaId} escolaId={escolaId} initialStep={academicResolutionStep(code)} onComplete={onComplete} />;
  }
}
