"use client";

import { academicDecisionQuery } from "@/lib/portal-actions/academic";
import { useCallback, useEffect, useState } from "react";
import { CheckCircle2, RotateCcw } from "lucide-react";

type ReviewPlan = { id: string; data: string; status: string; tema: string; objetivos: string | null; returned_reason: string | null; updated_at: string };

export default function PlanosAulaReviewPanel({ escolaId, userId, pendingOnly = false, requestId }: { escolaId?: string; userId?: string; pendingOnly?: boolean; requestId?: string } = {}) {
  const scopeQuery = academicDecisionQuery(escolaId, userId, pendingOnly).toString();
  const [items, setItems] = useState<ReviewPlan[]>([]);
  const [message, setMessage] = useState<string | null>(null);
  const [decision, setDecision] = useState<{ id: string; status: "aprovado" | "devolvido"; revision: string } | null>(null);
  const [actingId, setActingId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const load = useCallback(async () => {
    setLoadError(null);
    try {
      const readQuery = new URLSearchParams(scopeQuery);
      if (requestId) readQuery.set("requestId", requestId);
      const response = await fetch(`/api/secretaria/planos-aula?${readQuery}`, { cache: "no-store" });
      const payload = await response.json().catch(() => null);
      if (!response.ok || !payload?.ok) throw new Error(payload?.error ?? "Não foi possível carregar os planos.");
      setItems(payload.items ?? []);
    } catch (cause) { setLoadError(cause instanceof Error ? cause.message : "Não foi possível carregar os planos."); }
    finally { setLoading(false); }
  }, [scopeQuery, requestId]);
  useEffect(() => {
    void load();
    const timer = window.setInterval(() => {
      if (document.visibilityState !== "visible") return;
      void load();
    }, 60_000);
    return () => window.clearInterval(timer);
  }, [load]);
  const review = async () => {
    if (actingId || !decision) return;
    const { id, status, revision } = decision;
    const reviewReason = reason.trim();
    if (reviewReason.length < 5 || reviewReason.length > 2000) { setMessage("Informe o motivo da decisão (5 a 2000 caracteres)."); return; }
    setActingId(id);
    try {
    const response = await fetch(`/api/secretaria/planos-aula?id=${encodeURIComponent(id)}${scopeQuery ? `&${scopeQuery}` : ""}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ status, motivo_decisao: reviewReason, expected_updated_at: revision }) });
    const payload = await response.json().catch(() => null);
    if (!response.ok || !payload?.ok) { setMessage(payload?.error ?? "Não foi possível atualizar o plano."); return; }
    setMessage(status === "aprovado" ? "Plano aprovado." : "Plano devolvido para ajustes."); setDecision(null); setReason(""); await load();
    window.dispatchEvent(new Event("klasse:plano-aula-atualizado"));
    } catch { setMessage("Não foi possível atualizar o plano."); } finally { setActingId(null); }
  };
  if (loading) return <section className="space-y-3"><div className="h-5 w-56 animate-pulse rounded bg-muted" /><div className="h-12 animate-pulse rounded-xl bg-muted" /></section>;
  if (loadError) return <section className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-700"><p className="font-black">Não foi possível carregar a revisão de planos.</p><p className="mt-1">{loadError}</p><button type="button" onClick={() => void load()} className="mt-3 rounded-lg bg-rose-700 px-3 py-2 text-xs font-black text-white">Tentar novamente</button></section>;
  // Dentro do modal, o vazio precisa de se explicar — antes a secção desaparecia.
  if (!items.length) return <p className="text-sm text-muted-foreground">Nenhum plano pendente de revisão neste momento.</p>;
  // Título e descrição vivem no ModalShell — aqui fica só a lista e as acções.
  return <section className="space-y-2"><div className="space-y-2">{items.map((item) => <div key={item.id} className="flex flex-wrap items-center gap-3 rounded-xl border border-border bg-card p-3"><div className="min-w-[180px] flex-1"><p className="font-bold text-foreground">{item.tema}</p><p className="text-xs text-muted-foreground">{item.data} · {item.status}</p>{item.returned_reason && <p className="mt-1 text-xs text-rose-600">{item.returned_reason}</p>}</div>{decision?.id === item.id ? <div className="flex min-w-[240px] flex-1 items-center gap-2"><input autoFocus value={reason} onChange={(event) => setReason(event.target.value)} placeholder="Motivo da decisão" aria-label="Motivo da decisão" minLength={5} maxLength={2000} required className="min-w-0 flex-1 rounded-lg border border-border px-3 py-2 text-xs" /><button type="button" disabled={Boolean(actingId) || reason.trim().length < 5} onClick={() => void review()} className="rounded-lg bg-rose-600 px-3 py-2 text-xs font-bold text-white disabled:cursor-not-allowed disabled:opacity-60">{actingId === item.id ? "A guardar..." : "Confirmar"}</button><button type="button" disabled={Boolean(actingId)} onClick={() => { setDecision(null); setReason(""); }} className="text-xs font-bold text-muted-foreground disabled:opacity-60">Cancelar</button></div> : <><button type="button" disabled={Boolean(actingId)} onClick={() => { setDecision({ id: item.id, status: "devolvido", revision: item.updated_at }); setReason(""); }} className="inline-flex items-center gap-1 rounded-lg border border-border px-3 py-2 text-xs font-bold text-foreground/80 disabled:cursor-not-allowed disabled:opacity-60"><RotateCcw className="h-3.5 w-3.5" /> Devolver</button><button type="button" disabled={Boolean(actingId)} onClick={() => { setDecision({ id: item.id, status: "aprovado", revision: item.updated_at }); setReason(""); }} className="inline-flex items-center gap-1 rounded-lg bg-emerald px-3 py-2 text-xs font-bold text-white disabled:cursor-not-allowed disabled:opacity-60"><CheckCircle2 className="h-3.5 w-3.5" /> {actingId === item.id ? "A guardar..." : "Aprovar"}</button></>}</div>)}</div>{message && <p className="mt-3 text-xs font-bold text-foreground/80">{message}</p>}</section>;
}
