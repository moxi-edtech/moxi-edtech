"use client";
import {useEffect,useMemo,useRef,useState} from "react";
import {ArrowLeft,ClipboardCheck,ChevronRight,Download,RefreshCw,Search} from "lucide-react";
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
type Teacher={professor_id:string|null;profile_id:string|null;professor_nome:string|null;nome_divergente:boolean;pautas_total:number;concluidas:number;por_concluir:number;notas_pendentes:number;sem_alunos:number;indisponivel:number;missing_total:number;em_falta:MissingPauta[]};
type TeacherResult={ok:true;escolaId:string;anoLetivoId:string;periodoId:string;prazo_efectivo_em:string|null;periodos:{id:string;numero:number;prazo_efectivo_em:string|null}[];trimestre:number;ano:number;total:number;summary:Record<Status,number>;aggregate:"professores";professores:{terminaram:Teacher[];faltam:Teacher[];sem_pautas_accionaveis:Teacher[];sem_professor:Teacher|null}};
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
const pautasLabel=(count:number)=>count===1?"1 pauta":count+" pautas";

function TeacherCard({teacher,expanded,onToggle,situationOpen,onToggleSituation,onConsultar,escolaId}:{teacher:Teacher;expanded:boolean;onToggle:()=>void;situationOpen:boolean;onToggleSituation:()=>void;onConsultar:(pauta:MissingPauta,professorNome:string|null)=>void;escolaId:string}){
 const name=teacher.professor_id?(teacher.professor_nome??"Professor sem nome registado"):"Sem professor atribuído";
 const apart=[teacher.sem_alunos?teacher.sem_alunos+" sem alunos":null,teacher.indisponivel?teacher.indisponivel+" indisponível":null].filter(Boolean).join(" · ");
 const falta=[teacher.por_concluir?teacher.por_concluir+" por concluir":null,teacher.notas_pendentes?teacher.notas_pendentes+" com notas por lançar":null].filter(Boolean).join(" · ");
 return <article className="rounded-xl border border-border p-3">
  <div className="flex flex-wrap items-center gap-3">
   <div className="min-w-0 flex-1">
    <p className="font-semibold text-sm">{name}{teacher.nome_divergente&&<span className="font-normal text-muted-foreground"> (nome registado de formas diferentes)</span>}</p>
    <p className="text-xs text-muted-foreground">{teacher.pautas_total>0?teacher.concluidas+"/"+teacher.pautas_total+" pautas concluídas":"Sem pautas para lançar"}{falta?" · "+falta:""}{apart?" · "+apart:""}</p>
   </div>
   {teacher.em_falta.length>0&&<button type="button" aria-expanded={expanded} onClick={onToggle} className="rounded-xl border border-border px-3 py-2 text-sm">{expanded?"Ocultar o que falta":"Ver o que falta ("+teacher.em_falta.length+")"}</button>}
   {teacher.profile_id&&<button type="button" aria-expanded={situationOpen} onClick={onToggleSituation} className="rounded-xl border border-border px-3 py-2 text-sm">Ver situação do professor</button>}
  </div>
  {expanded&&teacher.em_falta.length>0&&<div className="mt-3 space-y-2 border-t border-border pt-3">
   {teacher.em_falta.map(pauta=><div key={pauta.id} className="flex flex-wrap items-center gap-3 text-sm">
    <span className="min-w-0 flex-1">{pauta.turma_nome??"Turma"} · {pauta.disciplina_nome??"Disciplina"} <span className="text-muted-foreground">— {labels[pauta.estado]}{pauta.missing!=null&&pauta.missing>0?" · "+pauta.missing+" por lançar":""}</span></span>
    <button type="button" onClick={()=>onConsultar(pauta,teacher.professor_nome)} className="font-medium text-klasse-green">Consultar notas</button>
   </div>)}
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
 const panelRef=useRef<HTMLElement>(null);
 const listScroll=useRef(0);
 const scrollParent=()=>{let el:HTMLElement|null=panelRef.current;while(el&&el.scrollHeight<=el.clientHeight)el=el.parentElement;return el;};
 const openPauta=(pauta:SelectedPauta)=>{listScroll.current=scrollParent()?.scrollTop??0;setSelectedPauta(pauta);};
 const closePauta=()=>{setSelectedPauta(null);requestAnimationFrame(()=>{const el=scrollParent();if(el)el.scrollTop=listScroll.current;});};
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
  onConsultar={(pauta,professorNome)=>openPauta({id:pauta.id,turma_id:pauta.turma_id,disciplina_id:pauta.disciplina_id,turma_nome:pauta.turma_nome,disciplina_nome:pauta.disciplina_nome,professor_nome:professorNome,estado:pauta.estado,missing:pauta.missing,anoLetivoId:teachers.anoLetivoId,trimestre:teachers.trimestre})}
  expanded={expandedTeacher===teacherKey(teacher)} onToggle={()=>setExpandedTeacher(expandedTeacher===teacherKey(teacher)?null:teacherKey(teacher))}
  situationOpen={situationTeacher===teacherKey(teacher)} onToggleSituation={()=>setSituationTeacher(situationTeacher===teacherKey(teacher)?null:teacherKey(teacher))}/>;
 return <section ref={panelRef} className="space-y-4 min-w-0">
  {selectedPauta&&<PautaConsulta pauta={selectedPauta} onBack={closePauta}/>}
  <div className={selectedPauta?"hidden":"space-y-4"}>
  <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Vista do acompanhamento">
   <button type="button" aria-pressed={view==="professores"} onClick={()=>setView("professores")} className="rounded-xl border border-border px-3 py-2 text-sm aria-pressed:border-klasse-gold aria-pressed:font-semibold">Por professor</button>
   <button type="button" aria-pressed={view==="turmas"} onClick={()=>setView("turmas")} className="rounded-xl border border-border px-3 py-2 text-sm aria-pressed:border-klasse-gold aria-pressed:font-semibold">Por turma e disciplina</button>
  </div>
  <form onSubmit={e=>{e.preventDefault();if(view==="turmas"){setPage(1);setQ(search.trim());}setRevision(v=>v+1);}} className="flex flex-wrap items-end gap-2">
   <label className="grid gap-1 text-xs text-muted-foreground">Trimestre<select className={control} disabled={!periods.current.length||loading} value={period||context.current?.period||""} onChange={e=>{setPeriod(e.target.value);setPage(1);}}>{!period&&!context.current&&<option value="">Trimestre actual</option>}{periods.current.map(p=><option value={p.id} key={p.id}>{p.numero}.º trimestre</option>)}</select></label>
   {view==="turmas"&&<label className="grid min-w-[180px] flex-1 gap-1 text-xs text-muted-foreground">Turma, disciplina ou professor<input className={control} value={search} maxLength={100} onChange={e=>setSearch(e.target.value)} placeholder="Pesquisar"/></label>}
   {view==="turmas"&&<button type="submit" className="inline-flex min-h-10 items-center gap-2 rounded-xl bg-klasse-gold px-3 text-sm font-semibold text-klasse-gold-900 hover:brightness-95"><Search size={16}/>Pesquisar</button>}
   <button type="button" disabled={loading} onClick={()=>setRevision(v=>v+1)} className="inline-flex min-h-10 items-center gap-2 rounded-xl border border-border px-3 text-sm"><RefreshCw size={16}/>Actualizar</button>
  </form>
  {view==="turmas"&&<>
   <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
    {(["concluida","por_concluir","notas_pendentes","indisponivel"] as Status[]).map(key=><button key={key} type="button" aria-pressed={state===key} disabled={!result} onClick={()=>changeState(state===key?"todos":key)} className="rounded-xl border border-border bg-card p-3 text-left aria-pressed:border-klasse-gold disabled:opacity-60"><span className="block text-lg font-semibold tabular-nums">{result?.summary[key]??"—"}</span><span className="text-xs text-muted-foreground">{labels[key]}</span></button>)}
   </div>
   <label className="flex flex-wrap items-center gap-2 text-sm">Estado<select className={control} value={state} onChange={e=>changeState(e.target.value as Status|"todos")}><option value="todos">Todos</option>{Object.entries(labels).map(([key,label])=><option key={key} value={key}>{label}</option>)}</select></label>
  </>}
  {headline&&<p role="status" className="text-sm">{[headline.trimestre+".º trimestre",gradeLaunchDeadlineLabel(headline.prazo_efectivo_em),gradeLaunchSummaryLabel(headline.summary)].filter(Boolean).join(" · ")}</p>}
  {loading?<p role="status" className="py-6 text-sm text-muted-foreground">A consultar as notas…</p>:error?<div role="alert" className="rounded-xl border border-border p-3 text-sm">{error}<button type="button" onClick={()=>setRevision(v=>v+1)} className="ml-2 font-semibold text-klasse-green">Tentar novamente</button></div>:view==="professores"&&teachers?<div className="space-y-5">
   <section className="space-y-2">
    <h3 className="text-sm font-semibold text-klasse-green">Terminaram tudo ({teachers.professores.terminaram.length})</h3>
    {teachers.professores.terminaram.length===0?<p className="rounded-xl border border-dashed border-border p-4 text-sm text-muted-foreground">Nenhum professor terminou todas as pautas.</p>:teachers.professores.terminaram.map(teacherCard)}
   </section>
   <section className="space-y-2">
    <h3 className="text-sm font-semibold text-klasse-green">Faltam ({teachers.professores.faltam.length})</h3>
    {teachers.professores.faltam.length===0?<p className="rounded-xl border border-dashed border-border p-4 text-sm text-muted-foreground">Nenhum professor com pautas por terminar.</p>:teachers.professores.faltam.map(teacherCard)}
   </section>
   {teachers.professores.sem_professor&&<section className="space-y-2">
    <h3 className="text-sm font-semibold text-klasse-green">Sem professor atribuído ({pautasLabel(teachers.professores.sem_professor.pautas_total+teachers.professores.sem_professor.sem_alunos+teachers.professores.sem_professor.indisponivel)})</h3>
    {teacherCard(teachers.professores.sem_professor)}
   </section>}
   {teachers.professores.sem_pautas_accionaveis.length>0&&<section className="space-y-2">
    <h3 className="text-sm font-semibold text-klasse-green">Sem pautas para lançar neste trimestre ({teachers.professores.sem_pautas_accionaveis.length})</h3>
    {teachers.professores.sem_pautas_accionaveis.map(teacherCard)}
   </section>}
  </div>:result&&<>
   {result.items.length===0?<p className="rounded-xl border border-dashed border-border p-4 text-sm text-muted-foreground">Nenhuma pauta nesta selecção.</p>:<div className="space-y-2">{result.items.map(row=><article key={row.id} className="rounded-xl border border-border p-3">
    <div className="flex flex-wrap items-center gap-3"><div className="min-w-0 flex-1"><p className="font-semibold text-sm">{row.turma_nome??"Turma"} · {row.disciplina_nome??"Disciplina"}</p><p className="text-xs text-muted-foreground">{row.professor_nome??"Sem professor atribuído"}</p></div><span className="text-sm font-medium">{labels[row.estado]}</span>{row.missing!=null&&<span className="text-sm tabular-nums">{row.missing} por lançar</span>}
    {row.componentes&&row.estado!=="indisponivel"&&<button type="button" aria-expanded={expanded===row.id} onClick={()=>setExpanded(expanded===row.id?null:row.id)} className="rounded-xl border border-border px-3 py-2 text-sm">Componentes</button>}
    <button type="button" onClick={()=>openPauta({id:row.id,turma_id:row.turma_id,disciplina_id:row.disciplina_id,turma_nome:row.turma_nome,disciplina_nome:row.disciplina_nome,professor_nome:row.professor_nome,estado:row.estado,missing:row.missing,anoLetivoId:result.anoLetivoId,trimestre:result.trimestre})} className="text-sm font-medium text-klasse-green">Consultar notas</button></div>
    {row.motivo&&<p className="mt-2 text-xs text-muted-foreground">{row.motivo}</p>}
    {expanded===row.id&&row.componentes&&<div className="mt-3 space-y-2 border-t border-border pt-3">{row.componentes.map(c=><div key={c.tipo} className="flex justify-between gap-2 text-sm"><span>{c.tipo}</span><span className="tabular-nums">{c.registadas}/{c.total} lançadas · {c.pendentes} pendentes</span></div>)}</div>}
   </article>)}</div>}
   <footer className="flex flex-wrap items-center justify-between gap-2 text-sm text-muted-foreground"><span>{result.total} pautas · Página {page}</span><div className="flex gap-2"><button type="button" disabled={page===1} onClick={()=>setPage(v=>v-1)} className="rounded-xl border border-border px-3 py-2 disabled:opacity-50">Anterior</button><button type="button" disabled={page*50>=result.total} onClick={()=>setPage(v=>v+1)} className="rounded-xl border border-border px-3 py-2 disabled:opacity-50">Seguinte</button></div></footer>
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
  const params=new URLSearchParams({disciplinaId:pauta.disciplina_id,trimestre:String(pauta.trimestre),anoLetivoId:pauta.anoLetivoId,turmaDisciplinaId:pauta.id,...(documento?{}:{documento:"0"})});
  const response=await fetch("/api/secretaria/turmas/"+encodeURIComponent(pauta.turma_id)+"/pauta-grid?"+params,{cache:"no-store",signal});
  const data=await response.json().catch(()=>null);
  if(!response.ok||data?.ok!==true||!Array.isArray(data.items)||data.meta?.turma_disciplina_id!==pauta.id||data.meta?.ano_letivo_id!==pauta.anoLetivoId)throw new Error(data?.error??"Não foi possível consultar esta pauta.");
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
  let lancadas=0,total=0,emBranco=0,negativas=0;const mts:number[]=[];
  for(const aluno of alunos){
   if(aluno.is_isento)continue;
   for(const c of componentes){total++;if(valorDe(aluno,c)==null)emBranco++;else lancadas++;}
   if(aluno.mt!=null){mts.push(aluno.mt);if(aluno.mt<notaCorte)negativas++;}
  }
  return{alunos:alunos.length,lancadas,total,emBranco,negativas,media:mts.length?mts.reduce((a,b)=>a+b,0)/mts.length:null};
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
  if(v==null)return <span className="text-amber-600 dark:text-amber-400" aria-label="Em branco" title="Em branco">—</span>;
  return <span className={v<notaCorte?"font-semibold text-red-600 dark:text-red-400":mt?"font-bold":""}>{notaFmt(v)}</span>;
 };
 const stat=(valor:string,rotulo:string)=><div className="rounded-xl border border-border bg-muted/40 px-3 py-2 text-center"><span className="block text-base font-bold tabular-nums leading-tight">{valor}</span><span className="block text-[11px] uppercase tracking-wide text-muted-foreground">{rotulo}</span></div>;
 const filtroBtn=(valor:PautaFiltro,rotulo:string)=><button type="button" aria-pressed={filtro===valor} onClick={()=>setFiltro(valor)} className={"min-h-11 px-3 text-sm focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-klasse-gold/30 "+(filtro===valor?"bg-klasse-green font-semibold text-white":"text-muted-foreground hover:text-foreground")}>{rotulo}</button>;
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
  {erroDownload&&<p role="alert" className="text-sm text-red-600 dark:text-red-400">{erroDownload}</p>}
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
   {visiveis.length===0?<p className="rounded-xl border border-dashed border-border p-4 text-sm text-muted-foreground">Nenhum aluno corresponde.</p>
   :<div className="overflow-x-auto rounded-xl border border-border"><table className="w-full text-sm"><thead><tr><th className="px-3 py-2 text-left">Aluno</th>{componentes.map(c=><th key={c} className="px-3 py-2 text-left">{c}</th>)}<th className="px-3 py-2 text-left">MT</th></tr></thead><tbody>{visiveis.map(aluno=><tr key={aluno.aluno_id} className="border-t border-border"><td className="px-3 py-2">{aluno.nome}</td>{componentes.map(c=><td key={c} className="px-3 py-2">{aluno.is_isento?"isento":celula(valorDe(aluno,c))}</td>)}<td className="px-3 py-2">{aluno.is_isento?"isento":celula(aluno.mt,true)}</td></tr>)}</tbody></table></div>}
  </>}
  {headline&&<p role="status" className="text-sm">{[headline.trimestre+".º trimestre",gradeLaunchDeadlineLabel(headline.prazo_efectivo_em),gradeLaunchSummaryLabel(headline.summary)].filter(Boolean).join(" · ")}</p>}
  {loading?<p role="status" className="py-6 text-sm text-muted-foreground">A consultar as notas…</p>:error?<div role="alert" className="rounded-xl border border-border p-3 text-sm">{error}<button type="button" onClick={()=>setRevision(v=>v+1)} className="ml-2 font-semibold text-klasse-green">Tentar novamente</button></div>:view==="professores"&&teachers?<div className="space-y-5">
   <section className="space-y-2">
    <h3 className="text-sm font-semibold text-klasse-green">Terminaram tudo ({teachers.professores.terminaram.length})</h3>
    {teachers.professores.terminaram.length===0?<p className="rounded-xl border border-dashed border-border p-4 text-sm text-muted-foreground">Nenhum professor terminou todas as pautas.</p>:teachers.professores.terminaram.map(teacherCard)}
   </section>
   <section className="space-y-2">
    <h3 className="text-sm font-semibold text-klasse-green">Faltam ({teachers.professores.faltam.length})</h3>
    {teachers.professores.faltam.length===0?<p className="rounded-xl border border-dashed border-border p-4 text-sm text-muted-foreground">Nenhum professor com pautas por terminar.</p>:teachers.professores.faltam.map(teacherCard)}
   </section>
   {teachers.professores.sem_professor&&<section className="space-y-2">
    <h3 className="text-sm font-semibold text-klasse-green">Sem professor atribuído ({pautasLabel(teachers.professores.sem_professor.pautas_total+teachers.professores.sem_professor.sem_alunos+teachers.professores.sem_professor.indisponivel)})</h3>
    {teacherCard(teachers.professores.sem_professor)}
   </section>}
   {teachers.professores.sem_pautas_accionaveis.length>0&&<section className="space-y-2">
    <h3 className="text-sm font-semibold text-klasse-green">Sem pautas para lançar neste trimestre ({teachers.professores.sem_pautas_accionaveis.length})</h3>
    {teachers.professores.sem_pautas_accionaveis.map(teacherCard)}
   </section>}
  </div>:result&&<>
   {result.items.length===0?<p className="rounded-xl border border-dashed border-border p-4 text-sm text-muted-foreground">Nenhuma pauta nesta selecção.</p>:<div className="space-y-2">{result.items.map(row=><article key={row.id} className="rounded-xl border border-border p-3">
    <div className="flex flex-wrap items-center gap-3"><div className="min-w-0 flex-1"><p className="font-semibold text-sm">{row.turma_nome??"Turma"} · {row.disciplina_nome??"Disciplina"}</p><p className="text-xs text-muted-foreground">{row.professor_nome??"Sem professor atribuído"}</p></div><span className="text-sm font-medium">{labels[row.estado]}</span>{row.missing!=null&&<span className="text-sm tabular-nums">{row.missing} por lançar</span>}
    {row.componentes&&row.estado!=="indisponivel"&&<button type="button" aria-expanded={expanded===row.id} onClick={()=>setExpanded(expanded===row.id?null:row.id)} className="rounded-xl border border-border px-3 py-2 text-sm">Componentes</button>}
    <button type="button" onClick={()=>openPauta({id:row.id,turma_id:row.turma_id,disciplina_id:row.disciplina_id,turma_nome:row.turma_nome,disciplina_nome:row.disciplina_nome,professor_nome:row.professor_nome,estado:row.estado,missing:row.missing,anoLetivoId:result.anoLetivoId,trimestre:result.trimestre})} className="text-sm font-medium text-klasse-green">Consultar notas</button></div>
    {row.motivo&&<p className="mt-2 text-xs text-muted-foreground">{row.motivo}</p>}
    {expanded===row.id&&row.componentes&&<div className="mt-3 space-y-2 border-t border-border pt-3">{row.componentes.map(c=><div key={c.tipo} className="flex justify-between gap-2 text-sm"><span>{c.tipo}</span><span className="tabular-nums">{c.registadas}/{c.total} lançadas · {c.pendentes} pendentes</span></div>)}</div>}
   </article>)}</div>}
   <footer className="flex flex-wrap items-center justify-between gap-2 text-sm text-muted-foreground"><span>{result.total} pautas · Página {page}</span><div className="flex gap-2"><button type="button" disabled={page===1} onClick={()=>setPage(v=>v-1)} className="rounded-xl border border-border px-3 py-2 disabled:opacity-50">Anterior</button><button type="button" disabled={page*50>=result.total} onClick={()=>setPage(v=>v+1)} className="rounded-xl border border-border px-3 py-2 disabled:opacity-50">Seguinte</button></div></footer>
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
  const params=new URLSearchParams({disciplinaId:pauta.disciplina_id,trimestre:String(pauta.trimestre),anoLetivoId:pauta.anoLetivoId,turmaDisciplinaId:pauta.id,...(documento?{}:{documento:"0"})});
  const response=await fetch("/api/secretaria/turmas/"+encodeURIComponent(pauta.turma_id)+"/pauta-grid?"+params,{cache:"no-store",signal});
  const data=await response.json().catch(()=>null);
  if(!response.ok||data?.ok!==true||!Array.isArray(data.items)||data.meta?.turma_disciplina_id!==pauta.id||data.meta?.ano_letivo_id!==pauta.anoLetivoId)throw new Error(data?.error??"Não foi possível consultar esta pauta.");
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
  let lancadas=0,total=0,emBranco=0,negativas=0;const mts:number[]=[];
  for(const aluno of alunos){
   if(aluno.is_isento)continue;
   for(const c of componentes){total++;if(valorDe(aluno,c)==null)emBranco++;else lancadas++;}
   if(aluno.mt!=null){mts.push(aluno.mt);if(aluno.mt<notaCorte)negativas++;}
  }
  return{alunos:alunos.length,lancadas,total,emBranco,negativas,media:mts.length?mts.reduce((a,b)=>a+b,0)/mts.length:null};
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
  if(v==null)return <span className="text-amber-600 dark:text-amber-400" aria-label="Em branco" title="Em branco">—</span>;
  return <span className={v<notaCorte?"font-semibold text-red-600 dark:text-red-400":mt?"font-bold":""}>{notaFmt(v)}</span>;
 };
 const stat=(valor:string,rotulo:string)=><div className="rounded-xl border border-border bg-muted/40 px-3 py-2 text-center"><span className="block text-base font-bold tabular-nums leading-tight">{valor}</span><span className="block text-[11px] uppercase tracking-wide text-muted-foreground">{rotulo}</span></div>;
 const filtroBtn=(valor:PautaFiltro,rotulo:string)=><button type="button" aria-pressed={filtro===valor} onClick={()=>setFiltro(valor)} className={"min-h-11 px-3 text-sm focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-klasse-gold/30 "+(filtro===valor?"bg-klasse-green font-semibold text-white":"text-muted-foreground hover:text-foreground")}>{rotulo}</button>;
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
  {erroDownload&&<p role="alert" className="text-sm text-red-600 dark:text-red-400">{erroDownload}</p>}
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
      {componentes.map(c=><td key={c} className={"px-3 py-2.5 text-center tabular-nums "+(!aluno.is_isento&&valorDe(aluno,c)==null?"bg-amber-50 dark:bg-amber-950/30":"")}>{aluno.is_isento?<span className="text-muted-foreground" aria-label="Isento">·</span>:celula(valorDe(aluno,c))}</td>)}
      <td className="border-l-2 border-klasse-green/40 bg-klasse-green/5 px-3 py-2.5 text-center tabular-nums">{aluno.is_isento?<span className="text-muted-foreground" aria-label="Isento">·</span>:celula(aluno.mt,true)}</td>
     </tr>)}</tbody>
    </table>
   </div>}
  </>}
 </section>;
}
