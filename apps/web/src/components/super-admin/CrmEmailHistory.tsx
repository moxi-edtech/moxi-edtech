"use client";
import { useState, useRef, useEffect } from "react";
import { Mail, RefreshCw } from "lucide-react";
type Entry = { id: string; recipient_side: "school" | "klasse"; kinds: string[]; status: string; attempts: number; created_at: string };
const labels: Record<string, string> = {
  pending: "Na fila", processing: "A enviar", failed: "Nova tentativa", sent: "Aceite pelo serviço de e-mail", dead: "Falhou", skipped: "Não enviado",
};
const events: Record<string, string> = { lead_received: "Pedido recebido", message: "Mensagem", intake: "Informações submetidas", intake_correction: "Correcção de informações", document: "Documento recebido", document_approved: "Documento validado", document_correction: "Correcção de documento" };

export default function CrmEmailHistory({ id, scope = "onboarding" }: { id: string; scope?: "onboarding" | "lead" }) {
  const [rows, setRows] = useState<Entry[]>([]);
  const [loading, setLoading] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState("");
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => active.current?.abort(), []);
  async function load() {
    active.current?.abort();
    const ctrl = new AbortController();
    active.current = ctrl;
    setLoading(true); setError("");
    try {
      const r = await fetch((scope === "lead" ? "/api/super-admin/crm/leads/" : "/api/super-admin/onboarding/") + encodeURIComponent(id) + "/email-notifications", { cache: "no-store", signal: ctrl.signal });
      const p = await r.json();
      if (ctrl.signal.aborted) return;
      if (!r.ok) throw new Error("Não foi possível carregar os envios.");
      setRows(p.notifications ?? []); setLoaded(true);
    } catch {
      if (!ctrl.signal.aborted) { setRows([]); setLoaded(false); setError("Não foi possível carregar os envios."); }
    } finally { if (!ctrl.signal.aborted) setLoading(false); }
  }
  return <details className="rounded-xl border border-border p-3 text-sm" onToggle={e => { if (e.currentTarget.open && !loading) void load(); }}>
    <summary className="cursor-pointer font-medium"><Mail size={16} className="mr-2 inline-block text-muted-foreground" />Notificações por e-mail</summary>
    <div className="mt-3 space-y-3">
      <button type="button" onClick={() => void load()} disabled={loading} className="inline-flex items-center gap-2 rounded-xl border border-border px-3 py-2 disabled:opacity-50"><RefreshCw size={16} />Actualizar</button>
      {error && <p role="alert" className="text-red-600">{error}</p>}
      {loading && <p role="status">A carregar…</p>}
      {loaded && !rows.length && <p className="text-muted-foreground">Ainda não há notificações por e-mail.</p>}
      {rows.map(row => <div key={row.id} className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
        <div className="min-w-0"><p className="font-medium">{row.recipient_side === "school" ? (scope === "lead" ? "Contacto" : "Escola") : "Equipa KLASSE"}</p><p className="text-xs text-muted-foreground">{row.kinds.map(k => events[k] ?? k).join(" · ")}</p><p className="text-xs text-muted-foreground">{new Date(row.created_at).toLocaleString("pt-AO", { timeZone: "Africa/Luanda" })}</p></div>
        <span className="rounded-full bg-muted px-2 py-1 text-xs">{labels[row.status] ?? "Estado indisponível"}</span>
      </div>)}
    </div>
  </details>;
}
