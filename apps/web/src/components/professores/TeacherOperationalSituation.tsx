"use client";
import {useEffect,useRef,useState} from "react";
import {RefreshCw} from "lucide-react";

type Counts=Record<string,number|null>;
type Situation={school:string;profileId:string;year:string;ano:number;day:string;period:string|null;periods:{id:string;numero:number}[];
 assignments:{id:string;turmaId:string;turma:string|null;disciplina:string|null}[];
 daily:{summary:Counts;schedule_available:boolean;coverage_available:boolean}|null;
 grades:{summary:Counts;total:number;items:{id:string;turma:string;disciplina:string;estado:string;missing:number|null}[]}|null;
 plans:Counts|null;reopening:Counts|null};
const states:Record<string,string>={concluida:"Concluída",por_concluir:"Por concluir",notas_pendentes:"Notas por lançar",sem_alunos:"Sem alunos elegíveis",indisponivel:"Por reconciliar"};
const value=(v:number|null|undefined)=>v??"—";
function Metric({label,count}:{label:string;count:number|null|undefined}){return <div className="flex justify-between gap-3 text-sm"><span className="text-muted-foreground">{label}</span><span className="font-semibold tabular-nums">{value(count)}</span></div>;}
export default function TeacherOperationalSituation({schoolId,profileId}:{schoolId:string;profileId:string}){
 const [data,setData]=useState<Situation|null>(null),[period,setPeriod]=useState(""),[revision,setRevision]=useState(0),[loading,setLoading]=useState(true),[error,setError]=useState<string|null>(null);
 const [expanded,setExpanded]=useState<"assignments"|"grades"|null>(null);
 const context=useRef<{year:string;period:string|null}|null>(null);
 const periods=useRef<Situation["periods"]>([]);
 useEffect(()=>{
  const ctrl=new AbortController();let active=true;
  setData(null);setError(null);setLoading(true);
  const params=new URLSearchParams();
  if(context.current?.year)params.set("year",context.current.year);
  const chosen=period||context.current?.period;
  if(chosen)params.set("period",chosen);
  const timer=window.setTimeout(()=>ctrl.abort(),20000);
  void(async()=>{try{
   const res=await fetch(`/api/escolas/${schoolId}/professores/${profileId}/situacao-operacional?${params}`,{cache:"no-store",signal:ctrl.signal});
   const body=await res.json();
   if(!res.ok||!body.ok||body.school!==schoolId||body.profileId!==profileId||(chosen&&body.period!==chosen)||(context.current?.year&&body.year!==context.current.year))throw new Error(body.error??"Consulta indisponível.");
   if(active&&!ctrl.signal.aborted){context.current={year:body.year,period:body.period};periods.current=body.periods;setData(body);}
  }catch(cause){if(active)setError(ctrl.signal.aborted?"A consulta excedeu o tempo limite.":cause instanceof Error?cause.message:"Consulta indisponível.");}
  finally{window.clearTimeout(timer);if(active)setLoading(false);}})();
  return()=>{active=false;ctrl.abort();window.clearTimeout(timer);};
 },[schoolId,profileId,period,revision]);
 return <section className="space-y-3 rounded-xl border border-border p-4">
  <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="text-sm font-semibold text-klasse-green">Situação operacional</h3><button type="button" disabled={loading} onClick={()=>setRevision(v=>v+1)} className="inline-flex items-center gap-2 rounded-xl border border-border px-3 py-2 text-xs disabled:opacity-50"><RefreshCw size={14}/>Actualizar</button></div>
  {periods.current.length>0&&<label className="flex items-center gap-2 text-sm">Trimestre<select disabled={loading} value={period||context.current?.period||""} onChange={e=>setPeriod(e.target.value)} className="rounded-xl border border-border bg-card px-3 py-2 text-sm">{periods.current.map(p=><option key={p.id} value={p.id}>{p.numero}.º trimestre</option>)}</select></label>}
  {loading?<p role="status" className="text-sm text-muted-foreground">A consultar a situação…</p>:error?<p role="alert" className="text-sm">{error}</p>:data&&<>
   <p className="text-xs text-muted-foreground">Ano lectivo {data.ano} · dados do escopo autorizado</p>
   <div className="space-y-2 rounded-xl bg-muted p-3"><Metric label="Turmas atribuídas" count={new Set(data.assignments.map(a=>a.turmaId)).size}/><Metric label="Disciplinas atribuídas (vínculos)" count={data.assignments.length}/><button type="button" aria-expanded={expanded==="assignments"} className="text-xs font-semibold text-klasse-green" onClick={()=>setExpanded(expanded==="assignments"?null:"assignments")}>{expanded==="assignments"?"Ocultar atribuições":"Consultar atribuições"}</button>{expanded==="assignments"&&data.assignments.map(a=><p key={a.id} className="text-sm">{a.turma??"Turma"} · {a.disciplina??"Disciplina"}</p>)}</div>
   <div className="space-y-2 border-t border-border pt-3"><h4 className="text-sm font-semibold">Execução e chamadas · hoje</h4>{!data.daily?<p className="text-xs text-muted-foreground">Indisponível ou fora das competências.</p>:<>
    <Metric label="Aulas previstas" count={data.daily.schedule_available?data.daily.summary.previstas:null}/><Metric label="Aulas finalizadas" count={data.daily.summary.finalizada}/><Metric label="Aulas sem registo" count={data.daily.schedule_available?data.daily.summary.sem_registo:null}/><Metric label="Chamadas completas" count={data.daily.coverage_available?data.daily.summary.chamadas_completas:null}/><Metric label="Chamadas parciais" count={data.daily.coverage_available?data.daily.summary.chamadas_parciais:null}/><Metric label="Chamadas sem registo" count={data.daily.coverage_available?data.daily.summary.chamadas_sem_registo:null}/><Metric label="Chamadas por verificar" count={data.daily.summary.chamadas_indisponiveis}/>
   </>}</div>
   <div className="space-y-2 border-t border-border pt-3"><h4 className="text-sm font-semibold">Notas · trimestre</h4>{!data.grades?<p className="text-xs text-muted-foreground">Indisponível ou fora das competências.</p>:<>
    <Metric label="Pautas concluídas" count={data.grades.summary.concluida}/><Metric label="Pautas por concluir" count={data.grades.summary.por_concluir}/><Metric label="Pautas com notas pendentes" count={data.grades.summary.notas_pendentes}/><Metric label="Por reconciliar" count={data.grades.summary.indisponivel}/>
    <button type="button" aria-expanded={expanded==="grades"} className="text-xs font-semibold text-klasse-green" onClick={()=>setExpanded(expanded==="grades"?null:"grades")}>{expanded==="grades"?"Ocultar pautas":"Consultar pautas"}</button>
    {expanded==="grades"&&<>{data.grades.items.map(g=><div key={g.id} className="rounded-xl border border-border p-2 text-xs"><p className="font-medium">{g.turma} · {g.disciplina}</p><p className="text-muted-foreground">{states[g.estado]??g.estado}{g.missing!=null?" · "+g.missing+" notas por lançar":""}</p></div>)}{data.grades.total>data.grades.items.length&&<p className="text-xs text-muted-foreground">Primeiras {data.grades.items.length} de {data.grades.total} pautas. Consulte a gestão de notas para a lista completa.</p>}</>}
   </>}</div>
   <div className="space-y-2 border-t border-border pt-3"><h4 className="text-sm font-semibold">Planos de aula · trimestre</h4>{!data.plans?<p className="text-xs text-muted-foreground">Indisponível ou fora das competências.</p>:<><Metric label="Por rever" count={data.plans.enviado}/><Metric label="Devolvidos" count={data.plans.devolvido}/><Metric label="Aprovados" count={data.plans.aprovado}/><Metric label="Arquivados" count={data.plans.arquivado}/><p className="text-xs text-muted-foreground">Planos submetidos nas atribuições actuais; rascunhos privados não incluídos.</p></>}</div>
   <div className="space-y-2 border-t border-border pt-3"><h4 className="text-sm font-semibold">Reabertura de notas · trimestre</h4>{!data.reopening?<p className="text-xs text-muted-foreground">Indisponível ou fora das competências.</p>:<><Metric label="Pedidos por decidir" count={data.reopening.pendentes}/><Metric label="Autorizações activas" count={data.reopening.autorizadas}/></>}</div>
  </>}
 </section>;
}
