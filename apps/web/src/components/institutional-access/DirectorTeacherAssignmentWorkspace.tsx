"use client";

import {useRouter} from "next/navigation";
import {useRef,useState,useTransition} from "react";
import TurmaDirectoryFilters,{DEFAULT_FILTERS,type ActiveFilters,type FilterCatalogItem} from "@/components/secretaria/TurmaDirectoryFilters";
import {academicTurmaTurnLabel,type academicTurmaDirectoryState} from "@/lib/ui/academic-turma-directory";
import { TurmaDetailIdentity } from "@/components/secretaria/TurmaDetailIdentity";
import { TurmaDirectoryTableHead, TurmaRow } from "@/components/secretaria/TurmaDirectoryTable";
import type { TurmaItem } from "~/types/turmas";
import SecretaryCardView from "@/components/secretaria/TurmaDirectoryCards";
import AcademicClassOrganization from "@/components/institutional-access/AcademicClassOrganization";
import AlunosListClient from "@/components/escola-admin/AlunosListClient";
import {HorariosWorkspace} from "@/components/escola/horarios/HorariosWorkspace";
import {ModalShell} from "@/components/ui/ModalShell";
import {formatHorarioTurmaNome} from "@/utils/formatters";
import {jointTurmaLabel} from "@/lib/horarios/shared-lesson-peers";
import {OperationalCursorPagination} from "@/components/ui/OperationalTableStates";
import { timetableStateLabels,type TimetablePublicationState } from "@/lib/horarios/timetable-publication-state";
import DirectorTimetableEditor from "./DirectorTimetableEditor";
import DirectorClassManagement,{type ClassChoice,type ClassMetadata} from "./DirectorClassManagement";
import {AttendanceWorkspace} from "@/components/secretaria/AttendancePeriodClosure";
import TurmaCurriculoModal from "@/components/secretaria/TurmaCurriculoModal";
import TurmaAtribuirProfessoresModal from "@/components/secretaria/TurmaAtribuirProfessoresModal";

