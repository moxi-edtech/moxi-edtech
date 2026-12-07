"use client";

import { useEffect, useState } from "react";
import { Eye, Save } from "lucide-react";
import { normalizePublicColor, resolvePublicSchoolTheme, type WebsitePalette } from "@/lib/school-public-theme";

type Palette = WebsitePalette & { revision: number };
const fields = [
  ["primary_color", "Cor principal"],
  ["accent_color", "Cor dos botões"],
  ["footer_color", "Cor do rodapé"],
] as const;

export function WebsitePaletteSettings({ escolaParam }: { escolaParam: string }) {
  const [palette, setPalette] = useState<Palette | null>(null);
  const [saved, setSaved] = useState<Palette | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [failed, setFailed] = useState(false);
  const [reload, setReload] = useState(0);
  const endpoint = "/api/escola/" + encodeURIComponent(escolaParam) + "/admin/configuracoes/website";
  useEffect(() => {
    const controller = new AbortController();
    setPalette(null);
    setSaved(null);
    setMessage("");
    setFailed(false);
    void (async () => {
      try {
        const res = await fetch(endpoint, { cache: "no-store", signal: controller.signal });
        const data = await res.json();
        if (controller.signal.aborted) return;
        if (!res.ok || !data.palette) throw new Error(data.error || "Não foi possível carregar as cores.");
        setPalette(data.palette);
        setSaved(data.palette);
      } catch (err) {
        if (!controller.signal.aborted) {
          setFailed(true);
          setMessage(err instanceof Error ? err.message : "Não foi possível carregar as cores.");
        }
      }
    })();
    return () => controller.abort();
  }, [endpoint, reload]);

  async function save() {
    if (!palette || busy || !fields.every(([key]) => normalizePublicColor(palette[key]))) return;
    setBusy(true);
    setMessage("");
    setFailed(false);
    try {
      const res = await fetch(endpoint, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(palette) });
      const data = await res.json();
      if (!res.ok || !data.palette) throw new Error(data.error || "Não foi possível guardar as cores.");
      setPalette(data.palette);
      setSaved(data.palette);
      setMessage("Cores do website actualizadas.");
    } catch (err) {
      setFailed(true);
      setMessage(err instanceof Error ? err.message : "Não foi possível guardar as cores.");
    } finally {
      setBusy(false);
    }
  }
  const valid = !!palette && fields.every(([key]) => normalizePublicColor(palette[key]));
  const dirty = !!palette && !!saved && fields.some(([key]) => palette[key] !== saved[key]);
  const preview = palette && resolvePublicSchoolTheme(null, palette);
  return (
    <section className="space-y-5 rounded-xl border border-border bg-card p-5 shadow-sm">
      <div>
        <h3 className="font-semibold text-foreground">Website da escola</h3>
        <p className="mt-1 text-sm text-muted-foreground">Personalize as cores do website público.</p>
      </div>
      {!palette ? <p className="text-sm text-muted-foreground">{failed ? "Não foi possível carregar as cores." : "A carregar cores..."}</p> : <>
        <div className="grid gap-4 sm:grid-cols-3">
          {fields.map(([key, label]) => <div key={key}>
            <label htmlFor={"web-" + key} className="mb-2 block text-sm font-medium text-foreground">{label}</label>
            <div className="flex items-center gap-2">
              <input type="color" aria-label={label + " — selector"} disabled={busy} value={normalizePublicColor(palette[key]) ?? "#000000"} onChange={e => setPalette(p => p && ({ ...p, [key]: e.target.value.toUpperCase() }))} className="h-10 w-10 shrink-0 cursor-pointer rounded-xl border border-border bg-card p-1" />
              <input id={"web-" + key} disabled={busy} value={palette[key]} maxLength={7} spellCheck={false} onChange={e => setPalette(p => p && ({ ...p, [key]: e.target.value.toUpperCase() }))} aria-invalid={!normalizePublicColor(palette[key])} className="min-w-0 w-full rounded-xl border border-border bg-background px-2 py-2 text-sm font-mono text-foreground focus:border-klasse-gold focus:ring-4 focus:ring-klasse-gold/20" />
            </div>
          </div>)}
        </div>
        {preview && <div className="overflow-hidden rounded-xl border border-border" aria-label="Pré-visualização das cores">
          <div className="flex items-center gap-2 border-b border-border bg-card px-4 py-3 text-sm font-semibold text-foreground"><Eye size={16} /> Pré-visualização</div>
          <div className="space-y-3 p-5" style={{ backgroundColor: preview.primary, color: preview.primaryForeground }}>
            <p className="text-lg font-semibold">Portal da escola</p>
            <span className="inline-block rounded-xl px-4 py-2 text-sm font-semibold" style={{ backgroundColor: preview.accent, color: preview.accentForeground }}>Candidaturas</span>
          </div>
          <div className="px-5 py-3 text-sm" style={{ backgroundColor: preview.footer, color: preview.footerForeground }}>Contactos · KLASSE</div>
        </div>}
        <div className="flex flex-wrap items-center gap-3">
          <button type="button" disabled={!valid || !dirty || busy} onClick={() => void save()} className="inline-flex items-center gap-2 rounded-xl bg-klasse-gold px-4 py-2.5 text-sm font-semibold text-klasse-gold-900 hover:brightness-95 disabled:opacity-50"><Save size={16} /> {busy ? "A guardar..." : "Guardar cores"}</button>
          <button type="button" disabled={busy || !dirty} onClick={() => { setPalette(saved); setMessage(""); setFailed(false); }} className="rounded-xl border border-border px-4 py-2.5 text-sm font-medium text-foreground disabled:opacity-50">Cancelar alterações</button>
        </div>
      </>}
      {message && <p role={failed ? "alert" : "status"} className="text-sm text-foreground">{message}</p>}
      {failed && <button type="button" disabled={busy} onClick={() => setReload(x => x + 1)} className="text-sm font-medium text-foreground underline">Recarregar cores</button>}
    </section>
  );
}
