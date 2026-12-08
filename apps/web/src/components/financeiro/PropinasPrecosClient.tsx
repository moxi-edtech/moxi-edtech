"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Check, ChevronDown, GraduationCap, Pencil, RefreshCw, Search } from "lucide-react";
import ReaplicarPrecoModal from "@/components/financeiro/ReaplicarPrecoModal";
import CalendarioCobrancaClient from "@/components/financeiro/CalendarioCobrancaClient";
import { ModalShell } from "@/components/ui/ModalShell";
import { priceResolutionReason } from "@/lib/setupContextualResolution";
import { inheritedPrice, priceScopeKey } from "@/lib/financeiro/price-scope";
import { fetchSchoolSessions } from "@/lib/schoolSessionsClient";
import { invalidateSetupStateCache } from "@/lib/setupStateClient";
import { invalidateFinanceiroTabelasCache } from "@/lib/financeiroTabelasClient";

type Session = { id: string; nome?: string | null; status?: string | null; ano_letivo?: number | null; data_inicio?: string | null };
type Classe = { id: string; nome: string; curso_id?: string | null; ano_letivo_id?: string | null };
type Curso = { id: string; nome: string };
type Price = { propina_zero_confirmada?: boolean; id: string; ano_letivo: number; curso_id: string | null; classe_id: string | null; valor_mensalidade: number | null; valor_matricula: number | null; valor_confirmacao: number | null; dia_vencimento: number | null; multa_atraso_percentual?: number | null; updated_at?: string | null };
type Tab = "propinas" | "matriculas" | "cobranca";
type WorkspaceTab = Tab | "calendario";
type Target = { classe: Classe; curso: string; own: Price | undefined; inherited: Price | undefined };
type Edit = { ids: string[]; defaultRule?: Price; newScope?: {curso:string;classe:string}; tab: Tab; propina: string; matricula: string; confirmacao: string; dia: string; multa: string };
const field = "w-full rounded-xl border border-border bg-background px-3 py-2.5 text-sm text-foreground focus:outline-none focus:border-klasse-gold focus:ring-4 focus:ring-klasse-gold/20";
const primary = "inline-flex items-center justify-center gap-2 rounded-xl bg-amber px-4 py-2.5 text-sm font-semibold text-amber-900 hover:brightness-95 disabled:opacity-50";
const secondary = "inline-flex items-center justify-center gap-2 rounded-xl border border-border bg-card px-3 py-2 text-sm font-medium text-foreground hover:bg-muted disabled:opacity-50";
const money = (n: number | null | undefined) => n == null ? "Não definido" : new Intl.NumberFormat("pt-AO", { maximumFractionDigits: 2 }).format(n) + " Kz";
const configuredPrice = (p?: Price) => !!p && p.valor_mensalidade !== null && (Number(p.valor_mensalidade)>0 || (Number(p.valor_mensalidade)===0 && p.propina_zero_confirmada===true));
const raw = (n: number | null | undefined) => n == null ? "" : String(n);
const yearOf = (s: Session | undefined) => {
  const value = s?.ano_letivo ?? s?.nome ?? s?.data_inicio;
  const match = String(value ?? "").match(/(?:19|20)\d{2}/);
  return match ? Number(match[0]) : null;
};
async function json(url: string, init?: RequestInit) {
  const res = await fetch(url, { cache: "no-store", ...init });
  const body = await res.json().catch(() => null);
  if (!res.ok || !body?.ok) throw new Error(body?.error || "Não foi possível concluir a operação.");
  return body;
}
async function catalogue<T>(path: string): Promise<T[]> {
  const rows: T[] = [];
  let cursor: string | null = null;
  const seen = new Set<string>();
  do {
    const query = new URLSearchParams({ limit: "50" });
    if (cursor) query.set("cursor", cursor);
    const result = await json(path + "?" + query);
    if (!Array.isArray(result.data)) throw new Error("Catálogo indisponível.");
    rows.push(...result.data);
    cursor = result.next_cursor ?? null;
    if (cursor && seen.has(cursor)) throw new Error("Não foi possível carregar o catálogo completo.");
    if (cursor) seen.add(cursor);
  } while (cursor);
  return rows;
}
async function activeOfferScopes(escolaId: string, sessionId: string): Promise<Set<string>> {
  const scopes = new Set<string>();
  const seen = new Set<string>();
  let cursor: string | null = null;
  do {
    const query = new URLSearchParams({ ano_letivo_id: sessionId, limit: "200" });
    if (cursor) query.set("cursor", cursor);
    const response = await json("/api/escolas/" + encodeURIComponent(escolaId) + "/turmas?" + query);
    if (!Array.isArray(response.items)) throw new Error("Não foi possível consultar as ofertas.");
    for (const row of response.items) {
      if (!row.classe_id) throw new Error("Há turmas sem classe associada. Regularize a estrutura académica.");
      scopes.add(priceScopeKey(row.curso_id, row.classe_id));
    }
    cursor = response.next_cursor ?? null;
    if (cursor && seen.has(cursor)) throw new Error("Não foi possível consultar todas as ofertas.");
    if (cursor) seen.add(cursor);
  } while (cursor);
  return scopes;
}
async function prices(escolaId: string, year: number): Promise<Price[]> {
  const rows: Price[] = [];
  let page: number | null = 0;
  while (page !== null) {
    const query = new URLSearchParams({ escola_id: escolaId, ano_letivo: String(year), page: String(page) });
    const result = await json("/api/financeiro/tabelas?" + query);
    if (!Array.isArray(result.items)) throw new Error("Preços indisponíveis.");
    rows.push(...result.items);
    if (result.next_page !== null && result.next_page !== page + 1) throw new Error("Lista de preços incompleta.");
    page = result.next_page;
  }
  return rows;
}
function decimal(value: string, min: number, max = Number.MAX_SAFE_INTEGER) {
  if (!/^\d+(?:[.,]\d{1,2})?$/.test(value.trim())) return null;
  const n = Number(value.replace(",", "."));
  return Number.isFinite(n) && n >= min && n <= max ? n : null;
}

