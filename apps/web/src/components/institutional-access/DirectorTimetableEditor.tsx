"use client";

import {useEffect,useMemo,useRef,useState,type MutableRefObject} from "react";
import {CalendarDays,RefreshCw} from "lucide-react";
import {TimetableEditingTools,firstTimetableConflict,TimetableUndoRedo,TimetableCopyDialog,TimetableHistoryDialog,TimetableSummary,TimetableMoreOptions,TimetableActionBar} from "@/components/escola/horarios/TimetableEditingTools";
import {jointPublishLines,postJointDraft,readJointDraft,type JointDraftState} from "@/lib/horarios/shared-lesson-draft";
import {SharedLessonPreviewPanel} from "@/components/escola/horarios/SharedLessonPreviewPanel";
import {jointTurmaLabel,withoutSameShift} from "@/lib/horarios/shared-lesson-peers";
import {timetablePeersOfGrade} from "@/lib/horarios/timetable-roster";
import {teacherBusyMap} from "@/lib/horarios/teacher-occupancy";
import {useTeacherOccupancy} from "@/hooks/useTeacherOccupancy";
import type {SharedLessonCell} from "@/lib/horarios/shared-lesson-cell";
import {ImportHorarioDialog} from "@/components/escola/horarios/ImportHorarioDialog";
import {downloadHorarioTurmaPdf} from "@/lib/horarios/downloadHorarioTurmaPdf";
import {SchedulerBoard,TimetableEditorActions,TimetableBreakDragHandle,type SchedulerAula,type JointCellMode,type OutsideTime} from "@/components/escola/horarios/SchedulerBoard";
import {readTimetableEditor,readTimetableVersionItems,saveTimetableRevision,TimetableEditorError,timetableSource,canAssignInPublishedTimetable,canFirstAssignWithSavedDraft,canReplaceInFirstDraft,canReplaceWithSyncedDraft,copyTimetableDistribution,readTimetableCopyCandidates,type TimetableHistoryEntry,type TimetableRevision,type TimetableEditorSnapshot as Snapshot} from "@/lib/horarios/timetable-editor-contract";
import {diffTimetablePublication,timetablePublicationImpactLines,timetablePublicationLine,type TimetablePublicationDiff} from "@/lib/horarios/timetable-publication-state";
import {ProfessorTurmaHorario} from "@/components/professor/ProfessorTurmaHorario";
import {useTimetableActorBoundary} from "@/hooks/useTimetableActorBoundary";
import {useTimetableDraftPersistence} from "@/hooks/useTimetableDraftPersistence";
import {useOfflineStatus} from "@/hooks/useOfflineStatus";
import {ExceptionalTimeQuickEditor} from "@/components/escola/horarios/ExceptionalTimeQuickEditor";
import {ShiftSlotsQuickEditor} from "@/components/escola/horarios/ShiftSlotsQuickEditor";
import {TimetableProposals} from "@/components/shared/TimetableProposals";
import {RoomQuickEditor} from "@/components/escola/horarios/RoomQuickEditor";
import {TeachingLoadQuickEditor} from "@/components/escola/horarios/TeachingLoadQuickEditor";
import {assignmentTurmaLabel} from "@/lib/professores/joint-assignment";
import {TeacherAssignmentQuickPicker} from "@/components/professores/TeacherAssignmentQuickPicker";
import { SubjectWindowQuickEditor } from "@/components/escola/horarios/SubjectWindowQuickEditor";
import {elsewhereSlots,planElsewhere} from "@/lib/horarios/elsewhere-slots";
import { normalizarJanela,slotPermitidoParaDisciplina,TURNO_OPOSTO,type TurnoId } from "@/lib/horarios/janela-disciplina";
import { StepSlots } from "@/components/escola/horarios/wizard/StepSlots";
import {TimetablePendingActions} from "@/components/escola/horarios/TimetablePendingActions";
import {recoverTimetableEdits,rebindConfirmedTeachers} from "@/lib/horarios/recover-timetable-edits";
import {generateTimetableDraft,regenerateConfirmation,TimetableGenerationError,type TimetablePending} from "@/lib/horarios/generate-timetable-draft";
import {readBoardTimeSlots} from "@/components/escola/horarios/BoardBreakControl";
import {BoardDayTimeEdit,boardTimeDay,saveBoardDayTime} from "@/components/escola/horarios/BoardDayTimeEdit";
import {sameBoardDay,type BoardTimeEdit} from "@/lib/horarios/board-time-plan";
import {type BreakSlot} from "@/lib/horarios/move-break";
import {useConfirm} from "@/components/feedback/FeedbackSystem";
import {pedagogicalSchedulerAdapter,applyPedagogicalGrid,type PedagogicalLesson as Lesson,type PedagogicalSlot} from "@/lib/horarios/pedagogical-scheduler-adapter";
import {slotsOverlap} from "@/lib/horarios/temporal-conflicts";

const secondary="inline-flex items-center justify-center gap-2 rounded-xl border border-border min-h-11 px-3 py-2 text-sm font-medium disabled:opacity-50";

type TimetableOverviewRow=NonNullable<Parameters<typeof jointTurmaLabel>[0]>&{id:string;classe_id?:string|null};
async function readTimetableOverviewRoster(schoolId:string,yearId:string,signal?:AbortSignal):Promise<TimetableOverviewRow[]>{
 const response=await fetch(`/api/escolas/${encodeURIComponent(schoolId)}/horarios/overview`,{cache:"no-store",signal});
 const body=await response.json();
 if(!response.ok||!body.ok||body.year?.id!==yearId||!Array.isArray(body.items))return [];
 return body.items.filter((row:TimetableOverviewRow)=>typeof row?.id==="string");
}
async function readTurmaLabels(schoolId:string,yearId:string,ids:ReadonlySet<string>,signal?:AbortSignal):Promise<Record<string,string>>{
 const rows=await readTimetableOverviewRoster(schoolId,yearId,signal),labels:Record<string,string>={};
 for(const row of rows)if(ids.has(row.id))labels[row.id]=jointTurmaLabel(row);
 return labels;
}

