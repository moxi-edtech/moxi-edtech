"use client";
import {useEffect,useMemo,useRef,useState} from "react";
import {ArrowLeft,CalendarClock,ChevronDown,ChevronRight,ClipboardCheck,Download,Eye,RefreshCw,Search,UserRound} from "lucide-react";
import {useOfficialDocs} from "@/hooks/useOfficialDocs";
import {buildMiniPautaPayload,miniPautaFilename,type DocumentoMiniPauta} from "@/lib/academico/mini-pauta-download";
import {ModalShell} from "@/components/ui/ModalShell";
import TeacherOperationalSituation from "@/components/professores/TeacherOperationalSituation";
import {gradeLaunchDeadlineLabel,gradeLaunchSummaryLabel} from "@/lib/academico/grade-launch-deadline";

const labels={concluida:"Pauta concluída",por_concluir:"Notas lançadas · por concluir",notas_pendentes:"Notas por lançar",sem_alunos:"Sem alunos elegíveis",indisponivel:"Indisponível"} as const;
type Status=keyof typeof labels;
type Row={id:string;turma_id:string;turma_nome:string|null;turno:string|null;disciplina_id:string;disciplina_nome:string|null;professor_nome:string|null;estado:Status;motivo:string|null;alunos:number|null;expected:number|null;missing:number|null;concluido_em:string|null;componentes:{tipo:string;total:number;registadas:number;pendentes:number}[]|null};
type Result={ok:true;escolaId:string;anoLetivoId:string;periodoId:string;prazo_efectivo_em:string|null;periodos:{id:string;numero:number;prazo_efectivo_em:string|null}[];trimestre:number;ano:number;total:number;summary:Record<Status,number>;items:Row[];page:number};
type MissingPauta={id:string;turma_id:string;turma_nome:string|null;disciplina_id:string;disciplina_nome:string|null;estado:"por_concluir"|"notas_pendentes";missing:number|null};
type Teacher={professor_id:string|null;profile_id:string|null;professor_nome:string|null;nome_divergente:boolean;pautas_total:number;concluidas:number;por_concluir:number;notas_pendentes:number;sem_alunos:number;indisponivel:number;missing_total:number;notas_previstas:number;notas_preenchidas:number;notas_em_falta:number;situacao_notas:"completo"|"parcial"|"sem_notas"|"por_verificar";em_falta:MissingPauta[]};
type TeacherResult={ok:true;escolaId:string;anoLetivoId:string;periodoId:string;prazo_efectivo_em:string|null;periodos:{id:string;numero:number;prazo_efectivo_em:string|null}[];trimestre:number;ano:number;total:number;summary:Record<Status,number>;aggregate:"professores";notas:{previstas:number;preenchidas:number;em_falta:number;percentagem:number|null};professores_resumo:{completos:number;parciais:number;sem_notas:number;por_verificar:number};professores:{terminaram:Teacher[];faltam:Teacher[];sem_pautas_accionaveis:Teacher[];sem_professor:Teacher|null}};
type SelectedPauta={id:string;turma_id:string;disciplina_id:string;turma_nome:string|null;disciplina_nome:string|null;professor_nome:string|null;estado:Status;missing:number|null;anoLetivoId:string;trimestre:number};
type PautaAluno={aluno_id:string;nome:string;numero_chamada:number|null;mac:number|null;npp:number|null;npt:number|null;mt:number|null;mt_trimestres?:Array<number|null>|null;is_isento:boolean;componentes:Record<string,number|null>};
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
  <ModalShell open={open} onClose={()=>setOpen(false)} onRestoreFocus={()=>trigger.current?.focus()} title="Conclusão das notas" description="Quem terminou, quem falta e o que falta, por professor e trimestre" size="wide">
   {open&&<GradeProgressPanel key={escolaId+":"+portalBase} escolaId={escolaId} portalBase={portalBase}/>}
  </ModalShell>
 </>;
}

const teacherKey=(teacher:Teacher)=>teacher.professor_id??"sem-professor";
const searchKey=(value:string)=>value.normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLocaleLowerCase("pt").trim();
const byTeacherPriority=(a:Teacher,b:Teacher)=>b.missing_total-a.missing_total
 || b.em_falta.length-a.em_falta.length || (a.professor_nome??"").localeCompare(b.professor_nome??"","pt");
const pautasLabel=(count:number)=>count===1?"1 pauta":count+" pautas";
const initials=(name:string)=>{
 const parts=name.trim().split(/\s+/).filter(Boolean);
 if(!parts.length)return "?";
 return (parts[0][0]+(parts.length>1?parts[parts.length-1][0]:"")).toLocaleUpperCase("pt");
};
const estadoChip=(estado:Status)=>estado==="concluida"
 ?"bg-klasse-green/10 text-klasse-green dark:text-emerald-300"
 :estado==="notas_pendentes"
 ?"bg-amber-500/15 text-amber-800 dark:text-amber-300"
 :estado==="por_concluir"
 ?"bg-klasse-gold/20 text-klasse-gold-900 dark:text-amber-200"
 :"bg-muted text-muted-foreground";
function ProgressBar({value,total,label,dark=false}:{value:number;total:number;label:string;dark?:boolean}){
 const pct=total>0?Math.min(100,Math.round(value/total*100)):0;
 return <div role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={total} aria-valuenow={value} aria-valuetext={value+" de "+total}
  className={"h-2 overflow-hidden rounded-full "+(dark?"bg-background/25":"bg-muted")}>
  <div className={"h-full rounded-full transition-[width] "+(dark?"bg-klasse-gold":"bg-klasse-green")} style={{width:pct+"%"}}/>
 </div>;
}

