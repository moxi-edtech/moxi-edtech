"use client";
import {useEffect,useRef,useState,type ReactNode} from "react";
import {ChevronDown,RefreshCw} from "lucide-react";

type Counts=Record<string,number|null>;
type Situation={school:string;profileId:string;year:string;ano:number;day:string;period:string|null;periods:{id:string;numero:number}[];
 assignments:{id:string;turmaId:string;turma:string|null;disciplina:string|null}[];
 daily:{summary:Counts;schedule_available:boolean;coverage_available:boolean}|null;
 grades:{summary:Counts;total:number;items:{id:string;turma:string;disciplina:string;estado:string;missing:number|null}[]}|null;
 plans:Counts|null;reopening:Counts|null};
const states:Record<string,string>={concluida:"Concluída",por_concluir:"Por concluir",notas_pendentes:"Por lançar",sem_alunos:"Sem alunos",indisponivel:"Indisponível"};
const estadoChip=(estado:string)=>estado==="concluida"
 ?"bg-klasse-green/10 text-klasse-green dark:text-emerald-300"
 :estado==="notas_pendentes"
 ?"bg-amber-500/15 text-amber-800 dark:text-amber-300"
 :estado==="por_concluir"
 ?"bg-klasse-gold/20 text-klasse-gold-900 dark:text-amber-200"
 :"bg-muted text-muted-foreground";