export default function DirectorTimetableEditor({schoolId,yearId,turmaId,onSaved,closeGuardRef,canAssignTeachers=false,canReplaceTeachers=false,canSyncTeacherAssignments=false,onResolveCurriculum,curriculumScope,initialOpen=false,initialRoom=null,initialRoomUpdatedAt=null,title,onBack,compact=false,canFillLoads=false,peers:providedPeers,nextTurma,onOpenTurma,pendingIds}:{schoolId:string;yearId:string;turmaId:string;onSaved:()=>void;closeGuardRef?:MutableRefObject<(()=>boolean)|null>;canAssignTeachers?:boolean;canReplaceTeachers?:boolean;canSyncTeacherAssignments?:boolean;onResolveCurriculum?:(id:string)=>void;curriculumScope?:{courseId:string;classId:string};initialOpen?:boolean;initialRoom?:string|null;initialRoomUpdatedAt?:string|null;title?:string;onBack?:()=>void;compact?:boolean;
 canFillLoads?:boolean;peers?:readonly {id:string;nome:string}[];nextTurma?:{id:string;nome:string}|null;onOpenTurma?:(id:string)=>void;
 /** Resolução guiada: só primeiras publicações destas turmas. */
 pendingIds?:readonly string[]}){
 const [open,setOpen]=useState(initialOpen);
 const openedInitially=useRef(false);
 const {online}=useOfflineStatus();
 const [snapshot,setSnapshot]=useState<Snapshot|null>(null);
 const [jointDraft,setJointDraft]=useState<JointDraftState|null>(null);
 const [jointUnread,setJointUnread]=useState(false);
 const actorChanged=useTimetableActorBoundary(snapshot?.actor_id);
 const [items,setItems]=useState<Lesson[]>([]);
 // The institutional roster is paginated; exceptional shared times need the same full,
 // tenant-bound active-year roster as the other entry points. Reuse the label read.
 const [rosterState,setRosterState]=useState<{scope:string;rows:TimetableOverviewRow[]}|null>(null);
 const jointPeerSignature=[...new Set([...items.flatMap(i=>i.aula_conjunta_turma_id?[i.aula_conjunta_turma_id]:[]),
   ...(snapshot?.joint_candidates??[]).filter(p=>p.joint_with_current).map(p=>p.turma_id),
   ...(jointDraft?.links??[]).map(p=>p.turma_id),...(jointDraft?.publicar??[]).filter(p=>p.turma_id!==turmaId).map(p=>p.turma_id)])].sort().join(",");
 const rosterScope=open&&!actorChanged&&snapshot?.actor_id&&snapshot.school_id
   ?JSON.stringify([snapshot.school_id,yearId,turmaId,snapshot.actor_id]):null;
 const needRoster=providedPeers===undefined||!!jointPeerSignature;
 useEffect(()=>{
   if(!rosterScope||!needRoster||!online)return;
   const controller=new AbortController();
   const [scopeSchool,scopeYear]=JSON.parse(rosterScope) as string[];
   void readTimetableOverviewRoster(scopeSchool!,scopeYear!,controller.signal)
     .then(rows=>{if(!controller.signal.aborted)setRosterState({scope:rosterScope,rows});}).catch(()=>{/* No unverified peers. */});
   return ()=>controller.abort();
 },[rosterScope,needRoster,online]);
 const rosterRows=rosterScope&&rosterState?.scope===rosterScope?rosterState.rows:null;
 const jointRosterLabels=useMemo(()=>Object.fromEntries((rosterRows??[]).map(row=>[row.id,jointTurmaLabel(row)])),[rosterRows]);
 const peers=useMemo(()=>providedPeers??timetablePeersOfGrade(rosterRows??[],turmaId).map(row=>({id:row.id,nome:jointTurmaLabel(row)})),[providedPeers,rosterRows,turmaId]);
 const occupancy=useTeacherOccupancy(online&&!actorChanged?snapshot?.school_id??schoolId:null,turmaId,yearId,snapshot&&snapshot.revision+":"+snapshot.subjects.map(s=>s.professor_id??"").join());
 // Nome completo da turma, com curso e turno; o nome gravado só serve se nada mais chegou.
 const occupancyNames=useMemo(()=>new Map((occupancy?.turmas??[]).map(row=>[row.id,jointTurmaLabel(row)])),[occupancy]);
 const knownTurmaName=(id:string)=>jointRosterLabels[id]??occupancyNames.get(id);
 const fullTurmaName=(id:string,stored?:string|null)=>knownTurmaName(id)??(stored?assignmentTurmaLabel(stored):"outra turma");
 const [busy,setBusy]=useState(false);
 const [generating,setGenerating]=useState(false);
 const [publishing,setPublishing]=useState(false);
 const confirm=useConfirm();
 const [message,setMessage]=useState("");
 const [failed,setFailed]=useState(false);
 const [stale,setStale]=useState(false);
 const [dirty,setDirty]=useState(false);
 const [pending,setPending]=useState<TimetablePending[]>([]);
 const [issue,setIssue]=useState<{code?:string;message:string}|null>(null);
 const [undo,setUndo]=useState<Lesson[][]>([]);
 const [redo,setRedo]=useState<Lesson[][]>([]);
 const [importOpen,setImportOpen]=useState(false);
 const [copyOpen,setCopyOpen]=useState(false);
 const [copyCandidates,setCopyCandidates]=useState<{id:string;nome:string}[]>([]);
 const [copyError,setCopyError]=useState<string|null>(null);
 const [historyOpen,setHistoryOpen]=useState(false);
 const [history,setHistory]=useState<TimetableHistoryEntry[]>([]);
 const [historyError,setHistoryError]=useState<string|null>(null);
 const [publishedProof,setPublishedProof]=useState(false);
 const [showPublishedDetails,setShowPublishedDetails]=useState(false);
 const [previewProfessor,setPreviewProfessor]=useState(false);
 const lock=useRef(false);
 const [teacherResolution,setTeacherResolution]=useState<{id:string;slotKey?:string}|null>(null);
 const [loadResolution,setLoadResolution]=useState<string|null>(null);
 const [loadBusy,setLoadBusy]=useState(false);
 const [roomOpen,setRoomOpen]=useState(false);
 const [roomBusy,setRoomBusy]=useState(false);
 const [roomName,setRoomName]=useState(initialRoom);
 const [roomUpdatedAt,setRoomUpdatedAt]=useState(initialRoomUpdatedAt);
 const defaultRoomId=snapshot?.rooms.find(r=>r.nome===roomName)?.id??null;
 const [slotsTarget,setSlotsTarget]=useState<{turno?:TurnoId;day?:number;slotId?:string}|null>(null);
 const [windowSubject,setWindowSubject]=useState<{id:string;cursoMatrizId:string;disciplina:string;janelaHorario?:string|null}|null>(null);
 const [windowBusy,setWindowBusy]=useState(false);
 const [slotsBusy,setSlotsBusy]=useState(false);
 const [shiftOpen,setShiftOpen]=useState(false);
 const [toolBusy,setToolBusy]=useState(false);
 const [proposalsOpen,setProposalsOpen]=useState(false);
 const [acceptedProposal,setAcceptedProposal]=useState<string|null>(null);
 const [sharedLessonCell,setSharedLessonCell]=useState<SharedLessonCell|null>(null);
 const sharedLessonTrigger=useRef<{key:string;mode:JointCellMode;element:HTMLElement|null}|null>(null);
 const sharedLessonBoard=useRef<HTMLDivElement|null>(null);
 const [boardTimeSlots,setBoardTimeSlots]=useState<BreakSlot[]>([]);
 const breakLock=useRef(false);
 const [inlineTime,setInlineTime]=useState<{key:string;mode:"start"|"duration"|"break";afterId?:string|null}|null>(null);
 const [timeUndo,setTimeUndo]=useState<{before:BreakSlot[];after:BreakSlot[]}|null>(null);
 const quickOpen=!!(teacherResolution||loadResolution||loadBusy||roomOpen||roomBusy||slotsTarget||slotsBusy||shiftOpen||toolBusy||windowSubject||windowBusy||sharedLessonCell);
 const canReplaceHere=canReplaceTeachers&&(canAssignInPublishedTimetable(snapshot,dirty)||canReplaceInFirstDraft(snapshot,dirty)||canReplaceWithSyncedDraft(snapshot,dirty,canSyncTeacherAssignments));
 const canFirstAssignHere=canAssignTeachers&&!!snapshot&&(dirty||canAssignInPublishedTimetable(snapshot,dirty)||canFirstAssignWithSavedDraft(snapshot,dirty));
 const canResolveTeachers=(canFirstAssignHere||canReplaceHere)&&!stale&&!actorChanged;
 useEffect(()=>{if(!canResolveTeachers)setTeacherResolution(null);},[canResolveTeachers]);
 const requestTeacherAssignment=async(id:string,slotKey?:string)=>{
   if(busy||stale||quickOpen||!canResolveTeachers||!persistence.ready||!online||actorChanged)return;
   const subject=snapshot?.subjects.find(s=>s.id===id);
   if(!subject?.curso_matriz_id){setMessage("Disciplina sem vínculo curricular. Reveja o currículo.");return;}
   if(subject.professor_id?!canReplaceHere:!canFirstAssignHere)return;
   // The canonical assignment preview reads persisted slots. Flush silently, not a separate user step.
   if(dirty&&!await save(false,true))return;
   setTeacherResolution({id:subject.curso_matriz_id,slotKey});
 };
 const scope={schoolId,turmaId,yearId};
 async function load(preserve=false){
   if(lock.current)return;
   lock.current=true;setBusy(true);setMessage("");setFailed(false);setPublishedProof(false);setPreviewProfessor(false);
   try{
     const [data,configuredTimes]=await Promise.all([readTimetableEditor(scope),readBoardTimeSlots(schoolId)]);
     let next=data.items,changed=false;
     if(preserve&&snapshot){
       const recovered=recoverTimetableEdits(snapshot.items,items,data);
       if(data.revision!==snapshot.revision)setStale(true);
       if(recovered.conflicts.length&&!(await confirm({title:"Rever alterações concorrentes?",message:recovered.conflicts.length+" tempo(s) também foram alterados por outro responsável. Manter as suas alterações nesses tempos? As restantes alterações serão preservadas.",confirmLabel:"Manter as minhas alterações"})))return;
       if(recovered.removed.length&&!(await confirm({title:"Actualizar configuração?",message:recovered.removed.length+" aula(s) têm tempos, disciplinas ou salas que já não existem. Retirar apenas essas aulas da edição? O horário oficial não será alterado.",confirmLabel:"Recuperar quadro"})))return;
       next=recovered.items;changed=recovered.dirty;
     }
     // A confirmed assignment is the source of teacher identity. Keep every
     // slot/room and never overwrite another curricular draft.
     const rebound=rebindConfirmedTeachers(next,data.subjects);
     changed=changed||rebound.changed;
     // Ligações por publicar só existem com rascunho; sem elas não há mais uma leitura.
     // Falhar a leitura não é o mesmo que não haver: publicar volta a perguntar.
     let unread=false;
     setJointDraft(data.draft_id?await readJointDraft({...scope,schoolId:data.school_id??schoolId}).catch(()=>{unread=true;return null;}):null);
     setJointUnread(unread);
     setSnapshot(data);setBoardTimeSlots(configuredTimes);setItems(rebound.items);setUndo([]);setRedo([]);setDirty(changed);setStale(false);setIssue(null);setPending([]);
     if(preserve)setMessage("Quadro actualizado. Reveja e publique quando estiver pronto.");
   }catch(e){setStale(true);setFailed(true);setMessage(e instanceof Error?e.message:"Quadro indisponível.");}
   finally{lock.current=false;setBusy(false);}
 }
 useEffect(()=>{if(initialOpen&&!openedInitially.current){openedInitially.current=true;void load();}},[initialOpen]);
 const subjects=new Map(snapshot?.subjects.map(s=>[s.id,s])??[]);
 const unavailable=!!snapshot&&items.some(i=>!snapshot.slots.some(s=>s.id===i.slot_id)||!subjects.has(i.disciplina_id)||!!i.sala_id&&!snapshot.rooms.some(r=>r.id===i.sala_id));
 const [elsewhereOpen,setElsewhereOpen]=useState(false);
 const [placeAfterLoad,setPlaceAfterLoad]=useState<{removed:string[];lessons:{slotId:string;subjectId:string}[]}|null>(null);
 // Turno oposto e sábado, mesmo sem tempos preparados: só aparecem quando pedidos.
 const freeElsewhere=snapshot?.turno_turma?elsewhereSlots(boardTimeSlots,snapshot.slots,snapshot.turno_turma):[];
 const boardWith=(more:typeof freeElsewhere)=>snapshot?pedagogicalSchedulerAdapter([
   ...snapshot.slots,...more,
   ...boardTimeSlots.filter(slot=>slot.is_intervalo&&slot.turno_id===snapshot.turno_turma&&!snapshot.slots.some(entry=>entry.id===slot.id)),
 ],items,snapshot.turno_turma):null;
 // Gerar, copiar e importar usam só os tempos que já existem.
 const realBoard=boardWith([]);
 const board=elsewhereOpen?boardWith(freeElsewhere):realBoard;
 // Um tempo fora do horário só conta enquanto tiver aula.
 const countsAsTime=(id:string)=>{const slot=snapshot?.slots.find(s=>s.id===id);return items.some(i=>i.slot_id===id)||!!slot&&!slot.disciplina_excepcional_id&&(!slot.turno_id||!homeTurno||slot.turno_id===homeTurno);};
 const firstOnlyDone=!!pendingIds&&!!snapshot?.official_id;
 const canEdit=!firstOnlyDone&&!!snapshot&&!!board&&snapshot.slots.length>0&&snapshot.subjects.length>0&&!stale&&!unavailable;
 // The installed editor supplies the selected class's home turn, not a guess
 // derived from whichever off-turn slot is first in the data.
 const homeTurno=snapshot?.turno_turma;
 const slotsById=new Map(snapshot?.slots.map(slot=>[slot.id,slot]));
 const slotIsAllowed=(slotId:string,subjectId:string)=>{
   const slot=slotsById.get(slotId),subject=subjects.get(subjectId);
   if(!slot||!subject)return false;
   // Older deployments return own-turn slots only. Never claim off-turn access on that shape.
   if(slot.disciplina_excepcional_id) return slot.disciplina_excepcional_id===subject.id;
   if(!homeTurno||!slot.turno_id)return normalizarJanela(subject.janela_horario)==="turno_da_turma";
   return slotPermitidoParaDisciplina({turno_id:slot.turno_id,dia_semana:slot.dia_semana},homeTurno,subject.janela_horario);
 };
 const slotIsRegular=(key:string,id:string)=>slotIsAllowed(board?.slotLookup[key]??"",id);
 const slotAllowsAula=(key:string,id:string)=>elsewhereOpen?subjects.has(id):slotIsRegular(key,id);
 // The cell keeps the discipline and occurrence; the canonical panel verifies peers and revisions.
 const sharedCellByKey=new Map<string,{cell:Omit<SharedLessonCell,"mode"|"initialPeerId">;peerId?:string;joinedPeerId?:string;legacyLinkVerified?:boolean}>();
 const jointLinks:Record<string,string[]>={};
 const jointActions:Record<string,{label:string;mode:JointCellMode}[]>={},conflictReasons:Record<string,string[]>={},conflictSlots:Record<string,boolean>={};
 for(const [key,slotId] of Object.entries(board?.slotLookup??{})){
   const lesson=items.find(i=>i.slot_id===slotId),slot=slotsById.get(slotId);
   const subject=lesson?subjects.get(lesson.disciplina_id):undefined;
   if(!lesson?.professor_id||!slot||!subject)continue;
   const peers=(snapshot?.joint_candidates??[]).filter(c=>c.slot_id===slotId&&c.disciplina_id===lesson.disciplina_id&&c.professor_id===lesson.professor_id);
   const joinedPeerId=lesson.aula_conjunta_turma_id??peers.find(peer=>peer.joint_with_current&&peer.sala_id===lesson.sala_id)?.turma_id;
   const draftLinks=(jointDraft?.links??[]).filter(link=>link.slot_id===slotId&&link.disciplina_id===lesson.disciplina_id);
   const peer=!joinedPeerId&&!draftLinks.length&&peers.length===1?peers[0]:undefined;
   if(peer){
     conflictSlots[key]=true;
     conflictReasons[key]=[`Professor ocupado na turma ${fullTurmaName(peer.turma_id,peer.turma_nome)} às ${slot.inicio.slice(0,5)}`];
   }
   const linkedIds=new Set([...peers.filter(p=>p.sala_id===lesson.sala_id&&(p.joint_with_current||p.turma_id===joinedPeerId)).map(p=>p.turma_id),...(joinedPeerId?[joinedPeerId]:[]),...draftLinks.map(link=>link.turma_id)]);
   if(linkedIds.size)jointLinks[key]=[...linkedIds].map(id=>withoutSameShift(fullTurmaName(id,peers.find(p=>p.turma_id===id)?.turma_nome),homeTurno));
   if(!canEdit||!online)continue;
   sharedCellByKey.set(key,{cell:{subjectId:subject.id,subjectName:subject.nome,slotId,day:slot.dia_semana,start:slot.inicio,end:slot.fim,
     suggestedPeerIds:[...new Set(peers.filter(p=>p.turma_id!==joinedPeerId&&!p.joint_with_current).map(p=>p.turma_id))],
     professorId:lesson.professor_id, professorName:subject.professor_id===lesson.professor_id?subject.professor??undefined:undefined,
     roomId:lesson.sala_id??undefined,roomName:snapshot?.rooms.find(r=>r.id===lesson.sala_id)?.nome,
   },peerId:peer?.turma_id,joinedPeerId,
     legacyLinkVerified:!!lesson.aula_conjunta_turma_id&&peers.some(p=>p.turma_id===lesson.aula_conjunta_turma_id&&p.sala_id===lesson.sala_id)});
   jointActions[key]=[{label:"Juntar com outra turma",mode:"join"}];
   if(joinedPeerId||draftLinks.length)jointActions[key].push({label:"Separar",mode:"separate"});
 }
 // Canonical joint actions publish themselves. Only flag a new local legacy
 // link, never an already published link carried in an unrelated draft.
 const jointDraftFeedbackSlot=dirty?Object.entries(board?.slotLookup??{}).find(([,slotId])=>{
   const working=items.find(item=>item.slot_id===slotId);
   return !!working?.aula_conjunta_turma_id&&!snapshot?.items.some(item=>item.slot_id===slotId
     &&item.disciplina_id===working.disciplina_id&&item.aula_conjunta_turma_id===working.aula_conjunta_turma_id);
 })?.[0]??null:null;
 const teacherBusy=teacherBusyMap({occupancy,turmaId,slotLookup:board?.slotLookup??{},slots:new Map([...slotsById,...freeElsewhere.map(slot=>[slot.id,slot] as const)]),
   subjects:(snapshot?.subjects??[]).map(s=>({id:s.id,professorId:s.professor_id})),candidates:snapshot?.joint_candidates});
 // Juntar pede um tempo comum às turmas; num tempo por criar só se diz onde o professor está.
 for(const [key,bySubject] of Object.entries(teacherBusy))for(const [id,busyAt] of Object.entries(bySubject))if(busyAt.join&&!slotIsRegular(key,id))bySubject[id]={label:busyAt.label};
 const openConflicts={...conflictSlots};
 for(const [key,bySubject] of Object.entries(teacherBusy)){
   const subjectId=board?.grid[key];
   if(subjectId&&!jointLinks[key]?.length&&bySubject[subjectId])openConflicts[key]=true;
 }
 const conflictCount=Object.keys(openConflicts).length;
 // The local link is the installed draft contract; publication revalidates the pair.
 function placeJointLesson(key:string,subjectId:string){
   const slotId=board?.slotLookup[key],join=teacherBusy[key]?.[subjectId]?.join;
   if(!slotId||!join||busy||stale||quickOpen||!canEdit||lock.current||!persistence.ready||actorChanged||!slotIsAllowed(slotId,subjectId))return;
   const current=items.find(i=>i.slot_id===slotId);
   if(current&&current.disciplina_id!==subjectId)return;
   editItems([...items.filter(i=>i!==current),{slot_id:slotId,disciplina_id:subjectId,professor_id:join.professorId,sala_id:join.roomId,aula_conjunta_turma_id:join.turmaId}]);
 }
 // Juntar logo após editar: o pedido fica à espera da gravação, também da automática.
 const [reopenJoin,setReopenJoin]=useState<string|null>(null);
 function isDraftJoint(key:string){
   const slotId=board?.slotLookup[key],lesson=items.find(i=>i.slot_id===slotId);
   const links=(jointDraft?.links??[]).filter(link=>link.slot_id===slotId&&link.disciplina_id===lesson?.disciplina_id);
   return !!jointDraft&&!links.some(link=>link.grupo)&&(links.length>0||
     !!lesson?.aula_conjunta_turma_id&&!(snapshot?.joint_candidates??[]).some(c=>c.slot_id===slotId&&c.turma_id===lesson.aula_conjunta_turma_id));
 }
 async function separateDraft(key:string){
   const slotId=board?.slotLookup[key],lesson=items.find(i=>i.slot_id===slotId);
   if(!slotId||!lesson||!snapshot?.actor_id||busy||stale||quickOpen||!canEdit||!online||!persistence.ready||actorChanged||lock.current)return;
   if(dirty&&!await save(false,true))return;
   lock.current=true;setBusy(true);
   const school=snapshot.school_id??schoolId;
   let failure="";
   try{
     const fresh=await readJointDraft({...scope,schoolId:school});
     if(!fresh)throw new Error("Não foi possível separar. Tente novamente.");
     await postJointDraft(school,{acao:"rascunho_separar",expected_school_id:school,expected_actor_id:snapshot.actor_id,ano_letivo_id:yearId,
       turma_id:turmaId,disciplina_id:lesson.disciplina_id,slot_id:slotId,revisoes:fresh.revisoes});
   }catch(e){failure=e instanceof Error?e.message:"Não foi possível separar.";}
   finally{lock.current=false;setBusy(false);}
   await load();
   setFailed(!!failure);setMessage(failure||"Turma separada.");
 }
 function openSharedLesson(key:string,requested:JointCellMode="join",flushed=false){
   const draftJoint=requested!=="join"&&isDraftJoint(key);
   const mode=requested==="edit"?draftJoint?"join":"separate":requested;
   if(requested==="separate"&&draftJoint){void separateDraft(key);return;}
   // Guarda o que ainda não foi guardado, para juntar o que está no ecrã.
   if(mode==="join"&&dirty&&!flushed){
     if(stale||quickOpen||!canEdit||!online||!persistence.ready||actorChanged)return;
     setReopenJoin(key);
     if(!lock.current)void save(false,true).then(saved=>{if(!saved)setReopenJoin(null);});
     return;
   }
   if(busy||stale||quickOpen||!canEdit||!online||!persistence.ready||actorChanged)return;
   const selected=sharedCellByKey.get(key);
   if(!selected||(mode==="separate"&&!selected.joinedPeerId))return;
   sharedLessonTrigger.current={key,mode,element:document.activeElement instanceof HTMLElement?document.activeElement:null};
   setSharedLessonCell({...selected.cell,mode,editGroup:requested==="edit",initialPeerId:mode==="separate"?selected.joinedPeerId:selected.peerId,legacyLinkVerified:mode==="separate"&&selected.legacyLinkVerified});
 }
 function unlinkVerifiedLegacyLesson(){
   const cell=sharedLessonCell;
   if(!cell?.legacyLinkVerified||!cell.initialPeerId||dirty||busy||stale||!canEdit||!persistence.ready||actorChanged)return false;
   const current=items.find(i=>i.slot_id===cell.slotId&&i.disciplina_id===cell.subjectId);
   if(current?.aula_conjunta_turma_id!==cell.initialPeerId)return false;
   editItems(items.map(i=>i===current?{...i,aula_conjunta_turma_id:null}:i));
   closeSharedLesson();
   return true;
 }
 function closeSharedLesson(){
   setSharedLessonCell(null);
 }
 // Gravou mas a releitura falhou: o painel ficaria preso no quadro bloqueado.
 useEffect(()=>{if(stale)setSharedLessonCell(null);},[stale]);
 // Day-view cells remove their action while the joint panel owns interaction.
 // Resolve the new DOM button after React restores the board, not a stale node.
 useEffect(()=>{
   if(sharedLessonCell||quickOpen||busy)return;
   const request=sharedLessonTrigger.current,grid=sharedLessonBoard.current;
   if(!request||!grid)return;
   sharedLessonTrigger.current=null;
   const candidates=Array.from(grid.querySelectorAll<HTMLButtonElement>("button[data-joint-slot]"))
     .filter(button=>button.dataset.jointSlot===request.key&&!button.disabled&&button.getClientRects().length>0);
   const attached=request.element?.isConnected&&candidates.some(button=>button===request.element)?request.element:null;
   (attached??candidates.find(button=>button.dataset.jointMode===request.mode)??candidates[0]??grid).focus({preventScroll:true});
 },[sharedLessonCell,quickOpen,busy]);
 const readyForSetup=async()=>{
   if(!online||busy||stale||quickOpen||!persistence.ready)return false;
   if(dirty&&!await save(false,true))return false;
   return true;
 };
 const saveInlineTime=async(previous:BreakSlot[],edit:BoardTimeEdit,restore?:BreakSlot[])=>{
   if(breakLock.current)return false;
   breakLock.current=true;
   try{
     if(!await readyForSetup())throw new Error("Aguarde a gravação do rascunho e tente de novo.");
     setSlotsBusy(true);
     const next=await saveBoardDayTime(snapshot?.school_id??schoolId,previous,edit,restore);
     setTimeUndo(edit.kind==="restore"?null:next);
     await load(true);onSaved();
     return true;
   }finally{setSlotsBusy(false);breakLock.current=false;}
 };
 const renderInlineTime=(key:string,day:string,anchor:BreakSlot)=>{
   if(inlineTime?.key!==key)return null;
   return <BoardDayTimeEdit key={key+":"+inlineTime.mode+":"+inlineTime.afterId} day={day} anchor={anchor} mode={inlineTime.mode}
     afterId={inlineTime.afterId} disabled={timeDisabled} slots={boardTimeSlots}
     onSave={saveInlineTime} onClose={()=>setInlineTime(null)}/>;
 };
 const dayStart=(day:string)=>{
   const index=["Segunda","Terça","Quarta","Quinta","Sexta","Sábado"].indexOf(day)+1;
   const anchor=boardTimeSlots.filter(slot=>slot.turno_id===homeTurno&&slot.dia_semana===index).sort((a,b)=>a.ordem-b.ordem)[0];
   if(!anchor)return null;
   const key="start:"+day;
   return <div className="min-w-0">
     <button type="button" disabled={timeDisabled} className="min-h-11 text-xs text-muted-foreground underline disabled:opacity-50" aria-label={`Alterar início de ${day}`}
       onClick={()=>setInlineTime({key,mode:"start"})}>Início {anchor.inicio.slice(0,5)}</button>
     {renderInlineTime(key,day,anchor)}
   </div>;
 };
 const dropBoardBreak=(source:string,target:string)=>{
   if(!board||timeDisabled)return;
   const pause=boardTimeSlots.find(s=>s.id===board.breakLookup[source]);
   const after=boardTimeSlots.find(s=>s.id===board.slotLookup[target]);
   if(!pause||!after||after.is_intervalo||pause.turno_id!==after.turno_id||pause.dia_semana!==after.dia_semana)return;
   setInlineTime({key:source,mode:"break",afterId:after.id});
 };
 const undoInlineTime=async()=>{
   if(!timeUndo)return;
   const current=boardTimeDay(boardTimeSlots,timeUndo.after[0]);
   if(!sameBoardDay(current,timeUndo.after)){setTimeUndo(null);setMessage("Os tempos mudaram desde a última alteração. Não foi desfeita.");return;}
   try{await saveInlineTime(timeUndo.after,{kind:"restore"},timeUndo.before);}
   catch(e){setMessage(e instanceof Error?e.message:"Não foi possível desfazer os tempos.");setFailed(true);}
 };
 const prepareSubjectTime=(aula:SchedulerAula,day:string)=>{
   if(!homeTurno)return null;
   const window=normalizarJanela(aula.janelaHorario);
   if(window==="sabado")return {label:"Preparar tempos de sábado",onClick:async()=>{if(await readyForSetup())setSlotsTarget({turno:homeTurno,day:6});}};
   const other=TURNO_OPOSTO[homeTurno];
   if(window!=="turno_oposto"||!other)return null;
   return {label:other==="tarde"?"Preparar tempos da tarde":"Preparar tempos da manhã",onClick:async()=>{
     if(await readyForSetup())setSlotsTarget({turno:other,day:(["Segunda","Terça","Quarta","Quinta","Sexta"].indexOf(day)+1)||1});
   }};
 };
 const configureSubjectWindow=(aula:SchedulerAula)=>{
   if(!homeTurno||!aula.cursoMatrizId||!/^educacao\s+fisica$/i.test(aula.disciplina.normalize("NFD").replace(/[\u0300-\u036f]/g,"").trim()))return null;
   return async()=>{if(await readyForSetup()&&aula.cursoMatrizId)setWindowSubject({...aula,cursoMatrizId:aula.cursoMatrizId});};
 };
 function editItems(next:Lesson[]){
   if(!persistence.ready)return;
   if(JSON.stringify(next)===JSON.stringify(items))return;
   setUndo(old=>[...old.slice(-49),items]);setRedo([]);setItems(next);setDirty(true);setPublishedProof(false);setPreviewProfessor(false);
 }
 // Outro turno ou sábado: cria no servidor o tempo desta turma e disciplina e
 // põe lá a aula. Repetir devolve o mesmo tempo, sem duplicar.
 async function placeElsewhere(plan:ReturnType<typeof planElsewhere>,written?:PedagogicalSlot):Promise<string|null>{
   if(!snapshot||!await readyForSetup())return "Aguarde a gravação do rascunho e tente de novo.";
   setToolBusy(true);
   try{
     const lessons=[...plan.placed];
     for(const {slotId,subjectId} of plan.created){
       const slot=written?.id===slotId?written:slotsById.get(slotId)??freeElsewhere.find(s=>s.id===slotId);
       if(!slot?.turno_id)throw new Error("Este tempo já não está disponível.");
       const response=await fetch(`/api/escolas/${encodeURIComponent(snapshot.school_id??schoolId)}/horarios/tempos-especiais`,{method:"POST",headers:{"Content-Type":"application/json"},
         body:JSON.stringify({yearId,turmaId,subjectId,day:slot.dia_semana,start:slot.inicio.slice(0,5),end:slot.fim.slice(0,5),shift:slot.turno_id})});
       const data=await response.json().catch(()=>null);
       if(!response.ok||!data?.ok||typeof data.item?.slot_id!=="string")throw new Error(data?.error??"Não foi possível usar este tempo.");
       lessons.push({slotId:data.item.slot_id,subjectId});
     }
     await load();
     setPlaceAfterLoad({removed:plan.removed,lessons});
     return null;
   }catch(e){return e instanceof Error?e.message:"Não foi possível usar este tempo.";}
   finally{setToolBusy(false);}
 }
 // Uma hora escrita no quadro. Se já existir um tempo igual que sirva, usa-o.
 async function placeOutside(subjectId:string,time:OutsideTime,fromKey?:string):Promise<string|null>{
   if(!snapshot||!canEdit||!persistence.ready||!subjects.has(subjectId))return "Não foi possível usar este tempo.";
   const from=fromKey?board?.slotLookup[fromKey]:undefined;
   const wanted:PedagogicalSlot={id:"escrito",dia_semana:time.day,inicio:time.start,fim:time.end,turno_id:time.start<"12:00"?"matinal":time.start<"18:00"?"tarde":"noite"};
   const clash=items.find(item=>{const slot=slotsById.get(item.slot_id);return item.slot_id!==from&&!!slot&&slotsOverlap(slot,wanted);});
   if(clash)return `A turma já tem ${subjects.get(clash.disciplina_id)?.nome??"aula"} às ${slotsById.get(clash.slot_id)!.inicio.slice(0,5)}.`;
   const same=snapshot.slots.find(slot=>!slot.is_intervalo&&slot.dia_semana===time.day&&slot.inicio.slice(0,5)===time.start&&slot.fim.slice(0,5)===time.end&&slotIsAllowed(slot.id,subjectId));
   const lesson={slotId:same?.id??wanted.id,subjectId};
   return placeElsewhere({removed:from?[from]:[],placed:same?[lesson]:[],created:same?[]:[lesson]},wanted);
 }
 function undoEdit(){
   if(!persistence.ready||!canEdit||lock.current||!undo.length)return;
   setRedo(old=>[...old.slice(-49),items]);setItems(undo[undo.length-1]);setUndo(old=>old.slice(0,-1));setDirty(true);
 }
 function redoEdit(){
   if(!persistence.ready||!canEdit||lock.current||!redo.length)return;
   setUndo(old=>[...old.slice(-49),items]);setItems(redo[redo.length-1]);setRedo(old=>old.slice(0,-1));setDirty(true);
 }
 async function clearEdit(){
   if(!canEdit||lock.current||!items.length)return;
   lock.current=true;setBusy(true);
   try{if(await confirm({title:"Limpar edição?",message:"As aulas serão retiradas apenas do quadro em edição. O horário oficial permanece.",confirmLabel:"Limpar edição"}))editItems([]);}
   finally{lock.current=false;setBusy(false);}
 }
 // Replacement imports and copies use only the destination's own subjects and slots.
 function replaceDistribution(grid:Record<string,string|null>){
   if(!snapshot||!realBoard||!canEdit)return;
   const complete=Object.fromEntries(Object.keys(realBoard.slotLookup).map(key=>[key,grid[key]??null]));
   if(Object.entries(complete).some(([key,subject])=>subject&&!slotIsAllowed(realBoard.slotLookup[key],subject))){setMessage("Há uma aula fora do horário definido para a disciplina. O quadro não foi alterado.");setFailed(true);return;}
   editItems(applyPedagogicalGrid(complete,realBoard.slotLookup,snapshot.subjects,[],defaultRoomId));
 }
 const importSlots=snapshot&&realBoard?snapshot.slots.flatMap(s=>{
   const key=Object.keys(realBoard.slotLookup).find(key=>realBoard.slotLookup[key]===s.id);
   const order=key?realBoard.tempos.findIndex(tempo=>key.endsWith("-"+tempo.id))+1:0;
   return order?[{...s,ordem:order}]:[];
 }):[];
 async function openCopy(){
   if(!canEdit||lock.current)return;
   lock.current=true;setBusy(true);setCopyError(null);setCopyCandidates([]);setCopyOpen(true);
   try{setCopyCandidates(await readTimetableCopyCandidates(scope));}
   catch(e){setCopyError(e instanceof Error?e.message:"Não foi possível consultar as turmas.");}
   finally{lock.current=false;setBusy(false);}
 }
 async function copy(sourceId:string){
   if(!canEdit||!snapshot||!board||lock.current||!copyCandidates.some(t=>t.id===sourceId))return;
   lock.current=true;setBusy(true);setCopyError(null);
   try{const grid=await copyTimetableDistribution(scope,sourceId,realBoard!.slotLookup,snapshot.subjects.map(s=>s.id));replaceDistribution(grid);setCopyOpen(false);}
   catch(e){setCopyError(e instanceof Error?e.message:"Não foi possível copiar o horário.");}
   finally{lock.current=false;setBusy(false);}
 }
 async function openHistory(){
   if(lock.current)return;
   lock.current=true;setBusy(true);setHistoryError(null);setHistoryOpen(true);
   try{const data=await readTimetableEditor(scope);if(!Array.isArray(data.versions))throw new Error("Histórico indisponível.");setHistory(data.versions);}
   catch(e){setHistoryError(e instanceof Error?e.message:"Não foi possível consultar o histórico.");}
   finally{lock.current=false;setBusy(false);}
 }
 async function downloadPdf(){
   if(lock.current||!snapshot?.official_id)return;
   lock.current=true;setBusy(true);
   try{await downloadHorarioTurmaPdf({escolaId:schoolId,turma:{id:turmaId}});}
   catch(e){setFailed(true);setMessage(e instanceof Error?e.message:"Não foi possível baixar o horário.");}
   finally{lock.current=false;setBusy(false);}
 }
 async function generate(){
   if(lock.current||!persistence.ready||!snapshot||!board||stale||unavailable||!snapshot.slots.length||!snapshot.subjects.length)return;
   lock.current=true;setBusy(true);setGenerating(true);
   try{
     if(items.length&&!(await confirm(regenerateConfirmation)))return;
     const proposal=await generateTimetableDraft({schoolId,turmaId,slotLookup:realBoard!.slotLookup,subjectIds:snapshot.subjects.map(s=>s.id)});
     setFailed(false);setPending(proposal.unmet);setIssue(null);
     if(!proposal.items.length){setMessage("Não foi encontrada uma distribuição. O quadro anterior foi mantido.");return;}
     const roomIds=new Set(snapshot.rooms.map(room=>room.id));
     if(proposal.items.some(item=>item.sala_id&&!roomIds.has(item.sala_id)))throw new Error("A proposta contém uma sala não disponível. O quadro anterior foi mantido.");
     if(proposal.items.some(item=>!slotIsAllowed(item.slot_id,item.disciplina_id)))throw new Error("A proposta tem aulas fora dos tempos permitidos. O quadro anterior foi mantido.");
     editItems(proposal.items.map(item=>({...item,sala_id:defaultRoomId??item.sala_id})));
     setMessage(proposal.unmet.length?"Horário gerado com pendências: "+proposal.detail:proposal.items.length+" tempo(s) gerado(s). Reveja e publique quando estiver pronto.");
   }catch(e){setFailed(true);setIssue({code:e instanceof TimetableGenerationError?e.code:undefined,message:e instanceof Error?e.message:"Não foi possível gerar o horário."});setMessage("");}
   finally{lock.current=false;setBusy(false);setGenerating(false);}
 }
 async function save(publish:boolean,automatic=false):Promise<boolean>{
   if(actorChanged||lock.current||!snapshot||!snapshot.actor_id||!snapshot.school_id||!persistence.ready||!online||stale||unavailable||publish&&!items.length)return false;
   if(firstOnlyDone){setFailed(true);setMessage("O horário já está publicado. Volte às turmas.");return false;}
   lock.current=true;setBusy(true);setPublishing(publish);
   let base:TimetableRevision=snapshot,together:JointDraftState|null=null;
   try{
     if(publish){
       // Impact sheet from the published version read through the existing
       // reader; cross-turma conflicts are declared as server-checked.
       let diff:TimetablePublicationDiff|null=null;
       if(snapshot.official_id){
         try{diff=diffTimetablePublication(await readTimetableVersionItems({...scope,schoolId:snapshot.school_id},snapshot.official_id),items);}
         catch{diff=null;}
       }else diff=diffTimetablePublication(null,items);
       const pendingLines=pending.length?[`Pendências por resolver: ${pending.length}`]:[];
       const incomplete=snapshot.subjects.filter(s=>s.carga&&items.filter(i=>i.disciplina_id===s.id).length<s.carga).map(s=>s.nome);
       if(incomplete.length)pendingLines.push(`Carga por completar: ${incomplete.join(", ")}`);
       // Turmas juntas por publicar: sai a disciplina comum, na mesma operação.
       if(jointUnread||jointDraft?.links.some(link=>!link.grupo)||items.some(i=>i.aula_conjunta_turma_id)){
         if(dirty){
           const saved=await saveTimetableRevision({...scope,schoolId:snapshot.school_id},snapshot.revision,items,"draft",snapshot.actor_id);
           base=saved;setSnapshot(old=>old?{...old,...saved}:null);setItems(saved.items);setDirty(false);
         }
         if(base.draft_id){
           const state=await readJointDraft({...scope,schoolId:snapshot.school_id});
           if(state&&state.publicar.length>1)together=state;
         }
       }
       if(together&&pendingIds&&together.publicar.some(row=>row.turma_id!==turmaId&&!pendingIds.includes(row.turma_id)))
         throw new Error("Há uma turma junta com horário já publicado. Publique no quadro de horários.");
       const [message,...attention]=timetablePublicationImpactLines({diff,conflicts:conflictCount,pending:pendingLines});
       if(together){
         // Quem confirma tem de ver que turmas saem: sem os nomes, não se pergunta.
         const missing=together.publicar.map(row=>row.turma_id).filter(id=>id!==turmaId&&!knownTurmaName(id));
         const names=missing.length?await readTurmaLabels(schoolId,yearId,new Set(missing)):{};
         if(missing.some(id=>!names[id]))throw new Error("Não foi possível ler os nomes das turmas juntas. Tente publicar de novo.");
         attention.push("Também sai:",...jointPublishLines(together,turmaId,id=>names[id]??fullTurmaName(id)));
       }
       if(!(await confirm({title:"Publicar horário?",message,details:attention.join("\n")||undefined,confirmLabel:"Publicar horário"})))return false;
     }
     setMessage("");setFailed(false);
     let data:TimetableRevision;
     if(together){
       await postJointDraft(snapshot.school_id,{acao:"rascunho_publicar",expected_school_id:snapshot.school_id,expected_actor_id:snapshot.actor_id,
         ano_letivo_id:yearId,turma_id:turmaId,revisoes:Object.fromEntries(together.publicar.map(row=>[row.turma_id,row.revision]))});
       data=await readTimetableEditor({...scope,schoolId:snapshot.school_id});
     }else data=await saveTimetableRevision({...scope,schoolId:snapshot.school_id},base.revision,items,publish?"publish":"draft",snapshot.actor_id);
     if(publish){setJointDraft(null);setJointUnread(false);}
     setSnapshot(old=>old?{...old,...data}:null);
     setItems(data.items);if(publish){setUndo([]);setRedo([]);}setDirty(false);if(!automatic){setPending([]);setIssue(null);}if(!automatic){setMessage(publish?"Horário oficial publicado.":"Rascunho guardado.");onSaved();}
     if(publish&&!automatic){
       // Proof only after the server confirmed; revalidate the date from a
       // fresh read instead of keeping the previous publication date.
       setPublishedProof(true);setShowPublishedDetails(false);setPreviewProfessor(false);
       void readTimetableEditor(scope).then(fresh=>{setSnapshot(old=>old&&old.revision===data.revision?{...old,versions:fresh.versions}:old);}).catch(()=>{});
     }
     return true;
   }catch(e){if(e instanceof TimetableEditorError){if(e.code==="STALE_REVISION")setStale(true);setIssue({code:e.code,message:e.message});setMessage("");}else setMessage(e instanceof Error?e.message:"Não foi possível guardar.");setFailed(true);return false;}
   finally{lock.current=false;setBusy(false);setPublishing(false);}
 }
 const persistence=useTimetableDraftPersistence({scope:open&&!actorChanged?scope:null,snapshot:open&&!actorChanged?snapshot:null,dirty,items,online,
   blocked:busy||stale||unavailable||quickOpen||importOpen||copyOpen||historyOpen||lock.current,
   saveDraft:()=>save(false,true)});
 useEffect(()=>{
   if(!reopenJoin||busy)return;
   if(failed||stale){setReopenJoin(null);return;}
   if(dirty||!persistence.ready)return;
   setReopenJoin(null);openSharedLesson(reopenJoin,"join",true);
 },[reopenJoin,dirty,busy,failed,stale,persistence.ready]);
 const timeDisabled=busy||quickOpen||!online||!persistence.ready||stale;
 useEffect(()=>{
   if(!placeAfterLoad||!snapshot||busy||!persistence.ready)return;
   setPlaceAfterLoad(null);
   if(placeAfterLoad.lessons.some(l=>!snapshot.slots.some(s=>s.id===l.slotId)||!subjects.has(l.subjectId))){setFailed(true);setMessage("Não foi possível confirmar o novo tempo. Actualize o quadro.");return;}
   const touched=new Set([...placeAfterLoad.removed,...placeAfterLoad.lessons.map(l=>l.slotId)]);
   editItems([...items.filter(i=>!touched.has(i.slot_id)),...placeAfterLoad.lessons.map(l=>({slot_id:l.slotId,disciplina_id:l.subjectId,professor_id:subjects.get(l.subjectId)!.professor_id,sala_id:defaultRoomId}))]);
 // Corre quando a leitura que se segue à criação chega.
 // eslint-disable-next-line react-hooks/exhaustive-deps
 },[placeAfterLoad,snapshot,busy,persistence.ready]);
 useEffect(()=>{
   if(!dirty||persistence.durable)return;
   const guard=(e:BeforeUnloadEvent)=>{e.preventDefault();e.returnValue="";};
   window.addEventListener("beforeunload",guard);return()=>window.removeEventListener("beforeunload",guard);
 },[dirty,persistence.durable]);
 async function restoreLocalDraft(){
   if(!snapshot||!persistence.recovery||lock.current)return;
   lock.current=true;setBusy(true);
   try{
     const record=persistence.recovery;
     const recovered=recoverTimetableEdits(record.base,record.items,snapshot);
     if(recovered.conflicts.length&&!(await confirm({title:"Rever alterações concorrentes?",message:recovered.conflicts.length+" tempo(s) foram alterados também no servidor. Manter as suas alterações?",confirmLabel:"Manter as minhas alterações"})))return;
     if(recovered.removed.length&&!(await confirm({title:"Actualizar configuração?",message:recovered.removed.length+" aula(s) estão fora da configuração actual. Retirar apenas essas aulas?",confirmLabel:"Recuperar quadro"})))return;
     const rebound=rebindConfirmedTeachers(recovered.items,snapshot.subjects);
     setItems(rebound.items);setDirty(recovered.dirty||rebound.changed);setUndo([]);setRedo([]);persistence.acceptRecovery(!recovered.dirty&&!rebound.changed);
   }catch(e){setFailed(true);setMessage(e instanceof Error?e.message:"Não foi possível recuperar o rascunho.");}
   finally{lock.current=false;setBusy(false);}
 }
 useEffect(()=>{
   if(!closeGuardRef)return;
   closeGuardRef.current=()=>busy||quickOpen||(dirty&&!persistence.durable);
   return()=>{closeGuardRef.current=null;};
 },[busy,dirty,quickOpen,closeGuardRef,persistence.durable]);

 async function resolveLoad(id:string){
  if(actorChanged||busy||lock.current||stale||quickOpen||!persistence.ready)return;
  const matrix=id?snapshot?.subjects.find(s=>s.id===id)?.curso_matriz_id:null;
  if(dirty&&!await save(false,true)){setFailed(true);setMessage("Não foi possível sincronizar o rascunho. As alterações foram preservadas.");return;}
  if(matrix&&curriculumScope&&snapshot?.actor_id&&snapshot.school_id)setLoadResolution(matrix);
  else if(onResolveCurriculum)onResolveCurriculum(id);
  else{setFailed(true);setMessage("Publique o currículo desta turma e volte ao horário.");}
 }
 // Só preenche cargas em falta; as que a escola definiu ficam como estão.
 async function fillLoads(){
   if(actorChanged||!await readyForSetup()||lock.current)return;
   lock.current=true;setBusy(true);setFailed(false);
   let result="",failure="";
   try{
     const response=await fetch(`/api/escolas/${encodeURIComponent(snapshot?.school_id??schoolId)}/horarios/cargas/auto`,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({turma_id:turmaId,strategy:"preset_then_default",overwrite:false})});
     const body=await response.json().catch(()=>null);
     if(!response.ok||body?.ok!==true)throw new Error(body?.error||"Não foi possível preencher as cargas.");
     const updated=Number(body.data?.updated??0);
     result=updated===1?"1 carga preenchida.":`${updated} cargas preenchidas.`;
   }catch(e){failure=e instanceof Error?e.message:"Não foi possível preencher as cargas.";}
   finally{lock.current=false;setBusy(false);}
   if(result)await load(true);
   setFailed(!!failure);setMessage(failure||result);
 }
 const setupTimes=async()=>{if(await readyForSetup()){if(boardTimeSlots.some(s=>s.turno_id===homeTurno))setSlotsTarget({});else setShiftOpen(true);}};
 async function assignRoom(room:{id:string;nome:string}){
   if(actorChanged||!snapshot||!persistence.ready||!online||stale||lock.current)return false;
   if(items.some(i=>i.sala_id&&i.sala_id!==room.id)&&!await confirm({title:"Alterar sala da turma?",message:"A sala será aplicada a todos os tempos do quadro em edição. O horário oficial só muda quando publicar.",confirmLabel:"Aplicar sala"}))return false;
   lock.current=true;
   try{
     const response=await fetch(`/api/escolas/${encodeURIComponent(snapshot.school_id??schoolId)}/turmas/${encodeURIComponent(turmaId)}`,{method:"PATCH",headers:{"Content-Type":"application/json"},body:JSON.stringify({sala:room.nome,expected_updated_at:roomUpdatedAt})});
     const result=await response.json().catch(()=>null);
     if(!response.ok||result?.ok!==true||result.item?.id!==turmaId||result.item?.sala!==room.nome)throw new Error(result?.error||"Sala não confirmada.");
     setRoomName(room.nome);setRoomUpdatedAt(result.item.updated_at??null);
     setSnapshot(old=>old?{...old,rooms:old.rooms.some(r=>r.id===room.id)?old.rooms:[...old.rooms,room]}:old);
     editItems(items.map(i=>({...i,sala_id:room.id})));setRoomOpen(false);onSaved();return true;
   }catch(e){setMessage(e instanceof Error?e.message:"Não foi possível atribuir sala.");setFailed(true);return false;}
   finally{lock.current=false;}
 }
 const roomAction=snapshot&&<button type="button" className={compact?secondary+" max-w-full min-w-0":secondary} disabled={busy||quickOpen||stale||!persistence.ready||!online} onClick={()=>setRoomOpen(true)}>
    {compact?(roomName?`Sala: ${roomName}`:"Definir sala"):(roomName?"Alterar sala":"Definir sala")}
   </button>;
 const backAction=onBack&&<button type="button" className={compact?"min-h-11 shrink-0 rounded-lg px-1 text-xs font-medium text-klasse-green hover:underline disabled:opacity-50":secondary} disabled={busy||quickOpen||(dirty&&!persistence.durable)} onClick={onBack}>{compact?"← Turmas":"Voltar aos horários"}</button>;
 const teacherPicker=canResolveTeachers&&teacherResolution&&<TeacherAssignmentQuickPicker key={turmaId+":"+teacherResolution.id} schoolId={snapshot?.school_id??schoolId} yearId={yearId} turmaId={turmaId} matrixId={teacherResolution.id||undefined} canAssign={canFirstAssignHere} canReplace={canReplaceHere} onClose={()=>setTeacherResolution(null)} onSaved={()=>{setTeacherResolution(null);void load(true);}}/>;
 if(actorChanged)return <div role="alert" className="rounded-xl border border-border p-4 text-sm">A sessão mudou. Reabra o quadro com a sua conta. <button type="button" className={secondary} onClick={()=>window.location.reload()}>Reabrir quadro</button></div>;
 return <section className={compact?"space-y-2 min-w-0":"space-y-3 rounded-xl border border-border p-3"}>
   {!compact&&<div className="flex flex-wrap items-center justify-between gap-2">
     <h3 className="font-semibold text-klasse-green">{title??"Editor de horários"}</h3>
     {onBack?backAction:<button type="button" className={secondary} disabled={busy||quickOpen||(dirty&&!persistence.durable)} onClick={()=>{if(open){if(dirty&&!persistence.durable)return;setOpen(false);setDirty(false);}else{setSnapshot(null);setItems([]);setOpen(true);void load();}}}><CalendarDays size={16}/>{open?"Fechar editor":"Editar horário"}</button>}
   </div>}
   {compact&&!snapshot&&(title||backAction)&&<div className="flex flex-wrap items-center gap-2">{backAction}<h3 className="font-semibold">{title}</h3></div>}
   {open&&<>
     {snapshot&&<TimetableSummary filled={items.length} total={Object.values(realBoard?.slotLookup??{}).filter(countsAsTime).length} version={timetablePublicationLine({status:snapshot.official_id?"publicado":snapshot.draft_id?"rascunho":"sem_horario",publishedAt:snapshot.versions?.find(v=>v.status==="publicada")?.publicado_em??null,hasUnpublishedChanges:dirty||!!(snapshot.official_id&&snapshot.draft_id&&timetableSource(snapshot)===snapshot.draft_id),draftSaved:!!snapshot.draft_id})} status={publishing?"A publicar…":busy?"A processar…":persistence.status} offline={!online} leading={compact&&(title||backAction)?<>{backAction}{title&&<h3 className="min-w-0 break-words text-sm font-semibold text-foreground">{title}</h3>}</>:undefined}>
       {conflictCount>0&&<button type="button" className="min-h-11 text-sm font-medium text-destructive underline" onClick={()=>{const slotKey=firstTimetableConflict(openConflicts,board?.diasSemana??[]);if(slotKey)window.dispatchEvent(new CustomEvent("klasse:timetable-jump-to-conflict",{detail:{slotKey}}));}}>{conflictCount===1?"1 conflito":conflictCount+" conflitos"}</button>}
       {compact&&roomAction}
     </TimetableSummary>}
     {acceptedProposal&&<div className="flex flex-wrap items-center gap-2 rounded-xl border border-border p-3 text-sm"><p className="min-w-0 flex-1 whitespace-pre-wrap break-words"><span className="font-semibold">Proposta aceite:</span> {acceptedProposal}</p><button type="button" className={secondary} onClick={()=>setAcceptedProposal(null)}>Fechar</button></div>}
     {snapshot&&persistence.recovery&&<div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border p-3 text-sm"><span>Existe um rascunho por sincronizar neste dispositivo.</span><button type="button" className={secondary} disabled={busy||quickOpen} onClick={()=>void restoreLocalDraft()}>Recuperar rascunho</button></div>}
     {snapshot&&persistence.error&&<p role="alert" className="text-xs text-destructive">{persistence.error} Guarde manualmente antes de sair.</p>}
     {message&&(!compact||failed||message!=="Quadro actualizado. Reveja e publique quando estiver pronto.")&&<p role={failed?"alert":"status"} className={failed?"text-sm text-destructive":"text-sm text-klasse-green"}>{message}</p>}
     {publishedProof&&snapshot?.official_id&&<div className={"space-y-2 rounded-xl border border-border p-3 text-sm"+(showPublishedDetails?"":" lg:hidden")}><p className="font-semibold">Horário publicado.</p><div className="flex flex-wrap gap-2"><button type="button" className={secondary} aria-expanded={previewProfessor} onClick={()=>setPreviewProfessor(v=>!v)}>{previewProfessor?"Fechar vista do professor":"Ver como o professor vê"}</button>{nextTurma&&onOpenTurma&&<button type="button" className={secondary} disabled={busy||quickOpen} onClick={()=>onOpenTurma(nextTurma.id)}>Próxima turma: {nextTurma.nome}</button>}<button type="button" className={secondary} onClick={()=>{setPublishedProof(false);setPreviewProfessor(false);}}>Fechar</button></div><p className="text-xs text-muted-foreground">A vista do aluno usa a sessão do próprio aluno, por isso não é possível abri-la aqui.</p>{previewProfessor&&<div className="rounded-xl border border-border p-3"><ProfessorTurmaHorario embedded turmaId={turmaId} directionSchool={schoolId} academicYearId={yearId} showProposals={false}/></div>}</div>}
     {busy&&!snapshot&&<p role="status" className="text-sm">A carregar horário…</p>}
     {unavailable&&<div role="alert" className="flex flex-wrap items-center gap-2 text-sm"><span className="flex-1">Há aulas fora da configuração actual. Recupere o quadro sem alterar o horário oficial.</span><button type="button" className={secondary} disabled={busy} onClick={()=>void load(true)}>Recuperar quadro</button></div>}
     {snapshot&&<>
       {!snapshot.slots.length&&<div className="flex flex-wrap items-center gap-2 text-sm"><span role="status" className="text-muted-foreground">Este turno ainda não tem tempos.</span><button type="button" className={secondary} disabled={timeDisabled} onClick={()=>void setupTimes()}>Definir tempos</button></div>}
       {shiftOpen&&homeTurno&&<ShiftSlotsQuickEditor schoolId={snapshot.school_id??schoolId} turno={homeTurno} slots={boardTimeSlots} onBusyChange={setSlotsBusy} onClose={()=>setShiftOpen(false)} onSaved={()=>{setShiftOpen(false);void load(true);}}/>}
       {!snapshot.subjects.length&&<div className="flex flex-wrap items-center gap-2 text-sm"><span>Não existem disciplinas publicadas para o horário.</span>{onResolveCurriculum&&<button type="button" className={secondary} disabled={busy} onClick={()=>void resolveLoad("")}>Rever currículo</button>}</div>}
       {/* Teacher assignment opens in the timetable cell itself; the pending
           panel only points at the grid, with no duplicate top entry. */}
       <TimetablePendingActions pending={pending} issue={issue} busy={busy||quickOpen} onCurriculum={onResolveCurriculum||curriculumScope?id=>void resolveLoad(id):undefined} onSetup={()=>void setupTimes()} onRoom={()=>setRoomOpen(true)} onRefresh={()=>void load(true)} onRegenerate={()=>void generate()} onReview={()=>document.getElementById("pedagogical-timetable-grid")?.scrollIntoView({block:"nearest"})}/>
        {!teacherResolution?.slotKey&&teacherPicker}
       {loadResolution&&curriculumScope&&snapshot.actor_id&&snapshot.school_id&&<TeachingLoadQuickEditor key={loadResolution} schoolId={snapshot.school_id} actorId={snapshot.actor_id} yearId={yearId} courseId={curriculumScope.courseId} classId={curriculumScope.classId} matrixId={loadResolution} onBusyChange={setLoadBusy} onClose={()=>setLoadResolution(null)} onSaved={()=>{setLoadResolution(null);void load(true);onSaved();}}/>}
       {!compact&&<div className="flex flex-wrap items-center justify-between gap-2"><span className="text-sm font-medium">Sala da turma: {roomName??"Sem sala"}</span>{roomAction}</div>}
       {roomOpen&&<RoomQuickEditor schoolId={snapshot.school_id??schoolId} rooms={snapshot.rooms} initialRoom={defaultRoomId} canCreate creationScope={{turmaId,yearId}} onBusyChange={setRoomBusy} onCreated={room=>setSnapshot(old=>old?{...old,rooms:old.rooms.some(r=>r.id===room.id)?old.rooms:[...old.rooms,room]}:old)} onClose={()=>setRoomOpen(false)} onAssign={assignRoom}/>}
       {windowSubject&&homeTurno&&<SubjectWindowQuickEditor schoolId={snapshot.school_id??schoolId} turmaId={turmaId} yearId={yearId} turno={homeTurno} subjects={[windowSubject]}
         onBusyChange={setWindowBusy} onClose={()=>setWindowSubject(null)} onSaved={()=>{setWindowSubject(null);void load(true);}}/>}
       {slotsTarget&&<StepSlots escolaId={snapshot.school_id??schoolId} initialTurno={slotsTarget.turno??homeTurno} initialDay={slotsTarget.day} initialSlotId={slotsTarget.slotId} standaloneEditor
         onBusyChange={setSlotsBusy} onComplete={()=>{setSlotsTarget(null);void load(true);}}/>}
       <TimetableMoreOptions compact={compact}>
         <TimetableEditingTools busy={busy||quickOpen} canEdit={canEdit&&persistence.ready} canClear={items.length>0}
          onClear={()=>void clearEdit()} onImport={()=>setImportOpen(true)} onCopy={()=>void openCopy()} onHistory={()=>void openHistory()}
          onDownload={snapshot.official_id?()=>void downloadPdf():undefined} onPrint={snapshot.official_id?()=>window.open(`/api/secretaria/turmas/${encodeURIComponent(turmaId)}/horario/pdf?inline=1`,"_blank","noopener,noreferrer"):undefined}
          editExtra={<><button type="button" disabled={busy||quickOpen||!online||!persistence.ready} className={secondary} onClick={async()=>{
            if(await readyForSetup())setSlotsTarget({});
          }}>Gerir modelos de turno</button>
          {canFillLoads&&snapshot.subjects.some(s=>!s.carga)&&<button type="button" disabled={timeDisabled} className={secondary} onClick={()=>void fillLoads()}>Preencher cargas em falta</button>}</>}
          consultExtra={<><button type="button" disabled={busy||quickOpen} className={secondary} onClick={()=>void load(true)}><RefreshCw size={16}/>{dirty||stale?"Recuperar alterações":"Actualizar quadro"}</button>
            <button type="button" className={secondary} aria-expanded={proposalsOpen} onClick={()=>setProposalsOpen(v=>!v)}>Propostas do director de turma</button></>}/>
         {canEdit&&homeTurno&&peers.length>0&&<div className="mt-3"><ExceptionalTimeQuickEditor schoolId={snapshot.school_id??schoolId} yearId={yearId} turmaId={turmaId} defaultTurn={homeTurno} subjects={snapshot.subjects} peers={peers}
           disabled={timeDisabled||dirty} onBusyChange={setToolBusy} onCreated={async item=>{await load(true);setPlaceAfterLoad({removed:[],lessons:[{slotId:item.slot_id,subjectId:item.disciplina_excepcional_id}]});}}/></div>}
         {proposalsOpen&&<div className="mt-3"><TimetableProposals school={snapshot.school_id??schoolId} year={yearId} turma={turmaId} mode="manager" onAccepted={item=>setAcceptedProposal(item.message)}/></div>}
       </TimetableMoreOptions>

       {timeUndo&&<button type="button" disabled={timeDisabled} className={secondary} onClick={()=>void undoInlineTime()}>Desfazer alteração de tempos</button>}
       {board&&snapshot.subjects.length>0&&<div id="pedagogical-timetable-grid" ref={sharedLessonBoard} tabIndex={-1}><SchedulerBoard externalActions diasSemana={board.diasSemana} tempos={board.tempos} slotLookup={board.slotLookup} grid={board.grid}
         jointPrimaryLabel={jointRosterLabels[turmaId]??occupancyNames.get(turmaId)??title} jointLinks={jointLinks} jointMapDraft={dirty||!!snapshot.draft_id}
          jointPicker={sharedLessonCell&&sharedLessonTrigger.current?{slotKey:sharedLessonTrigger.current.key,content:<SharedLessonPreviewPanel key={yearId+":"+turmaId+":"+sharedLessonCell.slotId+":"+sharedLessonCell.mode} schoolId={snapshot.school_id??schoolId} yearId={yearId} turmaId={turmaId}
         cell={sharedLessonCell} scopedRoomCreation draftJoin hasLocalChanges={dirty} onClose={closeSharedLesson}
         onLegacyUnlink={sharedLessonCell.legacyLinkVerified?unlinkVerifiedLegacyLesson:undefined} onSaved={async()=>{await load();onSaved();}}/>}:null}
          conflictSlots={conflictSlots} conflictReasons={conflictReasons} teacherBusy={teacherBusy} onPlaceJoint={placeJointLesson} jointActions={jointActions} onJointAction={openSharedLesson} jointDraftFeedbackSlot={jointDraftFeedbackSlot} canReplaceProfessor={canReplaceHere} slotAllowsAula={slotAllowsAula} prepareSubjectTime={prepareSubjectTime} configureSubjectWindow={configureSubjectWindow}
         aulas={snapshot.subjects.map(s=>({id:s.id,cursoMatrizId:s.curso_matriz_id,disciplina:s.nome,sigla:s.nome.slice(0,3).toUpperCase(),professor:s.professor??"Docente por atribuir",professorId:s.professor_id,cor:"bg-klasse-green/10",temposTotal:s.carga??0,temposAlocados:0,missingLoad:s.carga==null,janelaHorario:s.janela_horario}))}
         existingAssignments={items} salas={snapshot.rooms} showRoomControl={false} turmaSala={roomName} onRequestProfessor={canResolveTeachers&&!quickOpen?(aula,slotKey)=>void requestTeacherAssignment(aula.id,slotKey):undefined} teacherPicker={teacherResolution?.slotKey?{slotKey:teacherResolution.slotKey,content:teacherPicker}:null} busy={busy||stale||unavailable||(quickOpen&&!teacherResolution?.slotKey&&!sharedLessonCell)||!persistence.ready}
         onUndo={undoEdit} onRedo={redoEdit} canUndo={undo.length>0} canRedo={redo.length>0}
         renderBreak={(key,day,range,sameHour)=>{const anchor=boardTimeSlots.find(slot=>slot.id===board.breakLookup[key]);return anchor?<div>
           <div className={"flex items-center"+(sameHour?"":" flex-wrap")}><TimetableBreakDragHandle slotKey={key} disabled={timeDisabled}/>
             <button type="button" disabled={timeDisabled} aria-label={`Mover intervalo de ${day}, ${range}`} aria-expanded={inlineTime?.key===key}
              className="min-h-11 text-left text-xs underline disabled:opacity-50" onClick={()=>setInlineTime({key,mode:"break"})}>{sameHour?"Intervalo":`${range} · Intervalo`}</button>
           </div>{renderInlineTime(key,day,anchor)}</div>:null;}}
         onEditTime={timeDisabled?undefined:key=>{if(boardTimeSlots.some(slot=>slot.id===board.slotLookup[key]))setInlineTime({key,mode:"duration"});}}
         renderTimeEdit={key=>{const anchor=boardTimeSlots.find(slot=>slot.id===board.slotLookup[key]);return anchor?renderInlineTime(key,key.split("-")[0],anchor):null;}}
         renderDayStart={dayStart} onBreakDrop={dropBoardBreak}
         elsewhere={canEdit&&online&&homeTurno?{open:elsewhereOpen,onChange:setElsewhereOpen,onPlaceAt:placeOutside}:undefined}
         slotIsRegular={slotIsRegular} canEditTimeAt={key=>boardTimeSlots.some(slot=>slot.id===board.slotLookup[key])}
         onGridChange={grid=>{if(lock.current||busy||!canEdit||!persistence.ready)return;
           const plan=planElsewhere({before:board.grid,after:grid,slotLookup:board.slotLookup,allowed:slotIsAllowed});
           if(plan.created.length){void placeElsewhere(plan).then(error=>{if(error){setFailed(true);setMessage(error);}});return;}
           editItems(applyPedagogicalGrid(grid,board.slotLookup,snapshot.subjects,items,defaultRoomId));}}/></div>}
       {importOpen&&<ImportHorarioDialog open={importOpen} onClose={()=>setImportOpen(false)} slots={importSlots} disciplines={snapshot.subjects.map(s=>({id:s.id,disciplina:s.nome}))}
         onApply={grid=>replaceDistribution(Object.fromEntries(Object.entries(grid).map(([key,id])=>[key.replace(/-(\d+)$/,(_,order)=>"-"+(realBoard?.tempos[Number(order)-1]?.id??"")),id])))}/>}
       {copyOpen&&<TimetableCopyDialog open={copyOpen} onClose={()=>setCopyOpen(false)} candidates={copyCandidates} busy={busy} error={copyError} onApply={id=>void copy(id)}/>}
       {historyOpen&&<TimetableHistoryDialog open={historyOpen} onClose={()=>setHistoryOpen(false)} loading={busy} error={historyError} versions={history} sourceId={timetableSource(snapshot)}/>}
       <TimetableActionBar><TimetableUndoRedo busy={busy||quickOpen} canEdit={canEdit&&persistence.ready} canUndo={undo.length>0} canRedo={redo.length>0} onUndo={undoEdit} onRedo={redoEdit}/><TimetableEditorActions onGenerate={()=>void generate()} onSave={()=>void save(false)} onPublish={()=>void save(true)} busy={busy||stale||unavailable||quickOpen||!persistence.ready} generating={generating} publishing={publishing} published={publishedProof&&!!snapshot.official_id} onViewPublished={()=>setShowPublishedDetails(value=>!value)} canSave={dirty&&online} canPublish={items.length>0&&online} publishLabel={snapshot.official_id?"Republicar horário":"Publicar horário"}/></TimetableActionBar>
     </>}
     {!snapshot&&!busy&&<button type="button" className={secondary} onClick={()=>void load()}><RefreshCw size={16}/>Tentar novamente</button>}
   </>}
 </section>;
}