function TeacherCard({teacher,expanded,onToggle,situationOpen,onToggleSituation,onConsultar,escolaId}:{teacher:Teacher;expanded:boolean;onToggle:()=>void;situationOpen:boolean;onToggleSituation:()=>void;onConsultar:(pauta:MissingPauta,professorNome:string|null,trigger:HTMLButtonElement)=>void;escolaId:string}){
 const name=teacher.professor_id?(teacher.professor_nome??"Professor sem nome registado"):"Sem professor atribuído";
 const apart=[teacher.sem_alunos?teacher.sem_alunos+" sem alunos":null,teacher.indisponivel?teacher.indisponivel+" indisponível":null].filter(Boolean).join(" · ");
 const faltaCount=teacher.em_falta.length;
 const chip=faltaCount>0
  ?{text:"Faltam "+pautasLabel(faltaCount),cls:"bg-amber-500/15 text-amber-800 dark:text-amber-300"}
  :teacher.indisponivel>0
  ?{text:"Pautas por verificar",cls:"bg-amber-500/15 text-amber-800 dark:text-amber-300"}
  :teacher.pautas_total>0
  ?{text:"Terminou tudo",cls:"bg-klasse-green/10 text-klasse-green dark:text-emerald-300"}
  :{text:teacher.sem_alunos>0?"Sem alunos elegíveis":"Sem pautas para lançar",cls:"bg-muted text-muted-foreground"};
 return <article className="rounded-xl border border-border bg-card p-3 shadow-sm">
  <div className="flex flex-wrap items-center gap-3">
   <span aria-hidden="true" className={"flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-sm font-bold "+(teacher.professor_id?"bg-klasse-green/10 text-klasse-green dark:text-emerald-300":"bg-muted text-muted-foreground")}>{teacher.professor_id?initials(name):"—"}</span>
   <div className="min-w-[180px] flex-1">
    <p className="flex flex-wrap items-center gap-2 text-sm font-semibold"><span>{name}</span>
     <span className={"rounded-full px-2.5 py-0.5 text-[11px] font-bold "+chip.cls}>{chip.text}</span>
     {teacher.nome_divergente&&<span className="text-xs font-normal text-muted-foreground">nome registado de formas diferentes</span>}
    </p>
    <div className="mt-1.5 flex items-center gap-2">
     {teacher.notas_previstas>0&&<div className="w-36 max-w-[45%]"><ProgressBar value={teacher.notas_preenchidas} total={teacher.notas_previstas} label={"Notas lançadas de "+name}/></div>}
     <p className="text-xs tabular-nums text-muted-foreground">
      {teacher.notas_previstas>0?<><strong className="text-foreground">{Math.round(teacher.notas_preenchidas/teacher.notas_previstas*100)}%</strong> · {teacher.notas_preenchidas.toLocaleString("pt-AO")}/{teacher.notas_previstas.toLocaleString("pt-AO")} notas · {teacher.concluidas}/{teacher.pautas_total} pautas</>:"Sem pautas elegíveis confirmadas"}
      {teacher.missing_total>0&&<> · <strong className="text-foreground">{teacher.missing_total}</strong> notas por lançar</>}
      {apart&&<> · {apart}</>}
     </p>
    </div>
   </div>
   <div className="flex flex-wrap gap-2">
    {faltaCount===1&&<button type="button" data-desktop-grade-open onClick={event=>onConsultar(teacher.em_falta[0],teacher.professor_nome,event.currentTarget)}
      aria-label={"Consultar notas de "+(teacher.em_falta[0].disciplina_nome??"disciplina")+", "+(teacher.em_falta[0].turma_nome??"turma")}
      className="hidden min-h-11 items-center gap-1.5 rounded-xl bg-klasse-gold px-3 text-sm font-bold text-klasse-gold-900 hover:brightness-95 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-klasse-gold/40 md:inline-flex">
     <Eye size={16} aria-hidden="true"/>Consultar pauta</button>}
    {faltaCount>0&&<button type="button" aria-expanded={expanded} onClick={onToggle} className={(faltaCount===1?"inline-flex md:hidden ":"inline-flex ")+"min-h-11 items-center gap-1.5 rounded-xl bg-klasse-gold px-3 text-sm font-bold text-klasse-gold-900 hover:brightness-95 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-klasse-gold/40"}>
     {expanded?"Ocultar":"Ver o que falta ("+faltaCount+")"}<ChevronDown size={16} aria-hidden="true" className={"transition-transform "+(expanded?"rotate-180":"")}/></button>}
    {teacher.profile_id&&<button type="button" aria-expanded={situationOpen} onClick={onToggleSituation} className="inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-border px-3 text-sm font-medium hover:border-klasse-gold/60 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-klasse-gold/30">
     <UserRound size={16} aria-hidden="true"/>Ver situação do professor</button>}
   </div>
  </div>
  {expanded&&faltaCount>0&&<div className="mt-3 overflow-x-auto rounded-xl border border-border">
   <table className="w-full min-w-[540px] border-collapse text-sm">
    <caption className="sr-only">Pautas por terminar de {name}</caption>
    <thead><tr className="bg-muted text-left text-[11px] uppercase tracking-wide text-muted-foreground">
     <th scope="col" className="px-3 py-2 font-semibold">Turma</th>
     <th scope="col" className="px-3 py-2 font-semibold">Disciplina</th>
     <th scope="col" className="px-3 py-2 font-semibold">Estado</th>
     <th scope="col" className="px-3 py-2 text-right font-semibold">Faltam</th>
     <th scope="col" className="px-3 py-2"><span className="sr-only">Acção</span></th>
    </tr></thead>
    <tbody>{teacher.em_falta.map((pauta,indice)=><tr key={pauta.id} className={"border-t border-border hover:bg-klasse-gold/5 "+(indice%2?"bg-muted/40":"bg-card")}>
     <th scope="row" className="px-3 py-2 text-left font-semibold">{pauta.turma_nome??"Turma"}</th>
     <td className="px-3 py-2">{pauta.disciplina_nome??"Disciplina"}</td>
     <td className="px-3 py-2"><span className={"rounded-full px-2.5 py-0.5 text-[11px] font-bold "+estadoChip(pauta.estado)}>{pauta.estado==="notas_pendentes"?"Por lançar":"Por concluir"}</span></td>
     <td className="px-3 py-2 text-right font-bold tabular-nums">{pauta.missing??<span aria-label="Indisponível" title="Indisponível">—</span>}</td>
     <td className="px-3 py-1.5 text-right">
      <button type="button" onClick={event=>onConsultar(pauta,teacher.professor_nome,event.currentTarget)}
       aria-label={"Consultar notas de "+(pauta.disciplina_nome??"disciplina")+", "+(pauta.turma_nome??"turma")}
       className="inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-klasse-green/40 px-3 text-sm font-semibold text-klasse-green hover:bg-klasse-green/5 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-klasse-gold/30 dark:text-emerald-300">
       <Eye size={16} aria-hidden="true"/>Consultar notas</button>
     </td>
    </tr>)}</tbody>
   </table>
  </div>}
  {situationOpen&&teacher.profile_id&&<div className="mt-3"><TeacherOperationalSituation schoolId={escolaId} profileId={teacher.profile_id}/></div>}
 </article>;
}


