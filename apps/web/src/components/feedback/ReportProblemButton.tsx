"use client";

import { useRef, useState } from "react";
import { MessageSquare, Loader2 } from "lucide-react";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { schoolParamFromPath, supportLabels, type ReportContext } from "@/lib/support/report-contract";

export function ReportProblemButton({ context, schoolParam }: { context: ReportContext; schoolParam?: string }) {
  const [draft, setDraft] = useState<(ReportContext & { reportId: string; schoolParam?: string }) | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [failed, setFailed] = useState(false);
  const [limited, setLimited] = useState(false);
  const locked = useRef(false);
  const open = () => {
    setDraft({ ...context, reportId: crypto.randomUUID(), schoolParam: schoolParam ?? schoolParamFromPath(window.location.pathname) });
    setNote(""); setSent(false); setFailed(false); setLimited(false);
  };
  async function submit() {
    if (!draft || locked.current || sent) return;
    locked.current = true; setBusy(true); setFailed(false); setLimited(false);
    try {
      const response = await fetch("/api/support/reports", {
        method: "POST", credentials: "same-origin", cache: "no-store",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...draft, note: note.trim() || undefined }),
      });
      if (response.status === 429) { setLimited(true); return; }
      const result = await response.json();
      if (!response.ok || result.ok !== true || result.reportId !== draft.reportId) throw new Error("REPORT_FAILED");
      setSent(true);
    } catch { setFailed(true); }
    finally { locked.current = false; setBusy(false); }
  }
  return <>
    <button type="button" onClick={open} className="inline-flex min-h-10 items-center gap-2 rounded-xl border border-border bg-card px-3 text-sm font-medium text-foreground hover:bg-muted">
      <MessageSquare size={16} aria-hidden /> Reportar problema
    </button>
    <Dialog open={!!draft} onOpenChange={value => { if (!value && !locked.current) setDraft(null); }}>
      <DialogContent className="max-w-md rounded-xl bg-card text-foreground">
        <DialogHeader>
          <DialogTitle>{sent ? "Pedido enviado" : "Reportar problema"}</DialogTitle>
          <DialogDescription>{sent ? "A equipa KLASSE recebeu o seu pedido." : draft && supportLabels[draft.operation]}</DialogDescription>
        </DialogHeader>
        {sent ? <p role="status" className="text-sm">Referência: <span className="break-all font-mono">{draft?.reportId}</span></p> : <>
          {draft?.correlationId && <p className="break-all text-xs text-muted-foreground">Referência do erro: {draft.correlationId}</p>}
          <label className="grid gap-2 text-sm">Observação (opcional)
            <textarea maxLength={1000} rows={3} value={note} disabled={busy} onChange={event => setNote(event.target.value)} placeholder="Acrescente algum detalhe, se necessário" className="rounded-xl border border-input bg-background p-3 focus:ring-4 focus:ring-klasse-gold/20" />
          </label>
          {limited && <p role="alert" className="text-sm text-destructive">Já enviou vários pedidos. Tente novamente dentro de alguns minutos.</p>}
          {failed && <p role="alert" className="text-sm text-destructive">Não foi possível enviar. Tente novamente.</p>}
          <button type="button" onClick={() => void submit()} disabled={busy} className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-klasse-gold px-4 text-sm font-semibold text-klasse-gold-900 disabled:opacity-50">{busy && <Loader2 size={16} className="animate-spin" />}Enviar pedido</button>
        </>}
      </DialogContent>
    </Dialog>
  </>;
}
