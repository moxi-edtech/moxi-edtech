"use client";
import {useCallback,useEffect,useRef,useState,type ComponentProps,type MutableRefObject} from "react";
import {HorariosWorkspace} from "@/components/escola/horarios/HorariosWorkspace";
import {HorarioWizard} from "@/components/escola/horarios/HorarioWizard";
import {ModalShell} from "@/components/ui/ModalShell";
import {invalidateSetupStateCache} from "@/lib/setupStateClient";
import {timetablePeersOfGrade} from "@/lib/horarios/timetable-roster";
import {formatHorarioTurmaNome} from "@/utils/formatters";
import DirectorTimetableEditor from "./DirectorTimetableEditor";

type Turma=ComponentProps<typeof HorariosWorkspace>["turmas"][number]&{updated_at?:string|null};
type Permissions={assign:boolean;replace:boolean;syncTimetable:boolean;canEdit:boolean;canManageCurriculum:boolean;fillLoads:boolean};
type Snapshot={year:{id:string};items:Turma[];permissions:Permissions};

/**
 * O único montador de horários. Todas as entradas (página, painel, lista de
 * turmas e resolução de pendências) abrem este; muda só onde aparece.
 * `modal`: a turma abre por cima da lista. Sem ele, abre no lugar da lista.
 * `onClose`: abre directamente a turma pedida, sem lista.
 */