export function GradeProgressPanel({escolaId}:{escolaId:string;portalBase?:"admin"|"operacoes"}){
 const [view,setView]=useState<"professores"|"turmas">("professores");
 const [result,setResult]=useState<Result|null>(null);
 const [teachers,setTeachers]=useState<TeacherResult|null>(null);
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
 const [expandedTeacher,setExpandedTeacher]=useState<string|null>(null);
 const [situationTeacher,setSituationTeacher]=useState<string|null>(null);
 const [selectedPauta,setSelectedPauta]=useState<SelectedPauta|null>(null);
 const [tab,setTab]=useState<"todos"|"completo"|"parcial"|"sem_notas"|"faltam"|"terminaram">("todos");
 const [teacherSearch,setTeacherSearch]=useState("");
 const panelRef=useRef<HTMLElement>(null);
 const listScroll=useRef(0);
 const pautaTrigger=useRef<HTMLButtonElement|null>(null);
 const scrollParent=()=>{let el:HTMLElement|null=panelRef.current;while(el&&el.scrollHeight<=el.clientHeight)el=el.parentElement;return el;};
 const openPauta=(pauta:SelectedPauta,trigger?:HTMLButtonElement)=>{pautaTrigger.current=trigger??null;listScroll.current=scrollParent()?.scrollTop??0;setSelectedPauta(pauta);};
 const closePauta=()=>{setSelectedPauta(null);requestAnimationFrame(()=>{const el=scrollParent();if(el)el.scrollTop=listScroll.current;if(pautaTrigger.current?.isConnected)pautaTrigger.current.focus({preventScroll:true});pautaTrigger.current=null;});};
 const periods=useRef<Result["periodos"]>([]);
 useEffect(()=>{
  const controller=new AbortController();let active=true;
  setLoading(true);setError(null);setResult(null);setTeachers(null);setExpanded(null);setExpandedTeacher(null);setSituationTeacher(null);
  const timer=window.setTimeout(()=>controller.abort(),view==="professores"?30000:15000);
  const params=view==="professores"
   ?new URLSearchParams({school:escolaId,aggregate:"professores"})
   :new URLSearchParams({school:escolaId,q,state,page:String(page)});
  const selectedPeriod=period||context.current?.period;
  const selectedYear=context.current?.year;
  if(selectedPeriod)params.set("period",selectedPeriod);
  if(selectedYear)params.set("year",selectedYear);
  void(async()=>{
   try {
    const response=await fetch("/api/secretaria/notas/acompanhamento?"+params,{cache:"no-store",signal:controller.signal});
    const data=await response.json();
    if(!response.ok||!data.ok||data.escolaId!==escolaId||(selectedPeriod&&data.periodoId!==selectedPeriod)||(selectedYear&&data.anoLetivoId!==selectedYear))throw new Error(data.error??"Dados indisponíveis.");
    if(view==="professores"){
     if(data.aggregate!=="professores"||!Array.isArray(data.professores?.terminaram)||!Array.isArray(data.professores?.faltam)||!Array.isArray(data.professores?.sem_pautas_accionaveis))throw new Error("Dados indisponíveis.");
    }else if(data.page!==page)throw new Error(data.error??"Dados indisponíveis.");
    if(!active||controller.signal.aborted)return;
    periods.current=data.periodos;
    context.current={year:data.anoLetivoId,period:data.periodoId};
    if(view==="professores")setTeachers(data);else setResult(data);
   }catch(cause){if(active)setError(controller.signal.aborted?"A consulta excedeu o tempo limite.":cause instanceof Error?cause.message:"Dados indisponíveis.");}
   finally{window.clearTimeout(timer);if(active)setLoading(false);}
  })();
  return()=>{active=false;controller.abort();window.clearTimeout(timer);};
 },[escolaId,view,period,q,state,page,revision]);
 const changeState=(next:Status|"todos")=>{setPage(1);setState(next);};
 const headline=view==="professores"?teachers:result;
 const teacherCard=(teacher:Teacher)=>teachers&&<TeacherCard key={teacherKey(teacher)} teacher={teacher} escolaId={escolaId}
  onConsultar={(pauta,professorNome,trigger)=>openPauta({id:pauta.id,turma_id:pauta.turma_id,disciplina_id:pauta.disciplina_id,turma_nome:pauta.turma_nome,disciplina_nome:pauta.disciplina_nome,professor_nome:professorNome,estado:pauta.estado,missing:pauta.missing,anoLetivoId:teachers.anoLetivoId,trimestre:teachers.trimestre},trigger)}
  expanded={expandedTeacher===teacherKey(teacher)} onToggle={()=>setExpandedTeacher(expandedTeacher===teacherKey(teacher)?null:teacherKey(teacher))}
  situationOpen={situationTeacher===teacherKey(teacher)} onToggleSituation={()=>setSituationTeacher(situationTeacher===teacherKey(teacher)?null:teacherKey(teacher))}/>;
 const summary=headline?.summary;
 const pautasAccionaveis=summary?summary.concluida+summary.por_concluir+summary.notas_pendentes:0;
 const prazoLabel=headline?gradeLaunchDeadlineLabel(headline.prazo_efectivo_em):null;
 const prazoMs=headline?.prazo_efectivo_em?Date.parse(headline.prazo_efectivo_em)-Date.now():null;
 const prazoUrgente=prazoMs!=null&&prazoMs<=3*24*3600_000;
 const termo=searchKey(teacherSearch);
 const filtra=(lista:Teacher[])=>termo?lista.filter(t=>searchKey(t.professor_nome??"Sem professor atribuído").includes(termo)):lista;
 const faltam=teachers?[...filtra(teachers.professores.faltam)].sort(byTeacherPriority):[];
 // The canonical aggregate excludes unavailable and empty offerings from
 // actionable totals. Never turn an unverified offering into completion.
 const terminaramConfirmados=teachers?teachers.professores.terminaram.filter(t=>t.indisponivel===0):[];
 const terminaram=filtra(terminaramConfirmados);
 const porVerificar=teachers?filtra([...teachers.professores.terminaram,...teachers.professores.sem_pautas_accionaveis].filter(t=>t.indisponivel>0)):[];
 const semPautas=teachers?filtra(teachers.professores.sem_pautas_accionaveis.filter(t=>t.indisponivel===0)):[];
 const semProfessor=teachers?.professores.sem_professor&&(!termo||searchKey("Sem professor atribuído").includes(termo))?teachers.professores.sem_professor:null;
 const tabBtn=(valor:typeof tab,rotulo:string,count:number)=><button type="button" role="tab" aria-selected={tab===valor} onClick={()=>setTab(valor)}
  className={"inline-flex min-h-11 items-center gap-2 rounded-xl px-4 text-sm focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-klasse-gold/30 "+(tab===valor?"bg-klasse-green font-bold text-background":"text-muted-foreground hover:text-foreground")}>
  {rotulo}<span className={"rounded-full px-2 py-0.5 text-xs font-bold tabular-nums "+(tab===valor?"bg-background/20":"bg-muted")}>{count}</span></button>;
 const viewBtn=(valor:"professores"|"turmas",rotulo:string)=><button type="button" aria-pressed={view===valor} onClick={()=>setView(valor)}
  className={"min-h-11 rounded-xl px-3 text-sm focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-klasse-gold/30 "+(view===valor?"bg-card font-bold shadow-sm":"text-muted-foreground hover:text-foreground")}>{rotulo}</button>;
 return <section ref={panelRef} className="min-w-0 space-y-4">
  {selectedPauta&&<PautaConsulta pauta={selectedPauta} onBack={closePauta}/>}
  <div className={selectedPauta?"hidden":"space-y-4"}>
  {headline&&summary?<header className="rounded-xl bg-klasse-green p-4 text-background">
   <div className="flex flex-wrap items-start gap-3">
    <div className="min-w-[220px] flex-1">
     <p className="text-xs font-bold uppercase tracking-wide opacity-80">{headline.trimestre}.º trimestre</p>
     <p className="mt-1 text-lg font-bold leading-tight">{pautasAccionaveis>0?<>{summary.concluida} de {pautasAccionaveis} pautas concluídas</>:summary.indisponivel>0?"Conclusão por verificar":"Sem pautas elegíveis para concluir"}</p>
     <p className="mt-0.5 text-sm opacity-90 md:hidden">{gradeLaunchSummaryLabel(headline.summary)}</p>
     <p className="mt-0.5 hidden text-sm opacity-90 md:block">{summary.notas_pendentes} com notas por lançar · {summary.por_concluir} prontas para concluir{summary.sem_alunos>0&&<> · {summary.sem_alunos} sem alunos elegíveis</>}{summary.indisponivel>0&&<> · {summary.indisponivel} por verificar</>}</p>
    </div>
    {prazoLabel&&<p className={"inline-flex items-center gap-2 rounded-full px-3 py-1.5 text-sm font-bold "+(prazoUrgente?"bg-klasse-gold text-klasse-gold-900":"bg-background/15")}>
     <CalendarClock size={16} aria-hidden="true"/>{prazoLabel}</p>}
   </div>
   {teachers?.notas&&teachers.notas.previstas>0?<div className="mt-3"><p className="text-3xl font-bold tabular-nums">{String(teachers.notas.percentagem).replace(".",",")}% <span className="text-sm font-medium opacity-90">das notas lançadas</span></p><div className="mt-2"><ProgressBar dark value={teachers.notas.preenchidas} total={teachers.notas.previstas} label="Notas lançadas na escola"/></div><p className="mt-2 text-sm tabular-nums">{teachers.notas.preenchidas.toLocaleString("pt-AO")} preenchidas · {teachers.notas.em_falta.toLocaleString("pt-AO")} em falta · {teachers.notas.previstas.toLocaleString("pt-AO")} previstas</p></div>:pautasAccionaveis>0&&<div className="mt-3"><ProgressBar dark value={summary.concluida} total={pautasAccionaveis} label="Pautas concluídas na escola"/></div>}
   {teachers&&<div className="mt-3 flex flex-wrap gap-2 text-sm">
    <span className="rounded-xl bg-background/10 px-3 py-2"><strong className="tabular-nums">{terminaramConfirmados.length}</strong> professores terminaram</span>
    <span className="rounded-xl bg-background/10 px-3 py-2"><strong className="tabular-nums">{teachers.professores.faltam.length}</strong> ainda faltam</span>
    <span className="rounded-xl bg-background/10 px-3 py-2 md:hidden"><strong className="tabular-nums">{summary.notas_pendentes}</strong> pautas com notas por lançar</span>
   </div>}
  </header>:loading?<div role="status" aria-label="A consultar as notas" className="space-y-2">
   <div className="h-28 animate-pulse rounded-xl bg-muted/60"/>{[0,1,2].map(i=><div key={i} className="h-20 animate-pulse rounded-xl bg-muted/60"/>)}
  </div>:null}
  <div className="flex flex-wrap items-center gap-2">
   <div className="flex rounded-xl bg-muted p-1" role="group" aria-label="Vista do acompanhamento">
    {viewBtn("professores","Por professor")}{viewBtn("turmas","Por turma e disciplina")}
   </div>
   <label className="flex items-center gap-2 text-sm text-muted-foreground">Trimestre
    <select className={control} disabled={!periods.current.length||loading} value={period||context.current?.period||""} onChange={e=>{setPeriod(e.target.value);setPage(1);}}>
     {!period&&!context.current&&<option value="">Trimestre actual</option>}
     {periods.current.map(p=><option value={p.id} key={p.id}>{p.numero}.º trimestre</option>)}
    </select>
   </label>
   <button type="button" disabled={loading} onClick={()=>setRevision(v=>v+1)} className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-border px-3 text-sm font-medium hover:border-klasse-gold/60 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-klasse-gold/30"><RefreshCw size={16} aria-hidden="true"/>Actualizar</button>
  </div>
  {view==="professores"&&teachers&&!loading&&!error&&<>
   <div className="flex flex-wrap items-center gap-2">
    <div className="flex rounded-xl border border-border p-1" role="tablist" aria-label="Professores por estado">
     {tabBtn("todos","Todos",teachers.professores_resumo.completos+teachers.professores_resumo.parciais+teachers.professores_resumo.sem_notas)}
     {tabBtn("completo","Completos",teachers.professores_resumo.completos)}
     {tabBtn("parcial","Parciais",teachers.professores_resumo.parciais)}
     {tabBtn("sem_notas","Sem notas",teachers.professores_resumo.sem_notas)}
    </div>
    <label className="relative min-w-[200px] flex-1">
     <span className="sr-only">Pesquisar professor</span>
     <Search size={16} aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground"/>
     <input value={teacherSearch} onChange={e=>setTeacherSearch(e.target.value)} maxLength={100} placeholder="Pesquisar professor…"
      className="min-h-11 w-full rounded-xl border border-border bg-card py-2 pl-9 pr-3 text-sm outline-none focus:border-klasse-gold focus:ring-4 focus:ring-klasse-gold/20"/>
    </label>
   </div>
  </>}
  {view==="turmas"&&<form onSubmit={e=>{e.preventDefault();setPage(1);setQ(search.trim());setRevision(v=>v+1);}} className="flex flex-wrap items-end gap-2">
   <label className="grid min-w-[180px] flex-1 gap-1 text-xs text-muted-foreground">Turma, disciplina ou professor
    <input className={control} value={search} maxLength={100} onChange={e=>setSearch(e.target.value)} placeholder="Pesquisar"/></label>
   <button type="submit" className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-klasse-gold px-4 text-sm font-bold text-klasse-gold-900 hover:brightness-95 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-klasse-gold/40"><Search size={16} aria-hidden="true"/>Pesquisar</button>
  </form>}
  {view==="turmas"&&<div className="flex flex-wrap gap-2" role="group" aria-label="Filtrar por estado">
   {(["todos","concluida","por_concluir","notas_pendentes","sem_alunos","indisponivel"] as const).map(key=><button key={key} type="button" aria-pressed={state===key} disabled={!result} onClick={()=>changeState(key)}
    className={"inline-flex min-h-11 items-center gap-2 rounded-full border px-3 text-sm focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-klasse-gold/30 disabled:opacity-60 "+(state===key?"border-klasse-gold bg-klasse-gold/15 font-bold":"border-border text-muted-foreground hover:text-foreground")}>
    {key==="todos"?"Todas":labels[key]}{key!=="todos"&&<span className="rounded-full bg-muted px-2 py-0.5 text-xs font-bold tabular-nums">{result?.summary[key]??"—"}</span>}
   </button>)}
  </div>}
  {loading?null:error?<div role="alert" className="rounded-xl border border-border p-4 text-sm">{error}
    <button type="button" onClick={()=>setRevision(v=>v+1)} className="ml-2 font-bold text-klasse-green dark:text-emerald-300">Tentar novamente</button></div>
  :view==="professores"&&teachers?<div className="space-y-3">
   {tab!=="terminaram"?<>{(tab==="todos"||tab==="completo"||tab==="parcial"||tab==="sem_notas")?[...faltam,...terminaram].filter(t=>tab==="todos"||t.situacao_notas===tab).map(teacherCard):<>
    {semProfessor&&teacherCard(semProfessor)}
    {faltam.length===0&&!semProfessor&&porVerificar.length===0?<p className="rounded-xl border border-dashed border-border p-4 text-sm text-muted-foreground">{termo?"Nenhum professor corresponde à pesquisa.":"Nenhum professor com pautas por terminar."}</p>:faltam.map(teacherCard)}
    {porVerificar.length>0&&<section className="space-y-2 pt-2">
     <h3 className="text-sm font-semibold text-muted-foreground">Pautas por verificar ({porVerificar.length} professores)</h3>
     <p className="text-xs text-muted-foreground">Há pautas indisponíveis. Não é possível confirmar a conclusão. Actualize a consulta.</p>
     {porVerificar.map(teacherCard)}
    </section>}
   </>}</>:<>
    {terminaram.length===0&&semPautas.length===0?<p className="rounded-xl border border-dashed border-border p-4 text-sm text-muted-foreground">{termo?"Nenhum professor corresponde à pesquisa.":"Nenhum professor terminou todas as pautas ainda."}</p>:terminaram.map(teacherCard)}
    {semPautas.length>0&&<section className="space-y-2 pt-2">
     <h3 className="text-sm font-semibold text-muted-foreground">Sem pautas para lançar neste trimestre ({semPautas.length})</h3>
     {semPautas.map(teacherCard)}
    </section>}
   </>}
  </div>:result&&<>
   {result.items.length===0?<p className="rounded-xl border border-dashed border-border p-4 text-sm text-muted-foreground">Nenhuma pauta nesta selecção.</p>
   :<div className="overflow-x-auto rounded-xl border border-border"><table className="w-full min-w-[640px] border-collapse text-sm">
    <caption className="sr-only">Pautas por turma e disciplina, {result.trimestre}.º trimestre</caption>
    <thead><tr className="bg-muted text-left text-[11px] uppercase tracking-wide text-muted-foreground">
     <th scope="col" className="px-3 py-2 font-semibold">Turma · Disciplina</th>
     <th scope="col" className="px-3 py-2 font-semibold">Professor</th>
     <th scope="col" className="px-3 py-2 font-semibold">Estado</th>
     <th scope="col" className="px-3 py-2 text-right font-semibold">Faltam</th>
     <th scope="col" className="px-3 py-2"><span className="sr-only">Acções</span></th>
    </tr></thead>
    <tbody>{result.items.map((row,indice)=><tr key={row.id} className={"border-t border-border align-top hover:bg-klasse-gold/5 "+(indice%2?"bg-muted/40":"bg-card")}>
     <th scope="row" className="px-3 py-2.5 text-left"><span className="font-semibold">{row.turma_nome??"Turma"}</span> · {row.disciplina_nome??"Disciplina"}
      {row.motivo&&<span className="block text-xs font-normal text-muted-foreground">{row.motivo}</span>}
      {expanded===row.id&&row.componentes&&<span className="mt-2 block space-y-1 font-normal">{row.componentes.map(c=><span key={c.tipo} className="flex justify-between gap-3 text-xs"><span>{c.tipo}</span><span className="tabular-nums">{c.registadas}/{c.total} lançadas · {c.pendentes} pendentes</span></span>)}</span>}
     </th>
     <td className="px-3 py-2.5">{row.professor_nome??"Sem professor atribuído"}</td>
     <td className="px-3 py-2.5"><span className={"rounded-full px-2.5 py-0.5 text-[11px] font-bold "+estadoChip(row.estado)}>{labels[row.estado]}</span></td>
     <td className="px-3 py-2.5 text-right font-bold tabular-nums">{row.missing??<span aria-label="Indisponível" title="Indisponível">—</span>}</td>
     <td className="px-3 py-2"><div className="flex justify-end gap-2">
      {row.componentes&&row.estado!=="indisponivel"&&<button type="button" aria-expanded={expanded===row.id} onClick={()=>setExpanded(expanded===row.id?null:row.id)} className="inline-flex min-h-10 items-center rounded-xl border border-border px-3 text-sm font-medium hover:border-klasse-gold/60 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-klasse-gold/30">Componentes</button>}
      <button type="button" onClick={()=>openPauta({id:row.id,turma_id:row.turma_id,disciplina_id:row.disciplina_id,turma_nome:row.turma_nome,disciplina_nome:row.disciplina_nome,professor_nome:row.professor_nome,estado:row.estado,missing:row.missing,anoLetivoId:result.anoLetivoId,trimestre:result.trimestre})}
       aria-label={"Consultar notas de "+(row.disciplina_nome??"disciplina")+", "+(row.turma_nome??"turma")}
       className="inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-klasse-green/40 px-3 text-sm font-semibold text-klasse-green hover:bg-klasse-green/5 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-klasse-gold/30 dark:text-emerald-300">
       <Eye size={16} aria-hidden="true"/>Consultar notas</button>
     </div></td>
    </tr>)}</tbody>
   </table></div>}
   <footer className="flex flex-wrap items-center justify-between gap-2 text-sm text-muted-foreground"><span className="tabular-nums">{result.total} pautas · Página {page}</span>
    <div className="flex gap-2">
     <button type="button" disabled={page===1} onClick={()=>setPage(v=>v-1)} className="min-h-11 rounded-xl border border-border px-3 disabled:opacity-50">Anterior</button>
     <button type="button" disabled={page*50>=result.total} onClick={()=>setPage(v=>v+1)} className="min-h-11 rounded-xl border border-border px-3 disabled:opacity-50">Seguinte</button>
    </div></footer>
  </>}
  </div>
 </section>;
}


