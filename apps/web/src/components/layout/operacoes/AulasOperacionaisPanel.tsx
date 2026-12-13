"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { usePageVisible } from "@/hooks/usePageVisible";
import { Activity, AlertCircle, BookOpen, CalendarCheck, CheckCircle2, Clock3, Loader2, RefreshCw, Search } from "lucide-react";
import StatCard from "@/components/shared/StatCard";

type AulaItem = {
  id: string; aula_id: string | null; planned: boolean;
  turma_id: string; classe_id: string | null; classe_nome: string | null; turno: string | null;
  professor_id: string | null; turma_nome: string | null; disciplina_nome: string | null; professor_nome: string | null;
  inicio_previsto: string | null; status: string | null;
  attendance_attention: boolean;
  attendance_state: "sem_ocorrencia" | "sem_registo" | "parcial" | "completa" | "indisponivel";
  attendance_coverage: {expected:number;marked:number;missing:number;state:string}|null;
  presencas: { presentes: number; faltas: number; atrasos: number; total: number };
  plano_aula: { status: string; tema: string | null } | null;
};
type AulaResponse = { ok: boolean; escolaId: string; anoLetivoId:string; items: AulaItem[]; summary: Record<string, number>; schedule_available: boolean; error?: string };

const statusLabels: Record<string,string> = {
  agendada:"Agendada", aguardando_confirmacao:"Por confirmar", em_andamento:"Em andamento",
  finalizada:"Finalizada", nao_realizada:"Não realizada", cancelada:"Cancelada",
  sem_registo:"Sem registo", contexto_inconsistente:"Horário por reconciliar",
};
const PAGE_SIZE = 25;
type MissingDetail = {aula_id:string;expected:number;marked:number;missing:number;state:string;students:{matricula_id:string;nome:string|null}[];names_complete:boolean};

