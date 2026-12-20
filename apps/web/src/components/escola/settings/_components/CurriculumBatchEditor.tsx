"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, Check, Plus, Search, Trash2 } from "lucide-react";

type Scope = { cursoId: string; classeId: string; curso: string; classe: string };
type Subject = { key: number; nome: string; carga: string; classificacao: "core" | "optativa" | "complementar" };
type Preview = { revision: string; scopes: { classeId: string; turmas: number }[]; subjects: { nome: string; carga: number; classificacao: Subject["classificacao"]; existing: boolean }[] };
export type CurriculumFollowUp = { eventsPending: boolean; notificationPending: boolean; scheduleReviewPending: boolean; scheduleReview: { id: string; nome: string }[] };
type Result = { classes: number; inserted: number; updated: number; archivedRetained: number; reviewRequired?: boolean; followUp?: CurriculumFollowUp };
type Props = {
  escolaId: string;
  anoLetivoId: string;
  initialClassId: string | null;
  initialDraftOnly?:boolean;
  source: { id: string; nome: string } | null;
  onCancel: () => void;
  onApplied: (result: Result) => void;
  onBusyChange: (busy: boolean) => void;
};

const field = "w-full rounded-xl border border-border bg-card px-3 py-2 text-sm focus:border-klasse-gold focus:ring-4 focus:ring-klasse-gold/20";
const secondary = "inline-flex items-center justify-center gap-2 rounded-xl border border-border bg-card px-3 py-2 text-sm font-medium disabled:opacity-50";
const primary = "inline-flex items-center justify-center gap-2 rounded-xl bg-klasse-gold px-4 py-2 text-sm font-semibold text-klasse-gold-900 hover:brightness-95 disabled:opacity-50";
const newSubject = (key: number): Subject => ({ key, nome: "", carga: "", classificacao: "core" });

