import { buildSharedLessonJoinPairs, buildSharedLessonPreview } from "./shared-lesson-preview";
import { sharedLessonCellJoinPairs } from "./shared-lesson-cell";
import { formatHorarioTurmaNome, formatTurnoDisplay } from "../../utils/formatters";
import type { JoinableTurma } from "./shared-lesson-join";
import { readTimetableEditor, type TimetableEditorSnapshot } from "./timetable-editor-contract";

export type JointRosterRow = {
  id: string; classe_id?: string | null; classe?: {nome?:string|null}|null;
  classe_nome?: string|null; horario_status?: string;
};
type JointLabelRow = NonNullable<Parameters<typeof formatHorarioTurmaNome>[0]>;
export function jointTurmaLabel(row:JointLabelRow):string {
  const name=formatHorarioTurmaNome(row);
  const course=row.curso?.nome??row.curso_nome;
  const grade=row.classe?.nome??row.classe_nome;
  const shift=formatTurnoDisplay(row.turno??row.turma_turno);
  const parts=[name,...[grade,course,shift].filter((part):part is string=>!!part&&!name.toLocaleLowerCase("pt").includes(part.toLocaleLowerCase("pt")))];
  return parts.join(" · ");
}
const gradeName = (row:JointRosterRow) => (row.classe?.nome??row.classe_nome??"")
  .normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase().replace(/[^a-z0-9]/g,"");
export function jointPeerRoster<T extends JointRosterRow>(rows:readonly T[], originId:string, includeUnpublished=false):T[] {
  const origin=rows.find(row=>row.id===originId);if(!origin)return [];
  return rows.filter(row=>row.id!==originId&&(includeUnpublished||row.horario_status==="publicado")&&
    (!!origin.classe_id&&origin.classe_id===row.classe_id||!!gradeName(origin)&&gradeName(origin)===gradeName(row)));
}
type Preview=ReturnType<typeof buildSharedLessonPreview>;
export function jointPeerMatchesCell(preview:Preview,subjectId:string,slotId:string,peerId:string,professorId?:string,groupSlots?:ReadonlySet<string>):boolean {
  const subject=preview.subjects.find(row=>row.subjectId===subjectId);
  if(!subject||!subject.canJoin||!professorId||subject.teacherId!==professorId)return false;
  const requested=groupSlots??new Set([slotId]);
  return sharedLessonCellJoinPairs(buildSharedLessonJoinPairs(subject.windows,subject.placements,peerId,requested),slotId,groupSlots).length===requested.size;
}
/** Existing links must never be stolen by a rescheduling suggestion. */
export function jointBoardLinks(board:TimetableEditorSnapshot,subjectId:string) {
  const slots=new Set<string>(), peers=new Set<string>();
  for(const item of board.items.filter(item=>item.disciplina_id===subjectId)){
    if(item.aula_conjunta_turma_id){slots.add(item.slot_id);peers.add(item.aula_conjunta_turma_id);}
    for(const candidate of board.joint_candidates??[]){
      if(candidate.joint_with_current&&candidate.slot_id===item.slot_id&&candidate.disciplina_id===subjectId&&
        candidate.professor_id===item.professor_id&&candidate.sala_id===item.sala_id){
        slots.add(item.slot_id);peers.add(candidate.turma_id);
      }
    }
  }
  return {slots,peers};
}
export type JointPeers={
  actorId:string; revision:string; originReady:boolean; rooms:{id:string;nome:string}[]; linked:string[];
  ready:JoinableTurma[]; blocked:{id:string;reason:string}[];
};
function blockedReason(preview:Preview,subjectId:string,peerId:string):string {
  const subject=preview.subjects.find(row=>row.subjectId===subjectId);
  const issues=subject?.prerequisites.find(row=>row.turmaId===peerId)?.issues??[];
  if(issues.includes("board-unpublished"))return "Horário por publicar";
  if(issues.includes("draft-pending"))return "Rascunho por publicar";
  if(subject?.teacherState==="unassigned")return "Professor por atribuir";
  if(subject?.teacherState==="different")return "Professor diferente";
  if(issues.includes("subject-not-placed"))return "Disciplina ainda sem tempo";
  return "Sem tempo em comum";
}
/** Read only after a slot is opened; one origin read, three peer reads in flight at most.
 * A shared subject means the same catalogue id, whatever the course; never a
 * name match, and a failed read is never eligibility. */
export async function readJointPeers(scope:{schoolId:string; yearId:string; turmaId:string},peerIds:readonly string[],
  subjectId:string,slotId:string,professorId:string|undefined,signal?:AbortSignal):Promise<JointPeers> {
  const origin=await readTimetableEditor(scope,signal);
  const linked=jointBoardLinks(origin,subjectId);
  const result:JointPeers={actorId:origin.actor_id??"",revision:origin.revision,originReady:!!origin.official_id&&!origin.draft_id,
    rooms:origin.rooms.map(({id,nome})=>({id,nome})),linked:[...linked.peers],ready:[],blocked:[]};
  if(!result.originReady)return result;
  const groupSlots=linked.slots.size?linked.slots:undefined;
  const availablePeerIds=peerIds.filter(id=>!linked.peers.has(id));
  for(let i=0;i<availablePeerIds.length;i+=3){
    if(signal?.aborted)throw new Error("Consulta cancelada.");
    const boards=await Promise.all(availablePeerIds.slice(i,i+3).map(async peerId=>({peerId,peer:await readTimetableEditor({...scope,turmaId:peerId},signal)})));
    for(const {peerId,peer} of boards){
      const preview=buildSharedLessonPreview({...scope,turmaIds:[scope.turmaId,peerId]},[{turmaId:scope.turmaId,board:origin},{turmaId:peerId,board:peer}]);
      const subject=preview.subjects.find(row=>row.subjectId===subjectId);
      if(!subject)continue;
      if(jointBoardLinks(peer,subjectId).peers.size)result.blocked.push({id:peerId,reason:"Já noutra aula conjunta"});
      else if(jointPeerMatchesCell(preview,subjectId,slotId,peerId,professorId,groupSlots))result.ready.push({id:peerId,revision:peer.revision,
        pairs:sharedLessonCellJoinPairs(buildSharedLessonJoinPairs(subject.windows,subject.placements,peerId,groupSlots??new Set([slotId])),slotId,groupSlots)});
      else result.blocked.push({id:peerId,reason:blockedReason(preview,subjectId,peerId)});
    }
  }
  return result;
}
