"use client";
import {useCallback,useEffect,useLayoutEffect,useRef,useState,type MutableRefObject} from "react";
import {FileText,Plus,Pencil,Check,ArrowLeft} from "lucide-react";
import {formatHorarioTurmaNome} from "@/utils/formatters";
type Turma={id:string;nome:string|null;turno:string|null;curso?:{nome:string|null}|null;classe?:{nome:string|null}|null};
type Period={id:string;numero:number;data_inicio:string};
type Minute={id:string;revision:number;realizada_em:string;participantes:string;deliberacoes:string;revisao_motivo:string|null;registado_por:string;registado_em:string};
type Draft={realizada_em:string;participantes:string;deliberacoes:string;revisao_motivo:string};
const field="w-full rounded-xl border border-border bg-card p-3 text-sm outline-none focus:border-klasse-gold focus:ring-4 focus:ring-klasse-gold/20";
const primary="inline-flex items-center gap-2 rounded-xl bg-klasse-gold px-4 py-2 text-sm font-semibold text-klasse-gold-900 disabled:opacity-50";
const secondary="inline-flex items-center gap-2 rounded-xl border border-border px-3 py-2 text-sm disabled:opacity-50";
const empty=():Draft=>({realizada_em:"",participantes:"",deliberacoes:"",revisao_motivo:""});
function luandaToday(){const parts=Object.fromEntries(new Intl.DateTimeFormat("sv-SE",{timeZone:"Africa/Luanda",year:"numeric",month:"2-digit",day:"2-digit"}).formatToParts(new Date()).map(p=>[p.type,p.value]));return parts.year+"-"+parts.month+"-"+parts.day;}
export default function CouncilMinutesPanel({escolaId,yearId,closeGuardRef}:{escolaId:string;yearId?:string|null;closeGuardRef?:MutableRefObject<(()=>boolean)|null>}){
 const [turmas,setTurmas]=useState<Turma[]>([]),[periods,setPeriods]=useState<Period[]>([]),[cursor,setCursor]=useState<string|null>(null);
 const [turma,setTurma]=useState(""),[period,setPeriod]=useState(""),[history,setHistory]=useState<Minute[]|null>(null);
 const [editable,setEditable]=useState(false),[loading,setLoading]=useState(true),[saving,setSaving]=useState(false),[error,setError]=useState("");
 const [draft,setDraft]=useState<Draft|null>(null);
 const sequence=useRef(0),lock=useRef(false);
 const request=useCallback(async(payload:Record<string,unknown>)=>{
  if(!yearId)throw new Error("Ano lectivo indisponível.");
  const response=await fetch(`/api/escola/${encodeURIComponent(escolaId)}/conselhos`,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({year:yearId,...payload}),cache:"no-store"});
  const json=await response.json().catch(()=>null);
  if(!response.ok||!json?.ok)throw new Error(json?.error??"Não foi possível consultar as actas.");
  return json;
 },[escolaId,yearId]);
 const loadRoster=useCallback(async(next?:string)=>{
  const token=++sequence.current;setLoading(true);setError("");
  try{
   const result=await request({action:"list",...(next?{cursor:next}:{})});
   if(sequence.current!==token)return;
   const rows=result.turmas as Turma[];
   if(!Array.isArray(rows)||!Array.isArray(result.periodos))throw new Error("Lista indisponível.");
   setTurmas(prev=>next?[...prev,...rows.slice(0,100)]:rows.slice(0,100));
   setCursor(rows.length>100?rows[99].id:null);setPeriods(result.periodos);
  }catch(e){if(sequence.current===token)setError(e instanceof Error?e.message:"Não foi possível carregar as turmas.");}
  finally{if(sequence.current===token)setLoading(false);}
 },[request]);
 const detail=useCallback(async()=>{
  if(!turma||!period)return;
  const token=++sequence.current;setHistory(null);setEditable(false);setLoading(true);setError("");
  try{
   const result=await request({action:"detail",turma,period});
   if(sequence.current!==token)return;
   if(!Array.isArray(result.history))throw new Error("Actas indisponíveis.");
   setHistory(result.history);setEditable(result.editable===true);
  }catch(e){if(sequence.current===token)setError(e instanceof Error?e.message:"Não foi possível carregar a acta.");}
  finally{if(sequence.current===token)setLoading(false);}
 },[request,turma,period]);
 useEffect(()=>{void loadRoster();return()=>{sequence.current++;};},[loadRoster]);
 useEffect(()=>{setHistory(null);setDraft(null);setEditable(false);if(turma&&period)void detail();return()=>{sequence.current++;};},[detail,turma,period]);
 useLayoutEffect(()=>{if(!closeGuardRef)return;closeGuardRef.current=()=>Boolean(draft||lock.current);return()=>{closeGuardRef.current=null;};},[draft,closeGuardRef]);
 useEffect(()=>{if(!draft)return;const prevent=(e:BeforeUnloadEvent)=>{e.preventDefault();e.returnValue="";};window.addEventListener("beforeunload",prevent);return()=>window.removeEventListener("beforeunload",prevent);},[draft]);
 const current=history?.[0];
 const selectedPeriod=periods.find(p=>p.id===period);
 async function save(){
  if(lock.current||!draft||!editable||history===null)return;
  lock.current=true;setSaving(true);setError("");
  try{
   await request({action:"record",turma,period,expected_id:current?.id??null,...draft,revisao_motivo:current?draft.revisao_motivo:null});
   setDraft(null);await detail();
  }catch(e){setError(e instanceof Error?e.message:"Não foi possível registar a acta.");}
  finally{lock.current=false;setSaving(false);}
 }
 return <section className="space-y-4 text-sm">
  <p className="text-muted-foreground">Registe a data, os participantes e as deliberações de um conselho realizado. O registo não altera classificações.</p>
  <div className="grid gap-3 sm:grid-cols-2">
   <label className="space-y-1"><span>Turma</span><select className={field} value={turma} disabled={!!draft||saving||loading} onChange={e=>setTurma(e.target.value)}><option value="">Seleccione a turma</option>{[...turmas].sort((a,b)=>formatHorarioTurmaNome(a).localeCompare(formatHorarioTurmaNome(b),"pt",{numeric:true})).map(t=><option key={t.id} value={t.id}>{formatHorarioTurmaNome(t)}</option>)}</select></label>
   <label className="space-y-1"><span>Trimestre</span><select className={field} value={period} disabled={!!draft||saving||loading} onChange={e=>setPeriod(e.target.value)}><option value="">Seleccione o período</option>{periods.map(p=><option key={p.id} value={p.id}>{p.numero}.º trimestre</option>)}</select></label>
  </div>
  {cursor&&<button type="button" disabled={!!draft||saving||loading} className={secondary} onClick={()=>void loadRoster(cursor)}>Carregar mais turmas</button>}
  {loading&&<p role="status">A carregar…</p>}
  {error&&<div role="alert" className="space-y-2 text-destructive"><p>{error}</p>{!draft&&<button type="button" className={secondary} onClick={()=>void(turma&&period?detail():loadRoster())}>Tentar novamente</button>}</div>}
  {!loading&&history!==null&&!draft&&<div className="space-y-3">
   {current?<article className="space-y-2 rounded-xl border border-border p-4"><p className="flex items-center gap-2 font-semibold text-klasse-green"><FileText size={16}/> Acta registada · versão {current.revision}</p><p>Conselho realizado em {current.realizada_em.split("-").reverse().join("/")}</p><p className="font-medium">Participantes</p><p className="whitespace-pre-wrap break-words">{current.participantes}</p><p className="font-medium">Deliberações</p><p className="whitespace-pre-wrap break-words">{current.deliberacoes}</p><p className="text-xs text-muted-foreground">Registada em {new Date(current.registado_em).toLocaleString("pt-AO",{timeZone:"Africa/Luanda"})}</p>{editable&&<button type="button" className={secondary} onClick={()=>setDraft({realizada_em:current.realizada_em,participantes:current.participantes,deliberacoes:current.deliberacoes,revisao_motivo:""})}><Pencil size={16}/> Rectificar acta</button>}</article>:<div className="space-y-2 rounded-xl border border-border p-4"><p>Nenhuma acta registada para esta turma e período.</p>{editable&&<button type="button" className={primary} onClick={()=>setDraft(empty())}><Plus size={16}/> Registar acta</button>}</div>}
   {history.length>1&&<details className="rounded-xl border border-border p-3"><summary className="cursor-pointer font-semibold">Versões anteriores</summary>{history.slice(1,20).map(row=><article key={row.id} className="space-y-1 border-t border-border py-3"><p className="font-medium">Versão {row.revision} · {row.realizada_em}</p><p className="whitespace-pre-wrap break-words">{row.participantes}</p><p className="whitespace-pre-wrap break-words">{row.deliberacoes}</p>{row.revisao_motivo&&<p>Rectificação: {row.revisao_motivo}</p>}</article>)}{history.length>20&&<p className="text-muted-foreground">A mostrar as 20 versões mais recentes.</p>}</details>}
  </div>}
  {draft&&<form className="space-y-3 rounded-xl border border-border p-4" onSubmit={e=>{e.preventDefault();void save();}}>
   <h3 className="font-semibold">{current?"Rectificar acta":"Registar acta do conselho"}</h3>
   <fieldset disabled={saving} className="space-y-3">
    <label className="block space-y-1"><span>Data da realização</span><input required type="date" className={field} min={selectedPeriod?.data_inicio} max={luandaToday()} value={draft.realizada_em} onChange={e=>setDraft({...draft,realizada_em:e.target.value})}/></label>
    <label className="block space-y-1"><span>Participantes e funções</span><textarea required maxLength={4000} rows={3} className={field} value={draft.participantes} onChange={e=>setDraft({...draft,participantes:e.target.value})}/></label>
    <label className="block space-y-1"><span>Deliberações</span><textarea required maxLength={12000} rows={6} className={field} value={draft.deliberacoes} onChange={e=>setDraft({...draft,deliberacoes:e.target.value})}/></label>
    {current&&<label className="block space-y-1"><span>Motivo da rectificação</span><textarea required maxLength={1000} rows={2} className={field} value={draft.revisao_motivo} onChange={e=>setDraft({...draft,revisao_motivo:e.target.value})}/></label>}
   </fieldset>
   <div className="flex flex-wrap gap-2"><button type="button" disabled={saving} className={secondary} onClick={()=>setDraft(null)}><ArrowLeft size={16}/> Cancelar</button><button type="submit" disabled={saving} className={primary}><Check size={16}/> {saving?"A guardar…":"Confirmar acta"}</button></div>
  </form>}
 </section>;
}
