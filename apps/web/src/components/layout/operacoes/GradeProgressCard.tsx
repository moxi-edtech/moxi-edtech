"use client";
import {useEffect,useRef,useState} from "react";
import Link from "next/link";
import {ClipboardCheck,ChevronRight,RefreshCw,Search} from "lucide-react";
import {ModalShell} from "@/components/ui/ModalShell";
import {gradeLaunchDeadlineLabel,gradeLaunchSummaryLabel} from "@/lib/academico/grade-launch-deadline";

const labels={concluida:"Pauta concluída",por_concluir:"Notas lançadas · por concluir",notas_pendentes:"Notas por lançar",sem_alunos:"Sem alunos elegíveis",indisponivel:"Indisponível"} as const;
type Status=keyof typeof labels;
type Row={id:string;turma_id:string;turma_nome:string|null;turno:string|null;disciplina_id:string;disciplina_nome:string|null;professor_nome:string|null;estado:Status;motivo:string|null;alunos:number|null;expected:number|null;missing:number|null;concluido_em:string|null;componentes:{tipo:string;total:number;registadas:number;pendentes:number}[]|null};
type Result={ok:true;escolaId:string;anoLetivoId:string;periodoId:string;prazo_efectivo_em:string|null;periodos:{id:string;numero:number;prazo_efectivo_em:string|null}[];trimestre:number;ano:number;total:number;summary:Record<Status,number>;items:Row[];page:number};
const control="min-h-10 rounded-xl border border-border bg-card px-3 py-2 text-sm focus:border-klasse-gold focus:ring-4 focus:ring-klasse-gold/20 outline-none";

