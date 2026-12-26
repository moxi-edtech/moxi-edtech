import { buildSharedLessonJoinPairs, buildSharedLessonPreview } from "./shared-lesson-preview";
import { sharedLessonCellJoinPairs } from "./shared-lesson-cell";
import { formatHorarioTurmaNome, formatTurnoDisplay } from "../../utils/formatters";
import type { JoinableTurma } from "./shared-lesson-join";
import { draftPlacement, readJointDraft, type JointDraftState } from "./shared-lesson-draft";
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
const shiftCode:Record<string,string>={matinal:"M",tarde:"T",noite:"N"};
/** No quadro de uma turma, o turno das outras só interessa quando é diferente. */
export function withoutSameShift(label:string,homeTurno?:string|null):string {
  const suffix=" · "+formatTurnoDisplay(shiftCode[homeTurno??""]);
  return suffix!==" · "&&label.endsWith(suffix)?label.slice(0,-suffix.length):label;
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
  subjectId:string,slotId:string,professorId:string|undefined,signal?:AbortSignal,draft?:JointDraftState|null):Promise<JointPeers> {
  const origin=await readTimetableEditor(scope,signal);
  const linked=jointBoardLinks(origin,subjectId);
  const result:JointPeers={actorId:origin.actor_id??"",revision:origin.revision,originReady:!!origin.official_id&&!origin.draft_id,
    rooms:origin.rooms.map(({id,nome})=>({id,nome})),linked:[...linked.peers],ready:[],blocked:[]};
  // Um grupo já publicado muda pelo seu próprio escritor, com tudo publicado.
  const drafting=!!draft&&(!result.originReady||!linked.peers.size)&&!draft.links.some(row=>row.grupo&&row.disciplina_id===subjectId);
  if(!result.originReady&&!drafting)return result;
  const at=origin.slots.find(slot=>slot.id===slotId);
  if(drafting&&!result.originReady){
    linked.slots.clear();linked.peers.clear();
    for(const row of draft!.links)if(row.slot_id===slotId&&row.disciplina_id===subjectId)linked.peers.add(row.turma_id);
    result.linked=[...linked.peers];
  }
  const groupSlots=linked.slots.size?linked.slots:undefined;
  const availablePeerIds=peerIds.filter(id=>!linked.peers.has(id));
  for(let i=0;i<availablePeerIds.length;i+=3){
    if(signal?.aborted)throw new Error("Consulta cancelada.");
    const boards=await Promise.all(availablePeerIds.slice(i,i+3).map(async peerId=>{
      const peerScope={...scope,turmaId:peerId};
      const peer=await readTimetableEditor(peerScope,signal);
      const linkedSlots=new Set((peer.joint_candidates??[]).filter(row=>row.joint_with_current&&row.disciplina_id===subjectId).map(row=>row.slot_id));
      // O candidato pode ser a âncora do rascunho: nesse lado a coluna da ligação
      // é nula e joint_candidates só vê horários publicados. Não voltar a mover
      // uma aula que já foi junta, nem confiar num rascunho de outra revisão.
      if(drafting&&at&&peer.draft_id&&professorId&&peer.subjects.some(row=>row.id===subjectId&&row.professor_id===professorId)){
        const peerDraft=await readJointDraft(peerScope,signal);
        if(!peerDraft||peerDraft.revisoes[peerId]!==peer.revision)throw new Error("O horário mudou. Reabra o quadro.");
        for(const row of peerDraft.links)if(row.disciplina_id===subjectId)linkedSlots.add(row.slot_id);
      }
      return {peerId,peer,linkedSlots};
    }));
    for(const {peerId,peer,linkedSlots} of boards){
      const place=drafting&&at?draftPlacement(peer,subjectId,professorId,{day:at.dia_semana,start:at.inicio,end:at.fim},linkedSlots):null;
      const draftable=place&&!("reason" in place)?place:undefined;
      if(drafting&&!result.originReady){
        if(draftable)result.ready.push({id:peerId,revision:peer.revision,pairs:[],draft:{...draftable,needed:true}});
        else if(place&&"reason" in place)result.blocked.push({id:peerId,reason:place.reason});
        continue;
      }
      const preview=buildSharedLessonPreview({...scope,turmaIds:[scope.turmaId,peerId]},[{turmaId:scope.turmaId,board:origin},{turmaId:peerId,board:peer}]);
      const subject=preview.subjects.find(row=>row.subjectId===subjectId);
      if(!subject)continue;
      if(jointBoardLinks(peer,subjectId).peers.size)result.blocked.push({id:peerId,reason:"Já noutra aula conjunta"});
      else if(jointPeerMatchesCell(preview,subjectId,slotId,peerId,professorId,groupSlots))result.ready.push({id:peerId,revision:peer.revision,
        pairs:sharedLessonCellJoinPairs(buildSharedLessonJoinPairs(subject.windows,subject.placements,peerId,groupSlots??new Set([slotId])),slotId,groupSlots),...(draftable?{draft:{...draftable,needed:false}}:{})});
      else if(draftable)result.ready.push({id:peerId,revision:peer.revision,pairs:[],draft:{...draftable,needed:true}});
      else result.blocked.push({id:peerId,reason:blockedReason(preview,subjectId,peerId)});
    }
  }
  return result;
}