/** Thin host for the existing proposal/confirmation workflow. */
export default function DirectorTeacherAssignmentWorkspace({schoolId,yearId,year,classes,selected,truncated,timetable,classManagement,classStudentScope,classOrganization,canEditTimetable,canReadTimetables=false,canManageCurriculum=false,canCloseAttendance=false,assignmentPermissions,teacherQuery="",teacherPage="",classQuery="",classDirectory,classStatus="ativo",rosterPage=1,rosterHasMore=false,area="docencia"}:{schoolId:string;yearId:string;year:number;classes:{id:string;nome:string;sala:string|null;capacity:number|null;updatedAt?:string|null;courseId?:string|null;gradeId?:string|null;turno?:string|null;turma_codigo?:string|null;classe?:{nome:string|null}|null;curso?:{nome:string|null}|null;horario_status?:TimetablePublicationState}[];selected:string;truncated:boolean;teacherQuery?:string;teacherPage?:string;classQuery?:string;classDirectory?:{state:ReturnType<typeof academicTurmaDirectoryState>;courses:FilterCatalogItem[];grades:FilterCatalogItem[];catalogError:boolean};classStatus?:"ativo"|"pendente";rosterPage?:number;rosterHasMore?:boolean;area?:"docencia"|"turmas"|"professores"|"horarios"|"frequencia";canEditTimetable?:boolean;canReadTimetables?:boolean;canManageCurriculum?:boolean;canCloseAttendance?:boolean;assignmentPermissions?:{assign:boolean;replace:boolean;remove:boolean;regime:boolean;syncTimetable?:boolean};timetable?:{state:TimetablePublicationState|null;lessonCount:number|null};classStudentScope?:{userId:string;available:boolean};classOrganization?:boolean;classManagement?:{choices:ClassChoice[];polos:{id:string;nome:string}[];selected:ClassMetadata|null;canCreate?:boolean}}){
 const router=useRouter();
 const [classRosterRevision,setClassRosterRevision]=useState(0);
 const directorySearch=classDirectory?.state.search??"";
 const [searchEdit,setSearchEdit]=useState({base:directorySearch,value:directorySearch});
 const searchDraft=searchEdit.base===directorySearch?searchEdit.value:directorySearch;
 const setSearchDraft=(value:string)=>setSearchEdit({base:directorySearch,value});
 const canAssign=assignmentPermissions?.assign===true;
 const directoryFilters:ActiveFilters={...DEFAULT_FILTERS,curso:classDirectory?.state.course??"todos",classe:classDirectory?.state.grade??"todos",turno:classDirectory?.state.turno??"todos",status:classStatus==="pendente"?"pendente":"ativos"};
 const [viewMode,setViewMode]=useState<"table"|"cards">("cards");
 const [changingTurma,startChangingTurma]=useTransition();
 const [assignmentBusy,setAssignmentBusy]=useState(false);
 const [curriculumTurmaId,setCurriculumTurmaId]=useState<string|null>(null);
 const [assignmentsOpen,setAssignmentsOpen]=useState(false);
 const [assignmentClassId,setAssignmentClassId]=useState<string|null>(null);
 const [editingClass,setEditingClass]=useState<ClassMetadata|null>(null);
 const [timetableTurmaId,setTimetableTurmaId]=useState<string|null>(null);
 const timetableTriggerRef=useRef<HTMLButtonElement|null>(null);
 const closeGuardRef=useRef<(()=>boolean)|null>(null);
 const turma=classes.find(t=>t.id===selected);
 const timetableTurma=(area==="turmas"||area==="horarios")&&canReadTimetables&&canEditTimetable?classes.find(t=>t.id===timetableTurmaId):undefined;
 const curriculumTurma=classes.find(t=>t.id===curriculumTurmaId);
 const assignmentTurma=classes.find(t=>t.id===assignmentClassId)??turma;
 const base="/escola/"+schoolId+"/admin/dashboard";
 const teacherListHref=base+"?"+new URLSearchParams({area:"professores",q:teacherQuery,page:teacherPage}).toString();
 const selectAssignmentTurma=(id:string)=>{
  if(assignmentBusy||id===selected)return;
  const params=new URLSearchParams({area:"professores",tab:"atribuir",q:teacherQuery,page:teacherPage});
  if(id)params.set("turma",id);
  startChangingTurma(()=>navigate(base+"?"+params.toString()));
 };
 const rosterHref=(page:number,id?:string,filters=directoryFilters,query=classDirectory?directorySearch:classQuery)=>{
  const params=new URLSearchParams({area,q:query,turma_page:String(page)});
  if(area==="turmas"){
   params.set("status",filters.status==="pendente"?"pendente":"ativo");
   if(filters.curso!=="todos")params.set("curso_id",filters.curso);
   if(filters.classe!=="todos")params.set("classe_id",filters.classe);
   if(filters.turno!=="todos")params.set("turno",filters.turno);
  }
  if(id)params.set("turma",id);
  return base+"?"+params.toString();
 };
 const classItems:TurmaItem[]=area==="turmas"?classes.map(c=>({id:c.id,nome:c.nome,ano_letivo:year,turma_codigo:c.turma_codigo??undefined,turno:c.turno??undefined,sala:c.sala??undefined,capacidade_maxima:c.capacity??undefined,classe_nome:c.classe?.nome??undefined,curso_nome:c.curso?.nome??undefined})):[];
 const classItem=classItems.find(item=>item.id===turma?.id);
 const detailHrefFor=(item:TurmaItem)=>rosterHref(rosterPage,item.id);
 const editClass=classManagement?(item:TurmaItem)=>{const c=classes.find(row=>row.id===item.id);if(c)setEditingClass({id:c.id,nome:c.nome,sala:c.sala,capacity:c.capacity,updatedAt:c.updatedAt??null});}:undefined;
 const assignClass=canAssign?(item:TurmaItem)=>{setAssignmentClassId(item.id);setAssignmentsOpen(true);}:undefined;
 const openClassHorario=canReadTimetables?(item:TurmaItem,trigger:HTMLButtonElement)=>{
   if(!canEditTimetable){navigate(base+"?"+new URLSearchParams({area:"horarios",turma:item.id}));return;}
   timetableTriggerRef.current=trigger;
   setTimetableTurmaId(item.id);
 }:undefined;
 const openRosterTimetable=(id:string)=>{
   if(!canReadTimetables||!canEditTimetable){navigate(rosterHref(rosterPage,id));return;}
   if(closeGuardRef.current?.())return;
   timetableTriggerRef.current=document.activeElement instanceof HTMLButtonElement?document.activeElement:null;
   setTimetableTurmaId(id);
 };
 const manageCurriculum=canManageCurriculum?(item:TurmaItem)=>setCurriculumTurmaId(item.id):undefined;
 const detailActionClass="min-h-10 rounded-xl border border-border bg-card px-3 text-sm font-semibold hover:bg-muted";
 const navigate=(url:string)=>{if(!closeGuardRef.current?.())router.push(url);};
 return <section data-timetable-selected={area==="horarios"?timetableTurmaId??"":undefined} className="space-y-4 rounded-xl border border-border bg-card p-4 md:p-5">
  {!(area==="horarios"&&turma&&canEditTimetable)&&<header><h2 className="font-semibold text-klasse-green">{area==="frequencia"?"Frequência":area==="horarios"?(turma?turma.nome:"Horários"):area==="turmas"?"Turmas":area==="professores"?"Atribuições docentes":"Turmas e docência"}</h2>
    {!(area==="horarios"&&turma&&canEditTimetable)&&<p className="mt-1 text-sm text-muted-foreground">Ano lectivo {year}. {area==="horarios"?(canEditTimetable?"Seleccione a turma para consultar o quadro e editar o horário.":"Seleccione a turma para consultar o estado do horário."):area==="turmas"?"Consulte e organize as turmas do ano lectivo.":"Seleccione uma turma para gerir as atribuições docentes."}</p>}</header>}
  {area!=="turmas"&&area!=="horarios"&&<form action={base} method="GET" className="flex flex-wrap items-end gap-2" onSubmit={e=>{if(area==="professores"||closeGuardRef.current?.())e.preventDefault();}}>
    <input type="hidden" name="area" value={area}/>
    {area==="professores"&&<><input type="hidden" name="q" value={teacherQuery}/><input type="hidden" name="page" value={teacherPage}/></>}
    <label className="min-w-0 flex-1 space-y-1 text-sm font-medium"><span>Turma</span>
     <select key={selected} name="turma" defaultValue={selected} required disabled={area==="professores"&&(changingTurma||assignmentBusy)} onChange={area==="professores"?event=>selectAssignmentTurma(event.currentTarget.value):undefined} className="w-full rounded-xl border border-border bg-card px-3 py-2 text-sm focus:border-klasse-gold focus:ring-4 focus:ring-klasse-gold/20">
      <option value="">Seleccione a turma</option>
      {classes.map(t=><option key={t.id} value={t.id}>{t.nome}</option>)}
     </select>
    </label>
    {area!=="professores"&&<button type="submit" className="rounded-xl border border-border px-3 py-2 text-sm font-medium">Consultar</button>}
  </form>}
  {truncated&&<p role="status" className="text-sm text-muted-foreground">Lista limitada a 200 turmas. Utilize o filtro por nome para localizar outra turma.</p>}
  {area==="turmas"&&classDirectory&&!turma&&<TurmaDirectoryFilters academicOnly adminMode
    viewMode={viewMode} onViewModeChange={setViewMode}
    filters={directoryFilters} onChange={filters=>navigate(rosterHref(1,undefined,{...directoryFilters,...filters},searchDraft))}
    cursos={classDirectory.courses} classes={classDirectory.grades} catalogLoading={false} catalogError={classDirectory.catalogError} onRetryCatalog={()=>router.refresh()}
    search={searchDraft} onSearch={setSearchDraft} onSearchSubmit={()=>navigate(rosterHref(1,undefined,directoryFilters,searchDraft))}
    onClear={()=>{setSearchDraft("");navigate(rosterHref(1,undefined,DEFAULT_FILTERS,""));}}/>}
  {area!=="professores"&&area!=="turmas"&&!(area==="horarios"&&turma)&&<form action={base} method="GET" className="flex flex-wrap items-end gap-2" onSubmit={e=>{if(closeGuardRef.current?.())e.preventDefault();}}>
   <input type="hidden" name="area" value={area}/>
   <label className="min-w-0 flex-1 space-y-1 text-sm font-medium"><span>Pesquisar turma</span><input name="q" defaultValue={classQuery} maxLength={80} className="w-full rounded-xl border border-border bg-card px-3 py-2 text-sm focus:border-klasse-gold focus:ring-4 focus:ring-klasse-gold/20"/></label>
   <button type="submit" className="rounded-xl border border-border px-3 py-2 text-sm font-medium">Pesquisar</button>
  </form>}
  {area==="horarios"&&!turma&&<HorariosWorkspace turmas={classes} loading={false} error={null} pageScoped readOnly={!canEditTimetable} onOpen={openRosterTimetable} onRefresh={()=>router.refresh()}/>}
  {(area==="turmas"||area==="horarios")&&!turma&&<OperationalCursorPagination page={rosterPage} visibleCount={classes.length} hasMore={rosterHasMore} onPageChange={page=>navigate(rosterHref(page))}/>}
  {area==="horarios"&&turma&&!canEditTimetable&&<button type="button" className="text-sm font-semibold text-klasse-green underline" onClick={()=>navigate(rosterHref(rosterPage))}>Voltar aos horários</button>}
  {area==="turmas"&&!turma&&classItems.length>0&&(viewMode==="cards"?<SecretaryCardView academicOnly
    items={classItems} detailHrefBase={base} detailHrefFor={detailHrefFor} secretariaBase={base} canManagePedagogy
    canPrint={false} nominalOrder="nome_asc" pedagogicoStats={{}} selectedIds={new Set()} onToggleSelect={()=>{}}
    onEdit={editClass} onAssignProfessors={assignClass} onOpenHorario={openClassHorario} onManageCurriculum={manageCurriculum}
  />:<div className="overflow-x-auto">
    <table aria-label="Lista de turmas" className="w-full min-w-[760px] table-fixed divide-y divide-border">
      <TurmaDirectoryTableHead academicOnly />
      <tbody className="divide-y divide-border bg-card">
        {classItems.map(item=><TurmaRow key={item.id} academicOnly turma={item} detailHrefBase={base} detailHrefFor={detailHrefFor}
          secretariaBase={base} canManagePedagogy canPrint={false} nominalOrder="nome_asc" editingCell={null} loadingCell={null}
          isExpanded={false} isSelected={false} onEdit={editClass} onAssignProfessors={assignClass}
          onOpenHorario={openClassHorario} onManageCurriculum={manageCurriculum} />)}
      </tbody>
    </table>
  </div>)}
  {area==="professores"&&turma&&<button type="button" className="text-sm font-semibold text-klasse-green underline" onClick={()=>{if(!closeGuardRef.current?.())router.push(teacherListHref);}}>Voltar aos professores</button>}
  {area==="turmas"&&turma&&<div className="rounded-xl bg-muted/50 p-5">
    <TurmaDetailIdentity backHref={rosterHref(rosterPage)} turma={{name:formatHorarioTurmaNome(turma),className:turma.classe?.nome,courseName:turma.curso?.nome,turno:academicTurmaTurnLabel(turma.turno),sala:turma.sala}}
      actions={classItem&&<>
        {canReadTimetables&&<button type="button" className={detailActionClass} onClick={event=>openClassHorario?.(classItem,event.currentTarget)}>Horário</button>}
        {assignClass&&<button type="button" className={detailActionClass} onClick={()=>assignClass(classItem)}>Atribuir professores</button>}
        {manageCurriculum&&<button type="button" className={detailActionClass} onClick={()=>manageCurriculum(classItem)}>Currículo</button>}
        {editClass&&<button type="button" className={detailActionClass} onClick={()=>editClass(classItem)}>Editar turma</button>}
      </>} />
  </div>}
  {area==="turmas"&&turma&&(classOrganization||classStudentScope?.available)&&<AcademicClassOrganization key={schoolId+":"+yearId+":"+turma.id} schoolId={schoolId} source={{id:turma.id,name:formatHorarioTurmaNome(turma),yearId}} onChanged={result=>{if(result.archived)navigate(rosterHref(rosterPage));else{setClassRosterRevision(v=>v+1);router.refresh();}}}/>}
  {area==="turmas"&&turma&&classStudentScope&&(classStudentScope.available?
    <AlunosListClient key={classStudentScope.userId+":"+schoolId+":"+yearId+":"+turma.id+":"+classRosterRevision} escolaId={schoolId} academicOnly embedded
      academicUserScope={classStudentScope.userId} fixedAcademicRoster={{turmaId:turma.id,yearId}}/>
    :<p role="status" className="text-sm text-muted-foreground">A consulta dos alunos desta turma está indisponível. <button type="button" className="font-semibold text-klasse-green underline" onClick={()=>router.refresh()}>Tentar novamente</button></p>)}
  {!classes.length&&<p className="text-sm text-muted-foreground">Nenhuma turma activa e aberta nesta consulta.</p>}
  {(area==="docencia"||area==="turmas")&&classManagement&&<DirectorClassManagement key={yearId+":"+selected+":"+(editingClass?.id??"")} initialEdit={Boolean(editingClass)} onEditClosed={()=>setEditingClass(null)} schoolId={schoolId} yearId={yearId} year={year} {...classManagement} selected={editingClass??classManagement.selected} onSaved={id=>{if(id&&id!==selected)router.push(rosterHref(rosterPage,id));else router.refresh();}}/>}
  {turma&&timetable&&!(area==="horarios"&&canEditTimetable)&&<section className="space-y-1 rounded-xl border border-border p-3 text-sm">
    <h3 className="font-semibold text-klasse-green">Horário da turma</h3>
    <p role="status">{timetable.state?timetableStateLabels[timetable.state]:"Não foi possível confirmar o estado do horário."}</p>
    {timetable.state==="publicado"&&<p className="text-muted-foreground">{timetable.lessonCount==null?"Tempos publicados indisponíveis.":timetable.lessonCount+" tempos registados na versão publicada."}</p>}
  </section>}
  {area==="frequencia"&&turma&&<AttendanceWorkspace schoolId={schoolId} turmaId={turma.id} canClose={canCloseAttendance}/>}
  {area==="horarios"&&turma&&canEditTimetable&&<DirectorTimetableEditor key={yearId+":"+turma.id} schoolId={schoolId} yearId={yearId} turmaId={turma.id} title={jointTurmaLabel(turma)} onBack={()=>navigate(rosterHref(rosterPage))} initialRoom={turma.sala} initialRoomUpdatedAt={turma.updatedAt??null} closeGuardRef={closeGuardRef} onSaved={()=>router.refresh()} initialOpen canAssignTeachers={assignmentPermissions?.assign===true} canReplaceTeachers={assignmentPermissions?.replace===true} canSyncTeacherAssignments={assignmentPermissions?.syncTimetable===true} curriculumScope={canManageCurriculum&&turma.courseId&&turma.gradeId?{courseId:turma.courseId,classId:turma.gradeId}:undefined} onResolveCurriculum={canManageCurriculum&&turma.courseId&&turma.gradeId?()=>navigate(base+"?"+new URLSearchParams({area:"curriculo",editarCurso:turma.courseId!,editarClasse:turma.gradeId!})):undefined}/>}
  {timetableTurma&&<ModalShell open size="workspace" mobileFullscreen title={jointTurmaLabel(timetableTurma)}
    onClose={()=>{if(!closeGuardRef.current?.())setTimetableTurmaId(null);}}
    onRestoreFocus={()=>{const trigger=timetableTriggerRef.current;timetableTriggerRef.current=null;if(trigger?.isConnected)trigger.focus({preventScroll:true});}}>
    <DirectorTimetableEditor key={yearId+":"+timetableTurma.id} schoolId={schoolId} yearId={yearId} turmaId={timetableTurma.id}
      closeGuardRef={closeGuardRef} onSaved={()=>router.refresh()} initialOpen compact
      initialRoom={timetableTurma.sala} initialRoomUpdatedAt={timetableTurma.updatedAt??null}
      canAssignTeachers={assignmentPermissions?.assign===true} canReplaceTeachers={assignmentPermissions?.replace===true}
      canSyncTeacherAssignments={assignmentPermissions?.syncTimetable===true}
      curriculumScope={canManageCurriculum&&timetableTurma.courseId&&timetableTurma.gradeId?{courseId:timetableTurma.courseId,classId:timetableTurma.gradeId}:undefined}
      onResolveCurriculum={canManageCurriculum&&timetableTurma.courseId&&timetableTurma.gradeId?()=>navigate(base+"?"+new URLSearchParams({area:"curriculo",editarCurso:timetableTurma.courseId!,editarClasse:timetableTurma.gradeId!})):undefined}/>
  </ModalShell>}
  {area==="docencia"&&turma&&canAssign&&<><button type="button" className="min-h-11 rounded-xl border border-border px-4 py-2 text-sm font-semibold text-klasse-green" onClick={()=>setAssignmentsOpen(true)}>Gerir atribuições docentes</button></>}
 {canManageCurriculum&&curriculumTurma&&<TurmaCurriculoModal key={yearId+":"+curriculumTurma.id} escolaId={schoolId} turma={{id:curriculumTurma.id,nome:curriculumTurma.nome,turma_codigo:curriculumTurma.turma_codigo??undefined,curso_nome:curriculumTurma.curso?.nome??undefined,classe_nome:curriculumTurma.classe?.nome??undefined}} isOpen turmaChoicesOnly onClose={()=>setCurriculumTurmaId(null)} onUpdated={()=>router.refresh()}/>}
 {area==="professores"&&changingTurma&&<p role="status" className="text-sm text-muted-foreground">A carregar turma…</p>}
 {area==="professores"&&turma&&<TurmaAtribuirProfessoresModal key={yearId+":"+turma.id} escolaId={schoolId} yearId={yearId} turma={{...turma,ano_letivo:year,curso_nome:turma.curso?.nome,classe_nome:turma.classe?.nome}} isOpen embedded permissions={assignmentPermissions} onBusyChange={setAssignmentBusy} onUpdated={()=>router.refresh()}/>}
 {area!=="professores"&&area!=="horarios"&&canAssign&&assignmentTurma&&<TurmaAtribuirProfessoresModal key={yearId+":"+assignmentTurma.id} escolaId={schoolId} yearId={yearId} turma={{...assignmentTurma,ano_letivo:year,curso_nome:assignmentTurma.curso?.nome,classe_nome:assignmentTurma.classe?.nome}} isOpen={assignmentsOpen} permissions={assignmentPermissions} onClose={()=>{setAssignmentsOpen(false);setAssignmentClassId(null);}} onUpdated={()=>router.refresh()}/>}
 </section>;
}