export default function GradeProgressCard({escolaId,portalBase="admin"}:{escolaId:string;portalBase?:"admin"|"operacoes"}){
 const [open,setOpen]=useState(false);const trigger=useRef<HTMLButtonElement>(null);
 const [headline,setHeadline]=useState<string|null>(null);
 useEffect(()=>{
  const controller=new AbortController();
  const timer=window.setTimeout(()=>controller.abort(),15000);
  void(async()=>{
   try{
    const params=new URLSearchParams({school:escolaId,state:"todos",page:"1"});
    const response=await fetch("/api/secretaria/notas/acompanhamento?"+params,{cache:"no-store",signal:controller.signal});
    const data=await response.json().catch(()=>null);
    if(controller.signal.aborted||!response.ok||!data?.ok||data.escolaId!==escolaId||!data.summary)return;
    const parts=[data.trimestre+".º trimestre",gradeLaunchDeadlineLabel(data.prazo_efectivo_em),gradeLaunchSummaryLabel(data.summary)].filter(Boolean);
    setHeadline(parts.join(" · "));
   }catch{/* o painel volta a consultar ao abrir */}
   finally{window.clearTimeout(timer);}
  })();
  return()=>{controller.abort();window.clearTimeout(timer);};
 },[escolaId]);
 return <>
  <button ref={trigger} type="button" onClick={()=>setOpen(true)} aria-haspopup="dialog" aria-expanded={open} className="flex w-full items-center gap-3 rounded-xl border border-border bg-card p-3 text-left hover:border-klasse-gold/50 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-klasse-gold/20">
   <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-muted text-klasse-green"><ClipboardCheck size={20} aria-hidden="true"/></span>
   <span className="min-w-0 flex-1"><span className="block text-sm font-semibold">Conclusão das notas</span><span className="block text-xs text-muted-foreground">{headline??"Lançamentos e pautas por concluir"}</span></span>
   <ChevronRight size={16} className="text-muted-foreground" aria-hidden="true"/>
  </button>
  <ModalShell open={open} onClose={()=>setOpen(false)} onRestoreFocus={()=>trigger.current?.focus()} title="Conclusão das notas" description="Acompanhamento por turma, disciplina, professor e trimestre" size="wide">
   {open&&<GradeProgressPanel key={escolaId+":"+portalBase} escolaId={escolaId} portalBase={portalBase}/>}
  </ModalShell>
 </>;
}
export function GradeProgressPanel({escolaId,portalBase="admin"}:{escolaId:string;portalBase?:"admin"|"operacoes"}){
 const [result,setResult]=useState<Result|null>(null);
 const [period,setPeriod]=useState("");
 const context=useRef<{year:string;period:string}|null>(null);
 const [search,setSearch]=useState("");
 const [q,setQ]=useState("");
 const [state,setState]=useState<Status|"todos">("todos");
 const [page,setPage]=useState(1);
 const [revision,setRevision]=useState(0);
 const [loading,setLoading]=useState(true);
 const [error,setError]=useState<string|null>(null);
 const [expanded,setExpanded]=useState<string|null>(null);
 const periods=useRef<Result["periodos"]>([]);
 useEffect(()=>{
  const controller=new AbortController();let active=true;
  setLoading(true);setError(null);setResult(null);setExpanded(null);
  const timer=window.setTimeout(()=>controller.abort(),15000);
  const params=new URLSearchParams({school:escolaId,q,state,page:String(page)});
  const selectedPeriod=period||context.current?.period;
  const selectedYear=context.current?.year;
  if(selectedPeriod)params.set("period",selectedPeriod);
  if(selectedYear)params.set("year",selectedYear);
  void(async()=>{
   try {
    const response=await fetch("/api/secretaria/notas/acompanhamento?"+params,{cache:"no-store",signal:controller.signal});
    const data=await response.json();
    if(!response.ok||!data.ok||data.escolaId!==escolaId||data.page!==page||(selectedPeriod&&data.periodoId!==selectedPeriod)||(selectedYear&&data.anoLetivoId!==selectedYear))throw new Error(data.error??"Dados indisponíveis.");
    if(!active||controller.signal.aborted)return;
    periods.current=data.periodos;
    context.current={year:data.anoLetivoId,period:data.periodoId};
    setResult(data);
   }catch(cause){if(active)setError(controller.signal.aborted?"A consulta excedeu o tempo limite.":cause instanceof Error?cause.message:"Dados indisponíveis.");}
   finally{window.clearTimeout(timer);if(active)setLoading(false);}
  })();
  return()=>{active=false;controller.abort();window.clearTimeout(timer);};
 },[escolaId,period,q,state,page,revision]);
 const changeState=(next:Status|"todos")=>{setPage(1);setState(next);};
 return <section className="space-y-4 min-w-0">
  <form onSubmit={e=>{e.preventDefault();setPage(1);setQ(search.trim());setRevision(v=>v+1);}} className="flex flex-wrap items-end gap-2">
   <label className="grid gap-1 text-xs text-muted-foreground">Trimestre<select className={control} disabled={!periods.current.length||loading} value={period||context.current?.period||""} onChange={e=>{setPeriod(e.target.value);setPage(1);}}>{!period&&!context.current&&<option value="">Trimestre actual</option>}{periods.current.map(p=><option value={p.id} key={p.id}>{p.numero}.º trimestre</option>)}</select></label>
   <label className="grid min-w-[180px] flex-1 gap-1 text-xs text-muted-foreground">Turma, disciplina ou professor<input className={control} value={search} maxLength={100} onChange={e=>setSearch(e.target.value)} placeholder="Pesquisar"/></label>
   <button type="submit" className="inline-flex min-h-10 items-center gap-2 rounded-xl bg-klasse-gold px-3 text-sm font-semibold text-klasse-gold-900 hover:brightness-95"><Search size={16}/>Pesquisar</button>
   <button type="button" disabled={loading} onClick={()=>setRevision(v=>v+1)} className="inline-flex min-h-10 items-center gap-2 rounded-xl border border-border px-3 text-sm"><RefreshCw size={16}/>Actualizar</button>
  </form>
  <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
   {(["concluida","por_concluir","notas_pendentes","indisponivel"] as Status[]).map(key=><button key={key} type="button" aria-pressed={state===key} disabled={!result} onClick={()=>changeState(state===key?"todos":key)} className="rounded-xl border border-border bg-card p-3 text-left aria-pressed:border-klasse-gold disabled:opacity-60"><span className="block text-lg font-semibold tabular-nums">{result?.summary[key]??"—"}</span><span className="text-xs text-muted-foreground">{labels[key]}</span></button>)}
  </div>
  <label className="flex flex-wrap items-center gap-2 text-sm">Estado<select className={control} value={state} onChange={e=>changeState(e.target.value as Status|"todos")}><option value="todos">Todos</option>{Object.entries(labels).map(([key,label])=><option key={key} value={key}>{label}</option>)}</select></label>
  {result&&<p role="status" className="text-sm">{[result.trimestre+".º trimestre",gradeLaunchDeadlineLabel(result.prazo_efectivo_em),gradeLaunchSummaryLabel(result.summary)].filter(Boolean).join(" · ")}</p>}
  {loading?<p role="status" className="py-6 text-sm text-muted-foreground">A consultar as notas…</p>:error?<div role="alert" className="rounded-xl border border-border p-3 text-sm">{error}<button type="button" onClick={()=>setRevision(v=>v+1)} className="ml-2 font-semibold text-klasse-green">Tentar novamente</button></div>:result&&<>
   {result.items.length===0?<p className="rounded-xl border border-dashed border-border p-4 text-sm text-muted-foreground">Nenhuma pauta nesta selecção.</p>:<div className="space-y-2">{result.items.map(row=><article key={row.id} className="rounded-xl border border-border p-3">
    <div className="flex flex-wrap items-center gap-3"><div className="min-w-0 flex-1"><p className="font-semibold text-sm">{row.turma_nome??"Turma"} · {row.disciplina_nome??"Disciplina"}</p><p className="text-xs text-muted-foreground">{row.professor_nome??"Sem professor atribuído"}</p></div><span className="text-sm font-medium">{labels[row.estado]}</span>{row.missing!=null&&<span className="text-sm tabular-nums">{row.missing} por lançar</span>}
    {row.componentes&&row.estado!=="indisponivel"&&<button type="button" aria-expanded={expanded===row.id} onClick={()=>setExpanded(expanded===row.id?null:row.id)} className="rounded-xl border border-border px-3 py-2 text-sm">Componentes</button>}
    <Link className="text-sm font-medium text-klasse-green" href={`/escola/${escolaId}/${portalBase}/notas?`+new URLSearchParams({ano:String(result.ano),turma:row.turma_id,disciplina:row.disciplina_id,periodo:String(result.trimestre)})}>Consultar notas</Link></div>
    {row.motivo&&<p className="mt-2 text-xs text-muted-foreground">{row.motivo}</p>}
    {expanded===row.id&&row.componentes&&<div className="mt-3 space-y-2 border-t border-border pt-3">{row.componentes.map(c=><div key={c.tipo} className="flex justify-between gap-2 text-sm"><span>{c.tipo}</span><span className="tabular-nums">{c.registadas}/{c.total} lançadas · {c.pendentes} pendentes</span></div>)}</div>}
   </article>)}</div>}
   <footer className="flex flex-wrap items-center justify-between gap-2 text-sm text-muted-foreground"><span>{result.total} pautas · Página {page}</span><div className="flex gap-2"><button type="button" disabled={page===1} onClick={()=>setPage(v=>v-1)} className="rounded-xl border border-border px-3 py-2 disabled:opacity-50">Anterior</button><button type="button" disabled={page*50>=result.total} onClick={()=>setPage(v=>v+1)} className="rounded-xl border border-border px-3 py-2 disabled:opacity-50">Seguinte</button></div></footer>
  </>}
 </section>;
}
