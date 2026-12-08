"use client";

import { useEffect, useState } from "react";
import { Eye, Save, Plus, Trash2, Upload } from "lucide-react";
import { emptyWebsiteContent, websiteContentSchema, type WebsiteContent } from "@/lib/school-website-content";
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
  const [uploading, setUploading] = useState(false);
  const [content, setContent] = useState<WebsiteContent>(emptyWebsiteContent);
  const [savedContent, setSavedContent] = useState<WebsiteContent>(emptyWebsiteContent);
  const [message, setMessage] = useState("");
  const [failed, setFailed] = useState(false);
  const [reload, setReload] = useState(0);
  const endpoint = "/api/escola/" + encodeURIComponent(escolaParam) + "/admin/configuracoes/website";
  useEffect(() => {
    const controller = new AbortController();
    setPalette(null);
    setSaved(null);
    setContent(emptyWebsiteContent());
    setSavedContent(emptyWebsiteContent());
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
        setContent(data.content ?? emptyWebsiteContent());
        setSavedContent(data.content ?? emptyWebsiteContent());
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
    if (!palette || busy || uploading || !fields.every(([key]) => normalizePublicColor(palette[key])) || !websiteContentSchema.safeParse(content).success) return;
    setBusy(true);
    setMessage("");
    setFailed(false);
    try {
      const res = await fetch(endpoint, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...palette, content }) });
      const data = await res.json();
      if (!res.ok || !data.palette) throw new Error(data.error || "Não foi possível guardar as cores.");
      setPalette(data.palette);
      setSaved(data.palette);
      setContent(data.content);
      setSavedContent(data.content);
      setMessage("Website actualizado.");
    } catch (err) {
      setFailed(true);
      setMessage(err instanceof Error ? err.message : "Não foi possível guardar as cores.");
    } finally {
      setBusy(false);
    }
  }
  async function upload(file: File) {
    if (uploading || busy || content.gallery.length >= 12) return;
    setUploading(true); setFailed(false); setMessage("");
    try {
      const body = new FormData(); body.set("photo", file);
      const res = await fetch(endpoint, { method: "POST", body });
      const data = await res.json();
      if (!res.ok || typeof data.file !== "string") throw new Error(data.error || "Falha no envio da fotografia.");
      setContent(prev => ({ ...prev, gallery: [...prev.gallery, { file: data.file, caption: "" }] }));
      setMessage("Fotografia carregada. Publique as alterações para a mostrar na galeria.");
    } catch (err) { setFailed(true); setMessage(err instanceof Error ? err.message : "Falha no envio da fotografia."); }
    finally { setUploading(false); }
  }
  const valid = !!palette && fields.every(([key]) => normalizePublicColor(palette[key])) && websiteContentSchema.safeParse(content).success;
  const dirty = !!palette && !!saved && (fields.some(([key]) => palette[key] !== saved[key]) || JSON.stringify(content) !== JSON.stringify(savedContent));
  const cover = content.gallery.find(photo => photo.file === content.coverFile);
  const preview = palette && resolvePublicSchoolTheme(null, palette);
  return (
    <section className="space-y-5 rounded-xl border border-border bg-card p-5 shadow-sm">
      <div>
        <h3 className="font-semibold text-foreground">Website da escola</h3>
        <p className="mt-1 text-sm text-muted-foreground">Personalize a aparência e publique as informações da escola.</p>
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
            <p className="text-lg font-semibold">Website institucional</p>
            <span className="inline-block rounded-xl px-4 py-2 text-sm font-semibold" style={{ backgroundColor: preview.accent, color: preview.accentForeground }}>Conheça a escola</span>
          </div>
          <div className="px-5 py-3 text-sm" style={{ backgroundColor: preview.footer, color: preview.footerForeground }}>Contactos · KLASSE</div>
        </div>}
        <fieldset disabled={busy || uploading} className="space-y-4 border-t border-border pt-5">
          <legend className="text-base font-semibold text-foreground">Página inicial e identidade</legend>
          <label className="block space-y-2 text-sm font-medium text-foreground">Título de destaque<input value={content.heroTitle} maxLength={120} placeholder="Título institucional (opcional)" onChange={e => setContent(p => ({ ...p, heroTitle: e.target.value }))} className="w-full rounded-xl border border-border bg-background px-3 py-2 text-sm font-normal" /></label>
          <label className="block space-y-2 text-sm font-medium text-foreground">Texto de boas-vindas<textarea rows={3} maxLength={420} value={content.heroIntro} onChange={e => setContent(p => ({ ...p, heroIntro: e.target.value }))} className="w-full rounded-xl border border-border bg-background px-3 py-2 text-sm font-normal" /></label>
          <label className="block space-y-2 text-sm font-medium text-foreground">Fotografia de capa<select value={cover?.file ?? ""} onChange={e => setContent(p => ({ ...p, coverFile: e.target.value }))} className="w-full rounded-xl border border-border bg-background px-3 py-2 text-sm font-normal"><option value="">Sem fotografia de capa</option>{content.gallery.map((photo,i) => <option key={photo.file} value={photo.file}>{photo.caption || `Fotografia ${i+1}`}</option>)}</select></label>
          <h4 className="border-t border-border pt-4 font-semibold text-foreground">Sobre a escola</h4>
          {([["about", "História e apresentação", 4000], ["mission", "Missão", 1000], ["values", "Valores", 1000], ["facilities", "Instalações e vida escolar", 1800]] as const).map(([key,label,max]) => <label key={key} className="block space-y-2 text-sm font-medium text-foreground">{label}
            <textarea rows={key === "about" ? 5 : 3} maxLength={max} value={content[key]} onChange={e => setContent(p => ({ ...p, [key]: e.target.value }))} className="w-full rounded-xl border border-border bg-background px-3 py-2 text-sm font-normal focus:border-klasse-gold focus:ring-4 focus:ring-klasse-gold/20" />
          </label>)}
          <div className="space-y-3 border-t border-border pt-4">
            <div className="flex flex-wrap items-center justify-between gap-2"><h4 className="font-semibold text-foreground">Galeria de fotografias</h4><label className="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-border px-3 py-2 text-sm font-medium"><Upload size={16} /> {uploading ? "A carregar..." : "Carregar fotografia"}<input type="file" className="sr-only" accept="image/jpeg,image/png,image/webp" disabled={uploading || busy || content.gallery.length >= 12} onChange={e => { const file = e.target.files?.[0]; e.target.value = ""; if (file) void upload(file); }} /></label></div>
            <p className="text-sm text-muted-foreground">Até 12 fotografias públicas, de 2 MB cada. Utilize apenas imagens autorizadas para divulgação.</p>
            {content.gallery.map((photo,i) => <div key={photo.file} className="flex items-center gap-2 rounded-xl border border-border p-3"><label className="min-w-0 flex-1 space-y-1 text-sm text-foreground">Fotografia {i+1}<input value={photo.caption} maxLength={160} placeholder="Legenda da fotografia" onChange={e => setContent(p => ({ ...p, gallery: p.gallery.map(x => x.file === photo.file ? { ...x, caption: e.target.value } : x) }))} className="w-full rounded-xl border border-border bg-background px-3 py-2" /></label><button type="button" onClick={() => setContent(p => ({ ...p, gallery: p.gallery.filter(x => x.file !== photo.file), coverFile: p.coverFile === photo.file ? "" : p.coverFile }))} className="inline-flex items-center gap-1 text-sm text-destructive"><Trash2 size={16} /> Remover</button></div>)}
          </div>
          <div className="space-y-3 border-t border-border pt-4">
            <div className="flex flex-wrap items-center justify-between gap-2"><h4 className="font-semibold text-foreground">Notícias e eventos</h4><button type="button" disabled={content.news.length >= 8} onClick={() => setContent(p => ({ ...p, news: [...p.news, { title: "", body: "", kind: "news" }] }))} className="inline-flex items-center gap-2 rounded-xl border border-border px-3 py-2 text-sm font-medium disabled:opacity-50"><Plus size={16} /> Adicionar</button></div>
            {content.news.map((item,i) => <div key={i} className="space-y-3 rounded-xl border border-border p-4"><label className="block space-y-1 text-sm font-medium text-foreground">Tipo<select value={item.kind} onChange={e => setContent(p => ({ ...p, news: p.news.map((x,j) => j === i ? { ...x, kind: e.target.value === "event" ? "event" : "news" } : x) }))} className="w-full rounded-xl border border-border bg-background px-3 py-2"><option value="news">Notícia ou comunicado</option><option value="event">Evento</option></select></label><label className="block space-y-1 text-sm font-medium text-foreground">Título<input value={item.title} maxLength={120} onChange={e => setContent(p => ({ ...p, news: p.news.map((x,j) => j === i ? { ...x, title: e.target.value } : x) }))} className="w-full rounded-xl border border-border bg-background px-3 py-2" /></label><label className="block space-y-1 text-sm font-medium text-foreground">Comunicado<textarea rows={4} value={item.body} maxLength={2000} onChange={e => setContent(p => ({ ...p, news: p.news.map((x,j) => j === i ? { ...x, body: e.target.value } : x) }))} className="w-full rounded-xl border border-border bg-background px-3 py-2" /></label><button type="button" className="inline-flex items-center gap-2 text-sm text-destructive" onClick={() => setContent(p => ({ ...p, news: p.news.filter((_,j) => j !== i) }))}><Trash2 size={16} /> Remover comunicado</button></div>)}
          </div>
          <div className="space-y-3 border-t border-border pt-4">
            <h4 className="font-semibold text-foreground">Contactos públicos</h4>
            {([["address", "Morada da escola", 300, "text"], ["email", "E-mail institucional", 160, "email"], ["phone", "Telefone institucional", 24, "tel"]] as const).map(([key,label,max,type]) => <label key={key} className="block space-y-1 text-sm font-medium text-foreground">{label}<input type={type} value={content[key]} maxLength={max} onChange={e => setContent(p => ({ ...p, [key]: e.target.value }))} className="w-full rounded-xl border border-border bg-background px-3 py-2 text-sm font-normal" /></label>)}
          </div>
          {!websiteContentSchema.safeParse(content).success && <p role="alert" className="text-sm text-destructive">Verifique os campos e o limite do conteúdo antes de publicar.</p>}
        </fieldset>
        <div className="flex flex-wrap items-center gap-3">
          <button type="button" disabled={!valid || !dirty || busy || uploading} onClick={() => void save()} className="inline-flex items-center gap-2 rounded-xl bg-klasse-gold px-4 py-2.5 text-sm font-semibold text-klasse-gold-900 hover:brightness-95 disabled:opacity-50"><Save size={16} /> {busy ? "A guardar..." : "Publicar alterações"}</button>
          <button type="button" disabled={busy || uploading || !dirty} onClick={() => { setPalette(saved); setContent(savedContent); setMessage(""); setFailed(false); }} className="rounded-xl border border-border px-4 py-2.5 text-sm font-medium text-foreground disabled:opacity-50">Cancelar alterações</button>
        </div>
      </>}
      {message && <p role={failed ? "alert" : "status"} className="text-sm text-foreground">{message}</p>}
      {failed && <button type="button" disabled={busy} onClick={() => setReload(x => x + 1)} className="text-sm font-medium text-foreground underline">Recarregar website</button>}
    </section>
  );
}