export default function CurriculumBatchEditor({ escolaId, anoLetivoId, initialClassId, initialDraftOnly=false, source, onCancel, onApplied, onBusyChange }: Props) {
  const [draftOnly,setDraftOnly]=useState(initialDraftOnly);
  const [scopes, setScopes] = useState<Scope[]>([]);
  const [selected, setSelected] = useState<string[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [subjects, setSubjects] = useState<Subject[]>([newSubject(0)]);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [error, setError] = useState("");
  const serial = useRef(1);
  const applying = useRef(false);
  const endpoint = `/api/escolas/${escolaId}/disciplinas/self-service`;
  const sourceId = source?.id ?? null;

  async function load(cursor: string | null, signal?: AbortSignal) {
    setLoading(true);
    setLoadError("");
    try {
      const params = new URLSearchParams({ year: anoLetivoId,mode:draftOnly?"draft":"published" });
      if (sourceId) params.set("source", sourceId);
      if (cursor) params.set("cursor", cursor);
      const res = await fetch(`${endpoint}?${params}`, { cache: "no-store", signal });
      const json = await res.json();
      if (!res.ok || !json.ok || !Array.isArray(json.scopes)) throw new Error(json.error || "Não foi possível carregar as classes.");
      if (signal?.aborted) return;
      const incoming: Scope[] = json.scopes;
      setScopes(prev => cursor ? [...prev, ...incoming.filter(s => !prev.some(p => p.classeId === s.classeId))] : incoming);
      if (!cursor) setSelected(incoming.some(s => s.classeId === initialClassId) && initialClassId ? [initialClassId] : []);
      setNext(json.next ?? null);
    } catch (err) {
      if (!signal?.aborted) setLoadError(err instanceof Error ? err.message : "Não foi possível carregar as classes.");
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }

  useEffect(() => {
    const controller = new AbortController();
    setScopes([]);setSelected([]);setNext(null);setPreview(null);
    void load(null, controller.signal);
    return () => controller.abort();
    // The editor is keyed by school, year and source; changes remount it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [endpoint, anoLetivoId, sourceId, initialClassId,draftOnly]);

  const chosen = scopes.filter(s => selected.includes(s.classeId));
  const groups = useMemo(() => {
    const filtered = scopes.filter(s => `${s.curso} ${s.classe}`.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));
    const grouped = new Map<string, Scope[]>();
    filtered.forEach(s => grouped.set(s.cursoId, [...(grouped.get(s.cursoId) ?? []), s]));
    return [...grouped.values()].sort((a,b) => a[0].curso.localeCompare(b[0].curso)).map(rows => rows.sort((a,b) => a.classe.localeCompare(b.classe, undefined, { numeric: true })));
  }, [scopes, query]);
  const valid = chosen.length > 0 && chosen.length <= 30 && subjects.every(s => s.nome.trim().length >= 3 && s.nome.trim().length <= 180 && /^\d+$/.test(s.carga) && Number(s.carga) >= 1 && Number(s.carga) <= 40);
  const coursesCount = new Set(chosen.map(s => s.cursoId)).size;
  const resetPreview = () => { setPreview(null); setError(""); };

  function toggle(rows: Scope[]) {
    resetPreview();
    setSelected(prev => {
      const ids = rows.map(s => s.classeId);
      if (ids.every(id => prev.includes(id))) return prev.filter(id => !ids.includes(id));
      const combined = [...new Set([...prev, ...ids])];
      return combined.length <= 30 ? combined : prev;
    });
  }

  function updateSubject(key: number, patch: Partial<Subject>) {
    resetPreview();
    setSubjects(prev => prev.map(s => s.key === key ? { ...s, ...patch } : s));
  }

  async function submit(apply: boolean) {
    if (!valid || applying.current || (apply && !preview)) return;
    applying.current = true;
    setBusy(true);
    onBusyChange(true);
    setError("");
    try {
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          anoLetivoId, sourceId,draftOnly,
          scopes: chosen.map(({ cursoId, classeId }) => ({ cursoId, classeId })),
          subjects: subjects.map(({ nome, carga, classificacao }) => ({ nome: nome.trim(), carga: Number(carga), classificacao })),
          ...(apply && preview ? { revision: preview.revision } : {}),
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        const failed = chosen.find(s => s.classeId === json.classeId);
        throw new Error(`${failed ? `${failed.curso} · ${failed.classe}: ` : ""}${json.error || "Não foi possível concluir a alteração."}`);
      }
      if (apply) {
        if (typeof json.data?.classes !== "number") throw new Error("Actualize o currículo para confirmar a alteração.");
        onApplied(json.data as Result);
      } else {
        if (typeof json.data?.revision !== "string" || !Array.isArray(json.data?.scopes) || !Array.isArray(json.data?.subjects)) throw new Error("Não foi possível confirmar a revisão.");
        setPreview(json.data as Preview);
      }
    } catch (err) {
      setPreview(null);
      setError(err instanceof Error ? err.message : "Não foi possível confirmar a operação. Actualize o currículo.");
    } finally {
      applying.current = false;
      setBusy(false);
      onBusyChange(false);
    }
  }

  return <div className="space-y-4">
    <button type="button" onClick={onCancel} disabled={busy} className={secondary}><ArrowLeft size={16}/> Voltar às disciplinas</button>
    {!preview&&<label className="block text-sm font-medium">Currículos<select disabled={busy||loading} className={field} value={draftOnly?"draft":"published"} onChange={e=>{setDraftOnly(e.target.value==="draft");resetPreview();}}><option value="published">Publicados</option><option value="draft">Por publicar</option></select></label>}
    {source && <div className="rounded-xl border border-border bg-muted p-3 text-sm"><p className="text-xs text-muted-foreground">Substituir</p><p className="font-semibold">{source.nome}</p></div>}
    {preview ? <>
      <section className="rounded-xl border border-border p-4 space-y-3" aria-label="Resumo das alterações">
        <h3 className="font-semibold text-klasse-green">Rever alterações</h3>
        <div className="grid grid-cols-3 gap-2 text-sm">
          <div><strong className="block">{coursesCount}</strong>Cursos</div>
          <div><strong className="block">{chosen.length}</strong>Classes</div>
          <div><strong className="block">{preview.scopes.reduce((sum,s)=>sum+s.turmas,0)}</strong>Turmas activas</div>
        </div>
        {source && <p className="text-sm"><span className="text-muted-foreground">Sai:</span> {source.nome}</p>}
        {preview.subjects.map(s => <div key={s.nome} className="flex flex-wrap items-center gap-2 border-t border-border pt-2 text-sm"><Plus size={16} className="text-klasse-green"/><strong>{s.nome.trim()}</strong><span className="text-muted-foreground">{s.carga} tempos · {s.classificacao === "core" ? "Obrigatória" : s.classificacao === "optativa" ? "Facultativa" : "Complementar"} · {s.existing ? "Já no catálogo" : "Nova disciplina"}</span></div>)}
        <details><summary className="cursor-pointer text-sm font-medium">Ver classes seleccionadas</summary><ul className="mt-2 space-y-1 text-xs text-muted-foreground">{chosen.map(s => <li key={s.classeId}>{s.curso} · {s.classe}</li>)}</ul></details>
        <p className="text-xs text-muted-foreground">{draftOnly?"As alterações serão guardadas nos currículos seleccionados, sem publicar nem alterar as turmas.":"As turmas existentes e os registos anteriores serão preservados. Se houver avaliações por criar, todas as alterações ficam por publicar para revisão."}</p>
      </section>
      <div className="flex flex-wrap justify-end gap-2"><button type="button" disabled={busy} onClick={resetPreview} className={secondary}>Editar selecção</button><button type="button" disabled={busy} onClick={()=>void submit(true)} className={primary}><Check size={16}/>{busy ? "A aplicar…" : draftOnly?"Guardar alterações":"Aplicar alterações"}</button></div>
    </> : <fieldset disabled={busy} className="space-y-4">
      <section className="space-y-2">
        <h3 className="font-semibold text-klasse-green">1. Onde aplicar?</h3>
        <label className="flex items-center gap-2 rounded-xl border border-border px-3"><Search size={16} className="text-muted-foreground"/><input aria-label="Pesquisar curso ou classe" placeholder="Pesquisar curso ou classe" value={query} onChange={e=>setQuery(e.target.value)} className="w-full bg-transparent py-2 text-sm outline-none"/></label>
        <p className="text-xs text-muted-foreground">{chosen.length} de 30 classes seleccionadas · {coursesCount} curso(s)</p>
        {groups.map(rows => <div key={rows[0].cursoId} className="rounded-xl border border-border p-3 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2"><strong className="text-sm">{rows[0].curso}</strong><button type="button" disabled={!rows.every(s=>selected.includes(s.classeId)) && new Set([...selected,...rows.map(s=>s.classeId)]).size>30} onClick={()=>toggle(rows)} className="text-xs font-medium text-klasse-green">{rows.every(s=>selected.includes(s.classeId)) ? "Desmarcar" : "Seleccionar classes visíveis"}</button></div>
          <div className="flex flex-wrap gap-2">{rows.map(s=><button key={s.classeId} type="button" aria-pressed={selected.includes(s.classeId)} disabled={!selected.includes(s.classeId)&&selected.length>=30} onClick={()=>toggle([s])} className={`rounded-xl border px-3 py-2 text-sm disabled:opacity-50 ${selected.includes(s.classeId) ? "border-klasse-gold bg-klasse-gold/10 font-semibold" : "border-border"}`}>{s.classe}{selected.includes(s.classeId)&&<Check size={14} className="ml-1 inline"/>}</button>)}</div>
        </div>)}
        {loading && <p role="status" className="text-sm text-muted-foreground">A carregar classes…</p>}
        {loadError && <p role="alert" className="text-sm text-red-600">{loadError} <button type="button" className="underline" onClick={()=>void load(next)}>Tentar novamente</button></p>}
        {!loading && !groups.length && !loadError && <p className="text-sm text-muted-foreground">Não foram encontradas classes nesta selecção.</p>}
        {next && <button type="button" disabled={loading} className={secondary} onClick={()=>void load(next)}>Carregar mais classes</button>}
      </section>
      <section className="space-y-2">
        <h3 className="font-semibold text-klasse-green">2. {source ? "Por quais disciplinas?" : "O que adicionar?"}</h3>
        {subjects.map((s,i)=><div key={s.key} className="rounded-xl border border-border p-3 space-y-2">
          <label className="block text-xs font-medium">Nome da disciplina<input className={field} value={s.nome} maxLength={180} placeholder="Ex.: Língua Inglesa" onChange={e=>updateSubject(s.key,{nome:e.target.value})}/></label>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2"><label className="block text-xs font-medium">Tempos por semana<input type="number" min={1} max={40} className={field} value={s.carga} onChange={e=>updateSubject(s.key,{carga:e.target.value})}/></label><label className="block text-xs font-medium">Frequência<select className={field} value={s.classificacao} onChange={e=>updateSubject(s.key,{classificacao:e.target.value as Subject["classificacao"]})}><option value="core">Obrigatória</option><option value="optativa">Facultativa</option><option value="complementar">Complementar</option></select></label></div>
          {subjects.length>1&&<button type="button" className="inline-flex items-center gap-2 text-xs font-medium text-red-600" onClick={()=>{resetPreview();setSubjects(prev=>prev.filter(row=>row.key!==s.key));}}><Trash2 size={16}/> Remover disciplina {i+1}</button>}
        </div>)}
        <button type="button" disabled={subjects.length>=8} className={secondary} onClick={()=>{resetPreview();setSubjects(prev=>[...prev,newSubject(serial.current++)]);}}><Plus size={16}/> Adicionar outra disciplina</button>
        <p className="text-xs text-muted-foreground">As novas disciplinas seguem a avaliação da escola. Para escolhas por turma ou avaliações específicas, utilize o editor da classe.</p>
      </section>
      <div className="flex justify-end"><button type="button" disabled={!valid||loading||busy} className={primary} onClick={()=>void submit(false)}>{busy?"A verificar…":"Rever alterações"}</button></div>
    </fieldset>}
    {error&&<p role="alert" className="rounded-xl border border-red-200 p-3 text-sm text-red-600">{error}</p>}
  </div>;
}
