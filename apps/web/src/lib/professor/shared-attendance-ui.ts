import { z } from "zod";
const uuid=z.string().uuid();
const status=z.enum(["presente","falta","atraso"]);
export const groupedAttendanceRef=z.object({groupId:uuid,occurrenceNo:z.number().int().positive(),day:z.string().regex(/^\d{4}-\d{2}-\d{2}$/)});
export type GroupedAttendanceRef=z.infer<typeof groupedAttendanceRef>;
const snapshot=z.object({ok:z.literal(true),occurrenceId:uuid,day:z.string(),subjectId:uuid,
 members:z.array(z.object({turmaId:uuid,turmaDisciplinaId:uuid,turmaNome:z.string().trim().min(1),cursoNome:z.string().trim().min(1).nullish(),
  baseVersion:z.string().min(1),closed:z.boolean(),marks:z.record(uuid,status),
  students:z.array(z.object({alunoId:uuid,matriculaId:uuid,nome:z.string().trim().min(1)}))
 })).min(2)});
export type GroupedAttendanceSnapshot=z.infer<typeof snapshot>;
export type GroupedAttendanceStatus=z.infer<typeof status>;
export function parseGroupedAttendance(input:unknown,ref:Pick<GroupedAttendanceRef,"day">){
 const result=snapshot.safeParse(input);
 if(!result.success||result.data.day!==ref.day)return null;
 const classes=new Set<string>(),registrations=new Set<string>(),students=new Set<string>();
 for(const m of result.data.members){
  if(classes.has(m.turmaId))return null;
  classes.add(m.turmaId);
  const own=new Set(m.students.map(s=>s.alunoId));
  if(Object.keys(m.marks).some(id=>!own.has(id)))return null;
  for(const s of m.students){
   // Never choose a preferred enrolment or post the same person twice.
   if(registrations.has(s.matriculaId)||students.has(s.alunoId))return null;
   registrations.add(s.matriculaId);students.add(s.alunoId);
  }
 }
 return result.data;
}
export function groupedAttendanceMarks(data:GroupedAttendanceSnapshot){
 return Object.fromEntries(data.members.flatMap(m=>m.students.flatMap(s=>m.marks[s.alunoId]?[[s.matriculaId,m.marks[s.alunoId]]]:[]))) as Record<string,GroupedAttendanceStatus>;
}
export function groupedAttendancePayload(data:GroupedAttendanceSnapshot,marks:Record<string,GroupedAttendanceStatus>,mutationId:string){
 const openMembers=data.members.filter(m=>!m.closed);
 if(openMembers.some(m=>m.students.some(s=>!marks[s.matriculaId])))return null;
 const members=Object.fromEntries(openMembers.map(m=>[m.turmaId,{baseVersion:m.baseVersion,
  presencas:m.students.flatMap(s=>marks[s.matriculaId]?[{alunoId:s.alunoId,status:marks[s.matriculaId]}]:[])}]));
 if(!Object.values(members).some(m=>m.presencas.length))return null;
 return {occurrenceId:data.occurrenceId,mutationId,...(openMembers.length<data.members.length?{partial:true as const}:{}),members};
}

const capturedList=z.object({ok:z.literal(true),occurrences:z.array(z.object({
 occurrenceId:uuid,day:z.string(),subjectId:uuid,startsAt:z.string().min(1),endsAt:z.string().min(1),
 members:z.array(z.object({turmaId:uuid,turmaNome:z.string().trim().min(1)})).min(2),
}))});
export type CapturedGroupedAttendance=z.infer<typeof capturedList>["occurrences"][number];
export function parseCapturedGroupedAttendance(input:unknown,day:string){
 const parsed=capturedList.safeParse(input);
 if(!parsed.success)return null;
 const seen=new Set<string>();
 for(const row of parsed.data.occurrences){
  if(row.day!==day||seen.has(row.occurrenceId)||new Set(row.members.map(m=>m.turmaId)).size!==row.members.length)return null;
  seen.add(row.occurrenceId);
 }
 return parsed.data.occurrences;
}