export default function PropinasPrecosClient({ escolaId, initialTab = "propinas", initialOnlyMissing = false, initialOnlyFreeReview = false, resolutionFocus, resolutionYear, expectedPendingCount, onSaved }: { escolaId: string; initialTab?: Tab; initialOnlyMissing?: boolean; initialOnlyFreeReview?: boolean; resolutionFocus?: "preco" | "gratuidade"; resolutionYear?: number | null; expectedPendingCount?: number | null; onSaved?: () => void }) {
  const [tab, setTab] = useState<WorkspaceTab>(initialTab);
  const [sessions, setSessions] = useState<Session[]>([]);
  const [sessionId, setSessionId] = useState("");
  const [classes, setClasses] = useState<Classe[]>([]);
  const [courses, setCourses] = useState<Curso[]>([]);
  const [rows, setRows] = useState<Price[]>([]);
  const [offerScopes, setOfferScopes] = useState<Set<string>>(new Set());
  const [loadedYear, setLoadedYear] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [failure, setFailure] = useState("");
  const [refresh, setRefresh] = useState(0);
  const [search, setSearch] = useState("");
  const [onlyMissing, setOnlyMissing] = useState(initialOnlyMissing);
  const [onlyFreeReview,setOnlyFreeReview] = useState(initialOnlyFreeReview);
  const [zeroRule,setZeroRule]=useState<Price|null>(null);
  const [zeroError,setZeroError]=useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const [edit, setEdit] = useState<Edit | null>(null);
  const [reprice,setReprice]=useState<{id:string;label:string;amount:number}|null>(null);
  const [busy, setBusy] = useState(false);
  const saving = useRef(false);
  const [notice, setNotice] = useState("");
  const [editError, setEditError] = useState("");
  const year = yearOf(sessions.find(s => s.id === sessionId));
  const ambiguous = year !== null && sessions.filter(s => yearOf(s) === year).length > 1;
  useEffect(() => {
    let live = true;
    setLoading(true); setFailure(""); setLoadedYear(null);
    Promise.all([fetchSchoolSessions(escolaId), catalogue<Classe>("/api/escolas/" + escolaId + "/classes"), catalogue<Curso>("/api/escolas/" + escolaId + "/cursos")])
      .then(([ss, cs, cr]) => {
        if (!ss.ok) throw new Error(ss.error || "Não foi possível carregar o ano lectivo.");
        if (!live) return;
        const list = ss.data ?? [];
        setSessions(list); setClasses(cs); setCourses(cr);
        setSessionId(old => resolutionFocus ? (resolutionYear != null ? list.find(s => yearOf(s) === resolutionYear && s.status === "ativa")?.id ?? "" : "") : list.some(s => s.id === old) ? old : (list.find(s => s.status === "ativa")?.id ?? list[0]?.id ?? ""));
      }).catch(e => { if (live) setFailure(String(e.message ?? e)); })
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [escolaId, refresh, resolutionFocus, resolutionYear]);
  useEffect(() => {
    let live = true;
    setLoadedYear(null); setRows([]); setOfferScopes(new Set()); setSelected([]);
    if (year !== null && !ambiguous && !loading) {
      Promise.all([prices(escolaId, year), resolutionFocus ? activeOfferScopes(escolaId, sessionId) : Promise.resolve(new Set<string>())]).then(([data, scopes]) => { if (live) { setRows(data); setOfferScopes(scopes); setLoadedYear(year); } })
        .catch(e => { if (live) setFailure(String(e.message ?? e)); });
    }
    return () => { live = false; };
  }, [escolaId, year, sessionId, ambiguous, loading, refresh, resolutionFocus]);
  const duplicateScopes=useMemo(()=>{const seen=new Set<string>();return rows.some(p=>{const k=(p.curso_id??"")+"/"+(p.classe_id??"");if(seen.has(k))return true;seen.add(k);return false;});},[rows]);
  const ready = !loading && !failure && year !== null && loadedYear === year && !ambiguous && !duplicateScopes;
  const targets = useMemo(() => {
    const courseNames = new Map(courses.map(c => [c.id, c.nome]));
    const byKey = new Map<string, Price>();
    for (const row of rows) {
      const key = priceScopeKey(row.curso_id,row.classe_id);
      if (!byKey.has(key)) byKey.set(key, row);
    }
    return classes.filter(c => !c.ano_letivo_id || c.ano_letivo_id === sessionId).map(classe => {
      const course = classe.curso_id ?? "";
      return { classe, curso: courseNames.get(course) ?? "Ensino geral", own: byKey.get(priceScopeKey(course,classe.id)),
        inherited: inheritedPrice(byKey,course,classe.id) };
    }).sort((a,b) => a.curso.localeCompare(b.curso, "pt") || a.classe.nome.localeCompare(b.classe.nome, "pt", { numeric: true }));
  }, [classes, courses, rows, sessionId]);
  const scopedTargets = resolutionFocus ? targets.filter(t => offerScopes.has(priceScopeKey(t.classe.curso_id, t.classe.id))) : targets;
  const unmatchedOffers = !!resolutionFocus && scopedTargets.length !== offerScopes.size;
  const configured = targets.filter(t => configuredPrice(t.own ?? t.inherited)).length;
  const visible = scopedTargets.filter(t => resolutionFocus ? priceResolutionReason(t.own ?? t.inherited) === resolutionFocus : (!onlyFreeReview || ((t.own ?? t.inherited)?.valor_mensalidade===0 && !(t.own ?? t.inherited)?.propina_zero_confirmada)) && (!onlyMissing || !configuredPrice(t.own ?? t.inherited)) && (t.curso + " " + t.classe.nome).toLocaleLowerCase().includes(search.toLocaleLowerCase()));
  const inconsistentCount = !!resolutionFocus && typeof expectedPendingCount === "number" && visible.length !== expectedPendingCount;
  const groups = new Map<string, Target[]>();
  for (const t of visible) { const key = t.classe.curso_id ?? ""; groups.set(key, [...(groups.get(key) ?? []), t]); }
  function toggle(ids: string[], checked: boolean) {
    setSelected(old => checked ? [...new Set([...old, ...ids])] : old.filter(id => !ids.includes(id)));
  }
  function open(ids: string[], editTab: WorkspaceTab = tab) {
    if (!ready || !ids.length || editTab === "calendario" || unmatchedOffers || inconsistentCount) return;
    const target = ids.length === 1 ? targets.find(t => t.classe.id === ids[0]) : undefined;
    const p = target?.own ?? target?.inherited;
    setEditError(""); setNotice("");
    setEdit({ ids, tab: editTab, propina: raw(p?.valor_mensalidade), matricula: raw(p?.valor_matricula), confirmacao: raw(p?.valor_confirmacao), dia: raw(p?.dia_vencimento), multa: raw(p?.multa_atraso_percentual) });
  }
  const editTargets = targets.filter(t => edit?.ids.includes(t.classe.id));
  const needsNew = Boolean(edit?.newScope)||editTargets.some(t => !t.own);
  const inheritedRules=rows.filter(p=>!p.curso_id||!p.classe_id);
  function openDefault(rule:Price, editTab:WorkspaceTab = tab){if(!ready||editTab==="calendario"||busy||inconsistentCount)return;setEditError("");setNotice("");setEdit({ids:[],defaultRule:rule,tab:editTab,propina:raw(rule.valor_mensalidade),matricula:raw(rule.valor_matricula),confirmacao:raw(rule.valor_confirmacao),dia:raw(rule.dia_vencimento),multa:raw(rule.multa_atraso_percentual)});}
  function openNewDefault(){if(!ready||tab==='calendario'||busy)return;setEditError('');setEdit({ids:[],newScope:{curso:'',classe:''},tab,propina:'',matricula:'',confirmacao:'',dia:'',multa:''});}
  const defaultLabel=(p:Price)=>[p.curso_id?courses.find(c=>c.id===p.curso_id)?.nome??"Curso indisponível":null,p.classe_id?classes.find(c=>c.id===p.classe_id)?.nome??"Classe indisponível":null].filter(Boolean).join(" · ")||"Toda a escola";
  function openZeroConfirmation(p:Price) { if (!ready || busy || inconsistentCount || p.valor_mensalidade!==0 || p.propina_zero_confirmada) return; setZeroError("");setZeroRule(p); }
  async function confirmZero() {
    if(!zeroRule||!ready||saving.current)return;
    saving.current=true;setBusy(true);setZeroError("");
    try {
      await json("/api/financeiro/tabelas",{method:"PATCH",headers:{"Content-Type":"application/json"},body:JSON.stringify({id:zeroRule.id,escola_id:escolaId,expected_updated_at:zeroRule.updated_at??null,confirmar_propina_zero:true})});
      invalidateFinanceiroTabelasCache(escolaId);invalidateSetupStateCache(escolaId);
      setNotice("Propina gratuita confirmada.");setZeroRule(null);setRefresh(n=>n+1);onSaved?.();
    } catch(e) {setZeroError(e instanceof Error?e.message:"Não foi possível confirmar.");}
    finally {saving.current=false;setBusy(false);}
  }
  function updateEdit(key: "propina" | "matricula" | "confirmacao" | "dia" | "multa", value: string) {
    setEdit(old => old ? { ...old, [key]: value } : old);
  }
  async function save() {
    if (!edit || !ready || year === null || saving.current) return;
    const propina = decimal(edit.propina, 0.01), matricula = decimal(edit.matricula, 0), confirmacao = edit.confirmacao === "" ? null : decimal(edit.confirmacao, 0);
    const dia = Number(edit.dia), multa = edit.multa === "" ? null : decimal(edit.multa, 0, 100);
    if ((edit.tab === "propinas" || needsNew) && propina === null ||
        (edit.tab === "matriculas" || needsNew) && (matricula === null || (edit.confirmacao !== "" && confirmacao === null)) ||
        (edit.tab === "cobranca" || needsNew) && (!Number.isInteger(dia) || dia < 1 || dia > 31 || (edit.multa !== "" && multa === null))) {
      setEditError("Verifique os valores e o dia de vencimento."); return;
    }
    saving.current = true; setBusy(true); setEditError("");
    const succeeded: string[] = [], failed: string[] = [];
    try {
      if(edit.newScope){
        const {curso,classe}=edit.newScope;
        try{
          await json("/api/financeiro/tabelas",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({escola_id:escolaId,session_id:sessionId,ano_letivo:year,create_only:true,curso_id:curso||null,classe_id:classe||null,valor_mensalidade:propina,valor_matricula:matricula,valor_confirmacao:confirmacao,dia_vencimento:dia,multa_atraso_percentual:multa??0})});
          invalidateFinanceiroTabelasCache(escolaId);setNotice("Regra de preço criada.");setEdit(null);setRefresh(n=>n+1);onSaved?.();
        }catch(e){setEditError(e instanceof Error?e.message:"Não foi possível criar a regra.");}
        return;
      }
      if(edit.defaultRule){
        const rule=edit.defaultRule;
        const payload:Record<string,unknown>={escola_id:escolaId,id:rule.id,expected_updated_at:rule.updated_at??null};
        if(edit.tab==="propinas")payload.valor_mensalidade=propina;
        if(edit.tab==="matriculas"){payload.valor_matricula=matricula;if(confirmacao!==null)payload.valor_confirmacao=confirmacao;}
        if(edit.tab==="cobranca"){payload.dia_vencimento=dia;if(multa!==null)payload.multa_atraso_percentual=multa;}
        try{await json("/api/financeiro/tabelas",{method:"PATCH",headers:{"Content-Type":"application/json"},body:JSON.stringify(payload)});invalidateFinanceiroTabelasCache(escolaId);setNotice("Regra padrão guardada.");setEdit(null);setRefresh(n=>n+1);onSaved?.();}catch(e){setEditError(e instanceof Error?e.message:"Não foi possível guardar a regra.");}
        return;
      }
      // Sequential requests reuse existing authorization and audit paths. Never reprice issued charges.
      for (const t of editTargets) {
        const payload: Record<string, unknown> = { escola_id: escolaId };
        if (t.own) {
          payload.id = t.own.id; payload.expected_updated_at = t.own.updated_at ?? null;
          if (edit.tab === "propinas") payload.valor_mensalidade = propina;
          if (edit.tab === "matriculas") {
            payload.valor_matricula = matricula;
            if (confirmacao !== null) payload.valor_confirmacao = confirmacao;
          }
          if (edit.tab === "cobranca") {
            payload.dia_vencimento = dia;
            if (multa !== null) payload.multa_atraso_percentual = multa;
          }
        } else {
          Object.assign(payload, { create_only: true, session_id:sessionId, ano_letivo: year, curso_id: t.classe.curso_id ?? null, classe_id: t.classe.id,
            valor_mensalidade: propina, valor_matricula: matricula, valor_confirmacao: confirmacao, dia_vencimento: dia, multa_atraso_percentual: multa ?? t.inherited?.multa_atraso_percentual ?? 0 });
        }
        try { await json("/api/financeiro/tabelas", { method: t.own ? "PATCH" : "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) }); succeeded.push(t.classe.id); }
        catch { failed.push(t.curso + " · " + t.classe.nome); }
      }
      invalidateFinanceiroTabelasCache(escolaId);
      setNotice(succeeded.length + " classe(s) guardada(s)." + (failed.length ? " Não confirmadas: " + failed.join("; ") + ". Actualize antes de tentar novamente." : ""));
      setEdit(null); setSelected([]); setRefresh(n => n + 1);
      if (succeeded.length) onSaved?.();
    } finally { saving.current = false; setBusy(false); }
  }
  const tabs: { id: WorkspaceTab; label: string }[] = [{ id: "propinas", label: "Propinas" }, { id: "matriculas", label: "Matrículas e rematrículas" }, { id: "cobranca", label: "Regras de cobrança" }, { id: "calendario", label: "Calendário" }];
  return <div className="space-y-5 text-sm">
    {!resolutionFocus && <div className="flex flex-wrap items-end justify-between gap-3">
      <label className="block min-w-48 space-y-1 font-medium">Ano lectivo
        <select className={field} value={sessionId} disabled={loading || busy} onChange={e => { setSessionId(e.target.value); setNotice(""); setEdit(null); setReprice(null); }}>
          {!sessions.length && <option value="">Sem ano lectivo</option>}
          {sessions.map(s => <option key={s.id} value={s.id}>{s.nome || yearOf(s) || "Ano sem identificação"}{s.status === "ativa" ? " · Actual" : ""}</option>)}
        </select>
      </label>
      <button type="button" className={secondary} disabled={loading || busy} onClick={() => setRefresh(n => n+1)}><RefreshCw size={16}/> Actualizar</button>
    </div>}
    {!resolutionFocus && <nav aria-label="Configuração de preços" className="flex flex-wrap gap-2 border-b border-border pb-2">
      {tabs.map(t => <button key={t.id} type="button" aria-pressed={tab === t.id} className={tab === t.id ? "rounded-xl border border-klasse-gold/40 bg-klasse-gold/10 px-3 py-2 font-semibold text-foreground" : secondary} onClick={() => { setTab(t.id); setSelected([]); setOnlyMissing(false); }}>{t.label}</button>)}
    </nav>}
    {failure ? <p role="alert" className="rounded-xl border border-border p-4 text-red-600">{failure}</p> : ambiguous ? <p role="alert">Há mais de uma sessão para este ano. Resolva a configuração académica antes de definir preços.</p> : duplicateScopes ? <p role="alert" className="rounded-xl border border-border p-4">Existem regras de preço duplicadas neste ano lectivo. A edição está temporariamente indisponível.</p> : loading || year !== null && !ready ? <p role="status" className="rounded-xl border border-border p-5">A carregar preços e classes…</p> : !ready ? <p role="alert">{resolutionFocus ? "Não foi possível identificar o ano lectivo da pendência." : "Configure primeiro o ano lectivo da escola."}</p> : unmatchedOffers || inconsistentCount ? <p role="alert">A lista de ofertas não coincide com o estado da escola. Volte às pendências para actualizar.</p> : tab === "calendario" ? <CalendarioCobrancaClient key={sessionId} escolaId={escolaId} sessionId={sessionId}/> : <>
      {!resolutionFocus && <div className="grid grid-cols-3 gap-2 sm:gap-4">
        {[["Classes", targets.length], ["Com preço no ano", configured], ["Sem preço no ano", targets.length-configured]].map(([label,value]) => <div key={label} className="rounded-xl border border-border bg-card p-3 sm:p-4"><p className="text-xs text-muted-foreground">{label}</p><p className="mt-1 text-2xl font-bold text-foreground">{value}</p></div>)}
      </div>}
      {resolutionFocus && <p className="font-medium">{visible.length} oferta(s) por resolver · {year}</p>}
      {notice && <p role="status" className="rounded-xl border border-border bg-card p-3">{notice}</p>}
      {!resolutionFocus && <><div className="flex flex-wrap items-center justify-between gap-3">
        <div className="relative min-w-0 flex-1"><Search className="absolute left-3 top-3 text-muted-foreground" size={16}/><input aria-label="Pesquisar curso ou classe" placeholder="Pesquisar curso ou classe" value={search} onChange={e=>setSearch(e.target.value)} className={field+" pl-9"}/></div>
        <label className="flex items-center gap-2"><input type="checkbox" checked={onlyMissing} onChange={e=>setOnlyMissing(e.target.checked)}/> Sem propina no ano</label>
        {initialOnlyFreeReview&&<label className="flex items-center gap-2"><input type="checkbox" checked={onlyFreeReview} onChange={e=>setOnlyFreeReview(e.target.checked)}/> Apenas gratuidades por confirmar</label>}
        <button type="button" className={primary} disabled={!selected.length} onClick={()=>open(selected)}><Pencil size={16}/> Definir valores{selected.length ? " ("+selected.length+")" : ""}</button>
      </div>
      <label className="flex items-center gap-2"><input type="checkbox" checked={visible.length>0 && visible.every(t=>selected.includes(t.classe.id))} disabled={!visible.length} onChange={e=>toggle(visible.map(t=>t.classe.id),e.target.checked)}/> Seleccionar classes visíveis</label></>}
      {groups.size === 0 && <p className="rounded-xl border border-border p-5">{resolutionFocus ? "Nenhuma pendência deste tipo encontrada. Volte ao estado da escola para verificar." : "Nenhuma classe encontrada."}</p>}
      {[...groups.entries()].map(([id, items])=><details key={id} open className="rounded-xl border border-border bg-card">
        <summary className="flex cursor-pointer list-none items-center gap-2 p-4 font-semibold text-foreground"><GraduationCap size={20}/><span className="flex-1">{items[0].curso}</span><span className="text-xs font-normal text-muted-foreground">{items.length} classes</span><ChevronDown size={16}/></summary>
        <div className="border-t border-border px-3 py-2">
          {!resolutionFocus && <label className="flex items-center gap-2 p-2 text-xs text-muted-foreground"><input type="checkbox" checked={items.every(t=>selected.includes(t.classe.id))} onChange={e=>toggle(items.map(t=>t.classe.id),e.target.checked)}/> Seleccionar curso</label>}
          {items.map(t=>{ const p=t.own??t.inherited; return <div key={t.classe.id} className="flex flex-wrap items-center gap-3 border-t border-border py-3">
            {!resolutionFocus && <input type="checkbox" aria-label={"Seleccionar "+t.curso+" "+t.classe.nome} checked={selected.includes(t.classe.id)} onChange={e=>toggle([t.classe.id],e.target.checked)}/>}
            <div className="min-w-24 flex-1"><p className="font-medium">{t.classe.nome}</p><p className="text-xs text-muted-foreground">{t.own ? "Preço próprio" : p ? "Herdado no ano" : "Sem regra no ano"}</p></div>
            <div className="text-right font-semibold">{tab==="propinas" ? <>{money(p?.valor_mensalidade)}{p?.valor_mensalidade===0&&<div className="text-xs font-normal text-muted-foreground">{p.propina_zero_confirmada?"Gratuita confirmada":"Por confirmar"}</div>}</> : tab==="matriculas" ? <><div>{money(p?.valor_matricula)}</div><div className="text-xs font-normal text-muted-foreground">Rematrícula: {p?.valor_confirmacao == null ? "Não definida" : money(p.valor_confirmacao)}</div></> : <><div>{p?.dia_vencimento ? "Dia "+p.dia_vencimento : "Não definido"}</div><div className="text-xs font-normal text-muted-foreground">Multa: {p?.multa_atraso_percentual == null ? "Não definida" : p.multa_atraso_percentual+"%"}</div></>}</div>
            {resolutionFocus ? <div className="flex flex-wrap gap-2">{resolutionFocus === "gratuidade" && p && <button type="button" className={primary} disabled={busy} onClick={()=>openZeroConfirmation(p)}>Confirmar gratuidade</button>}<button type="button" className={secondary} disabled={busy} onClick={()=>{const editTab = p && p.valor_mensalidade !== null && p.valor_mensalidade >= 0 && (!Number.isInteger(p.dia_vencimento) || Number(p.dia_vencimento)<1 || Number(p.dia_vencimento)>31) ? "cobranca" : "propinas"; if(p && !t.own) openDefault(p, editTab); else open([t.classe.id], editTab);}}><Pencil size={16}/>{p && p.valor_mensalidade !== null && p.valor_mensalidade >= 0 && (!Number.isInteger(p.dia_vencimento) || Number(p.dia_vencimento)<1 || Number(p.dia_vencimento)>31) ? "Definir vencimento" : "Definir propina"}</button></div> : <div className="flex flex-wrap gap-2">{tab==="propinas"&&t.own?.valor_mensalidade===0&&!t.own.propina_zero_confirmada&&<button type="button" className={secondary} disabled={busy} onClick={()=>openZeroConfirmation(t.own!)}>Confirmar gratuidade</button>}<button type="button" className={secondary} onClick={()=>{if(tab==="propinas"&&sessions.find(s=>s.id===sessionId)?.status==="ativa"&&t.own&&t.classe.curso_id){setReprice({id:t.own.id,label:t.curso+" · "+t.classe.nome,amount:Number(t.own.valor_mensalidade??0)});}else open([t.classe.id]);}}><Pencil size={16}/> Editar</button>{tab==="propinas" && sessions.find(s=>s.id===sessionId)?.status==="ativa" && t.own && t.classe.curso_id && <button type="button" className={secondary} onClick={()=>{if(t.own)setReprice({id:t.own.id,label:t.curso+" · "+t.classe.nome,amount:Number(t.own.valor_mensalidade??0)});}}>{Number(t.own.valor_mensalidade??0)>0?"Actualizar propinas":t.own.propina_zero_confirmada?"Definir preço":"Configurar e gerar"}</button>}</div>}
          </div>;})}
        </div>
      </details>)}
      {!resolutionFocus && <details className="rounded-xl border border-border bg-card p-4"><summary className="cursor-pointer font-medium">Regras padrão da escola e dos cursos</summary><div className="mt-3 space-y-2"><button type="button" className={secondary} disabled={busy||!ready} onClick={openNewDefault}>Nova regra padrão</button></div><div className="mt-3 divide-y divide-border">{inheritedRules.filter(p=>!onlyFreeReview||(p.valor_mensalidade===0&&!p.propina_zero_confirmada)).map(p=><div key={p.id} className="flex flex-wrap items-center gap-3 py-3"><span className="flex-1">{defaultLabel(p)}</span><span>{tab==="propinas"?<>{money(p.valor_mensalidade)}{p.valor_mensalidade===0&&<span className="ml-2 text-xs text-muted-foreground">{p.propina_zero_confirmada?"Gratuita confirmada":"Por confirmar"}</span>}</>:tab==="matriculas"?money(p.valor_matricula):p.dia_vencimento?"Dia "+p.dia_vencimento:"Não definido"}</span>{tab==="propinas"&&p.valor_mensalidade===0&&!p.propina_zero_confirmada&&<button type="button" className={secondary} disabled={busy} onClick={()=>openZeroConfirmation(p)}>Confirmar gratuidade</button>}<button type="button" className={secondary} disabled={busy} onClick={()=>openDefault(p)}><Pencil size={16}/> Editar</button></div>)}</div></details>}

    </>}
    {reprice&&<ReaplicarPrecoModal escolaId={escolaId} sessionId={sessionId} tabelaId={reprice.id} classe={reprice.label} valorActual={reprice.amount} onClose={()=>setReprice(null)} onSuccess={(updated,protectedCount,generated,generationProtected)=>{setReprice(null);invalidateFinanceiroTabelasCache(escolaId);setNotice(generated+" propina(s) gerada(s); "+updated+" actualizada(s); "+protectedCount+" sem alteração."+(generationProtected>0?" "+generationProtected+" matrícula(s) a rever.":""));setRefresh(n=>n+1);onSaved?.();}}/>}
    <ModalShell open={!!zeroRule} title="Confirmar propina gratuita" onClose={()=>{if(!busy)setZeroRule(null);}} footer={<div className="flex justify-end gap-2"><button type="button" className={secondary} disabled={busy} onClick={()=>setZeroRule(null)}>Cancelar</button><button type="button" className={primary} disabled={busy||!ready} onClick={confirmZero}><Check size={16}/>{busy?"A confirmar…":"Confirmar gratuidade"}</button></div>}>
      {zeroRule&&<div className="space-y-3"><p className="font-medium">{defaultLabel(zeroRule)} · {zeroRule.ano_letivo}</p><p>Confirmar propina mensal de 0 Kz?</p>{zeroError&&<p role="alert" className="text-red-600">{zeroError}</p>}</div>}
    </ModalShell>
    <ModalShell open={!!edit} title={edit?.newScope?"Nova regra padrão":edit?.defaultRule?"Editar regra padrão":edit?.ids.length===1 ? "Editar preços da classe" : "Definir valores em massa"} onClose={()=>{if(!busy)setEdit(null);}} mobileFullscreen footer={<div className="flex justify-end gap-2"><button type="button" className={secondary} disabled={busy} onClick={()=>setEdit(null)}>Cancelar</button><button type="button" className={primary} disabled={busy || !ready} onClick={save}><Check size={16}/>{busy?"A guardar…":"Guardar valores"}</button></div>}>
      {edit && <div className="space-y-4">
        <p className="font-medium">{edit.newScope?"Regra padrão":edit.defaultRule?defaultLabel(edit.defaultRule):edit.ids.length+" classe(s)"} · {year}</p>
        {!edit.defaultRule&&!edit.newScope&&<div className="max-h-32 overflow-auto rounded-xl border border-border p-3 text-xs">{editTargets.map(t=><p key={t.classe.id}>{t.curso} · {t.classe.nome}</p>)}</div>}
        {edit.newScope&&<div className="grid gap-3 sm:grid-cols-2">
          <label className="space-y-1">Curso<select className={field} value={edit.newScope.curso} disabled={busy} onChange={e=>{const curso=e.target.value;setEdit(old=>old?.newScope?{...old,newScope:{curso,classe:""}}:old);}}><option value="">Todos os cursos</option>{courses.map(c=><option key={c.id} value={c.id}>{c.nome}</option>)}</select></label>
          <label className="space-y-1">Classe<select className={field} value={edit.newScope.classe} disabled={busy} onChange={e=>{const classe=e.target.value;setEdit(old=>old?.newScope?{...old,newScope:{...old.newScope,classe}}:old);}}><option value="">Todas as classes</option>{classes.filter(c=>(!c.ano_letivo_id||c.ano_letivo_id===sessionId)&&(!edit.newScope?.curso||c.curso_id===edit.newScope.curso)).map(c=><option key={c.id} value={c.id}>{courses.find(x=>x.id===c.curso_id)?.nome??"Ensino geral"} · {c.nome}</option>)}</select></label>
        </div>}
        {needsNew && <p className="text-sm text-muted-foreground">Preencha os valores das classes sem preço próprio.</p>}
        {(edit.tab==="propinas" || needsNew) && <label className="block space-y-1 font-medium">Propina mensal (Kz)<input className={field} inputMode="decimal" value={edit.propina} disabled={busy} onChange={e=>updateEdit("propina",e.target.value)}/></label>}
        {(edit.tab==="matriculas" || needsNew) && <><label className="block space-y-1 font-medium">Matrícula (Kz)<input className={field} inputMode="decimal" value={edit.matricula} disabled={busy} onChange={e=>updateEdit("matricula",e.target.value)}/></label><label className="block space-y-1 font-medium">Rematrícula (Kz)<input className={field} inputMode="decimal" placeholder="Em branco: manter / valor padrão" value={edit.confirmacao} disabled={busy} onChange={e=>updateEdit("confirmacao",e.target.value)}/></label></>}
        {(edit.tab==="cobranca" || needsNew) && <><label className="block space-y-1 font-medium">Dia de vencimento<select className={field} value={edit.dia} disabled={busy} onChange={e=>updateEdit("dia",e.target.value)}><option value="">Seleccionar</option>{Array.from({length:31},(_,i)=><option key={i+1} value={i+1}>Dia {i+1}</option>)}</select></label><label className="block space-y-1 font-medium">Multa por atraso (%)<input className={field} inputMode="decimal" value={edit.multa} disabled={busy} onChange={e=>updateEdit("multa",e.target.value)}/></label></>}
        <p className="text-xs text-muted-foreground">Guardar preços não altera propinas já emitidas.</p>
        {editError && <p role="alert" className="text-red-600">{editError}</p>}
      </div>}
    </ModalShell>
  </div>;
}