export default function DirectorTimetableModalWorkspace({escolaId,closeGuardRef,modal=false,initialTurmaId=null,initialSetup=false,pendingIds,onClose,onUpdated,onSetupClosed}:{
 escolaId:string;closeGuardRef?:MutableRefObject<(()=>boolean)|null>;modal?:boolean;initialTurmaId?:string|null;initialSetup?:boolean;
 pendingIds?:readonly string[];onClose?:()=>void;onUpdated?:()=>void;onSetupClosed?:()=>void}){
 const [snapshot,setSnapshot]=useState<Snapshot|null>(null);
 const [error,setError]=useState<string|null>(null);
 const [loading,setLoading]=useState(true);
 const [selected,setSelected]=useState<string|null>(initialTurmaId);
 const [setup,setSetup]=useState(initialSetup);
 const [setupBusy,setSetupBusy]=useState(false);
 const [closeWarning,setCloseWarning]=useState(false);
 const [revision,setRevision]=useState(0);
 const ownGuard=useRef<(()=>boolean)|null>(null);
 const guard=closeGuardRef??ownGuard;
 const trigger=useRef<HTMLElement|null>(null);
 const reload=useCallback(()=>setRevision(v=>v+1),[]);
 useEffect(()=>{
  const controller=new AbortController();setLoading(true);setError(null);
  fetch(`/api/escolas/${encodeURIComponent(escolaId)}/horarios/overview`,{cache:"no-store",signal:controller.signal})
  .then(async response=>{
    const body=await response.json();
    if(!response.ok||!body.ok||typeof body.year?.id!=="string"||!Array.isArray(body.items))throw new Error(body.error||"Horários indisponíveis.");
    const granted=(key:keyof Permissions)=>body.permissions?.[key]===true;
    if(!controller.signal.aborted)setSnapshot({year:body.year,items:body.items,permissions:{assign:granted("assign"),replace:granted("replace"),syncTimetable:granted("syncTimetable"),canEdit:granted("canEdit"),canManageCurriculum:granted("canManageCurriculum"),fillLoads:granted("fillLoads")}});
  // Um quadro aberto não se perde por a lista não ter respondido.
  }).catch(e=>{if(!controller.signal.aborted)setError(e instanceof Error?e.message:"Horários indisponíveis.");})
  .finally(()=>{if(!controller.signal.aborted)setLoading(false);});
  return()=>controller.abort();
 },[escolaId,revision]);
 useEffect(()=>{
  if(!setup)return;
  guard.current=()=>setupBusy;
  return()=>{guard.current=null;};
 },[setup,setupBusy,guard]);
 const canEdit=snapshot?.permissions.canEdit===true;
 const roster=(snapshot?.items??[]).filter(t=>!pendingIds||pendingIds.includes(t.id)&&t.horario_status!=="publicado");
 const turma=snapshot?.items.find(t=>t.id===selected);
 const leave=(next:string|null)=>{
  if(guard.current?.()){setCloseWarning(true);return;}
  setCloseWarning(false);
  if(next===null&&onClose){onClose();return;}
  setSelected(next);
 };
 const openTurma=(id:string)=>{trigger.current=document.activeElement instanceof HTMLElement?document.activeElement:null;setCloseWarning(false);setSelected(id);};
 const saved=()=>{reload();onUpdated?.();};
 const openSetup=()=>{trigger.current=document.activeElement instanceof HTMLElement?document.activeElement:null;setSetup(true);};
 const closeSetup=()=>{
  if(setupBusy)return;
  setSetup(false);invalidateSetupStateCache(escolaId);reload();onSetupClosed?.();
 };
 const restoreFocus=()=>{if(trigger.current?.isConnected)trigger.current.focus({preventScroll:true});trigger.current=null;};
 const nextTurma=roster.find(t=>t.id!==selected&&(t.horario_status==="rascunho"||t.horario_status==="sem_horario"));
 const title=turma?formatHorarioTurmaNome(turma):"Quadro de horários";
 const editor=turma&&snapshot&&(canEdit
  ?<DirectorTimetableEditor key={snapshot.year.id+":"+turma.id} schoolId={escolaId} yearId={snapshot.year.id} turmaId={turma.id} closeGuardRef={guard} onSaved={saved} initialOpen compact
    title={modal?undefined:title} onBack={modal?undefined:()=>leave(null)} initialRoom={turma.sala??null} initialRoomUpdatedAt={turma.updated_at??null}
    canAssignTeachers={snapshot.permissions.assign} canReplaceTeachers={snapshot.permissions.replace} canSyncTeacherAssignments={snapshot.permissions.syncTimetable} canFillLoads={snapshot.permissions.fillLoads}
    curriculumScope={snapshot.permissions.canManageCurriculum&&turma.curso_id&&turma.classe_id?{courseId:turma.curso_id,classId:turma.classe_id}:undefined}
    peers={timetablePeersOfGrade(snapshot.items,turma.id).map(t=>({id:t.id,nome:formatHorarioTurmaNome(t)}))}
    nextTurma={!onClose&&nextTurma?{id:nextTurma.id,nome:formatHorarioTurmaNome(nextTurma)}:null} onOpenTurma={id=>leave(id)} pendingIds={pendingIds}/>
  :<div className="flex flex-wrap items-center gap-3">{!modal&&<><button type="button" className="min-h-11 text-sm font-semibold text-klasse-green underline" onClick={()=>leave(null)}>Voltar às turmas</button><h3 className="text-base font-semibold">{title}</h3></>}<p className="text-sm text-muted-foreground">Consulta do horário.</p></div>);
 const wizard=<HorarioWizard escolaId={escolaId} onFinish={closeSetup} onBusyChange={setSetupBusy} embedded/>;
 const list=<HorariosWorkspace turmas={roster} loading={loading&&!snapshot} error={error} onRefresh={reload} readOnly={!canEdit} onOpen={openTurma} onConfigure={canEdit?openSetup:undefined}/>;
 if(!modal){
  if(setup)return <section className="space-y-3">
   <div className="flex items-center justify-between gap-3"><h3 className="font-semibold text-klasse-green">Configurar tempos e salas</h3><button type="button" className="min-h-11 rounded-xl border border-border px-3 text-sm font-medium disabled:opacity-50" disabled={setupBusy} onClick={closeSetup}>Voltar</button></div>
   {wizard}
  </section>;
  return editor||list;
 }
 return <>
  {!onClose&&list}
  {selected&&<ModalShell open size="workspace" mobileFullscreen title={title} onClose={()=>leave(null)} onRestoreFocus={restoreFocus}
    footer={closeWarning?<p role="status" className="text-sm">Conclua ou cancele a operação aberta antes de fechar.</p>:undefined}>
    {editor||(loading?<p role="status" className="text-sm">A carregar horário…</p>
     :<div role="alert" className="flex flex-wrap items-center gap-3 text-sm"><span>{error??"Esta turma não está disponível no ano lectivo activo."}</span><button type="button" className="min-h-11 font-semibold underline" onClick={reload}>Tentar novamente</button></div>)}
  </ModalShell>}
  {setup&&<ModalShell open size="wide" title="Configurar tempos e salas" onClose={closeSetup} closeDisabled={setupBusy} onRestoreFocus={restoreFocus}>{wizard}</ModalShell>}
 </>;
}
