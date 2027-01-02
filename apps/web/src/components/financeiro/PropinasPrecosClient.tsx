"use client";

import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { Check, ChevronDown, GraduationCap, Pencil, Plus, RefreshCw, Search } from "lucide-react";
import ReaplicarPrecoModal from "@/components/financeiro/ReaplicarPrecoModal";
import CalendarioCobrancaClient from "@/components/financeiro/CalendarioCobrancaClient";
import { ModalShell } from "@/components/ui/ModalShell";
import { PriceRuleFields } from "./PriceRuleFields";
import { decimal, rawPriceValue as raw, selectPriceSession } from "@/lib/financeiro/price-rule-form";
import { inheritedPrice, priceScopeKey } from "@/lib/financeiro/price-scope";
import { fetchSchoolSessions } from "@/lib/schoolSessionsClient";
import { invalidateSetupStateCache, getSetupStateAuthEpoch, subscribeSetupStateAuthEpoch } from "@/lib/setupStateClient";
import { fetchCompleteFinanceiroPriceRows, fetchTuitionDuePolicy, invalidateFinanceiroTabelasCache, saveFinanceiroPriceRule } from "@/lib/financeiroTabelasClient";
import { priceScopeComplete, uniformDueDay, validDueDay, type ExplicitPriceScope, type TuitionDuePolicy } from "@/lib/financeiro/tuition-due-policy";
import NewPriceRuleImpactPreview from "./NewPriceRuleImpactPreview";
import { hasPriceRuleScope, newPriceRulePreviewScopes, newPriceRuleScopeLabel } from "@/lib/financeiro/new-price-rule-preview";

type Session = { id: string; nome?: string | null; status?: string | null; ano_letivo?: number | null; data_inicio?: string | null };
type Classe = { id: string; nome: string; curso_id?: string | null; ano_letivo_id?: string | null };
type Curso = { id: string; nome: string };
type Price = { propina_zero_confirmada?: boolean; id: string; ano_letivo: number; curso_id: string | null; classe_id: string | null; valor_mensalidade: number | null; valor_matricula: number | null; valor_confirmacao: number | null; dia_vencimento: number | null; multa_atraso_percentual?: number | null; updated_at?: string | null };
type Tab = "propinas" | "matriculas" | "cobranca";
type WorkspaceTab = Tab | "calendario";
type Target = { classe: Classe; curso: string; own: Price | undefined; inherited: Price | undefined };
type Edit = { epoch:number; school:string; session:string; ids: string[]; defaultRule?: Price; newScope?: ExplicitPriceScope; tab: Tab; propina: string; matricula: string; confirmacao: string; dia: string; multa: string };
const field = "min-h-11 w-full rounded-xl border border-border bg-background px-3 py-2.5 text-sm text-foreground focus:outline-none focus:border-klasse-gold focus:ring-4 focus:ring-klasse-gold/20";
const primary = "inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-amber px-4 py-2.5 text-sm font-semibold text-amber-900 transition hover:brightness-95 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-klasse-gold/30 disabled:opacity-50 motion-reduce:transition-none";
const secondary = "inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-border bg-card px-3 py-2 text-sm font-medium text-foreground transition hover:bg-muted focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-klasse-gold/30 disabled:opacity-50 motion-reduce:transition-none";
const money = (n: number | null | undefined) => n == null ? "Não definido" : new Intl.NumberFormat("pt-AO", { maximumFractionDigits: 2 }).format(n) + " Kz";
const configuredPrice = (p?: Price) => !!p && p.valor_mensalidade !== null && (Number(p.valor_mensalidade)>0 || (Number(p.valor_mensalidade)===0 && p.propina_zero_confirmada===true));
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
const prices=(escolaId:string,year:number)=>fetchCompleteFinanceiroPriceRows<Price>(escolaId,year);

