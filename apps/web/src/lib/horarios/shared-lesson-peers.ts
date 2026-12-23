import { buildSharedLessonJoinPairs, buildSharedLessonPreview } from "./shared-lesson-preview";
import { sharedLessonCellJoinPairs } from "./shared-lesson-cell";
import { formatHorarioTurmaNome, formatTurnoDisplay } from "../../utils/formatters";
import { readTimetableEditor } from "./timetable-editor-contract";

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
export function jointPeerRoster<T extends JointRosterRow>(rows:readonly T[], originId:string):T[] {
  const origin=rows.find(row=>row.id===originId);if(!origin)return [];
  return rows.filter(row=>row.id!==originId&&row.horario_status==="publicado"&&
    (!!origin.classe_id&&origin.classe_id===row.classe_id||!!gradeName(origin)&&gradeName(origin)===gradeName(row)));
}
type Preview=ReturnType<typeof buildSharedLessonPreview>;
export function jointPeerMatchesCell(preview:Preview,subjectId:string,slotId:string,peerId:string,professorId?:string):boolean {
  const subject=preview.subjects.find(row=>row.subjectId===subjectId);
  if(!subject||!subject.canJoin||!professorId||subject.teacherId!==professorId)return false;
  return sharedLessonCellJoinPairs(buildSharedLessonJoinPairs(subject.windows,subject.placements,peerId,new Set([slotId])),slotId).length===1;
}
/** Read only after a slot is opened; one origin read, three peer reads in flight at most.
 * Never use a name match as subject identity or treat a failed read as eligibility. */
export async function readCompatibleJointPeers(scope:{schoolId:string; yearId:string; turmaId:string},peerIds:readonly string[],
  subjectId:string,slotId:string,professorId:string|undefined,signal?:AbortSignal):Promise<string[]> {
  if(!peerIds.length||!professorId)return [];
  const origin=await readTimetableEditor(scope,signal);
  const result:string[]=[];
  for(let i=0;i<peerIds.length;i+=3){
    if(signal?.aborted)throw new Error("Consulta cancelada.");
    const batch=await Promise.all(peerIds.slice(i,i+3).map(async peerId=>{
      const peer=await readTimetableEditor({...scope,turmaId:peerId},signal);
      const preview=buildSharedLessonPreview({...scope,turmaIds:[scope.turmaId,peerId]},[{turmaId:scope.turmaId,board:origin},{turmaId:peerId,board:peer}]);
      return jointPeerMatchesCell(preview,subjectId,slotId,peerId,professorId)?peerId:null;
    }));
    result.push(...batch.filter((id):id is string=>!!id));
  }
  return result;
}