// Consulta da pauta no lugar: mesmo leitor pauta-grid, só leitura. Voltar
// devolve à lista montada por baixo, com filtros/posição intactos.
// Leitura primeiro: resumo da pauta, busca/filtro/ordenação locais sobre
// as linhas já autorizadas, números tabulares alinhados, em branco e
// isento visíveis sem gritar, MT em destaque. Download da mini-pauta no
// lugar pelo gerador canónico; metadados do documento só são buscados
// no clique (a consulta abre com documento=0, sem esse custo).
type PautaFiltro="todos"|"em_branco"|"negativas";
const notaFmt=(v:number)=>Number.isInteger(v)?String(v):v.toFixed(1).replace(".",",");
function PautaConsulta({pauta,onBack}:{pauta:SelectedPauta;onBack:()=>void}){
 const {gerarMiniPauta}=useOfficialDocs();
 const [alunos,setAlunos]=useState<PautaAluno[]|null>(null);
 const [componentes,setComponentes]=useState<string[]>([]);
 const [notaCorte,setNotaCorte]=useState(10);
 const [error,setError]=useState<string|null>(null);
 const [revision,setRevision]=useState(0);
 const [busca,setBusca]=useState("");
 const [filtro,setFiltro]=useState<PautaFiltro>("todos");
 const [ordem,setOrdem]=useState<"numero"|"nome">("numero");
 const [baixando,setBaixando]=useState(false);
 const [erroDownload,setErroDownload]=useState<string|null>(null);
 const fetchPauta=async(documento:boolean,signal?:AbortSignal)=>{
  const params=new URLSearchParams({disciplinaId:pauta.disciplina_id,trimestre:String(pauta.trimestre),anoLetivoId:pauta.anoLetivoId,turmaDisciplinaId:pauta.id,consulta:"1",...(documento?{}:{documento:"0"})});
  const response=await fetch("/api/secretaria/turmas/"+encodeURIComponent(pauta.turma_id)+"/pauta-grid?"+params,{cache:"no-store",signal});
  const data=await response.json().catch(()=>null);
  if(!response.ok||data?.ok!==true||!Array.isArray(data.items)||data.meta?.turma_disciplina_id!==pauta.id||data.meta?.ano_letivo_id!==pauta.anoLetivoId)throw new Error(data?.error??"Não foi possível consultar esta pauta.");
  // A positive or unavailable summary must never turn into a false empty
  // roster. A confirmed zero is a distinct state from an unreadable pauta.
  if(data.meta?.roster_state!==(data.items.length?"ready":"sem_alunos")||
    (!data.items.length&&pauta.estado!=="sem_alunos"))throw new Error("A lista de alunos não pôde ser confirmada. Actualize a consulta e tente novamente.");
  return data;
 };
 useEffect(()=>{
  const controller=new AbortController();let active=true;
  setAlunos(null);setError(null);
  const timer=window.setTimeout(()=>controller.abort(),15000);
  void(async()=>{
   try{
    const data=await fetchPauta(false,controller.signal);
    if(!active||controller.signal.aborted)return;
    setComponentes(Array.isArray(data.meta.componentes_ativos)?data.meta.componentes_ativos:[]);
    if(typeof data.meta.nota_corte==="number")setNotaCorte(data.meta.nota_corte);
    setAlunos(data.items);
   }catch(cause){if(active)setError(controller.signal.aborted?"A consulta excedeu o tempo limite.":cause instanceof Error?cause.message:"Não foi possível consultar esta pauta.");}
   finally{window.clearTimeout(timer);}
  })();
  return()=>{active=false;controller.abort();window.clearTimeout(timer);};
  // eslint-disable-next-line react-hooks/exhaustive-deps
 },[pauta,revision]);
 const valorDe=(aluno:PautaAluno,c:string)=>aluno.componentes?.[c]??(c==="MAC"?aluno.mac:c==="NPP"?aluno.npp:c==="NPT"?aluno.npt:null);
 const resumo=useMemo(()=>{
  if(!alunos)return null;
  let lancadas=0,total=0,emBranco=0,negativas=0,somaMt=0,comMt=0;
  for(const aluno of alunos){
   if(aluno.is_isento)continue;
   for(const c of componentes){total++;if(valorDe(aluno,c)==null)emBranco++;else lancadas++;}
   if(aluno.mt!=null){somaMt+=aluno.mt;comMt++;if(aluno.mt<notaCorte)negativas++;}
  }
  return{alunos:alunos.length,lancadas,total,emBranco,negativas,media:comMt?somaMt/comMt:null};
  // eslint-disable-next-line react-hooks/exhaustive-deps
 },[alunos,componentes,notaCorte]);
 const visiveis=useMemo(()=>{
  if(!alunos)return[];
  const termo=busca.trim().toLocaleLowerCase("pt");
  const filtrados=alunos.filter(aluno=>{
   if(termo&&!aluno.nome.toLocaleLowerCase("pt").includes(termo))return false;
   if(filtro==="em_branco")return !aluno.is_isento&&componentes.some(c=>valorDe(aluno,c)==null);
   if(filtro==="negativas")return !aluno.is_isento&&(componentes.some(c=>{const v=valorDe(aluno,c);return v!=null&&v<notaCorte;})||(aluno.mt!=null&&aluno.mt<notaCorte));
   return true;
  });
  return [...filtrados].sort((a,b)=>ordem==="nome"
   ?a.nome.localeCompare(b.nome,"pt")
   :(a.numero_chamada??Number.MAX_SAFE_INTEGER)-(b.numero_chamada??Number.MAX_SAFE_INTEGER)||a.nome.localeCompare(b.nome,"pt"));
  // eslint-disable-next-line react-hooks/exhaustive-deps
 },[alunos,busca,filtro,ordem,componentes,notaCorte]);
 async function baixarMiniPauta(){
  if(baixando||!alunos?.length)return;
  setBaixando(true);setErroDownload(null);
  try{
   const data=await fetchPauta(true);
   const turma=pauta.turma_nome??"Turma";const disciplina=pauta.disciplina_nome??"Disciplina";
   const payload=buildMiniPautaPayload({
    documento:(data.meta.documento??null) as DocumentoMiniPauta|null,
    turma,disciplina,trimestre:(pauta.trimestre===2||pauta.trimestre===3?pauta.trimestre:1) as 1|2|3,
    linhas:data.items.map((aluno:PautaAluno)=>({id:aluno.aluno_id,numero:aluno.numero_chamada,nome:aluno.nome,mac1:valorDe(aluno,"MAC"),npp1:valorDe(aluno,"NPP"),npt1:valorDe(aluno,"NPT"),mt1:aluno.mt,mt_trimestres:aluno.mt_trimestres??null,is_isento:aluno.is_isento})),
    componentes:data.meta.componentes_ativos??componentes,
    pesoPorTipo:data.meta.peso_por_tipo??null,
    mediaModo:data.meta.media_modo??null,
    notaCorte:data.meta.nota_corte??notaCorte,
   });
   await gerarMiniPauta(payload,miniPautaFilename(turma,disciplina,pauta.trimestre));
  }catch{setErroDownload("Não foi possível gerar a mini-pauta. Tente novamente.");}
  finally{setBaixando(false);}
 }
 const celula=(v:number|null|undefined,mt=false)=>{
  if(v==null)return <span className="text-amber-700 dark:text-amber-300" aria-label="Em branco" title="Em branco">—</span>;
  return <span className={v<notaCorte?"font-semibold text-destructive":mt?"font-bold":""}>{notaFmt(v)}</span>;
 };
 const stat=(valor:string,rotulo:string)=><div className="rounded-xl border border-border bg-muted/40 px-3 py-2 text-center"><span className="block text-base font-bold tabular-nums leading-tight">{valor}</span><span className="block text-[11px] uppercase tracking-wide text-muted-foreground">{rotulo}</span></div>;
 const filtroBtn=(valor:PautaFiltro,rotulo:string)=><button type="button" aria-pressed={filtro===valor} onClick={()=>setFiltro(valor)} className={"min-h-11 px-3 text-sm focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-klasse-gold/30 "+(filtro===valor?"bg-klasse-green font-semibold text-background":"text-muted-foreground hover:text-foreground")}>{rotulo}</button>;
 return <section className="space-y-4" aria-label="Consulta da pauta">
  <div className="flex flex-wrap items-start gap-3">
   <button type="button" onClick={onBack} className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-border px-3 text-sm font-medium hover:border-klasse-gold/60 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-klasse-gold/30"><ArrowLeft size={16} aria-hidden="true"/>Voltar à lista</button>
   <div className="min-w-0 flex-1">
    <h3 className="flex flex-wrap items-center gap-2 text-base font-bold">{pauta.turma_nome??"Turma"} · {pauta.disciplina_nome??"Disciplina"}
     <span className="rounded-full bg-klasse-green/10 px-2.5 py-0.5 text-xs font-semibold text-klasse-green dark:text-emerald-300">{labels[pauta.estado]}{pauta.missing!=null&&pauta.missing>0?" · "+pauta.missing+" por lançar":""}</span></h3>
    <p className="mt-0.5 text-sm text-muted-foreground">{pauta.professor_nome??"Sem professor atribuído"} · {pauta.trimestre}.º trimestre</p>
   </div>
   <button type="button" onClick={()=>void baixarMiniPauta()} disabled={baixando||!alunos?.length} className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-klasse-gold px-4 text-sm font-bold text-klasse-gold-900 hover:brightness-95 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-klasse-gold/40"><Download size={16} aria-hidden="true"/>{baixando?"A gerar PDF…":"Baixar mini-pauta"}</button>
  </div>
  {erroDownload&&<p role="alert" className="text-sm text-destructive">{erroDownload}</p>}
  {error?<div role="alert" className="rounded-xl border border-border p-4 text-sm">{error}<button type="button" onClick={()=>setRevision(v=>v+1)} className="ml-2 font-semibold text-klasse-green">Tentar novamente</button></div>
  :alunos===null?<div role="status" aria-label="A consultar a pauta" className="space-y-2">{[0,1,2,3,4].map(i=><div key={i} className="h-11 animate-pulse rounded-xl bg-muted/60"/>)}</div>
  :alunos.length===0?<p className="rounded-xl border border-dashed border-border p-4 text-sm text-muted-foreground">Sem alunos nesta pauta.</p>
  :<>
   {resumo&&<div className="flex flex-wrap gap-2" aria-label="Resumo da pauta">
    {stat(String(resumo.alunos),"Alunos")}
    {stat(resumo.lancadas+"/"+resumo.total,"Lançadas")}
    {stat(String(resumo.emBranco),"Em branco")}
    {stat(resumo.media==null?"—":notaFmt(Math.round(resumo.media*10)/10),"Média MT")}
    {stat(String(resumo.negativas),"Negativas")}
   </div>}
   <div className="flex flex-wrap items-center gap-2">
    <label className="relative min-w-[200px] flex-1">
     <span className="sr-only">Pesquisar aluno</span>
     <Search size={16} aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground"/>
     <input value={busca} onChange={e=>setBusca(e.target.value)} maxLength={100} placeholder="Pesquisar aluno…" className="min-h-11 w-full rounded-xl border border-border bg-card py-2 pl-9 pr-3 text-sm outline-none focus:border-klasse-gold focus:ring-4 focus:ring-klasse-gold/20"/>
    </label>
    <div className="flex overflow-hidden rounded-xl border border-border" role="group" aria-label="Filtrar alunos">
     {filtroBtn("todos","Todos")}{filtroBtn("em_branco","Em branco")}{filtroBtn("negativas","Negativas")}
    </div>
    <label className="flex items-center gap-2 text-sm text-muted-foreground">Ordenar
     <select value={ordem} onChange={e=>setOrdem(e.target.value as "numero"|"nome")} className="min-h-11 rounded-xl border border-border bg-card px-3 text-sm text-foreground outline-none focus:border-klasse-gold focus:ring-4 focus:ring-klasse-gold/20">
      <option value="numero">Por número</option><option value="nome">Por nome</option>
     </select>
    </label>
   </div>
   <p className="text-xs text-muted-foreground" role="status">{visiveis.length===alunos.length?alunos.length+" alunos":visiveis.length+" de "+alunos.length+" alunos"}</p>
   {visiveis.length===0?<p className="rounded-xl border border-dashed border-border p-4 text-sm text-muted-foreground">Nenhum aluno corresponde à pesquisa ou ao filtro.</p>
   :<div className="max-h-[60vh] overflow-auto rounded-xl border border-border">
    <table className="w-full min-w-[560px] border-collapse text-sm">
     <caption className="sr-only">Notas de {pauta.disciplina_nome??"disciplina"} — {pauta.turma_nome??"turma"}, {pauta.trimestre}.º trimestre</caption>
     <thead><tr className="text-[11px] uppercase tracking-wide text-muted-foreground">
      <th scope="col" aria-sort={ordem==="numero"?"ascending":undefined} className="sticky left-0 top-0 z-20 w-12 bg-muted px-2 py-2.5 text-center font-semibold">N.º</th>
      <th scope="col" aria-sort={ordem==="nome"?"ascending":undefined} className="sticky left-12 top-0 z-20 bg-muted px-3 py-2.5 text-left font-semibold">Aluno</th>
      {componentes.map(c=><th key={c} scope="col" className="sticky top-0 z-10 w-24 bg-muted px-3 py-2.5 text-center font-semibold">{c}</th>)}
      <th scope="col" className="sticky top-0 z-10 w-24 border-l-2 border-klasse-green/40 bg-klasse-green/10 px-3 py-2.5 text-center font-bold text-klasse-green dark:text-emerald-300">MT</th>
     </tr></thead>
     <tbody>{visiveis.map((aluno,indice)=><tr key={aluno.aluno_id} className={"border-t border-border hover:bg-klasse-gold/5 "+(indice%2?"bg-muted/40":"bg-card")}>
      <td className="sticky left-0 z-10 bg-inherit px-2 py-2.5 text-center tabular-nums text-muted-foreground">{aluno.numero_chamada??"—"}</td>
      <th scope="row" className="sticky left-12 z-10 bg-inherit px-3 py-2.5 text-left font-medium">
       {aluno.nome}{aluno.is_isento&&<span className="ml-2 rounded-full bg-muted px-2 py-0.5 text-[11px] font-semibold text-muted-foreground">Isento</span>}
      </th>
      {componentes.map(c=><td key={c} className={"px-3 py-2.5 text-center tabular-nums "+(!aluno.is_isento&&valorDe(aluno,c)==null?"bg-amber/10":"")}>{aluno.is_isento?<span className="text-muted-foreground" aria-label="Isento">·</span>:celula(valorDe(aluno,c))}</td>)}
      <td className="border-l-2 border-klasse-green/40 bg-klasse-green/5 px-3 py-2.5 text-center tabular-nums">{aluno.is_isento?<span className="text-muted-foreground" aria-label="Isento">·</span>:celula(aluno.mt,true)}</td>
     </tr>)}</tbody>
    </table>
   </div>}
  </>}
 </section>;
}