type TileData={label:string;count:number|null|undefined;alert?:boolean};
function Tiles({items}:{items:TileData[]}){
 const visiveis=items.filter(i=>i.count!=null&&i.count>0);
 if(!visiveis.length)return null;
 return <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
  {visiveis.map(i=><div key={i.label} className={"rounded-xl border px-3 py-2 text-center "+(i.alert?"border-amber-500/40 bg-amber-500/10":"border-border bg-muted/40")}>
   <span className="block text-base font-bold tabular-nums leading-tight">{i.count}</span>
   <span className="block text-[11px] uppercase tracking-wide text-muted-foreground">{i.label}</span>
  </div>)}
 </div>;
}
const temAlgum=(items:TileData[])=>items.some(i=>i.count!=null&&i.count>0);
// Keep compact non-zero tiles, but present distinct zero and unavailable
// metrics. A null reader or missing count is never evidence of zero.
function Metrics({items,empty}:{items:TileData[];empty:string}){
 const indisponiveis=items.filter(i=>i.count==null).map(i=>i.label);
 const zeros=items.filter(i=>i.count===0).map(i=>i.label);
 if(!temAlgum(items)&&indisponiveis.length===0)return vazio(empty);
 return <>
  <Tiles items={items}/>
  {zeros.length>0&&vazio("A zero: "+zeros.join(" · ")+".")}
  {indisponiveis.length>0&&vazio("Indisponível: "+indisponiveis.join(" · ")+".")}
 </>;
}
function Section({title,children}:{title:string;children:ReactNode}){
 return <div className="space-y-2 border-t border-border pt-3">
  <h4 className="text-xs font-bold uppercase tracking-wide text-muted-foreground">{title}</h4>{children}
 </div>;
}
const vazio=(texto:string)=><p className="text-sm text-muted-foreground">{texto}</p>;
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
 const turmas=data?new Set(data.assignments.map(a=>a.turmaId)).size:0;
 const hoje:TileData[]=data?.daily?[
  {label:"Aulas previstas",count:data.daily.schedule_available?data.daily.summary.previstas:null},
  {label:"Aulas finalizadas",count:data.daily.summary.finalizada},
  {label:"Aulas sem registo",count:data.daily.schedule_available?data.daily.summary.sem_registo:null,alert:true},
  {label:"Chamadas completas",count:data.daily.coverage_available?data.daily.summary.chamadas_completas:null},
  {label:"Chamadas parciais",count:data.daily.coverage_available?data.daily.summary.chamadas_parciais:null,alert:true},
  {label:"Chamadas sem registo",count:data.daily.coverage_available?data.daily.summary.chamadas_sem_registo:null,alert:true},
  {label:"Chamadas por verificar",count:data.daily.summary.chamadas_indisponiveis,alert:true},
 ]:[];
 const notas:TileData[]=data?.grades?[
  {label:"Pautas concluídas",count:data.grades.summary.concluida},
  {label:"Por concluir",count:data.grades.summary.por_concluir,alert:true},
  {label:"Pautas com notas por lançar",count:data.grades.summary.notas_pendentes,alert:true},
  {label:"Sem alunos elegíveis",count:data.grades.summary.sem_alunos},
  {label:"Pautas indisponíveis",count:data.grades.summary.indisponivel,alert:true},
 ]:[];
 const planos:TileData[]=data?.plans?[
  {label:"Planos por rever",count:data.plans.enviado,alert:true},
  {label:"Planos devolvidos",count:data.plans.devolvido,alert:true},
  {label:"Planos aprovados",count:data.plans.aprovado},
  {label:"Planos arquivados",count:data.plans.arquivado},
 ]:[];
 const reabertura:TileData[]=data?.reopening?[
  {label:"Pedidos por decidir",count:data.reopening.pendentes,alert:true},
  {label:"Autorizações activas",count:data.reopening.autorizadas},
 ]:[];
 return <section className="space-y-3 rounded-xl border border-border bg-muted/20 p-3" aria-label="Situação do professor">
  <div className="flex flex-wrap items-center gap-2">
   <h3 className="flex-1 text-sm font-bold text-klasse-green dark:text-emerald-300">Situação do professor</h3>
   {periods.current.length>0&&<label className="flex items-center gap-2 text-sm text-muted-foreground">Trimestre
    <select disabled={loading} value={period||context.current?.period||""} onChange={e=>setPeriod(e.target.value)}
     className="min-h-11 rounded-xl border border-border bg-card px-3 text-sm text-foreground outline-none focus:border-klasse-gold focus:ring-4 focus:ring-klasse-gold/20">
     {periods.current.map(p=><option key={p.id} value={p.id}>{p.numero}.º trimestre</option>)}
    </select></label>}
   <button type="button" disabled={loading} onClick={()=>setRevision(v=>v+1)} aria-label="Actualizar situação"
    className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-border bg-card px-3 text-sm font-medium hover:border-klasse-gold/60 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-klasse-gold/30">
    <RefreshCw size={14} aria-hidden="true"/>Actualizar</button>
  </div>
  {loading?<div role="status" aria-label="A consultar a situação" className="grid grid-cols-2 gap-2 sm:grid-cols-4">
    {[0,1,2,3].map(i=><div key={i} className="h-16 animate-pulse rounded-xl bg-muted/60"/>)}</div>
  :error?<p role="alert" className="text-sm">{error}</p>
  :data&&<>
   <p className="text-xs text-muted-foreground">Ano lectivo {data.ano}</p>
   <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
    <div className="rounded-xl border border-border bg-card px-3 py-2 text-center">
     <span className="block text-base font-bold tabular-nums leading-tight">{turmas}</span>
     <span className="block text-[11px] uppercase tracking-wide text-muted-foreground">Turmas</span></div>
    <div className="rounded-xl border border-border bg-card px-3 py-2 text-center">
     <span className="block text-base font-bold tabular-nums leading-tight">{data.assignments.length}</span>
     <span className="block text-[11px] uppercase tracking-wide text-muted-foreground">Disciplinas</span></div>
   </div>
   {data.assignments.length>0&&<>
    <button type="button" aria-expanded={expanded==="assignments"} onClick={()=>setExpanded(expanded==="assignments"?null:"assignments")}
     className="inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-border bg-card px-3 text-sm font-semibold text-klasse-green hover:border-klasse-gold/60 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-klasse-gold/30 dark:text-emerald-300">
     {expanded==="assignments"?"Ocultar atribuições":"Consultar atribuições"}<ChevronDown size={16} aria-hidden="true" className={"transition-transform "+(expanded==="assignments"?"rotate-180":"")}/></button>
    {expanded==="assignments"&&<ul className="flex flex-wrap gap-2">
     {data.assignments.map(a=><li key={a.id} className="rounded-full bg-muted px-3 py-1.5 text-sm"><strong>{a.turma??"Turma"}</strong> · {a.disciplina??"Disciplina"}</li>)}
    </ul>}
   </>}
   <Section title="Aulas e chamadas · hoje">
    {!data.daily?vazio("Dados de aulas e chamadas indisponíveis hoje."):<Metrics items={hoje} empty="Sem aulas nem chamadas registadas hoje."/>}
   </Section>
   <Section title="Notas · trimestre">
    {!data.grades?vazio("Dados de notas indisponíveis neste trimestre."):<Metrics items={notas} empty="Sem pautas neste trimestre."/>}
    {data.grades&&data.grades.items.length>0&&<>
     <button type="button" aria-expanded={expanded==="grades"} onClick={()=>setExpanded(expanded==="grades"?null:"grades")}
      className="inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-border bg-card px-3 text-sm font-semibold text-klasse-green hover:border-klasse-gold/60 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-klasse-gold/30 dark:text-emerald-300">
      {expanded==="grades"?"Ocultar pautas":"Consultar pautas"}<ChevronDown size={16} aria-hidden="true" className={"transition-transform "+(expanded==="grades"?"rotate-180":"")}/></button>
     {expanded==="grades"&&<div className="overflow-x-auto rounded-xl border border-border bg-card">
      <table className="w-full min-w-[440px] border-collapse text-sm">
       <caption className="sr-only">Pautas do professor neste trimestre</caption>
       <thead><tr className="bg-muted text-left text-[11px] uppercase tracking-wide text-muted-foreground">
        <th scope="col" className="px-3 py-2 font-semibold">Turma</th>
        <th scope="col" className="px-3 py-2 font-semibold">Disciplina</th>
        <th scope="col" className="px-3 py-2 font-semibold">Estado</th>
        <th scope="col" className="px-3 py-2 text-right font-semibold">Faltam</th>
       </tr></thead>
       <tbody>{data.grades.items.map((g,indice)=><tr key={g.id} className={"border-t border-border "+(indice%2?"bg-muted/40":"")}>
        <th scope="row" className="px-3 py-2 text-left font-semibold">{g.turma}</th>
        <td className="px-3 py-2">{g.disciplina}</td>
        <td className="px-3 py-2"><span className={"rounded-full px-2.5 py-0.5 text-[11px] font-bold "+estadoChip(g.estado)}>{states[g.estado]??g.estado}</span></td>
        <td className="px-3 py-2 text-right font-bold tabular-nums">{g.missing??<span aria-label="Indisponível" title="Indisponível">—</span>}</td>
       </tr>)}</tbody>
      </table>
      {data.grades.total>data.grades.items.length&&<p className="px-3 py-2 text-xs text-muted-foreground">Primeiras {data.grades.items.length} de {data.grades.total} pautas.</p>}
     </div>}
    </>}
   </Section>
   <Section title="Planos de aula e reaberturas · trimestre">
    {data.plans&&data.reopening?<Metrics items={[...planos,...reabertura]} empty="Nada por rever nem pedidos de reabertura neste trimestre."/>:<>
     {data.plans?<Metrics items={planos} empty="Sem planos de aula submetidos neste trimestre."/>:vazio("Dados dos planos de aula indisponíveis.")}
     {data.reopening?<Metrics items={reabertura} empty="Sem pedidos nem autorizações de reabertura neste trimestre."/>:vazio("Dados das reaberturas indisponíveis.")}
    </>}
   </Section>
  </>}
 </section>;
}
