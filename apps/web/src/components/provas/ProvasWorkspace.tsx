"use client";
import { useEffect,useLayoutEffect,useRef,useState,type ReactNode } from "react";
import dynamic from "next/dynamic";
import { PortalTabs } from "@/components/portal/ui/PortalTabs";
import { ClipboardList,Copy,Eye,Pencil,Plus,Printer,Trash2,Minus,ChevronDown,ChevronUp,ArrowLeft,ArrowRight,Ellipsis,ListOrdered,FileText,Heading,ImagePlus,ImageUp } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { ModalShell } from "@/components/ui/ModalShell";
import { estados,tipos,tiposProva,provaDisplayTitle,provaSubtitle,tituloAoMudarTipo,provaWriteSchema,type Bloco,type Prova,type ProvaInput,type ProvaResumo,type ProvaRevisao,type AnoProva,type ContextoProva,type TipoProva } from "@/lib/provas/schema";
import { provaHtml } from "@/lib/provas/print";
import { mutateBlockFigure,FIGURE_MAX_PER_BLOCK,FIGURE_MAX_PER_EXAM,figureCount } from "@/lib/provas/figures";
import { prepareProvaFigure } from "@/lib/provas/figureUpload";
import { mathMarkup } from "@/lib/provas/math";
import { formatClasseProva } from "@/lib/provas/academicLabels";
import { safeLogoData,safeProvaInstitution,type ProvaInstitution } from "@/lib/provas/branding";
import { PROVA_PAPER,respostaLayout,apresentacoes,singlePageEstimatedPages,SINGLE_PAGE_MESSAGE,type Apresentacao,type RespostaFormato } from "@/lib/provas/layout";
import { questionTemplate,placeholders,suggestedTypes,isQuestion,formatCotacao,blockNumbering,blockFieldLabel,questionTypes,structureTypes,structureLabels,structureHelp,groupSummaries,groupTitleInput,UNTITLED_GROUP,authoringProfiles,showAnswerSettings,alineaParentIndex,alineaInsertionIndex,questionFamily,moveChangesAlineaParent,blockEditorKind,questionInsertionIndex,supportInsertionIndex } from "@/lib/provas/questionTemplates";
import { cotacaoStatus } from "@/lib/provas/cotacao";
import { revisionActions,revisionStateLabel } from "@/lib/provas/revision";
import CotacaoInput from "./CotacaoInput";
import ProvasFilters,{type ProvasColumn} from "./ProvasFilters";
import ProvaEstadoBadge,{type EstadoAction} from "./ProvaEstadoBadge";
const CalendarioAvaliacoesClient=dynamic(()=>import("@/components/academico/CalendarioAvaliacoesClient"),{ssr:false,loading:()=> <p role="status" className="text-sm text-muted-foreground">A carregar calendário de avaliações...</p>});
const ProvasSchedulePanel=dynamic(()=>import("./ProvasSchedulePanel"),{ssr:false});
const ProvasOrderPanel=dynamic(()=>import("./ProvasOrderPanel"),{ssr:false,loading:()=> <p role="status" className="text-sm text-muted-foreground">A carregar ordem das perguntas...</p>});
const ProvasPrintPanel=dynamic(()=>import("./ProvasPrintPanel"),{ssr:false,loading:()=> <p role="status" className="text-sm text-muted-foreground">A carregar distribuição...</p>});
const RichQuestionEditor=dynamic(()=>import("./RichQuestionEditor"),{ssr:false,loading:()=> <p role="status" className="text-sm text-muted-foreground">A carregar editor...</p>});
const input="w-full min-w-0 max-w-full min-h-11 rounded-xl border border-border bg-background px-3 py-2 text-base sm:text-sm focus:outline-none focus:ring-4 focus:ring-klasse-gold/20 focus:border-klasse-gold";
const fresh=():ProvaInput=>({ano_letivo_id:"",curso_matriz_id:"",tipo_prova:"trimestral",apresentacao:"automatica",titulo:tiposProva.trimestral,classe:"",disciplina:"",ano_lectivo:"",trimestre:1,duracao:90,serie:"A",conteudo:[questionTemplate("discursiva")]});
function blockSnippet(block:Bloco,fallback:string):ReactNode {
 return block.rich?block.rich.segments.map((segment,k)=>segment.kind==="math"?<span key={k} className="inline-block max-w-full overflow-x-auto align-middle" aria-label={segment.latex} dangerouslySetInnerHTML={{__html:mathMarkup(segment.latex)??""}}/>:segment.kind==="break"?<br key={k}/>:<span key={k} className={(segment.marks.includes("bold")?"font-bold ":"")+(segment.marks.includes("italic")?"italic ":"")+(segment.marks.includes("underline")?"underline":"")}>{segment.text}</span>):block.texto.trim()||fallback;
}
function editable(p:Prova):ProvaInput {
 const {ano_letivo_id,curso_matriz_id,tipo_prova,apresentacao,titulo,classe,disciplina,ano_lectivo,trimestre,duracao,serie,conteudo,data_realizacao,hora_inicio}=p;
 return {ano_letivo_id,curso_matriz_id,tipo_prova:tipo_prova??"trimestral",apresentacao:apresentacao??"automatica",titulo,classe,disciplina,ano_lectivo,trimestre,duracao,serie,conteudo,data_realizacao,hora_inicio};
}
function editableRevision(p:Prova,r:ProvaRevisao):ProvaInput{return {...editable(p),tipo_prova:r.tipo_prova,apresentacao:(r.apresentacao as ProvaInput["apresentacao"])??"automatica",titulo:r.titulo,duracao:r.duracao,serie:r.serie,conteudo:r.conteudo,data_realizacao:r.data_realizacao,hora_inicio:r.hora_inicio};}
type Permissions={author:boolean;admin:boolean;distribute?:boolean;reviewOnly?:boolean;revisionAvailable?:boolean;userId:string};
type Action="submeter"|"aprovar"|"devolver"|"arquivar"|"duplicar"|"iniciar_revisao"|"guardar_revisao"|"submeter_revisao"|"devolver_revisao"|"publicar_revisao"|"descartar_revisao";
type ConfirmAction=Action|"finalizar";
class ProvaResponseError extends Error{constructor(message:string,readonly status:number){super(message);}}
async function response(r:Response){const b=await r.json();if(!r.ok)throw new ProvaResponseError(b.error||"Não foi possível concluir a operação.",r.status);return b;}
export default function ProvasWorkspace({escolaId,printOnly=false,teacherWizard=false,onDismiss,initialReview=false,requestId}:{escolaId:string;printOnly?:boolean;teacherWizard?:boolean;onDismiss?:()=>void;initialReview?:boolean;requestId?:string}){
 const endpoint="/api/escola/"+encodeURIComponent(escolaId)+"/provas";
 const [tab,setTab]=useState<"provas"|"calendario"|"historico">("provas");
 const [calendarVisited,setCalendarVisited]=useState(false);
 const [rows,setRows]=useState<ProvaResumo[]>([]),[school,setSchool]=useState(""),[permissions,setPermissions]=useState<Permissions|null>(null);
 const [offset,setOffset]=useState(0),[revision,setRevision]=useState(0),[loading,setLoading]=useState(true),[listError,setListError]=useState("");
 const [activeFilters,setActiveFilters]=useState<Record<string,string>>((): Record<string,string> => initialReview ? { estado: "em_revisao" } : {}),[historyFilters,setHistoryFilters]=useState<Record<string,string>>({});
 const filters=tab==="historico"?historyFilters:activeFilters;
 function setFilters(next:Record<string,string>){setOffset(0);if(tab==="historico")setHistoryFilters(next);else setActiveFilters(next);}
 const canCalendar=!teacherWizard&&!permissions?.reviewOnly&&Boolean(permissions?.admin||permissions?.distribute);
 const canHistory=!teacherWizard&&!permissions?.reviewOnly&&Boolean(permissions?.admin);
 function selectTab(next:typeof tab){if(next===tab||next==="calendario"&&!canCalendar||next==="historico"&&!canHistory)return;setOffset(0);setTab(next);if(next==="calendario")setCalendarVisited(true);}

 const [selected,setSelected]=useState<Prova|null>(null),[revisao,setRevisao]=useState<ProvaRevisao|null>(null),[form,setForm]=useState<ProvaInput|null>(null),[preview,setPreview]=useState(false),[dirty,setDirty]=useState(false),[discard,setDiscard]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState(""),[notice,setNotice]=useState("");
 const formRef=useRef(form);
 useLayoutEffect(()=>{formRef.current=form;},[form]);
 const [figureBusy,setFigureBusy]=useState<{index:number;position?:number}|null>(null);
 const [confirm,setConfirm]=useState<ConfirmAction|null>(null);
 const [uncertainCreate,setUncertainCreate]=useState(false);
 const composing=useRef(false);
 const [richIndex,setRichIndex]=useState<number|null>(null);
 const [startFormula,setStartFormula]=useState(false);
 const [inlineFormula,setInlineFormula]=useState(false);
 const [answerOverride,setAnswerOverride]=useState<number|null>(null);
 const [alternativeEdit,setAlternativeEdit]=useState<number|null>(null);
 // Options and outline are mutually exclusive contextual views. Keep their
 // state in React, not in native details.open or a clipped overlay.
 const [contextPanel,setContextPanel]=useState<"options"|"outline"|null>(null);
 const structureOpen=contextPanel==="outline";
 const contextTrigger=useRef<HTMLButtonElement>(null);
 function closeContext(restore=false){
  setContextPanel(null);
  if(restore)requestAnimationFrame(()=>contextTrigger.current?.focus({preventScroll:true}));
 }
 useLayoutEffect(()=>{
  if(!contextPanel)return;
  const body=contextTrigger.current?.closest<HTMLElement>("[data-modal-scroll]");
  if(body)body.scrollTop=0;
  if(contextPanel==="outline")document.getElementById("provas-block-outline")?.focus({preventScroll:true});
 },[contextPanel]);
 const [editorEpoch,setEditorEpoch]=useState(0);
 const [headerExpanded,setHeaderExpanded]=useState(true);
 const [step,setStep]=useState<"header"|"questions">("header");
 const defaultYearPending=useRef(false),defaultMatrixPending=useRef(false),resumeDraftPending=useRef(false);
 const [activeBlock,setActiveBlock]=useState(0);
 const [collapsedGroups,setCollapsedGroups]=useState<number[]>([]);
 const [organizing,setOrganizing]=useState(false);
 const [smallScreen,setSmallScreen]=useState(false);
 const singleQuestion=teacherWizard&&(smallScreen||inlineFormula);
 const currentBlock=Math.max(0,Math.min(activeBlock,(form?.conteudo.length??1)-1));
 const currentKind=blockEditorKind(form?.conteudo[currentBlock]?.tipo??"discursiva");
 const numbering=blockNumbering(form?.conteudo??[]);
 const family=questionFamily(form?.conteudo??[],currentBlock);
 const groups=groupSummaries(form?.conteudo??[]);
 const emptyGroups=groups.filter(g=>g.questions===0);
 const groupAt=(index:number)=>groups[(numbering[index]?.group??0)-1];
 const mixed=Boolean(form?.conteudo.some(b=>!isQuestion(b.tipo)||b.tipo==="alinea"));
 const fieldLabel=(index:number)=>{const block=form?.conteudo[index];if(!block)return "Conteúdo";return blockFieldLabel(block.tipo)+" "+(isQuestion(block.tipo)?numbering[index].short.replace(")",""):index+1);};
 useEffect(()=>{
  if(!teacherWizard)return;
  const mq=window.matchMedia("(max-width: 639px)");
  const sync=()=>{setSmallScreen(mq.matches);if(!mq.matches)setContextPanel(null);};
  sync();mq.addEventListener("change",sync);
  return()=>mq.removeEventListener("change",sync);
 },[teacherWizard]);
 const [distribution,setDistribution]=useState(false);
 const [branding,setBranding]=useState<{endpoint:string;logo:string|null;institution:ProvaInstitution|null;singlePage:boolean}|null>(null),[brandingRetry,setBrandingRetry]=useState(0);
 const logo=branding?.endpoint===endpoint?branding.logo:null;
 const institution=branding?.endpoint===endpoint?branding.institution:null;
 const singlePage=branding?.endpoint===endpoint&&branding.singlePage===true;
 const modalOpen=Boolean(form)||Boolean(onDismiss);
 useEffect(()=>{
  if(!modalOpen)return;
  setBranding(null);
  const controller=new AbortController();
  fetch(endpoint+"?branding=1",{cache:"no-store",signal:controller.signal}).then(response).then(b=>{if(!controller.signal.aborted)setBranding({endpoint,logo:safeLogoData(b.logo),institution:safeProvaInstitution(b.institution),singlePage:b.singlePage===true});}).catch(()=>{if(!controller.signal.aborted)setBranding({endpoint,logo:null,institution:null,singlePage:false});});
  return()=>controller.abort();
 },[endpoint,modalOpen,brandingRetry]);
 const [anos,setAnos]=useState<AnoProva[]>([]),[contextos,setContextos]=useState<ContextoProva[]>([]);
 const [anosLoading,setAnosLoading]=useState(false),[contextLoading,setContextLoading]=useState(false);
 const [anosError,setAnosError]=useState(""),[contextError,setContextError]=useState(""),[contextRetry,setContextRetry]=useState(0);
 const selectedYear=form?.ano_letivo_id??"";
 const revActions=revisionActions(permissions,selected,revisao);
 const editing=Boolean(form&&(revActions.canEdit||(permissions?.reviewOnly&&selected?.estado==="em_revisao")||permissions?.author&&(!selected||selected.estado==="rascunho"&&(permissions.admin||selected.autor_id===null||selected.autor_id===permissions.userId)||selected.estado==="em_revisao"&&permissions.admin)));
 useEffect(()=>{
  if(!editing)return;
  const c=new AbortController();setAnosLoading(true);setAnosError("");setAnos([]);
  fetch(endpoint+"?contexto=1",{cache:"no-store",signal:c.signal}).then(response).then(b=>{if(c.signal.aborted)return;const years=b.items as AnoProva[];setAnos(years);if(defaultYearPending.current){defaultYearPending.current=false;const active=years.filter(y=>y.ativo);if(active.length===1){const year=active[0];setForm(p=>p&&!p.ano_letivo_id?{...p,ano_letivo_id:year.id,ano_lectivo:year.label}:p);}}}).catch(e=>{if(!c.signal.aborted)setAnosError(e.message);}).finally(()=>{if(!c.signal.aborted)setAnosLoading(false);});
  return()=>c.abort();
 },[endpoint,editing,contextRetry]);
 useEffect(()=>{
  setContextos([]);setContextError("");setContextLoading(false);
  if(!editing||!selectedYear)return;
  const c=new AbortController();setContextLoading(true);
  fetch(endpoint+"?contexto=1&ano="+encodeURIComponent(selectedYear),{cache:"no-store",signal:c.signal}).then(response).then(b=>{if(c.signal.aborted)return;const options=(b.items as ContextoProva[]).filter(o=>o.ano_letivo_id===selectedYear);setContextos(options);if(defaultMatrixPending.current){defaultMatrixPending.current=false;const unique=new Map(options.map(o=>[o.curso_matriz_id+":"+o.trimestre,o]));if(unique.size===1){const option=unique.values().next().value;if(option)setForm(p=>p&&p.ano_letivo_id===selectedYear&&!p.curso_matriz_id?{...p,curso_matriz_id:option.curso_matriz_id,classe:option.classe,disciplina:option.disciplina,ano_lectivo:option.ano_lectivo,trimestre:option.trimestre}:p);}}}).catch(e=>{if(!c.signal.aborted)setContextError(e.message);}).finally(()=>{if(!c.signal.aborted)setContextLoading(false);});
  return()=>c.abort();
 },[endpoint,editing,selectedYear,contextRetry]);
 const locked=useRef(false),request=useRef<AbortController|null>(null);
 const opener=useRef<HTMLElement|null>(null);
 const richTrigger=useRef<HTMLElement|null>(null);
 const formulaCancel=useRef<(()=>void)|null>(null);
 const rememberOpener=(target:HTMLElement)=>{opener.current=target;};
 function restoreFocus(){const target=opener.current;requestAnimationFrame(()=>{if(target?.isConnected)target.focus();else document.getElementById("provas-heading")?.focus();});}
 function finishRich(){setStartFormula(false);setRichIndex(null);requestAnimationFrame(()=>{const target=richTrigger.current;if(target?.isConnected)target.focus();else document.getElementById("provas-rich-"+(richIndex??0))?.focus();});}
 useEffect(()=>{
  if(tab==="calendario")return;
  const c=new AbortController();setLoading(true);setListError("");
  fetch(endpoint+"?offset="+offset+(requestId?"&requestId="+encodeURIComponent(requestId):"")+(printOnly?"&aprovadas=1":"")+(tab==="historico"?"&estado=arquivada":tab==="provas"&&canHistory?"&ativas=1":"")+(Object.keys(filters).length?"&"+new URLSearchParams(filters).toString():""),{cache:"no-store",signal:c.signal}).then(response).then(b=>{if(!c.signal.aborted){setRows(b.provas);setSchool(b.escola);setPermissions(printOnly?{...b.permissions,author:false,admin:false}:b.permissions);}}).catch(e=>{if(!c.signal.aborted)setListError(e.message);}).finally(()=>{if(!c.signal.aborted)setLoading(false);});
  return()=>c.abort();
 },[endpoint,offset,revision,printOnly,filters,tab,canHistory,requestId]);
 useEffect(()=>()=>request.current?.abort(),[endpoint]);
 function change<K extends keyof ProvaInput>(key:K,value:ProvaInput[K]){resumeDraftPending.current=false;if(key==="conteudo"){setCollapsedGroups([]);setEditorEpoch(n=>n+1);setAnswerOverride(null);setAlternativeEdit(null);setContextPanel(null);}setForm(p=>p?{...p,[key]:value}:p);setDirty(true);setError("");}
 function patch(index:number,part:Partial<Bloco>){setForm(p=>p?{...p,conteudo:p.conteudo.map((b,i)=>{if(i!==index)return b;const next={...b,...part};return next.tipo==="grupo"&&!next.texto.trim()&&!next.rich?{...next,texto:UNTITLED_GROUP}:next;})}:p);setDirty(true);setError("");}
 async function attachFigure(index:number,file:File,position?:number){
  const snapshot=formRef.current,block=snapshot?.conteudo[index];
  if(!snapshot||!block||!editing||locked.current||richIndex!==null||!authoringProfiles[block.tipo].image)return;
  const old=position===undefined?undefined:block.figuras?.[position];
  if(position!==undefined&&!old)return;
  if(position===undefined&&((block.figuras?.length??0)>=FIGURE_MAX_PER_BLOCK||figureCount(snapshot.conteudo)>=FIGURE_MAX_PER_EXAM)){setError("Limite de figuras atingido.");return;}
  locked.current=true;setBusy(true);setFigureBusy({index,position});setError("");
  try{
   const figure=await prepareProvaFigure(file,old?.alt.trim()||"Figura "+(position===undefined?(block.figuras?.length??0)+1:position+1));
   const latest=formRef.current,current=latest?.conteudo[index];
   // Keep intervening editor updates; reject a stale slot rather than writing
   // a figure into a different block or replacing the wrong image.
   if(!latest||!current||current.tipo!==block.tipo||current.figuras!==block.figuras)throw new Error("O conteúdo mudou. Tente novamente.");
   const next=mutateBlockFigure(latest.conteudo,index,position===undefined?{kind:"add",figure}:{kind:"replace",position,figure});
   setForm(p=>p&&p.conteudo===latest.conteudo?{...p,conteudo:next}:p);setDirty(true);
  }catch(e){setError(e instanceof Error?e.message:"Não foi possível preparar a figura.");}
  finally{locked.current=false;setFigureBusy(null);setBusy(false);}
 }
 function removeFigure(index:number,position:number){
  const latest=formRef.current;
  if(!latest||!editing||locked.current||richIndex!==null)return;
  try{const next=mutateBlockFigure(latest.conteudo,index,{kind:"remove",position});setForm(p=>p&&p.conteudo===latest.conteudo?{...p,conteudo:next}:p);setDirty(true);setError("");}
  catch(e){setError(e instanceof Error?e.message:"Não foi possível remover a figura.");}
 }
 function figurePicker(block:Bloco,index:number,position?:number){
  const replacing=position!==undefined;
  const disabled=busy||richIndex!==null||!authoringProfiles[block.tipo].image||(!replacing&&((block.figuras?.length??0)>=FIGURE_MAX_PER_BLOCK||figureCount(form?.conteudo??[])>=FIGURE_MAX_PER_EXAM));
  return <label className={"inline-flex min-h-11 items-center gap-2 rounded-xl px-2 text-xs font-medium text-foreground focus-within:ring-4 focus-within:ring-klasse-gold/20 "+(disabled?"cursor-not-allowed opacity-50":"cursor-pointer hover:bg-muted")}>
   {replacing?<ImageUp className="size-4 text-muted-foreground"/>:<ImagePlus className="size-4 text-muted-foreground"/>}<span>{replacing?"Substituir":"Imagem"}</span>
   <input type="file" accept="image/png,image/jpeg,image/webp" aria-label={replacing?"Substituir figura "+(position+1)+" do bloco "+(index+1):"Inserir imagem na pergunta "+(index+1)} className="sr-only" disabled={disabled} onChange={e=>{const file=e.currentTarget.files?.[0];e.currentTarget.value="";if(file)void attachFigure(index,file,position);}}/>
  </label>;
 }
 function typeControl(block:Bloco,index:number,contextual=false){return <label className={singleQuestion?"grid w-full min-w-0 gap-1 text-sm":"flex w-full min-w-0 items-center gap-2 text-sm sm:w-auto"}><span className="shrink-0 font-medium text-muted-foreground">{contextual?"Alterar tipo":singleQuestion?"Tipo":isQuestion(block.tipo)?"Tipo de pergunta":"Tipo de elemento"}</span><span className="relative block min-w-0"><select id={"provas-block-type-"+index} aria-label={"Tipo do bloco "+(index+1)} className={input+" h-11 appearance-none pr-8 text-foreground"} value={block.tipo} disabled={richIndex!==null} onChange={e=>{if(contextual)closeContext(true);setQuestionType(index,e.target.value as Bloco["tipo"]);}}><optgroup label="Perguntas avaliativas">{questionTypes.map(key=><option key={key} value={key}>{tipos[key]}</option>)}</optgroup><optgroup label="Elementos de estrutura">{structureTypes.map(key=><option key={key} value={key}>{structureLabels[key]}</option>)}</optgroup></select><ChevronDown aria-hidden="true" className="pointer-events-none absolute right-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"/></span></label>;}
 function questionScore(block:Bloco,index:number){return block.cotacao_modo!=="alineas"&&authoringProfiles[block.tipo].score&&(!cotacao.qualitative||block.cotacao_cent!==undefined)?<label className="grid min-w-0 gap-1 text-sm font-medium text-muted-foreground">{singleQuestion?(block.tipo!=="alinea"&&questionFamily(form?.conteudo??[],index)?.children.length?"Cotação própria":"Cotação"):"Cotação (valores)"}<CotacaoInput label={"Cotação da "+numbering[index].label.toLowerCase()} className={input+" h-11 text-foreground font-normal"} value={block.cotacao_cent} disabled={richIndex!==null} onChange={v=>patch(index,{cotacao_cent:v})}/>{block.cotacao_cent!==undefined&&cotacaoMax!==null&&block.cotacao_cent>cotacaoMax&&<span className="text-xs text-destructive">Excede a escala da classe.</span>}</label>:null;}
 function toggleContextualParent(index:number){
  if(!form||busy||locked.current||richIndex!==null||confirm||discard)return;
  const block=form.conteudo[index],f=questionFamily(form.conteudo,index);
  if(!block||!f?.children.length||f.parent!==index||!["discursiva","calculo"].includes(block.tipo))return;
  if(block.cotacao_modo==="alineas"){
   patch(index,{cotacao_modo:undefined,cotacao_cent:undefined});
   return;
  }
  if((block.cotacao_cent!==undefined||block.linhas>0)&&!window.confirm("O enunciado ficará sem cotação e sem espaço de resposta. Distribua a cotação pelas alíneas. Continuar?"))return;
  patch(index,{cotacao_modo:"alineas",cotacao_cent:undefined,linhas:0,resposta_formato:"nenhum"});
 }
 function contextualModeControl(index:number){
  const b=form?.conteudo[index],f=questionFamily(form?.conteudo??[],index);
  if(!b||!f?.children.length||f.parent!==index||!["discursiva","calculo"].includes(b.tipo))return null;
  return <div className="col-span-full group-data-[keyboard-open=true]/modal:hidden"><Button type="button" variant="outline" size="sm" aria-pressed={b.cotacao_modo==="alineas"} className="w-full min-h-11 justify-start whitespace-normal text-left" disabled={busy||richIndex!==null} onClick={()=>toggleContextualParent(index)}>{b.cotacao_modo==="alineas"?"Só as alíneas têm cotação":"Distribuir cotação pelas alíneas"}</Button>{b.cotacao_modo==="alineas"&&<p className="mt-1 text-xs text-muted-foreground">Enunciado de referência · sem cotação própria</p>}</div>;
 }
 function focusBlock(index:number,field:"heading"|"type"|"text"="heading"){
  requestAnimationFrame(()=>{
   const target=document.getElementById(field==="heading"?"provas-block-heading-"+index:field==="type"?"provas-block-type-"+index:"provas-block-"+index);
   if(!target)return;
   if(singleQuestion){const body=target.closest<HTMLElement>("[data-modal-scroll]");if(body)body.scrollTop=0;target.focus({preventScroll:true});}
   else target.focus();
  });
 }
 function navigateBlock(index:number){
  if(!form||richIndex!==null||busy||confirm||discard||index<0||index>=form.conteudo.length)return;
  setAnswerOverride(null);setAlternativeEdit(null);setContextPanel(null);setActiveBlock(index);focusBlock(index);
 }
 function appendBlock(tipo:Bloco["tipo"],withinSection=false){
  if(!form||richIndex!==null||busy||confirm||discard||form.conteudo.length>=80)return;
  const index=withinSection?(tipo==="texto"?supportInsertionIndex(form.conteudo,currentBlock):questionInsertionIndex(form.conteudo,currentBlock)):form.conteudo.length;
  const next=[...form.conteudo];next.splice(index,0,questionTemplate(tipo));
  change("conteudo",next);
  setActiveBlock(index);
  focusBlock(index,singleQuestion?"heading":"text");
 }
 function appendAlinea(index:number){
  if(!form||richIndex!==null||busy||confirm||discard||form.conteudo.length>=80)return;
  const insertion=alineaInsertionIndex(form.conteudo,index);
  if(insertion===null)return;
  const next=[...form.conteudo];next.splice(insertion,0,questionTemplate("alinea"));
  change("conteudo",next);setActiveBlock(insertion);focusBlock(insertion,singleQuestion?"heading":"type");
 }
 function removeBlock(index:number){
  if(!form||richIndex!==null||busy||confirm||discard||form.conteudo.length<=1)return;
  const block=form.conteudo[index];if(!block)return;
  const removeFamily=questionFamily(form.conteudo,index);
  if(block.tipo==="alinea"&&removeFamily?.children.length===1&&form.conteudo[removeFamily.parent].cotacao_modo==="alineas"){setError("Altere a modalidade do enunciado antes de remover a última alínea.");return;}
  if(block.tipo!=="alinea"&&questionFamily(form.conteudo,index)?.children.length){setError("Remova primeiro as alíneas desta pergunta.");return;}
  if((block.texto.trim()||block.alternativas?.some(a=>a.trim())||block.cotacao_cent!==undefined||block.figuras?.length)&&!window.confirm("Remover este bloco da prova?"))return;
  change("conteudo",form.conteudo.filter((_,i)=>i!==index));
  const next=currentBlock>index?currentBlock-1:Math.min(currentBlock,form.conteudo.length-2);
  setActiveBlock(next);
  if(singleQuestion)focusBlock(next);
 }

 function setQuestionType(index:number,tipo:Bloco["tipo"]){
  if(!form||richIndex!==null)return;
  const b=form.conteudo[index];if(!b||b.tipo===tipo)return;
  const editFamily=questionFamily(form.conteudo,index);
  if(b.cotacao_modo==="alineas"&&!["discursiva","calculo"].includes(tipo)){setError("Altere primeiro a modalidade do enunciado.");return;}
  if(b.tipo==="alinea"&&editFamily?.children.length===1&&form.conteudo[editFamily.parent].cotacao_modo==="alineas"){setError("Altere a modalidade do enunciado antes de converter a última alínea.");return;}
  if(b.tipo!=="alinea"&&questionFamily(form.conteudo,index)?.children.length&&(!isQuestion(tipo)||tipo==="alinea")){setError("Remova primeiro as alíneas para alterar este tipo.");return;}
  if(tipo==="alinea"&&alineaParentIndex(form.conteudo,index)===null){setError("Adicione a alínea a partir de uma pergunta principal.");return;}
  if(b.tipo==="alinea"&&tipo!=="alinea"&&(isQuestion(tipo)||tipo==="grupo")&&questionFamily(form.conteudo,index)?.children.some(i=>i>index)){setError("A alteração separaria as alíneas seguintes da pergunta principal.");return;}
  if(!isQuestion(b.tipo)&&tipo!=="alinea"&&(tipo==="grupo"||isQuestion(tipo))&&form.conteudo.slice(index+1).find(v=>v.tipo!=="texto")?.tipo==="alinea"){setError("A alteração separaria as alíneas da pergunta principal.");return;}
  if((b.alternativas?.some(a=>a.trim())&&tipo!=="escolha"||b.cotacao_cent!==undefined&&!isQuestion(tipo)||b.figuras?.length&&tipo==="grupo")&&!window.confirm("Alterar o tipo remove dados incompatíveis. Continuar?"))return;
  const next:Bloco={...questionTemplate(tipo),texto:tipo==="grupo"&&!b.texto.trim()?UNTITLED_GROUP:b.tipo==="grupo"&&b.texto===UNTITLED_GROUP?"":b.texto,...(b.rich?{rich:b.rich}:{}),...(b.figuras&&tipo!=="grupo"?{figuras:b.figuras}:{}),...(isQuestion(tipo)&&b.cotacao_cent!==undefined?{cotacao_cent:b.cotacao_cent}:{}),...(isQuestion(tipo)&&isQuestion(b.tipo)&&b.resposta_formato!==undefined?{resposta_formato:b.resposta_formato,linhas:b.linhas}:{}),...(b.cotacao_modo==="alineas"?{cotacao_modo:"alineas" as const,linhas:0,resposta_formato:"nenhum" as const}:{})};
  change("conteudo",form.conteudo.map((item,i)=>i===index?next:item));
  if(singleQuestion&&blockEditorKind(b.tipo)!==blockEditorKind(tipo))focusBlock(index);
 }
 function reorder(from:number,to:number){
  if(!form||richIndex!==null||busy||confirm||discard||!Number.isInteger(from)||!Number.isInteger(to)||from===to||from<0||to<0||from>=form.conteudo.length||to>=form.conteudo.length)return;
  if(moveChangesAlineaParent(form.conteudo,from,to)){setError("Mantenha as alíneas junto da pergunta principal.");return;}
  const blocks=[...form.conteudo],active=blocks[currentBlock];
  const [moved]=blocks.splice(from,1);
  blocks.splice(to,0,moved);
  change("conteudo",blocks);
  setActiveBlock(Math.max(0,blocks.indexOf(active)));
 }
 function showOrder(){
  if(!form||richIndex!==null||busy||confirm||discard)return;
  closeContext();setPreview(false);setOrganizing(true);setStep("questions");
 }
 function backToQuestions(){
  setOrganizing(false);setStep("questions");
  if(singleQuestion)focusBlock(currentBlock);
 }
 function close(force=false){if(locked.current)return;if((dirty||richIndex!==null)&&!force){setDiscard(true);return;}defaultYearPending.current=false;defaultMatrixPending.current=false;resumeDraftPending.current=false;setUncertainCreate(false);composing.current=false;setAnswerOverride(null);setAlternativeEdit(null);setContextPanel(null);setInlineFormula(false);setRichIndex(null);setOrganizing(false);setDistribution(false);setForm(null);setSelected(null);setRevisao(null);setDirty(false);setDiscard(false);setConfirm(null);setError("");if(onDismiss)restoreFocus();}
 function create(){if(printOnly||locked.current)return;setRevisao(null);setSelected(null);setUncertainCreate(false);composing.current=false;const contextual=teacherWizard&&window.matchMedia("(max-width: 639px)").matches;defaultYearPending.current=contextual;defaultMatrixPending.current=contextual;resumeDraftPending.current=false;setAnos([]);setContextos([]);setAnswerOverride(null);setAlternativeEdit(null);setContextPanel(null);setCollapsedGroups([]);setRichIndex(null);setSelected(null);setDistribution(false);setForm(fresh());setHeaderExpanded(true);setStep("header");setOrganizing(false);setActiveBlock(0);setDirty(false);setPreview(false);setError("");setNotice("");}
 async function open(id:string,print=false){
  if(locked.current)return;locked.current=true;setBusy(true);setListError("");setNotice("");
  const c=new AbortController();request.current=c;
  try{const b=await response(await fetch(endpoint+"?prova="+encodeURIComponent(id)+(printOnly?"&aprovadas=1":""),{cache:"no-store",signal:c.signal}));if(c.signal.aborted)return;defaultYearPending.current=false;defaultMatrixPending.current=false;resumeDraftPending.current=teacherWizard&&window.matchMedia("(max-width: 639px)").matches&&b.prova.estado==="rascunho"&&Boolean(permissions?.author&&(permissions.admin||b.prova.autor_id===null||b.prova.autor_id===permissions.userId));setContextos([]);setAnswerOverride(null);setAlternativeEdit(null);setContextPanel(null);setCollapsedGroups([]);setRichIndex(null);setSelected(b.prova);setRevisao(b.prova.revisao??null);setDistribution(print&&b.prova.estado==="aprovada"&&Boolean(permissions?.distribute));setForm(b.prova.revisao?editableRevision(b.prova,b.prova.revisao):editable(b.prova));setHeaderExpanded(true);setStep("header");setOrganizing(false);setActiveBlock(0);setDirty(false);setPreview(b.prova.revisao?b.prova.revisao.estado!=="revisao_rascunho":b.prova.estado!=="rascunho"||!permissions?.author);setError("");}
  catch(e){if(!c.signal.aborted)setListError(e instanceof Error?e.message:"Erro ao abrir a prova.");}
  finally{if(request.current===c){request.current=null;locked.current=false;setBusy(false);}}
 }
 async function mutateRowStatus(prova:ProvaResumo,action:EstadoAction){
  if(printOnly||!permissions?.admin||locked.current||loading||form||(permissions.reviewOnly&&(prova.estado!=="em_revisao"||!["aprovar","devolver"].includes(action))))throw new Error("Aguarde ou reabra a listagem.");
  locked.current=true;setBusy(true);setNotice("");
  const c=new AbortController();request.current=c;
  try{
   const b=await response(await fetch(endpoint,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({acao:action,id:prova.id,versao:prova.versao}),cache:"no-store",signal:c.signal}));
   if(c.signal.aborted)return;
   const saved=b.prova as Prova;
   setNotice("Estado atualizado: "+estados[saved.estado]+".");
   window.dispatchEvent(new Event("klasse:portal-decision-updated"));
   setOffset(0);setRevision(v=>v+1);
  }finally{if(request.current===c){request.current=null;locked.current=false;setBusy(false);}}
 }
 async function mutate(action:"criar"|"guardar"|ConfirmAction){
  closeContext();
  if(printOnly||locked.current||!form||richIndex!==null||(permissions?.reviewOnly&&(!selected||![ "aprovar","devolver","publicar_revisao","devolver_revisao"].includes(action)||(action==="aprovar"||action==="devolver")&&selected.estado!=="em_revisao")))return;
  const finalizing=action==="finalizar";
  const write=finalizing?(selected?"guardar":"criar"):action;
  if(write==="criar"&&uncertainCreate)return;
  if(finalizing&&(!teacherWizard||!singleQuestion||!preview||!canEdit||permissions?.admin||!contextReady||contextLoading||!cotacao.ready||emptyGroups.length)){setConfirm(null);setError("Verifique o contexto, as perguntas e a cotação antes de enviar.");return;}
  let dados:ProvaInput|undefined;
  if(write==="criar"||write==="guardar"||write==="guardar_revisao"){
   const validated=provaWriteSchema.safeParse(form);
   if(!validated.success){
    setConfirm(null);setOrganizing(false);
    const issues=validated.error.issues;
    const invalid=issues.find(i=>i.path[0]==="conteudo"&&typeof i.path[1]==="number");
    if(teacherWizard){
     setPreview(false);
     if(issues.some(i=>i.path[0]!=="conteudo")){setStep("header");setHeaderExpanded(true);}
     else{setStep("questions");if(invalid){const index=Number(invalid.path[1]);setActiveBlock(index);focusBlock(index);}}
    }
    setError(issues.map(i=>i.path[0]==="conteudo"?(typeof i.path[1]==="number"?"Verifique o bloco "+(i.path[1]+1)+": enunciado, alternativas, cotação e formatação.":"Verifique o conteúdo da prova."):"Verifique "+String(i.path[0]).replace("_"," ")+".").filter((v,i,a)=>a.indexOf(v)===i).join(" "));return;
   }dados=validated.data;
  }else if(!selected||(dirty&&action!=="iniciar_revisao"))return;
  if((action==="submeter"||action==="aprovar"||finalizing)&&singlePage&&singlePageEstimatedPages(form.conteudo,form.tipo_prova==="trimestral")>1){setError(SINGLE_PAGE_MESSAGE);setConfirm(null);return;}
  if((action==="submeter"||action==="aprovar")&&emptyGroups.length){setError("Adicione perguntas a "+emptyGroups.map(g=>g.label).join(", ")+" antes de continuar.");setConfirm(null);return;}
  if((action==="submeter"||action==="aprovar")&&(!cotacao.ready||contextLoading)){setError(cotacao.message);setConfirm(null);return;}
  const payload=write==="guardar_revisao"&&dados&&revisao?{acao:write,id:selected?.id,versao:selected?.versao,dados:{...dados,revisao_id:revisao.id,revisao_versao:revisao.revisao_versao}}:["submeter_revisao","devolver_revisao","publicar_revisao","descartar_revisao"].includes(write)&&revisao?{acao:write,id:selected?.id,versao:selected?.versao,dados:{revisao_id:revisao.id,revisao_versao:revisao.revisao_versao}}:{acao:write,...(write==="criar"?{}:{id:selected?.id,versao:selected?.versao}),...(dados?{dados}:{})};
  locked.current=true;setBusy(true);setError("");setConfirm(null);
  const c=new AbortController();request.current=c;
  let createUnconfirmed=write==="criar",draftSaved=false;
  const post=async(data:unknown)=>response(await fetch(endpoint,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(data),cache:"no-store",signal:c.signal}));
  function adopt(saved:Prova,noticeText:string,keepPreview:boolean){
   if(finalizing || ["submeter","aprovar","devolver","arquivar"].includes(action)) window.dispatchEvent(new Event("klasse:portal-decision-updated"));
   setOrganizing(false);if(action==="duplicar")setActiveBlock(0);setDistribution(false);setSelected(saved);setRevisao(saved.revisao??null);setEditorEpoch(n=>n+1);setForm(saved.revisao?editableRevision(saved,saved.revisao):editable(saved));setDirty(false);setPreview(saved.revisao?saved.revisao.estado!=="revisao_rascunho":saved.estado!=="rascunho"||keepPreview);setNotice(noticeText);setOffset(0);setRevision(v=>v+1);
  }
  try{
   const b=await post(payload);
   if(c.signal.aborted)return;
   const saved=b.prova as Prova;
   if(!saved?.id||!Number.isInteger(saved.versao))throw new Error("Resposta de gravação incompleta.");
   createUnconfirmed=false;
   if(finalizing){
    // Preserve the confirmed draft before submitting its exact server version.
    adopt(saved,"Prova guardada.",true);draftSaved=true;
    const submitted=await post({acao:"submeter",id:saved.id,versao:saved.versao});
    if(c.signal.aborted)return;
    if(!submitted.prova?.id||!Number.isInteger(submitted.prova.versao))throw new Error("Resposta de envio incompleta.");
    adopt(submitted.prova as Prova,"Estado atualizado.",true);
   }else adopt(saved,write==="criar"||write==="guardar"?"Prova guardada.":action==="iniciar_revisao"?"Revisão iniciada. A prova publicada continua válida.":action==="guardar_revisao"?"Revisão guardada. A prova publicada continua válida.":action==="submeter_revisao"?"Revisão submetida para aprovação.":action==="publicar_revisao"?"Revisão publicada.":action==="devolver_revisao"?"Revisão devolvida para edição.":action==="descartar_revisao"?"Revisão descartada. A prova publicada mantém-se.":action==="duplicar"?"Cópia criada como rascunho.":"Estado atualizado.",(write==="criar"||write==="guardar")&&preview);
  }catch(e){
   if(!c.signal.aborted){
    const message=e instanceof Error?e.message:"Erro ao guardar.";
    if(createUnconfirmed&&!(e instanceof ProvaResponseError&&e.status>=400&&e.status<500)){
     setUncertainCreate(true);setError("Não foi possível confirmar a criação. Verifique a lista de provas antes de criar novamente.");
    }else setError(draftSaved?"Rascunho guardado. "+message:message);
   }
  }
  finally{if(request.current===c){request.current=null;locked.current=false;setBusy(false);}}
 }
 const canEdit=Boolean(revActions.canEdit||permissions?.author&&(!selected||selected.estado==="rascunho"&&(permissions.admin||selected.autor_id===null||selected.autor_id===permissions.userId)));
 const canManage=Boolean(selected&&permissions?.author&&(permissions.admin||selected.autor_id===null||selected.autor_id===permissions.userId));
 const sharedSystem=Boolean(selected&&selected.autor_id===null&&!permissions?.admin);
 const canOwn=canManage&&!sharedSystem;
 const printHref=!permissions?.reviewOnly&&selected?.estado==="aprovada"?endpoint+"/print?prova="+encodeURIComponent(selected.id):null;
 const yearOptions=contextos.filter(o=>o.ano_letivo_id===selectedYear);
 const matrixOptions=Array.from(new Map(yearOptions.map(o=>[o.curso_matriz_id,o])).values());
 const periodOptions=yearOptions.filter(o=>o.curso_matriz_id===form?.curso_matriz_id).map(o=>o.trimestre);
 const selectedContext=yearOptions.find(o=>o.curso_matriz_id===form?.curso_matriz_id&&o.trimestre===form?.trimestre);
 const contextReady=Boolean(form&&selectedContext);
 const cotacaoMax=selectedContext?.cotacao_max_cent??null;
 const cotacao=cotacaoStatus(form?.conteudo??[],cotacaoMax);
 function selectType(tipo:TipoProva){
  resumeDraftPending.current=false;
  setForm(p=>p?{...p,tipo_prova:tipo,titulo:tituloAoMudarTipo(p,tipo)}:p);setDirty(true);setError("");
 }
 function selectYear(id:string){
  if(revisao)return;
  defaultYearPending.current=false;resumeDraftPending.current=false;
  if(id===selectedYear)return;
  defaultMatrixPending.current=teacherWizard&&smallScreen&&!selected;
  const year=anos.find(a=>a.id===id);setContextos([]);
  setForm(p=>p?{...p,ano_letivo_id:id,ano_lectivo:year?.label??"",curso_matriz_id:"",classe:"",disciplina:"",trimestre:1}:p);setDirty(true);setError("");
 }
 function selectMatrix(id:string){
  if(revisao)return;
  defaultMatrixPending.current=false;resumeDraftPending.current=false;
  if(id===form?.curso_matriz_id)return;
  const option=matrixOptions.find(o=>o.curso_matriz_id===id);
  setForm(p=>p?{...p,curso_matriz_id:id,classe:option?.classe??"",disciplina:option?.disciplina??"",ano_lectivo:option?.ano_lectivo??p.ano_lectivo,trimestre:option?.trimestre??1}:p);setDirty(true);setError("");
 }
 const headerReady=Boolean(form&&contextReady&&!contextLoading&&form.titulo.trim()&&form.serie.trim()&&Number.isInteger(form.duracao)&&form.duracao>=1&&form.duracao<=480);
 useEffect(()=>{
  if(!resumeDraftPending.current||!selected||!headerReady||!teacherWizard||!smallScreen||preview||step!=="header"||busy||discard||confirm)return;
  resumeDraftPending.current=false;
  setStep("questions");
  requestAnimationFrame(()=>{const heading=document.getElementById("provas-block-heading-0");const body=heading?.closest<HTMLElement>("[data-modal-scroll]");if(body)body.scrollTop=0;heading?.focus({preventScroll:true});});
 },[selected,headerReady,teacherWizard,smallScreen,preview,step,busy,discard,confirm]);
 function goStep(next:"header"|"questions"){
  if(richIndex!==null||busy||confirm||discard||next==="questions"&&!headerReady)return;
  resumeDraftPending.current=false;
  closeContext();setOrganizing(false);setStep(next);setHeaderExpanded(true);setError("");
  if(next==="questions"&&singleQuestion)focusBlock(currentBlock);
  else requestAnimationFrame(()=>document.getElementById("provas-step-"+next)?.focus());
 }
 function togglePreview(){
  if(locked.current||busy||richIndex!==null||discard||confirm)return;
  const next=!preview;
  closeContext();setOrganizing(false);setPreview(next);
  if(singleQuestion){
   if(!next&&step==="questions")focusBlock(currentBlock);
   else requestAnimationFrame(()=>{
    const target=document.getElementById(next?"provas-review-heading":"provas-step-header");
    const body=target?.closest<HTMLElement>("[data-modal-scroll]");
    if(body)body.scrollTop=0;
    target?.focus({preventScroll:true});
   });
  }
 }
 const mobileBlockNavigation=Boolean(form&&canEdit&&singleQuestion&&!preview&&!organizing&&step==="questions"&&richIndex===null);
 const coordinatedReview=Boolean(singleQuestion&&teacherWizard&&preview&&canEdit&&!permissions?.admin&&!organizing&&(!selected||dirty));
 const canFinish=contextReady&&!contextLoading&&cotacao.ready&&emptyGroups.length===0&&!uncertainCreate;
 const lastBlock=Boolean(form&&currentBlock===form.conteudo.length-1);
 function keyboardNavigate(direction:-1|1){
  if(composing.current||locked.current||busy||confirm||discard||contextPanel||!form)return;
  if(direction===-1&&currentBlock===0||direction===1&&lastBlock&&!canFinish&&form.conteudo.length>=80)return;
  if(document.activeElement instanceof HTMLElement)document.activeElement.blur();
  if(direction===-1||!lastBlock)navigateBlock(currentBlock+direction);else if(canFinish)togglePreview();else appendBlock("discursiva",true);
 }
 const actionLabels:Record<ConfirmAction,string>={finalizar:"Guardar e enviar para revisão",submeter:"Enviar para revisão",aprovar:"Publicar prova",devolver:"Devolver para edição",arquivar:"Arquivar",duplicar:"Duplicar",iniciar_revisao:"Editar prova publicada",guardar_revisao:"Guardar revisão",submeter_revisao:"Submeter revisão para aprovação",devolver_revisao:"Devolver revisão para edição",publicar_revisao:"Publicar revisão",descartar_revisao:"Descartar revisão"};
 const listBody=(header?: (column:ProvasColumn,compact?:boolean)=>ReactNode)=>(  <div className="overflow-hidden rounded-xl border border-border bg-card">
   <div>{header&&<div className="grid grid-cols-[minmax(0,1fr)_minmax(0,0.8fr)_minmax(0,0.8fr)] gap-2 border-b border-border bg-muted/40 px-3 py-1 md:hidden">{(["Prova","Classe","Estado"] as const).map(h=><div key={h}>{header(h,true)}</div>)}</div>}<ul aria-label="Provas" className="divide-y divide-border md:hidden">{(loading?[]:rows).map(p=><li key={p.id} className="min-w-0 space-y-2 p-3"><div className={header?"grid grid-cols-[minmax(0,1fr)_minmax(0,0.8fr)_minmax(0,0.8fr)] items-start gap-2":"flex flex-wrap items-start justify-between gap-2"}><div className="min-w-0 flex-1"><p className="break-words font-medium">{p.tipo_prova==="outro"?p.titulo:tiposProva[p.tipo_prova]??p.titulo}</p><p className="break-words text-sm text-muted-foreground">{p.disciplina}{!header&&" · "+formatClasseProva(p.classe)}</p></div>{header&&<p className="min-w-0 break-words text-sm">{formatClasseProva(p.classe)}</p>}<ProvaEstadoBadge key={p.id+":"+p.versao} prova={p} admin={Boolean(permissions?.admin&&!printOnly&&(!permissions.reviewOnly||p.estado==="em_revisao"))} busy={busy||loading} onChange={mutateRowStatus}/>{revisionStateLabel(p.revisao_estado)&&<span className="text-xs font-medium text-foreground">{revisionStateLabel(p.revisao_estado)}</span>}</div><p className="text-xs text-muted-foreground">{p.ano_lectivo} · {p.trimestre}.º trimestre · Série {p.serie}{p.autor_id===null?" · Sistema KLASSE":""}{p.data_realizacao?" · "+p.data_realizacao.split("-").reverse().join("/")+(p.hora_inicio?" "+p.hora_inicio.slice(0,5):""):" · Por agendar"}</p><div className="flex flex-wrap gap-2"><Button variant="outline" className="flex-1" disabled={busy} onClick={e=>{rememberOpener(e.currentTarget);open(p.id);}}>{p.estado==="rascunho"&&permissions?.author?<Pencil/>:<Eye/>}{p.estado==="rascunho"&&permissions?.author?"Editar":p.estado==="aprovada"&&permissions?.revisionAvailable&&(permissions.author||permissions.admin)?"Editar prova":"Consultar"}</Button>{p.estado==="aprovada"&&!permissions?.reviewOnly&&(permissions?.distribute?<Button tone="gold" className="flex-1" disabled={busy} onClick={e=>{rememberOpener(e.currentTarget);open(p.id,true);}}><Printer/> Imprimir</Button>:<Button asChild tone="gold" className="flex-1"><a href={endpoint+"/print?prova="+encodeURIComponent(p.id)} target="_blank" rel="noopener noreferrer"><Printer/> Imprimir</a></Button>)}</div></li>)}</ul><div className="hidden overflow-x-auto md:block"><table className="w-full text-left text-sm"><thead className="border-b border-border bg-muted/40 text-xs text-muted-foreground"><tr>{(["Prova","Classe","Período","Estado","Ações"] as const).map(h=><th key={h} scope="col" className="px-4 py-1 font-medium">{header&&h!=="Ações"?header(h):h}</th>)}</tr></thead><tbody className="divide-y divide-border">{(loading?[]:rows).map(p=><tr key={p.id}><td className="px-4 py-3"><p className="font-medium">{p.tipo_prova==="outro"?p.titulo:tiposProva[p.tipo_prova]??p.titulo} · {p.disciplina}</p><p className="text-xs text-muted-foreground">Série {p.serie}{p.autor_id===null?" · Sistema KLASSE":""}{p.data_realizacao?" · "+p.data_realizacao.split("-").reverse().join("/")+(p.hora_inicio?" "+p.hora_inicio.slice(0,5):""):" · Por agendar"}</p></td><td className="px-4 py-3">{formatClasseProva(p.classe)}</td><td className="px-4 py-3 whitespace-nowrap">{p.ano_lectivo} · {p.trimestre}.º trim.</td><td className="px-4 py-3"><ProvaEstadoBadge key={p.id+":"+p.versao} prova={p} admin={Boolean(permissions?.admin&&!printOnly&&(!permissions.reviewOnly||p.estado==="em_revisao"))} busy={busy||loading} onChange={mutateRowStatus}/>{revisionStateLabel(p.revisao_estado)&&<span className="ml-2 text-xs font-medium text-foreground">{revisionStateLabel(p.revisao_estado)}</span>}</td><td className="px-4 py-3"><div className="flex flex-wrap gap-1"><Button size="sm" variant="ghost" disabled={busy} onClick={e=>{rememberOpener(e.currentTarget);open(p.id);}}>{p.estado==="rascunho"&&permissions?.author?<Pencil/>:<Eye/>}{p.estado==="rascunho"&&permissions?.author?"Editar":p.estado==="aprovada"&&permissions?.revisionAvailable&&(permissions.author||permissions.admin)?"Editar prova":"Consultar"}</Button>{p.estado==="aprovada"&&!permissions?.reviewOnly&&(permissions?.distribute?<Button size="sm" variant="ghost" disabled={busy} onClick={e=>{rememberOpener(e.currentTarget);open(p.id,true);}}><Printer/> Imprimir</Button>:<a href={endpoint+"/print?prova="+encodeURIComponent(p.id)} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-2 rounded-xl px-3 py-2 text-xs font-medium hover:bg-muted"><Printer className="h-4 w-4"/> Imprimir</a>)}</div></td></tr>)}</tbody></table></div>{loading&&<p role="status" className="p-5 text-sm text-muted-foreground">A carregar provas...</p>}{!loading&&!rows.length&&!listError&&<div className="p-8 text-center"><ClipboardList className="mx-auto mb-3 h-7 w-7 text-muted-foreground"/><p className="font-medium">{Object.keys(filters).length?"Nenhuma prova corresponde aos filtros.":tab==="historico"?"Nenhuma prova arquivada.":permissions?.author?"Ainda não existem provas.":"Nenhuma prova aprovada."}</p></div>}</div>
   {(offset>0||rows.length===30)&&<div className="flex justify-end gap-2 border-t border-border p-3"><Button variant="outline" disabled={loading||busy||offset===0} onClick={()=>setOffset(o=>Math.max(0,o-30))}>Anterior</Button><Button variant="outline" disabled={loading||busy||rows.length<30||offset>=9990} onClick={()=>setOffset(o=>o+30)}>Seguinte</Button></div>}
  </div>);
 const listing=<div className="min-w-0 space-y-4">
  <div className="flex flex-wrap items-center justify-between gap-3"><div><h2 id="provas-heading" tabIndex={-1} className="break-words text-lg font-semibold text-klasse-green dark:text-foreground">{tab==="historico"?"Histórico":canCalendar?"Provas":permissions?.reviewOnly?"Revisão de provas":printOnly||permissions&&!permissions.author?"Provas para impressão":"Provas"}</h2></div><div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">{tab==="provas"&&(permissions?.author||permissions?.distribute)&&<Button asChild variant="outline" className="w-full sm:w-auto"><a href={endpoint+"/print?modo=folha_generica"} target="_blank" rel="noopener noreferrer"><Printer/> Imprimir folha genérica</a></Button>}{permissions?.author&&tab!=="historico"&&<Button tone="gold" className="w-full sm:w-auto" disabled={busy||loading} onClick={e=>{rememberOpener(e.currentTarget);create();}}><Plus/> Nova prova</Button>}</div></div>

 {notice&&!form&&<p role="status" className="text-sm text-foreground">{notice}</p>}
  {listError&&<div role="alert" className="flex flex-wrap items-center gap-2 text-sm text-destructive">{listError}<Button variant="outline" onClick={()=>setRevision(v=>v+1)}>Tentar novamente</Button></div>}
  {permissions?.admin?<ProvasFilters key={tab} endpoint={endpoint} historical={tab==="historico"} filters={filters} onChange={setFilters}>{listBody}</ProvasFilters>:listBody()}

 </div>;
 const tabs=canCalendar?<PortalTabs<"provas"|"calendario"|"historico"> items={[{id:"provas",label:"Provas"},{id:"calendario",label:"Calendário de Avaliações"},...(canHistory?[{id:"historico" as const,label:"Histórico"}]:[])]} value={tab} onChange={selectTab} label="Central de Provas" idPrefix="central-provas" />:null;
 const workspace=<div className="min-w-0 space-y-4">
  {canCalendar&&!onDismiss&&<h1 className="text-xl font-semibold text-klasse-green dark:text-foreground">Central de Provas</h1>}
  {tabs}
  <div id="central-provas-panel-provas" role={canCalendar?"tabpanel":undefined} aria-labelledby={canCalendar?"central-provas-tab-provas":undefined} hidden={tab!=="provas"}>{tab==="provas"&&listing}</div>
  {canHistory&&<div id="central-provas-panel-historico" role="tabpanel" aria-labelledby="central-provas-tab-historico" hidden={tab!=="historico"}>{tab==="historico"&&listing}</div>}
  {canCalendar&&<div id="central-provas-panel-calendario" role="tabpanel" aria-labelledby="central-provas-tab-calendario" hidden={tab!=="calendario"}>{calendarVisited&&<CalendarioAvaliacoesClient escolaId={escolaId} embedded active={tab==="calendario"}/>}</div>}
 </div>;
 return <section onCompositionStartCapture={()=>{composing.current=true;}} onCompositionEndCapture={()=>{composing.current=false;}} className="min-w-0 space-y-4 [&_button]:max-sm:min-h-11 [&_button]:max-sm:whitespace-normal">
  {!onDismiss&&workspace}
  <ModalShell surfaceClassName="prova-authoring-surface" open={Boolean(form)||Boolean(onDismiss)} title={inlineFormula?(family&&family.children.length?numbering[family.parent].label+(currentBlock!==family.parent?" · "+numbering[currentBlock].short:""):numbering[currentBlock]?.label??"Expressão matemática"):richIndex!==null?"Editar "+(numbering[richIndex]?.label.toLocaleLowerCase("pt")??"conteúdo"):form?(selected?provaDisplayTitle(form):"Nova prova"):"Central de provas"} description={inlineFormula?"Expressão matemática":richIndex!==null?(form?.conteudo[richIndex]?.tipo==="texto"?"Conteúdo de referência":form?.conteudo[richIndex]?.tipo==="grupo"?"Título da secção":"Enunciado e expressões matemáticas"):form?selected?estados[selected.estado]:undefined:undefined} size="wide" mobileFullscreen keyboardAware keyboardActions={mobileBlockNavigation&&!contextPanel&&!confirm&&!discard?<>
      <Button type="button" variant="outline" size="sm" className="min-h-11 px-2 text-xs" disabled={busy||currentBlock===0} onPointerDown={e=>e.preventDefault()} onClick={()=>keyboardNavigate(-1)}>Anterior</Button>
      <Button type="button" tone="gold" size="sm" className="min-h-11 px-2 text-xs" disabled={busy||lastBlock&&!canFinish&&form!.conteudo.length>=80} onPointerDown={e=>e.preventDefault()} onClick={()=>keyboardNavigate(1)}>{lastBlock?(canFinish?"Rever":"Nova pergunta"):"Seguinte"}</Button>
     </>:undefined} onRestoreFocus={onDismiss?undefined:restoreFocus} closeLabel={inlineFormula?"Voltar à pergunta":contextPanel?"Voltar à edição":undefined} onClose={()=>{if(contextPanel){closeContext(true);return;}if(inlineFormula){if(window.confirm("Sair da expressão sem aplicar as alterações?"))formulaCancel.current?.();return;}if(form)close();else onDismiss?.();}}
    footer={distribution||richIndex!==null&&!discard&&!confirm?undefined:form?<div className="min-w-0 space-y-1 text-foreground [&_button]:max-sm:min-h-11 [&_button]:max-sm:whitespace-normal">
     {uncertainCreate&&<p role="alert" className="text-sm text-destructive">Criação por confirmar. Confira a lista de provas antes de tentar novamente. As alterações continuam neste ecrã.</p>}{error&&<p role="alert" className="text-sm text-destructive">{error}</p>}{notice&&<p role="status" className="text-sm text-foreground">{notice}</p>}
     {discard?<div className="flex flex-wrap items-center gap-2"><p className="mr-auto text-sm">Descartar as alterações não guardadas?</p><Button variant="outline" onClick={()=>setDiscard(false)}>Continuar edição</Button><Button variant="destructive" onClick={()=>close(true)}>Descartar</Button></div>:confirm?<div className="flex flex-wrap items-center gap-2"><p className="mr-auto text-sm">Confirmar: {actionLabels[confirm]}?{confirm==="publicar_revisao"&&" A revisão passa a ser a prova publicada para impressão e distribuição; os agendamentos das turmas mantêm-se."}{confirm==="descartar_revisao"&&" A revisão é descartada e a prova publicada mantém-se como está."}</p><Button variant="outline" onClick={()=>setConfirm(null)}>Cancelar</Button><Button tone="gold" disabled={busy} onClick={()=>mutate(confirm)}>Confirmar</Button></div>:<div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-center sm:justify-end">
       {mobileBlockNavigation&&<div role="group" aria-label="Avançar na elaboração" className="col-span-2 grid grid-cols-2 gap-2 sm:hidden [&_button]:shadow-none">
      <Button type="button" variant="outline" disabled={busy||richIndex!==null||currentBlock===0} onClick={()=>navigateBlock(currentBlock-1)}><ArrowLeft/> Anterior</Button>
      {currentBlock<form.conteudo.length-1?<Button type="button" tone="gold" disabled={busy||richIndex!==null} onClick={()=>navigateBlock(currentBlock+1)}>{currentKind==="question"?(mixed?"Seguinte":"Próxima"):"Continuar"} <ArrowRight/></Button>:<Button type="button" tone="gold" disabled={busy||richIndex!==null||form.conteudo.length>=80} onClick={()=>appendBlock("discursiva",true)}><Plus/><span aria-hidden="true">Pergunta</span><span className="sr-only">Adicionar pergunta</span></Button>}
     </div>}
       {canEdit&&teacherWizard&&!preview&&!organizing&&step==="header"&&<Button type="button" tone="gold" className="sm:hidden" disabled={!headerReady||busy||richIndex!==null} onClick={()=>goStep("questions")}>Perguntas <ArrowRight/></Button>}
       {canEdit&&organizing&&<Button variant="outline" disabled={busy} onClick={backToQuestions}><ArrowLeft/> Voltar às perguntas</Button>}
       {canEdit&&!organizing&&form.conteudo.length>1&&(!singleQuestion||preview)&&<Button type="button" variant="outline" className={teacherWizard&&!preview&&step==="header"?"hidden sm:inline-flex":undefined} disabled={busy||richIndex!==null} onClick={showOrder}><ListOrdered/> Organizar perguntas</Button>}
       {canEdit&&<Button variant={organizing?"default":mobileBlockNavigation?"ghost":"outline"} tone={organizing?"gold":undefined} className={mobileBlockNavigation?"text-foreground px-1 text-xs":undefined} disabled={busy||richIndex!==null} onClick={togglePreview}>{preview?<Pencil/>:<Eye/>}{preview?"Editar":"Pré-visualizar"}</Button>}
       {canEdit&&!organizing&&(!selected||dirty)&&<Button tone={singleQuestion&&(!preview||coordinatedReview)?undefined:"gold"} variant={singleQuestion&&(!preview||coordinatedReview)?"ghost":"default"} className={teacherWizard&&step==="header"&&!preview?"hidden sm:inline-flex":mobileBlockNavigation?"text-foreground px-1 text-xs":undefined} disabled={busy||richIndex!==null||!contextReady||contextLoading||(!selected&&uncertainCreate)} onClick={()=>mutate(revisao?"guardar_revisao":selected?"guardar":"criar")}>{revisao?"Guardar revisão":"Guardar rascunho"}</Button>}
        {coordinatedReview&&<Button tone="gold" disabled={busy||!canFinish} onClick={()=>setConfirm("finalizar")}>Enviar para revisão</Button>}
       {canManage&&!organizing&&selected&&!dirty&&selected.estado==="rascunho"&&(!singleQuestion||preview)&&<Button tone="gold" disabled={busy||richIndex!==null||!contextReady||contextLoading||!cotacao.ready||emptyGroups.length>0} onClick={()=>setConfirm(permissions?.admin?"aprovar":"submeter")}>{permissions?.admin?"Publicar prova":"Enviar para revisão"}</Button>}
       {permissions?.admin&&selected?.estado==="em_revisao"&&<><Button variant="outline" disabled={busy} onClick={()=>setConfirm("devolver")}>Devolver</Button><Button tone="gold" disabled={busy||contextLoading||!cotacao.ready||emptyGroups.length>0} onClick={()=>setConfirm("aprovar")}>Publicar prova</Button></>}
       {selected?.estado==="aprovada"&&!revisao&&revActions.canStart&&!organizing&&<Button tone="gold" disabled={busy||richIndex!==null} onClick={()=>mutate("iniciar_revisao")}><Pencil/> Editar prova</Button>}
       {revisao&&!dirty&&revActions.canSubmit&&<Button tone="gold" disabled={busy||richIndex!==null||!cotacao.ready||emptyGroups.length>0} onClick={()=>setConfirm("submeter_revisao")}>Submeter revisão</Button>}
       {revisao&&!dirty&&revActions.canReturn&&<Button variant="outline" disabled={busy} onClick={()=>setConfirm("devolver_revisao")}>Devolver revisão</Button>}
       {revisao&&!dirty&&revActions.canPublish&&<Button tone="gold" disabled={busy||richIndex!==null||!cotacao.ready||emptyGroups.length>0} onClick={()=>setConfirm("publicar_revisao")}>Publicar revisão</Button>}
       {revisao&&revActions.canDiscard&&<Button variant="ghost" disabled={busy||richIndex!==null} onClick={()=>setConfirm("descartar_revisao")}>Descartar revisão</Button>}
       {canOwn&&!organizing&&selected&&!dirty&&(!singleQuestion||!canEdit||preview)&&<Button variant="ghost" disabled={busy||richIndex!==null} onClick={()=>setConfirm("duplicar")}><Copy/> Duplicar</Button>}
       {canOwn&&!organizing&&selected&&!dirty&&(!singleQuestion||!canEdit||preview)&&(selected.estado==="rascunho"||permissions?.admin&&selected.estado==="aprovada")&&<Button variant="ghost" disabled={busy||richIndex!==null} onClick={()=>setConfirm("arquivar")}>Arquivar</Button>}
       {permissions?.admin&&selected&&!dirty&&["rascunho","em_revisao"].includes(selected.estado)&&<Button asChild variant="outline"><a href={endpoint+"/print?modo=conferencia&prova="+encodeURIComponent(selected.id)} target="_blank" rel="noopener noreferrer"><Printer/> Imprimir conferência</a></Button>}
        {permissions?.admin&&!permissions.reviewOnly&&selected?.estado==="arquivada"&&selected.aprovado_em&&<Button asChild variant="outline"><a href={endpoint+"/print?modo=historico&prova="+encodeURIComponent(selected.id)} target="_blank" rel="noopener noreferrer"><Printer/> Reimprimir prova</a></Button>}
        {printHref&&(permissions?.distribute?<Button tone="gold" onClick={()=>setDistribution(true)}><Printer/> Imprimir prova</Button>:<Button asChild tone="gold"><a href={printHref} target="_blank" rel="noopener noreferrer"><Printer className="h-4 w-4"/> Imprimir prova</a></Button>)}
     </div>}
    </div>:undefined}>
   {onDismiss&&<div hidden={Boolean(form)}>{workspace}</div>}
   {onDismiss&&form&&richIndex===null&&<Button type="button" variant="ghost" className={"mb-3 "+(mobileBlockNavigation?"hidden sm:inline-flex":"")} disabled={busy} onClick={()=>close()}><ArrowLeft/> Voltar à lista</Button>}
   {form&&canEdit&&teacherWizard&&richIndex===null&&(step==="header"||preview||organizing)&&<div className="mb-2 space-y-1 sm:hidden group-data-[keyboard-open=true]/modal:hidden" aria-label="Etapas de elaboração">
    <div className="flex min-w-0 items-center justify-between gap-2">
     <p className="text-xs font-medium text-muted-foreground">Etapa {preview?3:step==="header"?1:2} de 3 · {preview?"Pré-visualização":organizing?"Organização":step==="header"?"Cabeçalho":"Perguntas"}</p>
    </div>
    <div className="flex gap-1" aria-hidden="true">{[1,2,3].map(n=><span key={n} className={"h-0.5 flex-1 rounded-full "+(n<=(preview?3:step==="header"?1:2)?"bg-klasse-green":"bg-muted")}/>)}</div>
   </div>}
   {form&&editing&&richIndex===null&&!distribution&&!organizing&&(preview||!teacherWizard||step==="questions"||!singleQuestion)&&(!singleQuestion||preview)&&<div className={"mb-3 space-y-1.5 group-data-[keyboard-open=true]/modal:hidden "+(singleQuestion&&!preview?"border-b border-border pb-2":"rounded-xl border border-border bg-card p-3")} aria-live="polite">
 <div className="flex items-baseline justify-between gap-2 text-sm"><span className="font-medium">Cotação total</span>{cotacaoMax!==null&&cotacaoMax>0&&<span className={"font-semibold tabular-nums "+(cotacao.total>cotacaoMax?"text-destructive":"text-foreground")}>{formatCotacao(cotacao.total)} / {formatCotacao(cotacaoMax)}</span>}</div>
 {cotacaoMax!==null&&cotacaoMax>0&&<div role="progressbar" aria-label="Cotação atribuída" aria-valuemin={0} aria-valuemax={cotacaoMax} aria-valuenow={Math.min(cotacao.total,cotacaoMax)} aria-valuetext={formatCotacao(cotacao.total)+" de "+formatCotacao(cotacaoMax)+" valores"} className="h-1.5 overflow-hidden rounded-full bg-muted"><div className={"h-full rounded-full "+(cotacao.total>cotacaoMax?"bg-red-600":cotacao.ready?"bg-klasse-green":"bg-klasse-gold")} style={{width:Math.min(100,cotacao.total/cotacaoMax*100)+"%"}}/></div>}
 <p className={"text-xs "+(cotacao.ready?"text-foreground":cotacaoMax!==null&&(cotacao.total>cotacaoMax||cotacao.qualitative&&cotacao.hasNumeric)?"text-destructive":"text-muted-foreground")}>{contextLoading?"A carregar escala…":cotacao.message}</p>
 {(!singleQuestion||preview)&&emptyGroups.length>0&&<p className="text-xs text-destructive">Sem perguntas: {emptyGroups.map(g=>g.label).join(", ")}. Complete os grupos antes de enviar para revisão.</p>}
 </div>}
    {form&&selected?.estado==="aprovada"&&<div role="status" className="mb-3 rounded-xl border border-border bg-muted/40 px-3 py-2 text-sm text-foreground">{revisao?<><strong>{revisionStateLabel(revisao.estado)}.</strong> Estás a editar uma revisão. A prova publicada continua válida para impressão e distribuição até a revisão ser publicada. A classe, o curso e a turma não mudam na revisão.</>:revActions.available?<><strong>Prova publicada.</strong> Podes editar uma revisão enquanto a prova ainda não foi realizada; a publicada continua válida até a revisão ser aprovada.</>:<><strong>Prova publicada — consulta.</strong> {permissions?.revisionAvailable?"Sem autoridade para editar esta prova.":"A edição de provas publicadas ainda não está activa nesta escola."}</>}</div>}
   {form&&(distribution&&selected?.estado==="aprovada"&&permissions?.distribute?<div className="space-y-3"><Button variant="outline" onClick={()=>setDistribution(false)}><Eye/> Consultar prova</Button><ProvasPrintPanel key={selected.id+":"+selected.versao} endpoint={endpoint} prova={selected}/></div>:preview||!canEdit?<div className="min-w-0 space-y-2"><h3 id="provas-review-heading" tabIndex={-1} className="sr-only">Pré-visualização da prova</h3>{branding?.endpoint!==endpoint?<p role="status" className="text-xs text-muted-foreground">A carregar cabeçalho institucional...</p>:!(form.tipo_prova==="trimestral"?institution?.insignia:logo)?<div role="status" className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">Imagem institucional indisponível. <Button type="button" size="sm" variant="outline" onClick={()=>setBrandingRetry(v=>v+1)}>Recarregar imagem</Button></div>:null}{singlePage&&<p role="status" className="text-xs text-muted-foreground">{singlePageEstimatedPages(form.conteudo,form.tipo_prova==="trimestral")>1?SINGLE_PAGE_MESSAGE:"Formato: uma folha A4 por prova (estimativa)."}</p>}{permissions?.admin&&selected?.estado==="aprovada"&&<ProvasSchedulePanel key={selected.id+":"+selected.versao} endpoint={endpoint} prova={selected}/>}<iframe title="Pré-visualização A4 da prova" sandbox="" srcDoc={provaHtml(form,school,{draft:selected?.estado!=="aprovada"&&!(selected?.estado==="arquivada"&&selected.aprovado_em),logo,institution,singlePage})} className="h-[60dvh] min-h-40 w-full rounded-xl border border-border bg-background sm:h-[65vh]"/></div>:organizing?<ProvasOrderPanel blocks={form.conteudo} disabled={busy||Boolean(confirm)||discard} onMove={reorder}/>:richIndex!==null&&!inlineFormula&&form.conteudo[richIndex]?<RichQuestionEditor key={richIndex} block={form.conteudo[richIndex]} label={fieldLabel(richIndex)} startWithFormula={startFormula} disabled={busy||Boolean(confirm)||discard} onChange={part=>patch(richIndex,part)} onDone={finishRich}/>:
   <div className="min-w-0 space-y-3 sm:space-y-5 [&_button]:max-sm:min-h-11 [&_button]:max-sm:whitespace-normal">
    <div className={"rounded-xl border border-border bg-card p-3 sm:p-4 "+(inlineFormula?"hidden":teacherWizard&&step==="questions"?"hidden sm:block":"")}>
    <h3 id="provas-step-header" tabIndex={-1} className="sr-only">Cabeçalho da prova</h3>
    <Button type="button" variant="ghost" className="h-auto w-full justify-between whitespace-normal px-0 text-left" aria-expanded={headerExpanded} aria-controls="provas-header-fields" onClick={()=>{resumeDraftPending.current=false;setHeaderExpanded(v=>!v);}}>
      <span className="min-w-0"><span className="block font-semibold text-klasse-green dark:text-foreground">Cabeçalho da prova</span>{!headerExpanded&&<span className="block break-words text-xs font-normal text-muted-foreground">{form.disciplina?formatClasseProva(form.classe)+" · "+form.disciplina+" · "+form.trimestre+".º trimestre":"Complete o contexto académico"}</span>}</span>{headerExpanded?<ChevronUp/>:<ChevronDown/>}
    </Button>
    <fieldset id="provas-header-fields" onPointerDown={()=>{resumeDraftPending.current=false;}} onKeyDown={()=>{resumeDraftPending.current=false;}} hidden={!headerExpanded} disabled={busy||Boolean(confirm)||discard} className={headerExpanded?"mt-3 grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4":"hidden"}>
     <label className="grid min-w-0 gap-1 text-sm">Tipo de prova<select aria-label="Tipo de prova" className={input} value={form.tipo_prova} disabled={richIndex!==null} onChange={e=>selectType(e.target.value as TipoProva)}>{Object.entries(tiposProva).map(([key,label])=><option key={key} value={key}>{label}</option>)}</select></label>
     <label className="grid min-w-0 gap-1 text-sm">Ano lectivo<select aria-label="Ano lectivo" className={input} value={selectedYear} disabled={sharedSystem||anosLoading||richIndex!==null} onChange={e=>selectYear(e.target.value)}><option value="">Seleccione o ano</option>{selectedYear&&!anos.some(a=>a.id===selectedYear)&&<option value={selectedYear}>{form.ano_lectivo} (indisponível)</option>}{anos.map(a=><option key={a.id} value={a.id}>{a.label}{a.ativo?" · Actual":""}</option>)}</select></label>
     <label className="grid gap-1 text-sm sm:col-span-2">Classe e disciplina<select aria-label="Classe e disciplina" className={input} value={form.curso_matriz_id} disabled={sharedSystem||!selectedYear||contextLoading||richIndex!==null} onChange={e=>selectMatrix(e.target.value)}><option value="">{contextLoading?"A carregar disciplinas...":"Seleccione a disciplina"}</option>{form.curso_matriz_id&&!matrixOptions.some(o=>o.curso_matriz_id===form.curso_matriz_id)&&<option value={form.curso_matriz_id}>{formatClasseProva(form.classe)} · {form.disciplina} (indisponível)</option>}{matrixOptions.map(o=><option key={o.curso_matriz_id} value={o.curso_matriz_id}>{o.curso} · {formatClasseProva(o.classe)} · {o.disciplina}</option>)}</select></label>
     <details open={!singleQuestion} className="min-w-0 sm:col-span-2"><summary className={singleQuestion?"flex min-h-11 cursor-pointer items-center justify-between gap-2 text-sm text-muted-foreground":"hidden"}><span>Agendamento <span className="text-xs">· {form.data_realizacao?form.data_realizacao.split("-").reverse().join("/"):"Por agendar"}{form.hora_inicio?" · "+form.hora_inicio.slice(0,5):""}</span></span><ChevronDown className="size-4 shrink-0"/></summary><div className="grid gap-3 sm:grid-cols-2">
      <label className="grid gap-1 text-sm">Data de realização<input type="date" aria-label="Data de realização" className={input} min="1900-01-01" max="2200-12-31" value={form.data_realizacao??""} onChange={e=>{const date=e.target.value||null;setForm(p=>p?{...p,data_realizacao:date,hora_inicio:date?p.hora_inicio:null}:p);setDirty(true);}}/></label>
      <label className="grid gap-1 text-sm">Hora de início<input type="time" aria-label="Hora de início" className={input} disabled={!form.data_realizacao} value={form.hora_inicio?.slice(0,5)??""} onChange={e=>change("hora_inicio",e.target.value||null)}/></label>
      </div></details>
      <label className="grid gap-1 text-sm">Trimestre<select aria-label="Trimestre" className={input} value={form.trimestre} disabled={sharedSystem||!form.curso_matriz_id||!periodOptions.length||richIndex!==null} onChange={e=>change("trimestre",Number(e.target.value))}>{!periodOptions.includes(form.trimestre)&&<option value={form.trimestre}>{form.trimestre}.º trimestre (indisponível)</option>}{periodOptions.map(v=><option key={v} value={v}>{v}.º trimestre</option>)}</select></label>
     {form.tipo_prova==="outro"&&<label className="grid gap-1 text-sm sm:col-span-2">Título da prova<input className={input} value={form.titulo} onChange={e=>change("titulo",e.target.value)} maxLength={160} required placeholder="Indique o título da prova"/></label>}
     {(anosError||contextError)&&<div role="alert" className="flex flex-wrap items-center gap-2 text-sm text-destructive sm:col-span-2 lg:col-span-4">{anosError||contextError}<Button type="button" size="sm" variant="outline" onClick={()=>setContextRetry(v=>v+1)}>Tentar novamente</Button></div>}
     {!contextLoading&&!contextError&&selectedYear&&yearOptions.length===0&&<p role="status" className="text-sm text-muted-foreground sm:col-span-2 lg:col-span-4">Não existem disciplinas publicadas e autorizadas neste ano. Consulte a Direção.</p>}
     <label className="grid gap-1 text-sm">Duração (min.)<input type="number" min={1} max={480} className={input} value={form.duracao||""} onChange={e=>change("duracao",Number(e.target.value))}/></label>
     {form.tipo_prova!=="outro"&&<div className="min-w-0 rounded-xl border border-border bg-muted/20 p-3 sm:col-span-2 lg:col-span-4"><p className="text-xs text-muted-foreground">Título automático</p><p aria-label="Título automático" className="break-words text-sm font-semibold text-klasse-green dark:text-foreground">{provaDisplayTitle(form)}</p>{provaSubtitle(form)&&<p className="break-words text-xs text-muted-foreground">{provaSubtitle(form)}</p>}</div>}
     <details className="min-w-0 rounded-xl border border-border p-3 sm:col-span-2 lg:col-span-4">
      <summary className="cursor-pointer text-sm font-medium text-muted-foreground">Opções avançadas <span className="font-normal">· Série {form.serie||"—"} · {singlePage?"Uma página A4":apresentacoes[form.apresentacao??"automatica"]}</span></summary>
      <div className="mt-3 grid min-w-0 gap-3 sm:grid-cols-2">
       <label className="grid gap-1 text-sm">Série<input className={input} value={form.serie} onChange={e=>change("serie",e.target.value)} maxLength={20}/></label>
     <label className="grid min-w-0 gap-1 text-sm ">Apresentação da folha<select aria-label="Apresentação da folha" className={input} value={singlePage?"compacta":form.apresentacao??"automatica"} disabled={singlePage||richIndex!==null} onChange={e=>change("apresentacao",e.target.value as Apresentacao)}>{Object.entries(apresentacoes).map(([key,label])=><option key={key} value={key}>{label}</option>)}</select></label>
      </div>
     </details>
    </fieldset>
    </div>
    <fieldset disabled={busy||Boolean(confirm)||discard} className={"min-w-0 space-y-3 "+(teacherWizard&&step==="header"?"hidden sm:block":"")}>
     <legend id="provas-step-questions" tabIndex={-1} className={singleQuestion?"sr-only":"mb-3 text-sm font-semibold text-klasse-green dark:text-foreground"}>Conteúdo da prova</legend>
     {singleQuestion&&!inlineFormula&&currentKind!=="group"&&groupAt(currentBlock)&&<p className="break-words truncate text-xs text-muted-foreground group-data-[keyboard-open=true]/modal:hidden">{groupAt(currentBlock).title}</p>}
     {!inlineFormula&&emptyGroups.length>0&&(!singleQuestion||currentKind==="group")&&<p role="status" className="border-l-2 border-klasse-gold pl-2 text-xs text-muted-foreground">Sem perguntas: {emptyGroups.map(g=>g.label).join(", ")}. Adicione perguntas antes de enviar para revisão.</p>}
      {!singleQuestion&&<p className="text-sm text-muted-foreground">{form.conteudo.filter(b=>isQuestion(b.tipo)).length} pergunta(s)</p>}
     {singleQuestion&&!inlineFormula&&<div className="space-y-2 group-data-[keyboard-open=true]/modal:hidden">
      <div className="flex flex-wrap items-center justify-between gap-2">
       <p role="status" id={"provas-block-heading-"+currentBlock} tabIndex={-1} className="text-sm font-semibold text-foreground">{family&&family.children.length?numbering[family.parent].label+(currentBlock!==family.parent?" · "+numbering[currentBlock].short:""):mixed?numbering[currentBlock]?.label:"Pergunta "+(currentBlock+1)+" de "+form.conteudo.length}</p>
       {currentKind==="question"&&cotacaoMax!==null&&cotacaoMax>0&&<span aria-live="polite" aria-label="Cotação total" className={"ml-auto whitespace-nowrap text-sm font-semibold tabular-nums "+(cotacao.total>cotacaoMax?"text-destructive":"text-foreground")}>{formatCotacao(cotacao.total)} / {formatCotacao(cotacaoMax)}</span>}
       <Button ref={contextTrigger} type="button" variant="ghost" size="sm" aria-label={isQuestion(form.conteudo[currentBlock].tipo)?"Opções da pergunta":"Opções do elemento"} aria-expanded={contextPanel!==null} aria-controls="provas-context-panel" className="min-h-11 shrink-0 gap-1 px-2 text-xs text-muted-foreground" onClick={()=>setContextPanel(v=>v?null:"options")}><Ellipsis className="size-4"/> {contextPanel?"Fechar":"Opções"}</Button>
      </div>
      {currentKind==="question"&&cotacaoMax!==null&&cotacaoMax>0&&<div role="progressbar" aria-label="Cotação atribuída" aria-valuemin={0} aria-valuemax={cotacaoMax} aria-valuenow={Math.min(cotacao.total,cotacaoMax)} aria-valuetext={formatCotacao(cotacao.total)+" de "+formatCotacao(cotacaoMax)+" valores"} className="h-1.5 overflow-hidden rounded-full bg-muted"><div className={"h-full rounded-full "+(cotacao.total>cotacaoMax?"bg-red-600":cotacao.ready?"bg-klasse-green":"bg-klasse-gold")} style={{width:Math.min(100,cotacao.total/cotacaoMax*100)+"%"}}/></div>}
      {currentKind==="question"&&(contextLoading||cotacaoMax!==null&&cotacao.total>cotacaoMax||cotacao.qualitative&&cotacao.hasNumeric)&&<p role="status" className={"text-xs "+(contextLoading?"text-muted-foreground":"text-destructive")}>{contextLoading?"A carregar escala…":cotacao.message}</p>}
      {contextPanel&&<div id="provas-context-panel" className="min-w-0 rounded-xl border border-border bg-card p-2">
       {contextPanel==="options"&&<div role="group" aria-label="Acções do conteúdo" className="space-y-1 [&_button]:min-h-11 [&_button]:whitespace-normal">
          <Button type="button" size="sm" variant="ghost" className="w-full justify-start" onClick={()=>goStep("header")}><ArrowLeft/> Cabeçalho</Button>
          {currentBlock<form.conteudo.length-1&&<Button type="button" size="sm" variant="ghost" className="w-full justify-start" disabled={busy||form.conteudo.length>=80} onClick={()=>appendBlock("discursiva",true)}><Plus/> Nova pergunta</Button>}
          {structureTypes.map(tipo=><Button key={tipo} type="button" size="sm" variant="ghost" className="w-full justify-start" disabled={busy||form.conteudo.length>=80} onClick={()=>appendBlock(tipo,tipo==="texto")}><Plus/> {structureLabels[tipo]}</Button>)}
          {currentKind!=="question"&&typeControl(form.conteudo[currentBlock],currentBlock,true)}
          {form.conteudo.length>1&&<Button type="button" size="sm" variant="ghost" className="w-full justify-start" onClick={()=>setContextPanel("outline")}><ListOrdered/> Estrutura da prova</Button>}
          {!family?.children.length&&!["discursiva","calculo","alinea"].includes(form.conteudo[currentBlock].tipo)&&alineaInsertionIndex(form.conteudo,currentBlock)!==null&&<Button type="button" size="sm" variant="ghost" className="w-full justify-start" disabled={busy||form.conteudo.length>=80} onClick={()=>appendAlinea(currentBlock)}><Plus/> Adicionar alínea</Button>}
          {authoringProfiles[form.conteudo[currentBlock].tipo].answer==="none"&&!showAnswerSettings(form.conteudo[currentBlock],answerOverride===currentBlock)&&<Button type="button" size="sm" variant="ghost" className="w-full justify-start" disabled={busy} onClick={()=>{closeContext(true);setAnswerOverride(currentBlock);}}><Plus/> Configurar espaço de resposta</Button>}
          {form.conteudo.length>1&&<Button type="button" size="sm" variant="ghost" className="w-full justify-start" disabled={busy} onClick={showOrder}><ListOrdered/> Organizar perguntas</Button>}
          <Button type="button" size="sm" variant="ghost" className="w-full justify-start text-destructive" aria-label={"Remover bloco "+(currentBlock+1)} disabled={busy||form.conteudo.length===1} onClick={()=>{closeContext(true);removeBlock(currentBlock);}}><Trash2/> Remover</Button>
       </div>}
      {structureOpen&&form.conteudo.length>1&&<nav id="provas-block-outline" tabIndex={-1} aria-label="Estrutura da prova" className="space-y-1 outline-none">{form.conteudo.map((block,index)=><Button key={index} type="button" variant="ghost" aria-label={"Ir para bloco "+(index+1)+(mixed?" — "+numbering[index].label:"")} className={"min-h-11 h-auto w-full justify-start whitespace-normal px-2 text-left "+(index===currentBlock?"bg-accent text-accent-foreground":"")} aria-current={index===currentBlock?"step":undefined} onClick={()=>navigateBlock(index)}>{block.tipo==="grupo"?<Heading/>:block.tipo==="texto"?<FileText/>:<Pencil/>}<span className="min-w-0 flex-1"><span className="block text-sm">{block.tipo==="grupo"?groupAt(index).title:numbering[index].label+" · "+tipos[block.tipo]}</span>{block.tipo!=="grupo"&&<span className="block truncate text-xs text-muted-foreground">{block.texto.trim()||"Sem conteúdo"}</span>}</span></Button>)}</nav>}
      </div>}
     </div>}
     {form.conteudo.map((block,index)=>(singleQuestion&&index!==currentBlock)||(!singleQuestion&&block.tipo!=="grupo"&&collapsedGroups.includes(numbering[index].group))?null:<div key={index} role={singleQuestion?"region":undefined} aria-label={singleQuestion?(block.tipo==="grupo"?"Editar grupo":block.tipo==="texto"?"Editar texto de apoio":"Editar pergunta"):undefined} data-block-editor={singleQuestion?blockEditorKind(block.tipo):undefined} onFocusCapture={singleQuestion?event=>{
       const target=event.target;
       if(!(target instanceof HTMLElement)||target.closest("[data-prova-answer]")||!(target.isContentEditable||target instanceof HTMLTextAreaElement||target instanceof HTMLInputElement&&["text","number","search"].includes(target.type)))return;
       const answer=event.currentTarget.querySelector<HTMLDetailsElement>("[data-prova-answer] > details");
       if(answer?.open)answer.open=false;
       const parentContext=event.currentTarget.querySelector<HTMLDetailsElement>("[data-alinea-context]");
       if(parentContext?.open)parentContext.open=false;
      }:undefined} className={singleQuestion&&contextPanel?"hidden":inlineFormula?"min-w-0 space-y-2":singleQuestion?"min-w-0 space-y-3":"min-w-0 space-y-3 rounded-xl border border-border bg-card p-3 sm:p-4 "+(block.tipo==="grupo"?"border-l-4 border-l-klasse-green":"")}>
      <h4 id={singleQuestion?undefined:"provas-block-heading-"+index} tabIndex={-1} className={singleQuestion?"sr-only":"text-sm font-semibold text-klasse-green dark:text-foreground"}>{block.tipo==="grupo"?groupAt(index).title:numbering[index].label}{mixed&&<span className="ml-2 text-xs font-normal text-muted-foreground">Posição {index+1}</span>}</h4>
      {!inlineFormula&&block.tipo==="grupo"&&<div className={singleQuestion?"flex flex-wrap items-center justify-between gap-2 border-b border-border pb-2":"flex flex-wrap items-center justify-between gap-2 rounded-xl bg-muted/30 p-3"} aria-label={"Resumo "+groupAt(index).label}>
       <div>{!singleQuestion&&<p className="text-xs text-muted-foreground">{groupAt(index).label}</p>}<p className="text-sm font-semibold">{groupAt(index).questions} pergunta(s){!cotacao.qualitative?" · "+formatCotacao(groupAt(index).total)+" val.":""}</p>{!cotacao.qualitative&&groupAt(index).questions>0&&groupAt(index).assigned<groupAt(index).questions&&<p className="text-xs text-muted-foreground">{groupAt(index).questions-groupAt(index).assigned} sem cotação positiva</p>}</div>
       {!singleQuestion&&<Button type="button" size="sm" variant="outline" aria-expanded={!collapsedGroups.includes(numbering[index].group)} onClick={()=>setCollapsedGroups(old=>old.includes(numbering[index].group)?old.filter(v=>v!==numbering[index].group):[...old,numbering[index].group])}>{collapsedGroups.includes(numbering[index].group)?<><ChevronDown/> Expandir perguntas</>:<><ChevronUp/> Recolher perguntas</>}</Button>}
      </div>}
      {singleQuestion&&!inlineFormula&&family&&family.children.length>0&&<div aria-label="Alíneas da pergunta" className="space-y-1.5 border-b border-border pb-2 group-data-[keyboard-open=true]/modal:hidden">
        <div className="flex items-center justify-between gap-2"><span className="text-xs font-medium text-muted-foreground">{family.children.length} {family.children.length===1?"alínea":"alíneas"}</span>{!cotacao.qualitative&&<span aria-label="Cotação da pergunta composta" className="text-xs font-semibold tabular-nums">{formatCotacao(family.total)} val.</span>}</div>
        <div role="group" aria-label="Partes da pergunta" className="flex flex-wrap gap-1">
         {[family.parent,...family.children].map(i=><Button key={i} type="button" size="sm" variant="outline" aria-pressed={i===index} className={"min-h-11 px-2 "+(i===index?"border-klasse-gold bg-klasse-gold/10 text-foreground":"")} onClick={()=>navigateBlock(i)}>{i===family.parent?"Enunciado":numbering[i].short}{i!==family.parent&&!cotacao.qualitative&&<span className="text-xs text-muted-foreground">{formatCotacao(form.conteudo[i].cotacao_cent??0)}</span>}</Button>)}
         <Button type="button" size="sm" variant="ghost" aria-label="Adicionar alínea" disabled={busy||form.conteudo.length>=80} onClick={()=>appendAlinea(index)}><Plus/> Alínea</Button>
        </div>
        {!cotacao.qualitative&&<p className="text-xs text-muted-foreground">{form.conteudo[family.parent].cotacao_modo==="alineas"?"Cotação integral nas alíneas":"Enunciado "+formatCotacao(family.own)+" + alíneas "+formatCotacao(family.childrenTotal)+" val."}</p>}
       </div>}
       {!inlineFormula&&(!singleQuestion||isQuestion(block.tipo))&&<div className={singleQuestion?(isQuestion(block.tipo)&&block.cotacao_modo!=="alineas"&&(!cotacao.qualitative||block.cotacao_cent!==undefined)?"grid grid-cols-[minmax(0,1fr)_minmax(76px,0.38fr)] items-start gap-2":"grid gap-2"):"flex flex-wrap items-center justify-between gap-2"}>{typeControl(block,index)}
       {singleQuestion&&questionScore(block,index)}
        {contextualModeControl(index)}
       {!singleQuestion&&<details key="desktop-options" open className="col-span-full w-full sm:w-auto"><summary className={"flex min-h-11 cursor-pointer list-none items-center gap-2 text-sm text-muted-foreground "+(singleQuestion?"":"hidden")}><Ellipsis className="size-4"/> {isQuestion(block.tipo)?"Opções da pergunta":"Opções do elemento"}</summary><div className="flex w-full flex-wrap gap-1 sm:w-auto"><Button size="sm" variant="ghost" className="text-destructive" aria-label={"Remover bloco "+(index+1)} disabled={richIndex!==null||form.conteudo.length===1} onClick={()=>removeBlock(index)}><Trash2/> Remover</Button></div></details>}
      </div>}
      {singleQuestion&&!inlineFormula&&block.tipo==="alinea"&&(()=>{const parent=alineaParentIndex(form.conteudo,index);return parent===null?<p className="text-xs text-muted-foreground">Alínea sem pergunta anterior</p>:<details data-alinea-context="" className="min-w-0 border-l-2 border-klasse-green/40 pl-3"><summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 text-xs text-muted-foreground [&::-webkit-details-marker]:hidden"><span>{"Da "+numbering[parent].label.toLocaleLowerCase("pt")+" · "+numbering[index].short}</span><ChevronDown className="size-4 shrink-0" aria-hidden="true"/></summary><div className="space-y-2 pb-2"><div className="max-h-32 overflow-y-auto whitespace-pre-wrap break-words text-sm text-foreground">{blockSnippet(form.conteudo[parent],numbering[parent].label)}</div><Button type="button" variant="ghost" size="sm" className="min-h-11 px-1" onClick={()=>navigateBlock(parent)}><ArrowLeft/> Ir à pergunta principal</Button></div></details>;})()}
      {singleQuestion&&block.tipo!=="grupo"?<RichQuestionEditor key={editorEpoch+":"+index} inline fieldId={"provas-block-"+index} placeholder={placeholders[block.tipo]} block={block} label={fieldLabel(index)} disabled={busy||Boolean(confirm)||discard} onChange={part=>patch(index,part)} cancelFormulaRef={formulaCancel} onFormulaOpenChange={open=>{if(open)closeContext();setInlineFormula(open);setRichIndex(open?index:null);}} attachment={authoringProfiles[block.tipo].image?figurePicker(block,index):undefined}/>:<div className="space-y-2">
        {(singleQuestion||!isQuestion(block.tipo))&&(block.rich?<p className="block text-sm font-medium">{blockFieldLabel(block.tipo)}{block.tipo==="grupo"?" (opcional)":""}</p>:<label htmlFor={"provas-block-"+index} className="block text-sm font-medium">{blockFieldLabel(block.tipo)}{block.tipo==="grupo"?" (opcional)":""}</label>)}
         {!singleQuestion&&(block.tipo==="texto"||block.tipo==="grupo")&&<div className="flex items-start gap-2 rounded-xl bg-muted/30 p-3 text-xs text-muted-foreground">{block.tipo==="texto"?<FileText className="size-4 shrink-0"/>:<Heading className="size-4 shrink-0"/>}<p>{structureHelp[block.tipo]}</p></div>}
        {block.rich?<div className="min-h-20 min-w-0 break-words whitespace-pre-wrap rounded-xl border border-border bg-muted/20 p-3 text-sm">{block.rich.segments.map((segment,i)=>segment.kind==="break"?<br key={i}/>:segment.kind==="math"?<span key={i} className="inline-block max-w-full overflow-x-auto px-1 align-middle" aria-label={segment.latex} dangerouslySetInnerHTML={{__html:mathMarkup(segment.latex)??""}}/>:<span key={i} className={(segment.marks.includes("bold")?"font-bold ":"")+(segment.marks.includes("italic")?"italic ":"")+(segment.marks.includes("underline")?"underline":"")}>{segment.text}</span>)}</div>:<textarea className={input+" resize-y group-data-[keyboard-open=true]/modal:max-h-[var(--modal-writing-height)] group-data-[keyboard-open=true]/modal:overflow-y-auto group-data-[keyboard-open=true]/modal:resize-none"} id={"provas-block-"+index} aria-label={fieldLabel(index)} rows={singleQuestion&&block.tipo==="grupo"?2:singleQuestion?5:4} maxLength={3000} value={block.tipo==="grupo"?groupTitleInput(block.texto):block.texto} placeholder={placeholders[block.tipo]} disabled={richIndex!==null} onChange={e=>patch(index,{texto:block.tipo==="grupo"&&!e.target.value.trim()?UNTITLED_GROUP:e.target.value})}/>}
        {(!singleQuestion||Boolean(block.rich))&&<Button type="button" id={"provas-rich-"+index} size="sm" variant="outline" className="w-full sm:w-auto" disabled={richIndex!==null} onClick={e=>{richTrigger.current=e.currentTarget;setStartFormula(block.tipo==="calculo"&&!block.rich);setActiveBlock(index);setRichIndex(index);}}><Pencil/> {block.rich?"Editar conteúdo formatado":block.tipo==="calculo"?"Inserir fórmula" :"Formatar / inserir fórmulas"}</Button>}
       </div>}
 
      {!inlineFormula&&isQuestion(block.tipo)&&block.cotacao_modo!=="alineas"&&(!singleQuestion||showAnswerSettings(block,answerOverride===index))&&(()=>{
        const answer=respostaLayout(block.tipo,block.linhas,block.resposta_formato);
        const format:RespostaFormato=answer.kind==="box"?"retangulo":answer.kind==="lines"?"linhas":"nenhum";
        const cm=(mm:number)=>(mm/10).toFixed(1).replace(".",",")+" cm";
        const setSize=(n:number)=>patch(index,{linhas:n===0?0:format==="retangulo"?Math.max(3,n):n,resposta_formato:n===0?"nenhum":format});
        const drawing=singleQuestion&&block.tipo==="desenho"&&answer.kind==="box";
        return <div data-prova-answer="" className={singleQuestion?"min-w-0 group-data-[keyboard-open=true]/modal:hidden group-data-[keyboard-open=true]/modal:focus-within:block":"min-w-0"}>{drawing&&<div role="img" aria-label={"Pré-visualização da resposta "+(index+1)+" · "+cm(answer.heightMm)} data-testid={"provas-resposta-"+index} data-format={format} data-height-mm={answer.heightMm} className="mb-1 w-full border border-foreground/40 bg-background group-data-[keyboard-open=true]/modal:hidden" style={{aspectRatio:(PROVA_PAPER.width-PROVA_PAPER.marginLeft-PROVA_PAPER.marginRight)+"/"+answer.heightMm}}/>}<details key={singleQuestion?"mobile-answer":"desktop-answer"} open={!singleQuestion||answerOverride===index} className={singleQuestion?"min-w-0 border-b border-border pb-1":"min-w-0 rounded-xl border border-border p-3"} aria-label={"Espaço para resposta "+(index+1)}>
          <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 text-sm font-medium [&::-webkit-details-marker]:hidden"><span>{singleQuestion&&block.tipo==="desenho"?"Espaço para desenho":"Espaço para resposta"} <span className="text-xs font-normal text-muted-foreground">· {answer.kind==="none"?"Nenhum":answer.kind==="box"?"Rectângulo "+cm(answer.heightMm):answer.count+" linhas"}</span></span><ChevronDown className="size-4 shrink-0 text-muted-foreground" aria-hidden="true"/></summary>
          <div className="mt-2 space-y-2">
          <div role="group" aria-label={"Formato da resposta "+(index+1)} className="grid grid-cols-3 gap-1.5">
            {([["linhas","Linhas"],["retangulo","Rectângulo"],["nenhum","Nenhum"]] as const).map(([value,label])=><Button key={value} type="button" size="sm" variant="outline" aria-pressed={format===value} className={"min-h-11 min-w-0 whitespace-normal px-1 "+(format===value?"border-klasse-gold bg-klasse-gold/10 ring-1 ring-klasse-gold/25":"")} onClick={()=>patch(index,{resposta_formato:value,linhas:value==="nenhum"?0:value==="retangulo"?Math.max(3,block.linhas||6):block.linhas||3})}>{label}</Button>)}
          </div>
          {answer.kind!=="none"&&<>
            {!drawing&&<div role="img" aria-label={"Pré-visualização da resposta "+(index+1)+" · "+cm(answer.heightMm)} data-testid={"provas-resposta-"+index} data-format={format} data-height-mm={answer.heightMm} className={"w-full bg-background "+(singleQuestion?"group-data-[keyboard-open=true]/modal:hidden ":"")+(answer.kind==="box"?"border border-foreground/40":"flex flex-col")} style={{aspectRatio:(PROVA_PAPER.width-PROVA_PAPER.marginLeft-PROVA_PAPER.marginRight)+"/"+answer.heightMm}}>
              {answer.kind==="lines"&&Array.from({length:answer.count},(_,i)=><div key={i} className="min-h-0 flex-1 border-b border-foreground/25"/>)}
            </div>}
            <div className="grid grid-cols-3 gap-1.5" role="group" aria-label={"Espaço da resposta "+(index+1)}>
              {([3,6,10] as const).map(n=><Button key={n} type="button" size="sm" variant="outline" aria-pressed={block.linhas===n} className={"min-h-11 min-w-0 px-1 whitespace-normal "+(block.linhas===n?"border-klasse-gold bg-klasse-gold/10":"")} onClick={()=>setSize(n)}><span className="flex flex-col items-center text-xs"><span>{n===3?"Curto":n===6?"Médio":"Longo"}</span><span className="font-normal">{cm(n*8)}</span></span></Button>)}
            </div>
            <details open={!singleQuestion} className="min-w-0"><summary className={singleQuestion?"flex min-h-11 cursor-pointer items-center justify-between text-xs text-muted-foreground":"hidden"}>Medidas exactas<ChevronDown className="size-4 shrink-0"/></summary><div className="flex items-center justify-between gap-2">
              <Button type="button" size="sm" variant="outline" aria-label={"Diminuir espaço da resposta "+(index+1)} className="min-h-11 min-w-11" disabled={block.linhas<=(format==="retangulo"?3:1)} onClick={()=>setSize(block.linhas-1)}><Minus/></Button>
              {format==="retangulo"?<label className="flex min-w-0 flex-1 items-center gap-2 text-sm"><span>Altura</span><select aria-label={"Altura do rectângulo "+(index+1)} className={input} value={Math.max(3,block.linhas)} onChange={e=>setSize(Number(e.target.value))}>{Array.from({length:18},(_,i)=>i+3).map(n=><option key={n} value={n}>{cm(n*8)}</option>)}</select></label>:<label className="flex min-w-0 items-center gap-2 text-sm"><input type="number" inputMode="numeric" min={1} max={PROVA_PAPER.maxLines} aria-label={"Linhas para resposta "+(index+1)} value={block.linhas} className={input.replace("w-full","w-20")+" text-center"} onChange={e=>setSize(Math.max(1,Math.min(PROVA_PAPER.maxLines,Math.trunc(Number(e.target.value)||1))))}/><span>linhas</span></label>}
              <Button type="button" size="sm" variant="outline" aria-label={"Aumentar espaço da resposta "+(index+1)} className="min-h-11 min-w-11" disabled={block.linhas>=PROVA_PAPER.maxLines} onClick={()=>setSize(Math.min(PROVA_PAPER.maxLines,Math.max(format==="retangulo"?3:1,block.linhas)+1))}><Plus/></Button>
            </div></details>
            
          </>}
        </div></details></div>;
      })()}

      {!inlineFormula&&authoringProfiles[block.tipo].image&&(!singleQuestion||Boolean(block.figuras?.length)||figureBusy?.index===index)&&<div className="space-y-2 border-t border-border pt-3" aria-label={"Figuras do bloco "+(index+1)} aria-busy={figureBusy?.index===index}>
       <div className="flex flex-wrap items-center justify-between gap-2"><span className="text-sm font-medium">Figuras{block.figuras?.length?" · "+block.figuras.length:""}</span>{!singleQuestion&&figurePicker(block,index)}</div>
       {figureBusy?.index===index&&<p role="status" className="text-xs text-muted-foreground">A preparar imagem…</p>}
       {!!block.figuras?.length&&<div className="grid grid-cols-1 gap-2 sm:grid-cols-2">{block.figuras.map((f,j)=><div key={j} className="min-w-0 space-y-2 rounded-xl border border-border p-2">
        {/* eslint-disable-next-line @next/next/no-img-element -- validated local PNG; no remote source or optimizer */}
        <img src={f.src} alt={f.alt} className="h-32 w-full rounded-xl bg-card object-contain"/>
        <label className="grid gap-1 text-xs">Descrição acessível (não revelar a resposta)<input className={input} value={f.alt} maxLength={160} disabled={busy||richIndex!==null} onChange={e=>patch(index,{figuras:block.figuras!.map((item,k)=>k===j?{...item,alt:e.target.value}:item)})}/></label>
        <div className="flex flex-wrap items-center justify-between gap-1">{figurePicker(block,index,j)}<Button type="button" size="sm" variant="ghost" className="text-destructive" disabled={busy||richIndex!==null} onClick={()=>removeFigure(index,j)}><Trash2/> Remover figura</Button></div>
       </div>)}</div>}
       {!singleQuestion&&<p className="text-xs text-muted-foreground">PNG, JPEG ou WebP · até 6 imagens</p>}
      </div>}
      {!inlineFormula&&authoringProfiles[block.tipo].alternatives&&<div className="space-y-2">
       {block.alternativas===undefined?<><p className="text-xs text-muted-foreground">Alternativas no enunciado.</p><Button type="button" size="sm" variant="outline" disabled={richIndex!==null} onClick={()=>patch(index,{alternativas:["",""]})}><Plus/> Separar alternativas</Button></>:<>
       <div className="flex items-center justify-between gap-2"><p className="text-sm font-medium">Alternativas</p>{singleQuestion&&<Button type="button" size="sm" variant="ghost" aria-expanded={alternativeEdit===index} onClick={()=>setAlternativeEdit(v=>v===index?null:index)}>{alternativeEdit===index?"Concluir":"Gerir alternativas"}</Button>}</div>
       {block.alternativas.map((alternative,j)=><div key={j} className="flex min-w-0 items-center gap-2"><label className="flex min-w-0 flex-1 items-center gap-2 text-sm"><span>{String.fromCharCode(65+j)})</span><input className={input} data-prova-alternative={j} enterKeyHint={singleQuestion?(j<(block.alternativas?.length??0)-1?"next":"done"):undefined} aria-label={"Alternativa "+String.fromCharCode(65+j)+" da "+numbering[index].label.toLowerCase()} maxLength={500} value={alternative} disabled={richIndex!==null} onKeyDown={singleQuestion?event=>{
        if(event.key!=="Enter"||event.shiftKey||event.altKey||event.ctrlKey||event.metaKey||event.nativeEvent.isComposing||event.nativeEvent.keyCode===229||composing.current||locked.current||busy||richIndex!==null||confirm||discard)return;
        event.preventDefault();
        const next=event.currentTarget.closest("[data-block-editor]")?.querySelector<HTMLInputElement>(`input[data-prova-alternative="${j+1}"]:not(:disabled)`);
        if(next)next.focus();else event.currentTarget.blur();
       }:undefined} onChange={e=>patch(index,{alternativas:block.alternativas!.map((a,k)=>j===k?e.target.value:a)})}/></label>{(!singleQuestion||alternativeEdit===index)&&<Button type="button" size="sm" variant="ghost" disabled={richIndex!==null||block.alternativas!.length<=2} aria-label={"Remover alternativa "+String.fromCharCode(65+j)} onClick={()=>{if(alternative.trim()&&!window.confirm("Remover esta alternativa?"))return;patch(index,{alternativas:block.alternativas!.filter((_,k)=>j!==k)});}}><Trash2/><span className="sr-only">Remover</span></Button>}</div>)}
       <Button type="button" size="sm" variant="outline" disabled={richIndex!==null||block.alternativas.length>=8} onClick={()=>patch(index,{alternativas:[...block.alternativas!,""]})}><Plus/> Adicionar alternativa</Button></>}
      </div>}
      {!inlineFormula&&block.tipo==="verdadeiro_falso"&&<p className="text-sm text-muted-foreground" aria-label="Formato verdadeiro ou falso">○ V &nbsp; ○ F</p>}
      {!inlineFormula&&!singleQuestion&&block.tipo==="lacunas"&&<p className="text-xs text-muted-foreground">Utilize ____ no enunciado para indicar cada lacuna.</p>}
      {singleQuestion&&!inlineFormula&&isQuestion(block.tipo)&&block.tipo!=="alinea"&&!family?.children.length&&(block.tipo==="discursiva"||block.tipo==="calculo")&&<div className="group-data-[keyboard-open=true]/modal:hidden"><Button type="button" variant="ghost" size="sm" className="text-foreground px-1" aria-label="Adicionar alínea" disabled={busy||form.conteudo.length>=80} onClick={()=>appendAlinea(index)}><Plus/> Alínea</Button></div>}
        {!singleQuestion&&questionScore(block,index)}
      {!singleQuestion&&isQuestion(block.tipo)&&<div className="min-w-0">{!block.rich&&richIndex===null&&["calculo","discursiva","alinea"].includes(block.tipo)&&<details key={singleQuestion?"mobile-symbols":"desktop-symbols"} open={!singleQuestion}><summary className={"min-h-11 cursor-pointer py-2 text-sm text-muted-foreground "+(singleQuestion?"":"hidden")}>Símbolos matemáticos</summary><div className="flex flex-wrap gap-1">{["²","³","√","×","÷","π","½","¼","≤","≥","∪","∩"].map(symbol=><button key={symbol} type="button" aria-label={"Adicionar "+symbol} className="min-h-11 min-w-11 rounded-xl border border-border px-2 py-1 text-base hover:bg-muted focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-klasse-gold/20" disabled={block.texto.length>=3000} onClick={()=>patch(index,{texto:block.texto+symbol})}>{symbol}</button>)}</div></details>}</div>}
     </div>)}
     {!singleQuestion&&<div className="space-y-2 rounded-xl border border-dashed border-border bg-card p-4">
      <p className="text-sm font-semibold text-klasse-green dark:text-foreground">Perguntas avaliativas</p>
      
      <div className="flex flex-wrap gap-2">{suggestedTypes(form.disciplina).map(tipo=><Button key={tipo} type="button" size="sm" variant="outline" disabled={richIndex!==null||form.conteudo.length>=80} onClick={()=>appendBlock(tipo)}><Plus/> {tipos[tipo]}</Button>)}</div>
      <label className="grid gap-1 text-sm">Todos os tipos de pergunta<select className={input} aria-label="Adicionar pergunta ou bloco" value="" disabled={richIndex!==null||form.conteudo.length>=80} onChange={e=>{if(e.target.value)appendBlock(e.target.value as Bloco["tipo"]);}}><option value="">Seleccione o formato</option>{questionTypes.map(key=><option key={key} value={key}>{tipos[key]}</option>)}</select></label>
     </div>}
    {!inlineFormula&&!singleQuestion&&<details className={singleQuestion?"min-w-0 border-t border-border pt-1 group-data-[keyboard-open=true]/modal:hidden":"min-w-0 rounded-xl border border-border bg-card p-3"}><summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 text-sm font-medium text-muted-foreground [&::-webkit-details-marker]:hidden"><Plus className="size-4 shrink-0" aria-hidden="true"/>Adicionar elemento de estrutura</summary><div className="mt-3 grid gap-2 sm:grid-cols-2">{structureTypes.map(tipo=><button key={tipo} type="button" disabled={richIndex!==null||form.conteudo.length>=80} onClick={e=>{const menu=e.currentTarget.closest("details");if(menu)menu.open=false;appendBlock(tipo,singleQuestion&&tipo==="texto");}} className="flex min-w-0 items-start gap-3 rounded-xl border border-border p-3 text-left hover:bg-muted/30 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-klasse-gold/20 disabled:opacity-50">{tipo==="grupo"?<Heading className="size-5 shrink-0 text-muted-foreground"/>:<FileText className="size-5 shrink-0 text-muted-foreground"/>}<span className="min-w-0"><span className="block text-sm font-medium">{structureLabels[tipo]}</span><span className="mt-1 block text-xs text-muted-foreground">{structureHelp[tipo]}</span></span></button>)}</div></details>}
    </fieldset>
   </div>)}
  </ModalShell>
 </section>;
}