export default function PropinasPrecosClient({ escolaId, initialTab = "propinas", initialOnlyMissing = false, initialOnlyFreeReview = false, initialSessionId, onSaved, canManagePrices=true }: { canManagePrices?:boolean; escolaId: string; initialTab?: Tab; initialOnlyMissing?: boolean; initialOnlyFreeReview?: boolean; initialSessionId?: string | null; onSaved?: () => void }) {
  const epoch=useSyncExternalStore(subscribeSetupStateAuthEpoch,getSetupStateAuthEpoch,()=>0);
  const [loadedScope,setLoadedScope]=useState<string|null>(null);
  const zeroEpoch=useRef(-1);
  const [tab, setTab] = useState<WorkspaceTab>(initialTab);
  const [sessions, setSessions] = useState<Session[]>([]);
  const [sessionId, setSessionId] = useState(initialSessionId??"");
  const [classes, setClasses] = useState<Classe[]>([]);
  const [courses, setCourses] = useState<Curso[]>([]);
  const [rows, setRows] = useState<Price[]>([]);
  const [collectionPolicy,setCollectionPolicy]=useState<TuitionDuePolicy|null>(null);
  const [collectionEdit,setCollectionEdit]=useState<{mode:"common"|"specific";day:string}|null>(null);
  const [collectionError,setCollectionError]=useState("");
  const commonDay=collectionPolicy?.commonDay??null;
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
    setLoading(true); setFailure(""); setLoadedYear(null);setLoadedScope(null);setEdit(null);setZeroRule(null);
    Promise.all([fetchSchoolSessions(escolaId), catalogue<Classe>("/api/escolas/" + escolaId + "/classes"), catalogue<Curso>("/api/escolas/" + escolaId + "/cursos")])
      .then(([ss, cs, cr]) => {
        if (!ss.ok) throw new Error(ss.error || "Não foi possível carregar o ano lectivo.");
        if (!live) return;
        const list = ss.data ?? [];
        setSessions(list); setClasses(cs); setCourses(cr);
        setSessionId(old => initialSessionId != null ? selectPriceSession(list,initialSessionId) : list.some(s => s.id === old) ? old : selectPriceSession(list,null));
      }).catch(e => { if (live) setFailure(String(e.message ?? e)); })
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [escolaId, refresh, initialSessionId, epoch]);
  useEffect(() => {
    let live = true;
    setLoadedYear(null);setLoadedScope(null); setRows([]); setSelected([]);setCollectionPolicy(null);setCollectionEdit(null);setCollectionError("");
    if (year !== null && !ambiguous && !loading) {
      Promise.all([prices(escolaId,year),fetchTuitionDuePolicy(escolaId,sessionId,year)]).then(([data,policy])=>{
        if(!policy)throw new Error("Não foi possível consultar as regras de cobrança. Actualize e tente novamente.");
        if(live){setRows(data);setCollectionPolicy(policy);setLoadedYear(year);setLoadedScope(JSON.stringify([escolaId,sessionId,epoch]));}
      })
        .catch(e => { if (live) setFailure(String(e.message ?? e)); });
    }
    return () => { live = false; };
  }, [escolaId, year, ambiguous, loading, refresh,sessionId,epoch]);
  const scopeKey=JSON.stringify([escolaId,sessionId,epoch]);
  const currentScope=useRef(scopeKey);
  useEffect(()=>{currentScope.current=scopeKey;return()=>{currentScope.current="";};},[scopeKey]);
  // Depois de guardar só mudam valores: relê-os sem desmontar a lista nem perder a posição.
  async function reloadPrices(){
    if(year===null)return;
    try{
      const [data,policy]=await Promise.all([prices(escolaId,year),fetchTuitionDuePolicy(escolaId,sessionId,year)]);
      if(currentScope.current!==scopeKey)return;
      if(!policy)throw new Error();
      setRows(data);setCollectionPolicy(policy);
    }catch{if(currentScope.current===scopeKey)setRefresh(n=>n+1);}
  }
  const duplicateScopes=useMemo(()=>{const seen=new Set<string>();return rows.some(p=>{const k=(p.curso_id??"")+"/"+(p.classe_id??"");if(seen.has(k))return true;seen.add(k);return false;});},[rows]);
  const targetUnavailable=initialSessionId!=null&&!sessions.some(s=>s.id===initialSessionId);
  const yearActive = collectionPolicy?.active===true;
  const ready = collectionPolicy!==null && !targetUnavailable && !loading && !failure && year !== null && loadedYear === year && loadedScope===JSON.stringify([escolaId,sessionId,epoch]) && !ambiguous && !duplicateScopes;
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
  function selectNewScope(scope:ExplicitPriceScope){
    const target=scope.mode==="class"?targets.find(t=>t.classe.id===scope.classe):undefined;
    const base=scope.mode==="class"?target?.own??target?.inherited:
      rows.find(p=>p.curso_id===(scope.curso||null)&&p.classe_id===null)??rows.find(p=>p.curso_id===null&&p.classe_id===null);
    const valid=priceScopeComplete(scope);
    setEdit(old=>old?.newScope?{...old,newScope:scope,propina:valid?raw(base?.valor_mensalidade):"",matricula:valid?raw(base?.valor_matricula):"",
      confirmacao:valid?raw(base?.valor_confirmacao):"",dia:raw(commonDay??(valid?base?.dia_vencimento:null)),multa:valid?raw(base?.multa_atraso_percentual):""}:old);
    setEditError("");
  }
  const configured = targets.filter(t => configuredPrice(t.own ?? t.inherited)).length;
  const visible = targets.filter(t => (!onlyFreeReview || ((t.own ?? t.inherited)?.valor_mensalidade===0 && !(t.own ?? t.inherited)?.propina_zero_confirmada)) && (!onlyMissing || !configuredPrice(t.own ?? t.inherited)) && (t.curso + " " + t.classe.nome).toLocaleLowerCase().includes(search.toLocaleLowerCase()));
  const groups = new Map<string, Target[]>();
  for (const t of visible) { const key = t.classe.curso_id ?? ""; groups.set(key, [...(groups.get(key) ?? []), t]); }
  function toggle(ids: string[], checked: boolean) {
    setSelected(old => checked ? [...new Set([...old, ...ids])] : old.filter(id => !ids.includes(id)));
  }
  function open(ids: string[]) {
    if (!canManagePrices || !ready || !yearActive || !ids.length || tab === "calendario" || busy) return;
    const target = ids.length === 1 ? targets.find(t => t.classe.id === ids[0]) : undefined;
    const p = target?.own ?? target?.inherited;
    setEditError(""); setNotice("");
    setEdit({ epoch,school:escolaId,session:sessionId,ids, tab, propina: raw(p?.valor_mensalidade), matricula: raw(p?.valor_matricula), confirmacao: raw(p?.valor_confirmacao), dia: raw(commonDay??p?.dia_vencimento), multa: raw(p?.multa_atraso_percentual) });
  }
  const editTargets = targets.filter(t => edit?.ids.includes(t.classe.id));
  const needsNew = Boolean(edit?.newScope)||editTargets.some(t => !t.own);
  // Population preview for rules being created, in the exact scope that
  // will be saved. Informational only: saving is never blocked by it.
  const newScopeExists = Boolean(edit?.newScope) && hasPriceRuleScope(rows, edit!.newScope!.curso || null, edit!.newScope!.classe || null);
  const previewScopes = !edit || newScopeExists || (edit.newScope&&!priceScopeComplete(edit.newScope)) ? [] : newPriceRulePreviewScopes({
    newScope: edit.newScope ? {
      cursoId: edit.newScope.curso || null,
      classeId: edit.newScope.classe || null,
      label: newPriceRuleScopeLabel({
        cursoNome: edit.newScope.curso ? courses.find(c => c.id === edit.newScope!.curso)?.nome : null,
        classeNome: edit.newScope.classe ? classes.find(c => c.id === edit.newScope!.classe)?.nome : null,
      }),
    } : null,
    targets: editTargets.map(t => ({ cursoId: t.classe.curso_id ?? null, classeId: t.classe.id, label: t.curso + " · " + t.classe.nome, hasOwnRule: Boolean(t.own) })),
  });
  const inheritedRules=rows.filter(p=>(!p.curso_id||!p.classe_id)&&!targets.some(t=>t.own?.id===p.id));
  function openDefault(rule:Price){if(!canManagePrices||!ready||!yearActive||tab==="calendario"||busy)return;setEditError("");setNotice("");setEdit({epoch,school:escolaId,session:sessionId,ids:[],defaultRule:rule,tab,propina:raw(rule.valor_mensalidade),matricula:raw(rule.valor_matricula),confirmacao:raw(rule.valor_confirmacao),dia:raw(commonDay??rule.dia_vencimento),multa:raw(rule.multa_atraso_percentual)});}
  function openNewDefault(){if(!canManagePrices||!ready||!yearActive||tab==='calendario'||busy)return;setEditError('');setEdit({epoch,school:escolaId,session:sessionId,ids:[],newScope:{mode:"class",curso:'',classe:''},tab,propina:'',matricula:'',confirmacao:'',dia:raw(commonDay),multa:''});}
  const defaultLabel=(p:Price)=>[p.curso_id?courses.find(c=>c.id===p.curso_id)?.nome??"Curso indisponível":null,p.classe_id?classes.find(c=>c.id===p.classe_id)?.nome??"Classe indisponível":null].filter(Boolean).join(" · ")||"Toda a escola";
  function openZeroConfirmation(p:Price) { if (!canManagePrices || !ready || !yearActive || busy || p.valor_mensalidade!==0 || p.propina_zero_confirmada) return; setZeroError("");zeroEpoch.current=epoch;setZeroRule(p); }
  async function confirmZero() {
    if(!canManagePrices||!zeroRule||!ready||saving.current)return;
    if(!yearActive){setZeroError("Ano lectivo em consulta: não é possível confirmar alterações neste ano.");return;}
    saving.current=true;setBusy(true);setZeroError("");
    try {
      await saveFinanceiroPriceRule(escolaId, "PATCH", {id:zeroRule.id,escola_id:escolaId,expected_updated_at:zeroRule.updated_at??null,confirmar_propina_zero:true},zeroEpoch.current);
      invalidateFinanceiroTabelasCache(escolaId);invalidateSetupStateCache(escolaId);
      setNotice("Propina gratuita confirmada.");setZeroRule(null);onSaved?.();await reloadPrices();
    } catch(e) {setZeroError(e instanceof Error?e.message:"Não foi possível confirmar.");}
    finally {saving.current=false;setBusy(false);}
  }
  function updateEdit(key: "propina" | "matricula" | "confirmacao" | "dia" | "multa", value: string) {
    setEdit(old => old ? { ...old, [key]: value } : old);
  }
  async function save() {
    if (!canManagePrices || !edit || !ready || year === null || saving.current || edit.epoch!==getSetupStateAuthEpoch() || edit.school!==escolaId || edit.session!==sessionId) return;
    if (!yearActive) { setEditError("Ano lectivo em consulta: os preços deste ano não podem ser alterados."); return; }
    if(edit.newScope&&(!priceScopeComplete(edit.newScope)||newScopeExists)){setEditError("Seleccione um âmbito sem regra própria ou edite a regra existente.");return;}
    const propina = decimal(edit.propina, 0.01), matricula = decimal(edit.matricula, 0), confirmacao = edit.confirmacao === "" ? null : decimal(edit.confirmacao, 0);
    const dia = commonDay??Number(edit.dia), multa = edit.multa === "" ? null : decimal(edit.multa, 0, 100);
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
          await saveFinanceiroPriceRule(escolaId, "POST", {escola_id:escolaId,session_id:sessionId,ano_letivo:year,create_only:true,curso_id:curso||null,classe_id:classe||null,valor_mensalidade:propina,valor_matricula:matricula,valor_confirmacao:confirmacao,dia_vencimento:dia,multa_atraso_percentual:multa??0},edit.epoch);
          setNotice("Regra de preço criada.");setEdit(null);onSaved?.();await reloadPrices();
        }catch(e){setEditError(e instanceof Error?e.message:"Não foi possível criar a regra.");}
        return;
      }
      if(edit.defaultRule){
        const rule=edit.defaultRule;
        const payload:Record<string,unknown>={escola_id:escolaId,id:rule.id,expected_updated_at:rule.updated_at??null};
        if(edit.tab==="propinas")payload.valor_mensalidade=propina;
        if(edit.tab==="matriculas"){payload.valor_matricula=matricula;if(confirmacao!==null)payload.valor_confirmacao=confirmacao;}
        if(edit.tab==="cobranca"){if(commonDay===null)payload.dia_vencimento=dia;if(multa!==null)payload.multa_atraso_percentual=multa;}
        try{await saveFinanceiroPriceRule(escolaId, "PATCH", payload,edit.epoch);setNotice("Regra padrão guardada.");setEdit(null);onSaved?.();await reloadPrices();}catch(e){setEditError(e instanceof Error?e.message:"Não foi possível guardar a regra.");}
        return;
      }
      // Sequential requests reuse existing authorization and audit paths. Never reprice issued charges.
      for (const t of editTargets) {
        if(edit.epoch!==getSetupStateAuthEpoch()){failed.push(t.curso+" · "+t.classe.nome);continue;}
        const payload: Record<string, unknown> = { escola_id: escolaId };
        if (t.own) {
          payload.id = t.own.id; payload.expected_updated_at = t.own.updated_at ?? null;
          if (edit.tab === "propinas") payload.valor_mensalidade = propina;
          if (edit.tab === "matriculas") {
            payload.valor_matricula = matricula;
            if (confirmacao !== null) payload.valor_confirmacao = confirmacao;
          }
          if (edit.tab === "cobranca") {
            if(commonDay===null)payload.dia_vencimento = dia;
            if (multa !== null) payload.multa_atraso_percentual = multa;
          }
        } else {
          Object.assign(payload, { create_only: true, session_id:sessionId, ano_letivo: year, curso_id: t.classe.curso_id ?? null, classe_id: t.classe.id,
            valor_mensalidade: propina, valor_matricula: matricula, valor_confirmacao: confirmacao, dia_vencimento: dia, multa_atraso_percentual: multa ?? t.inherited?.multa_atraso_percentual ?? 0 });
        }
        try { await saveFinanceiroPriceRule(escolaId, t.own ? "PATCH" : "POST", payload,edit.epoch); succeeded.push(t.classe.id); }
        catch { failed.push(t.curso + " · " + t.classe.nome); }
      }
      invalidateFinanceiroTabelasCache(escolaId);
      if(edit.epoch!==getSetupStateAuthEpoch())return;
      setNotice(succeeded.length + " classe(s) guardada(s)." + (failed.length ? " Não confirmadas: " + failed.join("; ") + ". Actualize antes de tentar novamente." : ""));
      setEdit(null); setSelected([]);
      if (succeeded.length) onSaved?.();
      await reloadPrices();
    } finally { saving.current = false; setBusy(false); }
  }
  const collectionMode=collectionEdit?.mode??(commonDay===null?"specific":"common");
  const collectionDay=collectionEdit?.day??raw(commonDay);
  async function saveCollection(){
    if(!canManagePrices||!ready||!collectionPolicy?.active||!collectionEdit||year===null||saving.current||epoch!==getSetupStateAuthEpoch())return;
    const day=collectionEdit.mode==="specific"?null:Number(collectionEdit.day);
    if(day!==null&&!validDueDay(day)){setCollectionError("Seleccione o dia de vencimento.");return;}
    if(day===commonDay)return;
    saving.current=true;setBusy(true);setCollectionError("");
    try{
      const result=await saveFinanceiroPriceRule(escolaId,"PATCH",{collection_policy:true,session_id:sessionId,ano_letivo:year,
        common_day:day,expected_day:commonDay,expected_rules:rows.map(({id,updated_at})=>({id,updated_at:updated_at??null}))},epoch);
      if(result.common_day!==day)throw new Error("Não foi possível confirmar a configuração. Actualize.");
      setCollectionEdit(null);setNotice(day===null?"Pode definir vencimentos próprios por classe ou curso. Os dias actuais mantêm-se.":`Vencimento comum guardado: dia ${day}, ano lectivo ${year}.`);
      onSaved?.();await reloadPrices();
    }catch(e){setCollectionError(e instanceof Error?e.message:"Não foi possível guardar o vencimento.");}
    finally{saving.current=false;setBusy(false);}
  }
  const tabs: { id: WorkspaceTab; label: string }[] = [{ id: "propinas", label: "Propinas" }, { id: "matriculas", label: "Matrículas e rematrículas" }, { id: "cobranca", label: "Regras de cobrança" }, { id: "calendario", label: "Calendário" }];
  return <div className="space-y-5 text-sm">
    <div className="flex flex-wrap items-end justify-between gap-3">
      <label className="block min-w-48 space-y-1 font-medium">Ano lectivo
        <select className={field} value={sessionId} disabled={loading || busy || initialSessionId!=null} onChange={e => { setSessionId(e.target.value); setNotice(""); setEdit(null); setReprice(null); }}>
          {!sessions.length||targetUnavailable ? <option value="">Ano lectivo indisponível</option> : null}
          {sessions.map(s => <option key={s.id} value={s.id}>{s.nome || yearOf(s) || "Ano sem identificação"}{s.status === "ativa" ? " · Actual" : " · Em consulta"}</option>)}
        </select>
      </label>
      <button type="button" className={secondary} disabled={loading || busy} onClick={() => setRefresh(n => n+1)}><RefreshCw size={16}/> Actualizar</button>
    </div>
    <nav aria-label="Configuração de preços" className="flex flex-wrap gap-2 border-b border-border pb-2">
      {tabs.map(t => <button key={t.id} type="button" aria-pressed={tab === t.id} className={tab === t.id ? "inline-flex min-h-11 items-center rounded-xl border border-klasse-gold/40 bg-klasse-gold/10 px-3 py-2 font-semibold text-foreground focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-klasse-gold/30" : secondary} onClick={() => { setTab(t.id); setSelected([]); setOnlyMissing(false); }}>{t.label}</button>)}
    </nav>
    {failure ? <p role="alert" className="rounded-xl border border-border p-4 text-red-600">{failure}</p> : !loading&&targetUnavailable ? <p role="alert" className="rounded-xl border border-border p-4 text-sm">O ano lectivo solicitado não está disponível nesta escola. Nenhum outro ano foi seleccionado.</p> : ambiguous ? <p role="alert">Há mais de uma sessão para este ano. Resolva a configuração académica antes de definir preços.</p> : duplicateScopes ? <p role="alert" className="rounded-xl border border-border p-4">Existem regras de preço duplicadas neste ano lectivo. A edição está temporariamente indisponível.</p> : loading || year !== null && !ready ? <p role="status" className="rounded-xl border border-border p-5">A carregar preços e classes…</p> : !ready ? <p>Configure primeiro o ano lectivo da escola.</p> : tab === "calendario" ? <CalendarioCobrancaClient key={sessionId} escolaId={escolaId} sessionId={sessionId} diaComum={commonDay} onAlterado={()=>{onSaved?.();void reloadPrices();}}/> : <>
      {tab==="cobranca"&&collectionPolicy&&<section aria-label="Vencimento das propinas" className="space-y-3 rounded-xl border border-border bg-card p-4">
        <h2 className="text-base font-semibold">Vencimento das propinas</h2>
        <fieldset disabled={busy||!canManagePrices||!collectionPolicy.active} className="space-y-3">
          <legend className="sr-only">Modo de vencimento</legend>
          <label className="flex min-h-11 items-center gap-3"><input type="radio" name="tuition-due-mode" checked={collectionMode==="common"} onChange={()=>setCollectionEdit({mode:"common",day:raw(commonDay??uniformDueDay(rows))})}/> Mesmo vencimento para todas as classes</label>
          <label className="flex min-h-11 items-center gap-3"><input type="radio" name="tuition-due-mode" checked={collectionMode==="specific"} onChange={()=>setCollectionEdit({mode:"specific",day:""})}/> Vencimento por classe ou curso</label>
          {collectionMode==="common"&&<label className="block space-y-1 font-medium">Dia de vencimento mensal
            <select className={field} value={collectionDay} onChange={e=>setCollectionEdit({mode:"common",day:e.target.value})}><option value="">Seleccionar dia</option>{Array.from({length:28},(_,i)=><option key={i+1} value={i+1}>Dia {i+1}</option>)}</select></label>}
          {collectionEdit&&<><p className="text-sm text-muted-foreground">{collectionMode==="common"?`Aplica-se a ${rows.length} regra(s) deste ano lectivo, incluindo as novas, e substitui dias próprios diferentes (${[...new Set(rows.map(r=>r.dia_vencimento).filter(d=>d!=null&&d!==Number(collectionDay)))].sort((a,b)=>Number(a)-Number(b)).map(d=>"dia "+d).join(", ")||"nenhum"}). Não altera os valores nem as propinas já emitidas. Se voltar a vencimento por classe ou curso, os dias actuais mantêm-se; os dias anteriores não são restaurados.`:"Os vencimentos actuais mantêm-se. Poderá definir outros por classe ou curso."}</p>
            <button type="button" className={primary} disabled={busy||!ready||(collectionMode==="common"&&(!validDueDay(Number(collectionDay))||Number(collectionDay)===commonDay))||(collectionMode==="specific"&&commonDay===null)} onClick={()=>void saveCollection()}><Check size={16}/>{busy?"A guardar…":"Guardar vencimento"}</button></>}
        </fieldset>
        {!collectionPolicy.active&&<p className="text-muted-foreground">Ano lectivo em consulta.</p>}
        {collectionError&&<p role="alert" className="text-red-600">{collectionError}</p>}
      </section>}
      {commonDay!==null&&<p className="text-sm text-muted-foreground">Vencimento comum: dia {commonDay} para todas as classes, sem excepções por classe ou curso enquanto estiver activo. {canManagePrices&&yearActive&&<button type="button" className="inline-flex min-h-11 items-center font-medium underline focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-klasse-gold/30" onClick={()=>{setTab("cobranca");setSelected([]);}}>Alterar</button>}</p>}
      {!yearActive&&<p role="status" className="rounded-xl border border-border bg-card p-3 text-sm">Ano lectivo em consulta: os preços e o vencimento deste ano não podem ser alterados aqui.</p>}
      <div className="grid grid-cols-3 gap-2 sm:gap-4">
        {[["Classes", targets.length], ["Com preço no ano", configured], ["Sem preço no ano", targets.length-configured]].map(([label,value]) => <div key={label} className="rounded-xl border border-border bg-card p-3 sm:p-4"><p className="text-xs text-muted-foreground">{label}</p><p className="mt-1 text-2xl font-bold text-foreground">{value}</p></div>)}
      </div>
      {notice && <p role="status" className="rounded-xl border border-border bg-card p-3">{notice}</p>}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="relative min-w-0 flex-1"><Search className="absolute left-3 top-3 text-muted-foreground" size={16}/><input aria-label="Pesquisar curso ou classe" placeholder="Pesquisar curso ou classe" value={search} onChange={e=>setSearch(e.target.value)} className={field+" pl-9"}/></div>
        <label className="flex items-center gap-2"><input type="checkbox" checked={onlyMissing} onChange={e=>setOnlyMissing(e.target.checked)}/> Sem propina no ano</label>
        {initialOnlyFreeReview&&<label className="flex items-center gap-2"><input type="checkbox" checked={onlyFreeReview} onChange={e=>setOnlyFreeReview(e.target.checked)}/> Apenas gratuidades por confirmar</label>}
        <button type="button" className={primary} disabled={busy||!ready||!canManagePrices||!yearActive} onClick={openNewDefault}><Plus size={16}/> {tab==="propinas"?"Definir propina":tab==="matriculas"?"Definir taxa":"Nova regra"}</button>
        {selected.length>0&&<button type="button" className={secondary} disabled={busy||!canManagePrices||!yearActive} onClick={()=>open(selected)}><Pencil size={16}/> Definir para seleccionadas ({selected.length})</button>}
      </div>
      <label className="flex items-center gap-2"><input type="checkbox" checked={visible.length>0 && visible.every(t=>selected.includes(t.classe.id))} disabled={!visible.length} onChange={e=>toggle(visible.map(t=>t.classe.id),e.target.checked)}/> Seleccionar classes visíveis</label>
      {groups.size === 0 && <p className="rounded-xl border border-border p-5">Nenhuma classe encontrada.</p>}
      {[...groups.entries()].map(([id, items])=><details key={id} open className="rounded-xl border border-border bg-card">
        <summary className="flex cursor-pointer list-none items-center gap-2 p-4 font-semibold text-foreground"><GraduationCap size={20}/><span className="flex-1">{items[0].curso}</span><span className="text-xs font-normal text-muted-foreground">{items.length} classes</span><ChevronDown size={16}/></summary>
        <div className="border-t border-border px-3 py-2">
          <label className="flex items-center gap-2 p-2 text-xs text-muted-foreground"><input type="checkbox" checked={items.every(t=>selected.includes(t.classe.id))} onChange={e=>toggle(items.map(t=>t.classe.id),e.target.checked)}/> Seleccionar curso</label>
          {items.map(t=>{ const p=t.own??t.inherited; return <div key={t.classe.id} className="flex flex-wrap items-center gap-3 border-t border-border py-3">
            <input type="checkbox" aria-label={"Seleccionar "+t.curso+" "+t.classe.nome} checked={selected.includes(t.classe.id)} onChange={e=>toggle([t.classe.id],e.target.checked)}/>
            <div className="min-w-24 flex-1"><p className="font-medium">{t.classe.nome}</p><p className="text-xs text-muted-foreground">{t.own ? "Preço próprio" : p ? "Herdado no ano" : "Sem regra no ano"}</p></div>
            <div className="text-right font-semibold">{tab==="propinas" ? <>{money(p?.valor_mensalidade)}{p?.valor_mensalidade===0&&<div className="text-xs font-normal text-muted-foreground">{p.propina_zero_confirmada?"Gratuita confirmada":"Por confirmar"}</div>}</> : tab==="matriculas" ? <><div>{money(p?.valor_matricula)}</div><div className="text-xs font-normal text-muted-foreground">Rematrícula: {p?.valor_confirmacao == null ? "Segue o catálogo de serviços" : money(p.valor_confirmacao)}</div></> : <><div>{p?.dia_vencimento ? "Dia "+p.dia_vencimento : "Não definido"}</div><div className="text-xs font-normal text-muted-foreground">Multa: {p?.multa_atraso_percentual == null ? "Não definida" : p.multa_atraso_percentual+"%"}</div></>}</div>
            <div className="flex flex-wrap gap-2">{canManagePrices&&tab==="propinas"&&t.own?.valor_mensalidade===0&&!t.own.propina_zero_confirmada&&<button type="button" className={secondary} disabled={busy} onClick={()=>openZeroConfirmation(t.own!)}>Confirmar gratuidade</button>}<button type="button" className={secondary} disabled={busy||!canManagePrices||!yearActive} onClick={()=>open([t.classe.id])}><Pencil size={16}/> Editar</button>{canManagePrices && tab==="propinas" && sessions.find(s=>s.id===sessionId)?.status==="ativa" && t.own && t.classe.curso_id && <button type="button" className={secondary} onClick={()=>{if(t.own)setReprice({id:t.own.id,label:t.curso+" · "+t.classe.nome,amount:Number(t.own.valor_mensalidade??0)});}}>{Number(t.own.valor_mensalidade??0)>0?"Actualizar propinas":t.own.propina_zero_confirmada?"Definir preço":"Configurar e gerar"}</button>}</div>
          </div>;})}
        </div>
      </details>)}
      {inheritedRules.length>0&&<details open={initialOnlyFreeReview||undefined} className="rounded-xl border border-border bg-card p-4"><summary className="cursor-pointer font-medium">Regras padrão da escola e dos cursos</summary><div className="mt-3 divide-y divide-border">{inheritedRules.filter(p=>!onlyFreeReview||(p.valor_mensalidade===0&&!p.propina_zero_confirmada)).map(p=><div key={p.id} className="flex flex-wrap items-center gap-3 py-3"><span className="flex-1">{defaultLabel(p)}</span><span>{tab==="propinas"?<>{money(p.valor_mensalidade)}{p.valor_mensalidade===0&&<span className="ml-2 text-xs text-muted-foreground">{p.propina_zero_confirmada?"Gratuita confirmada":"Por confirmar"}</span>}</>:tab==="matriculas"?money(p.valor_matricula):p.dia_vencimento?"Dia "+p.dia_vencimento:"Não definido"}</span>{canManagePrices&&tab==="propinas"&&p.valor_mensalidade===0&&!p.propina_zero_confirmada&&<button type="button" className={secondary} disabled={busy} onClick={()=>openZeroConfirmation(p)}>Confirmar gratuidade</button>}<button type="button" className={secondary} disabled={busy||!canManagePrices||!yearActive} onClick={()=>openDefault(p)}><Pencil size={16}/> Editar</button></div>)}</div></details>}

    </>}
    {reprice&&<ReaplicarPrecoModal escolaId={escolaId} sessionId={sessionId} tabelaId={reprice.id} classe={reprice.label} valorActual={reprice.amount} onClose={()=>setReprice(null)} onSuccess={(updated,protectedCount,generated,generationProtected)=>{setReprice(null);invalidateFinanceiroTabelasCache(escolaId);invalidateSetupStateCache(escolaId);setNotice(generated+" propina(s) gerada(s); "+updated+" actualizada(s); "+protectedCount+" sem alteração."+(generationProtected>0?" "+generationProtected+" matrícula(s) a rever.":""));onSaved?.();setBusy(true);void reloadPrices().finally(()=>setBusy(false));}}/>}
    <ModalShell open={!!zeroRule} title="Confirmar propina gratuita" onClose={()=>{if(!busy)setZeroRule(null);}} footer={<div className="flex justify-end gap-2"><button type="button" className={secondary} disabled={busy} onClick={()=>setZeroRule(null)}>Cancelar</button><button type="button" className={primary} disabled={busy||!ready} onClick={confirmZero}><Check size={16}/>{busy?"A confirmar…":"Confirmar gratuidade"}</button></div>}>
      {zeroRule&&<div className="space-y-3"><p className="font-medium">{defaultLabel(zeroRule)} · {zeroRule.ano_letivo}</p><p>Confirmar propina mensal de 0 Kz?</p>{zeroError&&<p role="alert" className="text-red-600">{zeroError}</p>}</div>}
    </ModalShell>
    <ModalShell open={!!edit} title={edit?.newScope?(edit.tab==="propinas"?"Definir propina":"Definir valores"):edit?.defaultRule?"Editar regra padrão":edit?.ids.length===1 ? "Editar preços da classe" : "Definir valores em massa"} onClose={()=>{if(!busy)setEdit(null);}} mobileFullscreen footer={<div className="flex justify-end gap-2"><button type="button" className={secondary} disabled={busy} onClick={()=>setEdit(null)}>Cancelar</button><button type="button" className={primary} disabled={busy || !ready || !!(edit?.newScope&&(!priceScopeComplete(edit.newScope)||newScopeExists))} onClick={save}><Check size={16}/>{busy?"A guardar…":"Guardar valores"}</button></div>}>
      {edit && <div className="space-y-4">
        <p className="font-medium">{edit.newScope?(edit.newScope.mode==="school"?"Toda a escola":edit.newScope.mode==="course"?"Um curso":"Uma classe"):edit.defaultRule?defaultLabel(edit.defaultRule):edit.ids.length+" classe(s)"} · {year}</p>
        {edit.defaultRule&&<p className="text-sm text-muted-foreground">Esta regra é herdada pelas classes sem preço próprio neste âmbito. Classes com preço próprio não mudam.</p>}
        {!edit.newScope&&!edit.defaultRule&&editTargets.some(t=>!t.own&&t.inherited)&&<p className="text-sm text-muted-foreground">Ao guardar, as classes que hoje herdam passam a ter preço próprio e deixam de seguir a regra do curso ou da escola.</p>}
        {!edit.defaultRule&&!edit.newScope&&<div className="max-h-32 overflow-auto rounded-xl border border-border p-3 text-xs">{editTargets.map(t=><p key={t.classe.id}>{t.curso} · {t.classe.nome}</p>)}</div>}
        {edit.newScope&&<div className="space-y-3">
          <label className="block space-y-1 font-medium">Aplicar a
            <select className={field} value={edit.newScope.mode} disabled={busy} onChange={e=>{const mode=e.target.value as ExplicitPriceScope["mode"];selectNewScope({mode,curso:"",classe:""});}}>
              <option value="class">Uma classe</option><option value="course">Um curso</option><option value="school">Toda a escola</option>
            </select></label>
          {edit.newScope.mode==="course"&&<label className="block space-y-1 font-medium">Curso<select className={field} value={edit.newScope.curso} disabled={busy} onChange={e=>{const curso=e.target.value;selectNewScope({mode:"course",curso,classe:""});}}><option value="">Seleccionar curso</option>{courses.map(c=><option key={c.id} value={c.id}>{c.nome}</option>)}</select></label>}
          {edit.newScope.mode==="class"&&<label className="block space-y-1 font-medium">Classe<select className={field} value={edit.newScope.classe} disabled={busy} onChange={e=>{const classe=e.target.value;const target=targets.find(t=>t.classe.id===classe);selectNewScope({mode:"class",curso:target?.classe.curso_id??"",classe});}}><option value="">Seleccionar classe</option>{targets.map(t=><option key={t.classe.id} value={t.classe.id}>{t.classe.nome} · {t.curso}</option>)}</select></label>}
          {edit.newScope.mode==="class"&&!targets.length&&<p role="status">Não há classes neste ano lectivo.</p>}
        </div>}
        {needsNew && <p className="text-sm text-muted-foreground">Preencha os valores em falta. Os mesmos valores também actualizam as classes seleccionadas que já têm preço próprio.</p>}
        <PriceRuleFields values={edit} onChange={updateEdit} disabled={busy}
          fields={[...(edit.tab==="propinas" || needsNew ? ["propina" as const] : []),
            ...(edit.tab==="matriculas" || needsNew ? ["matricula" as const,"confirmacao" as const] : []),
            ...(edit.tab==="cobranca" || needsNew ? [...(commonDay===null?["dia" as const]:[]),"multa" as const] : [])]} />
        {commonDay!==null&&(needsNew||edit.tab==="cobranca")&&<p className="text-sm text-muted-foreground">Vencimento comum: dia {commonDay}.</p>}
        {newScopeExists && <div role="status" className="space-y-2 text-sm text-muted-foreground"><p>Já existe uma regra neste âmbito.</p><button type="button" className={secondary} disabled={busy} onClick={()=>{const rule=rows.find(p=>priceScopeKey(p.curso_id,p.classe_id)===priceScopeKey(edit.newScope?.curso,edit.newScope?.classe));if(rule)openDefault(rule);}}>Editar regra existente</button></div>}
        {previewScopes.length > 0 && sessionId && year !== null && <NewPriceRuleImpactPreview escolaId={escolaId} sessionId={sessionId} year={year} scopes={previewScopes} />}
        <p className="text-xs text-muted-foreground">Guardar preços não altera propinas já emitidas.</p>
        {editError && <p role="alert" className="text-red-600">{editError}</p>}
      </div>}
    </ModalShell>
  </div>;
}