function MissingAttendanceDetail({escolaId,year,day,aulaId}:{escolaId:string;year:string;day:string;aulaId:string}) {
  const [detail,setDetail]=useState<MissingDetail|null>(null);
  const [error,setError]=useState<string|null>(null);
  const [attempt,setAttempt]=useState(0);
  useEffect(()=>{
    const controller=new AbortController();let active=true;
    setDetail(null);setError(null);
    const timer=window.setTimeout(()=>controller.abort(),15000);
    const params=new URLSearchParams({school:escolaId,ano_letivo_id:year,data:day,aula_id:aulaId});
    void (async()=>{
      try{
        const response=await fetch("/api/secretaria/aulas?"+params,{cache:"no-store",signal:controller.signal});
        const result=await response.json();
        if(!response.ok||!result.ok||result.escolaId!==escolaId||result.anoLetivoId!==year||result.detail?.aula_id!==aulaId)throw new Error(response.status===403?"Sem acesso à lista nominal ou contexto indisponível.":"Não foi possível consultar os alunos.");
        if(!controller.signal.aborted)setDetail(result.detail);
      }catch(cause){if(active)setError(controller.signal.aborted?"A consulta excedeu o tempo limite.":cause instanceof Error?cause.message:"Consulta indisponível.");}
      finally{window.clearTimeout(timer);}
    })();
    return()=>{active=false;controller.abort();window.clearTimeout(timer);};
  },[escolaId,year,day,aulaId,attempt]);
  if(error)return <div role="alert" className="w-full rounded-xl border border-border p-3 text-sm">{error}<button type="button" onClick={()=>setAttempt(v=>v+1)} className="ml-3 font-semibold text-klasse-green">Tentar novamente</button></div>;
  if(!detail)return <p role="status" className="w-full text-sm text-muted-foreground">A consultar lista curricular…</p>;
  return <section className="w-full space-y-2 border-t border-border pt-3" aria-label="Alunos por marcar">
    <p className="text-sm font-semibold">Alunos por marcar · {detail.state==="indisponivel"?"—":detail.missing}</p>
    {detail.state==="indisponivel"?<p className="text-sm text-muted-foreground">Lista curricular por reconciliar.</p>:<>
      <p className="text-xs text-muted-foreground">{detail.marked} de {detail.expected} alunos elegíveis com registo. Sem registo não significa falta.</p>
      {!detail.names_complete&&<p className="text-xs text-amber-700">A lista nominal está incompleta no seu escopo.</p>}
      {detail.students.length>0?<ol className="max-h-64 space-y-1 overflow-y-auto">{detail.students.map(st=><li key={st.matricula_id} className="rounded-xl bg-muted px-3 py-2 text-sm">{st.nome??"Nome indisponível"}</li>)}</ol>:detail.missing===0?<p className="text-sm text-klasse-green">Todos os alunos elegíveis têm registo.</p>:null}
    </>}
  </section>;
}
function todayInLuanda() {
  return new Intl.DateTimeFormat("en-CA",{timeZone:"Africa/Luanda",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date());
}
function options(items: AulaItem[], id: (item:AulaItem)=>string|null, name:(item:AulaItem)=>string|null) {
  const values = new Map<string,string>();
  for(const item of items) { const key=id(item),label=name(item); if(key&&label) values.set(key,label); }
  return [...values].sort((a,b)=>a[1].localeCompare(b[1],"pt"));
}

export default function AulasOperacionaisPanel({ escolaId }: { escolaId:string }) {
  return <ScopedPanel key={escolaId} escolaId={escolaId}/>;
}
function ScopedPanel({escolaId}:{escolaId:string}) {
  const [day,setDay]=useState(todayInLuanda);
  const [payload,setPayload]=useState<AulaResponse|null>(null);
  const [busy,setBusy]=useState(true);
  const [error,setError]=useState<string|null>(null);
  const [search,setSearch]=useState("");
  const [status,setStatus]=useState("todos");
  const [classId,setClassId]=useState("");
  const [turma,setTurma]=useState("");
  const [shift,setShift]=useState("");
  const [teacher,setTeacher]=useState("");
  const [page,setPage]=useState(1);
  const [expanded,setExpanded]=useState<string|null>(null);
  const visible=usePageVisible();
  const inFlight=useRef<AbortController|null>(null);

  const load=useCallback(async(silent=false)=>{
    if(inFlight.current || document.visibilityState!=="visible") return;
    if(!navigator.onLine){setBusy(false);setPayload(null);setError("Sem ligação. Volte a consultar quando estiver online.");return;}
    const controller=new AbortController(); inFlight.current=controller;
    const deadline=window.setTimeout(()=>controller.abort(),15000);
    if(!silent)setBusy(true);
    try {
      const params=new URLSearchParams({school:escolaId,data:day});
      const response=await fetch("/api/secretaria/aulas?"+params,{cache:"no-store",signal:controller.signal});
      const result=await response.json() as AulaResponse;
      if(!response.ok||!result.ok||result.escolaId!==escolaId||!Array.isArray(result.items))throw new Error(result.error||"Não foi possível carregar as aulas.");
      if(inFlight.current===controller&&!controller.signal.aborted){setPayload(result);setError(null);setExpanded(null);}
    } catch(cause) {
      if(inFlight.current===controller){setPayload(null);setError(cause instanceof Error?cause.message:"Acompanhamento indisponível.");}
    } finally {
      window.clearTimeout(deadline);
      if(inFlight.current===controller){inFlight.current=null;setBusy(false);}
    }
  },[escolaId,day]);
  useEffect(()=>{
    if(!visible)return;
    void load();
    const reconnect=()=>void load();
    window.addEventListener("online",reconnect);
    return()=>{window.removeEventListener("online",reconnect);const current=inFlight.current;inFlight.current=null;current?.abort();};
  },[visible,load]);
  useEffect(()=>{if(!visible||expanded)return;const timer=window.setInterval(()=>void load(true),120000);return()=>window.clearInterval(timer);},[visible,load,expanded]);

  const items=payload?.items??[];
  const filtered=useMemo(()=>items.filter(item=>{
    const match=status==="todos"||(status==="chamada_sem_registo"?item.attendance_attention&&item.attendance_state==="sem_registo":status==="chamada_parcial"?item.attendance_attention&&item.attendance_state==="parcial":status==="chamada_completa"?item.attendance_state==="completa":status==="previstas"?item.planned:item.status===status);
    const text=[item.turma_nome,item.classe_nome,item.disciplina_nome,item.professor_nome].join(" ").toLocaleLowerCase("pt");
    return match&&(!classId||item.classe_id===classId)&&(!turma||item.turma_id===turma)&&(!shift||item.turno===shift)&&(!teacher||item.professor_id===teacher)&&text.includes(search.trim().toLocaleLowerCase("pt"));
  }),[items,status,classId,turma,shift,teacher,search]);
  const pages=Math.max(1,Math.ceil(filtered.length/PAGE_SIZE));
  const currentPage=Math.min(page,pages);
  const summary=payload?.summary;
  const selectFilter=(value:string)=>{setStatus(value);setPage(1);};
  const reset=()=>{setExpanded(null);setSearch("");setStatus("todos");setClassId("");setTurma("");setShift("");setTeacher("");setPage(1);};
  const selectMetric=(value:string)=>{reset();setStatus(value);};
  const controls="min-h-10 min-w-0 rounded-xl border border-border bg-card px-3 py-2 text-sm outline-none focus:border-klasse-gold focus:ring-4 focus:ring-klasse-gold/20";
  const select=(label:string,value:string,set:(v:string)=>void,values:[string,string][])=>(
    <label className="grid min-w-0 gap-1 text-xs text-muted-foreground">{label}<select className={controls} value={value} onChange={e=>{set(e.target.value);setPage(1);}}><option value="">Todos</option>{values.map(([id,name])=><option key={id} value={id}>{name}</option>)}</select></label>
  );
  return <section className="min-w-0 space-y-4">
    <header className="flex flex-wrap items-end justify-between gap-3">
      <label className="grid gap-1 text-xs text-muted-foreground">Data<input type="date" className={controls} value={day} max={todayInLuanda()} onChange={e=>{if(!e.target.value)return;inFlight.current?.abort();inFlight.current=null;setPayload(null);setBusy(true);setError(null);reset();setDay(e.target.value);}}/></label>
      <button type="button" onClick={()=>void load()} disabled={busy} className="inline-flex min-h-10 items-center gap-2 rounded-xl border border-border px-3 text-sm font-medium disabled:opacity-50"><RefreshCw size={16} className={busy?"animate-spin":""}/>Actualizar</button>
    </header>
    <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
      <StatCard label="Tempos no horário" value={payload?.schedule_available?summary?.previstas:null} icon={<BookOpen size={16}/>} onClick={()=>selectMetric("previstas")} disabled={!payload?.schedule_available}/>
      <StatCard label="Finalizadas" value={summary?.finalizada??null} icon={<CheckCircle2 size={16}/>} onClick={()=>selectMetric("finalizada")} disabled={!payload}/>
      <StatCard label="Sem registo de aula" value={payload?.schedule_available?summary?.sem_registo:null} icon={<AlertCircle size={16}/>} tone="warning" onClick={()=>selectMetric("sem_registo")} disabled={!payload?.schedule_available}/>
      <StatCard label="Não realizadas" value={summary?.nao_realizada??null} icon={<Activity size={16}/>} onClick={()=>selectMetric("nao_realizada")} disabled={!payload}/>
    </div>
    <div className="flex flex-wrap gap-2">
      <button type="button" disabled={!payload} onClick={()=>selectMetric("chamada_sem_registo")} className="inline-flex items-center gap-2 rounded-xl border border-border px-3 py-2 text-sm"><CalendarCheck size={16}/>Chamadas sem registo · {summary?.chamadas_sem_registo??"—"}</button>
      <button type="button" disabled={!payload} onClick={()=>selectMetric("chamada_parcial")} className="rounded-xl border border-border px-3 py-2 text-sm">Chamadas parciais · {summary?.chamadas_parciais??"—"}</button>
      <button type="button" disabled={!payload} onClick={()=>selectMetric("chamada_completa")} className="rounded-xl border border-border px-3 py-2 text-sm">Chamadas completas · {summary?.chamadas_completas??"—"}</button>
      <button type="button" disabled={!payload} onClick={()=>selectMetric("aguardando_confirmacao")} className="inline-flex items-center gap-2 rounded-xl border border-border px-3 py-2 text-sm"><Clock3 size={16}/>Por confirmar · {summary?.aguardando_confirmacao??"—"}</button>
      {Boolean(summary?.contexto_inconsistente)&&<button type="button" onClick={()=>selectMetric("contexto_inconsistente")} className="rounded-xl border border-amber-200 px-3 py-2 text-sm text-amber-800">Horários por reconciliar · {summary?.contexto_inconsistente}</button>}
    </div>
    {payload&&<p className="text-xs text-muted-foreground">{payload.schedule_available?"Referência: horário actualmente publicado. Sem registo não significa que a aula não ocorreu.":"Consulta de ocorrências registadas; sem referência lectiva confirmada para esta data."} Os registos de chamada não confirmam, por si só, a conclusão da aula.</p>}
    <div className="grid gap-3 rounded-xl border border-border bg-card p-3 sm:grid-cols-2 lg:grid-cols-3">
      <label className="grid gap-1 text-xs text-muted-foreground">Pesquisar<input className={controls} value={search} placeholder="Turma, disciplina ou professor" onChange={e=>{setSearch(e.target.value);setPage(1);}}/></label>
      <label className="grid gap-1 text-xs text-muted-foreground">Estado<select className={controls} value={status} onChange={e=>selectFilter(e.target.value)}><option value="todos">Todos</option><option value="previstas">Tempos no horário</option><option value="chamada_sem_registo">Chamadas sem registo</option><option value="chamada_parcial">Chamadas parciais</option><option value="chamada_completa">Chamadas completas</option>{Object.entries(statusLabels).map(([id,label])=><option key={id} value={id}>{label}</option>)}</select></label>
      {select("Classe",classId,setClassId,options(items,i=>i.classe_id,i=>i.classe_nome))}
      {select("Turma",turma,setTurma,options(items,i=>i.turma_id,i=>i.turma_nome))}
      {select("Turno",shift,setShift,options(items,i=>i.turno,i=>i.turno))}
      {select("Professor",teacher,setTeacher,options(items,i=>i.professor_id,i=>i.professor_nome))}
      <button type="button" onClick={reset} className="justify-self-start text-sm font-medium text-klasse-green">Limpar filtros</button>
    </div>
    {busy&&!payload?<div role="status" className="flex justify-center gap-2 py-10 text-sm text-muted-foreground"><Loader2 size={16} className="animate-spin"/>A carregar aulas…</div>:error?<div role="alert" className="rounded-xl border border-rose-200 p-4 text-sm text-rose-700">{error}</div>:!filtered.length?<div className="rounded-xl border border-dashed border-border p-6 text-center text-sm text-muted-foreground"><Search className="mx-auto mb-2" size={20}/>Nenhuma ocorrência corresponde à consulta.</div>:<>
      <div className="space-y-2">{filtered.slice((currentPage-1)*PAGE_SIZE,currentPage*PAGE_SIZE).map(item=><div key={item.id} className="flex flex-wrap items-center gap-3 rounded-xl border border-border p-3">
        <span className="w-14 shrink-0 text-sm font-semibold tabular-nums">{item.inicio_previsto?.slice(0,5)??"—"}</span>
        <div className="min-w-[160px] flex-1"><p className="text-sm font-semibold">{item.turma_nome??"Turma não identificada"}</p><p className="text-xs text-muted-foreground">{[item.disciplina_nome,item.professor_nome,item.turno].filter(Boolean).join(" · ")}</p>{!item.planned&&payload?.schedule_available&&<p className="text-xs text-muted-foreground">Sem correspondência exacta no horário</p>}</div>
        <span className="rounded-full bg-muted px-2 py-1 text-xs font-medium">{statusLabels[item.status??""]??item.status??"Sem estado"}</span>
        <div className="min-w-[180px] text-xs text-muted-foreground">
          {item.presencas.total>0&&<p>{item.presencas.presentes} presentes · {item.presencas.faltas} faltas · {item.presencas.atrasos} atrasos</p>}
          <p>{["cancelada","nao_realizada"].includes(item.status??"")?"Chamada não aplicável":item.attendance_state==="completa"?"Chamada completa":item.attendance_state==="parcial"?`${item.attendance_coverage?.missing} por marcar`:item.attendance_state==="sem_registo"?"Sem chamada registada":item.attendance_state==="sem_ocorrencia"?"Sem ocorrência":"Completude por verificar"}</p>
          <p>Plano: {item.plano_aula?.tema??"Sem plano visível"}</p>
        </div>
        {item.aula_id&&item.attendance_coverage&&["parcial","sem_registo"].includes(item.attendance_state)&&<button type="button" aria-expanded={expanded===item.id} className="rounded-xl border border-border px-3 py-2 text-sm font-medium" onClick={()=>setExpanded(expanded===item.id?null:item.id)}>{expanded===item.id?"Fechar lista":"Ver alunos por marcar"}</button>}
        {item.aula_id&&item.status==="finalizada"&&<Link href={`/escola/${escolaId}/operacoes/aulas/${item.aula_id}`} className="text-sm font-medium text-klasse-green">Ver relatório</Link>}
        {expanded===item.id&&item.aula_id&&payload&&<MissingAttendanceDetail key={item.aula_id+":"+day} escolaId={escolaId} year={payload.anoLetivoId} day={day} aulaId={item.aula_id}/>}
      </div>)}</div>
      <footer className="flex flex-wrap items-center justify-between gap-2 text-sm text-muted-foreground"><span>{filtered.length} ocorrências · Página {currentPage} de {pages}</span><div className="flex gap-2"><button type="button" disabled={currentPage===1} onClick={()=>setPage(currentPage-1)} className="rounded-xl border border-border px-3 py-2 disabled:opacity-50">Anterior</button><button type="button" disabled={currentPage===pages} onClick={()=>setPage(currentPage+1)} className="rounded-xl border border-border px-3 py-2 disabled:opacity-50">Seguinte</button></div></footer>
    </>}
  </section>;
}
