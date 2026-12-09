"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowRight, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { academicDecisionQuery, type ActionPortal } from "@/lib/portal-actions/academic";
import { APPROVAL_KINDS, APPROVAL_LABELS, APPROVAL_PAGE_SIZE, mergeApprovalPages, type ApprovalItem, type ApprovalKind, type ApprovalPage } from "@/lib/portal-actions/queue";

type Snapshot = { pages: ApprovalPage[]; unavailable: ApprovalKind[] };
type Props = {
  escolaId: string;
  userId: string;
  portal: ActionPortal;
  onOpen: (item: ApprovalItem) => void;
  onOpenDomain: (kind: ApprovalKind) => void;
};
const formatted = (date: string) => date && Number.isFinite(Date.parse(date))
  ? new Intl.DateTimeFormat("pt-AO", { dateStyle: "short", timeStyle: "short", timeZone: "Africa/Luanda" }).format(new Date(date))
  : "Data não disponível";

export default function ApprovalInbox({ escolaId, userId, portal, onOpen, onOpenDomain }: Props) {
  const [filter, setFilter] = useState<ApprovalKind | "all">("all");
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const inFlight = useRef<AbortController | null>(null);

  const read = useCallback(async (kind?: ApprovalKind, page = 1) => {
    inFlight.current?.abort();
    const controller = new AbortController();
    inFlight.current = controller;
    setBusy(true); setError(null);
    const timeout = window.setTimeout(() => controller.abort(), 15_000);
    try {
      const params = academicDecisionQuery(escolaId, userId);
      params.set("portal", portal);
      if (kind) { params.set("kind", kind); params.set("page", String(page)); }
      const response = await fetch("/api/portal-actions/queue?" + params, { cache: "no-store", signal: controller.signal });
      const body = await response.json();
      if (inFlight.current !== controller || controller.signal.aborted) return;
      if (!response.ok || body.ok !== true || body.escolaId !== escolaId || body.userId !== userId ||
        !Array.isArray(body.pages) || !Array.isArray(body.unavailable)) {
        setSnapshot(null);
        throw new Error(response.status === 403 || response.status === 401 ? "O acesso foi alterado. Volte a abrir a central." : "Não foi possível consultar as decisões.");
      }
      const pages = body.pages as ApprovalPage[];
      const unavailable = body.unavailable as ApprovalKind[];
      setSnapshot(previous => kind && previous
        ? { pages: [...previous.pages.filter(p => p.kind !== kind), ...pages], unavailable: [...previous.unavailable.filter(k => k !== kind), ...unavailable] }
        : { pages, unavailable });
    } catch {
      if (inFlight.current !== controller) return;
      setSnapshot(null);
      setError("Não foi possível consultar as decisões. Tente novamente.");
    } finally {
      window.clearTimeout(timeout);
      if (inFlight.current === controller) { inFlight.current = null; setBusy(false); }
    }
  }, [escolaId, userId, portal]);

  useEffect(() => {
    void read();
    return () => { const current = inFlight.current; inFlight.current = null; current?.abort(); };
  }, [read]);

  const pages = snapshot?.pages ?? [];
  const visible = filter === "all" ? pages : pages.filter(p => p.kind === filter);
  const items = mergeApprovalPages(visible);
  const total = pages.reduce((sum, p) => sum + p.total, 0);

  return <section className="space-y-4" aria-busy={busy}>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <p className="text-sm font-semibold text-foreground">{snapshot ? total + (snapshot.unavailable.length ? " decisões confirmadas" : " decisões por tratar") : "Decisões por tratar"}</p>
      <Button variant="outline" size="sm" type="button" disabled={busy} onClick={() => { setFilter("all"); void read(); }}><RefreshCw className="size-4"/> Actualizar</Button>
    </div>
    {snapshot && <div className="flex flex-wrap gap-2" aria-label="Filtrar decisões">
      {(["all", ...APPROVAL_KINDS.filter(k => pages.some(p => p.kind === k && p.total > 0))] as const).map(k =>
        <button type="button" key={k} aria-pressed={filter === k} disabled={busy} onClick={() => setFilter(k)}
          className={"min-h-10 rounded-full border px-3 text-sm font-medium " + (filter === k ? "border-klasse-gold bg-muted text-foreground" : "border-border text-muted-foreground hover:bg-muted")}>
          {k === "all" ? "Todas" : APPROVAL_LABELS[k] + " (" + (pages.find(p => p.kind === k)?.total ?? 0) + ")"}
        </button>)}
    </div>}
    {busy && <p role="status" className="text-sm text-muted-foreground">A consultar pedidos…</p>}
    {error && <p role="alert" className="rounded-xl border border-destructive/30 p-3 text-sm text-destructive">{error}</p>}
    {!!snapshot?.unavailable.length && <p role="alert" className="text-sm text-muted-foreground">Não foi possível consultar: {snapshot.unavailable.map(k => APPROVAL_LABELS[k]).join(", ")}. Os restantes pedidos continuam disponíveis.</p>}
    {!busy && !error && snapshot && items.length === 0 && <p className="rounded-xl border border-border p-4 text-sm text-muted-foreground">Não existem decisões nesta selecção.</p>}
    {!busy && items.length > 0 && <ul className="divide-y divide-border rounded-xl border border-border">
      {items.map(item => <li key={item.kind + ":" + item.id} className="flex flex-wrap items-center justify-between gap-3 p-3">
        <div className="min-w-0 flex-1">
          <p className="text-xs font-medium text-muted-foreground">{APPROVAL_LABELS[item.kind]} · {formatted(item.requestedAt)}</p>
          <p className="break-words text-sm font-semibold text-foreground">{item.title}</p>
          <p className="break-words text-sm text-muted-foreground">{item.subtitle}</p>
        </div>
        <Button type="button" variant="outline" size="sm" onClick={() => onOpen(item)}>{item.kind === "recebimentos" || item.kind === "documentos" || item.kind === "provas" ? "Abrir revisão" : "Analisar"} <ArrowRight className="size-4"/></Button>
      </li>)}
    </ul>}
    {snapshot && !busy && visible.filter(p => p.total > APPROVAL_PAGE_SIZE).map(p => <div key={p.kind} className="flex flex-wrap items-center justify-between gap-2 text-sm">
      <span className="text-muted-foreground">{APPROVAL_LABELS[p.kind]} · página {p.page} de {Math.ceil(p.total / APPROVAL_PAGE_SIZE)}</span>
      <div className="flex gap-2">
        <Button type="button" size="sm" variant="outline" disabled={p.page <= 1} onClick={() => void read(p.kind, p.page - 1)}>Anterior</Button>
        <Button type="button" size="sm" variant="outline" disabled={p.page * APPROVAL_PAGE_SIZE >= p.total} onClick={() => void read(p.kind, p.page + 1)}>Seguinte</Button>
      </div>
    </div>)}
    {snapshot && !busy && <div className="border-t border-border pt-3 flex flex-wrap gap-2">
      {visible.filter(p => p.total > 0).map(p => <Button key={p.kind} type="button" variant="ghost" size="sm" onClick={() => onOpenDomain(p.kind)}>Ver todos: {APPROVAL_LABELS[p.kind]}</Button>)}
    </div>}
  </section>;
}
