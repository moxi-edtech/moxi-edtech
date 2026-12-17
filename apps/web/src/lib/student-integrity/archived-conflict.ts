import { NextResponse } from "next/server";
type ErrorLike={message?:unknown;code?:unknown}|null|undefined;
export const ARCHIVED_STUDENT_CONFLICT="ARCHIVED_STUDENT_IDENTITY_CONFLICT";
export function archivedStudentConflict(error:ErrorLike) {
  return error?.message===ARCHIVED_STUDENT_CONFLICT && error?.code==="P0001";
}
// The persistent conflict appears on Super Admin's live integrity list.
// Never tell the school to repair identity, reconcile SQL or repeat payment.
export function archivedStudentConflictResponse(error:ErrorLike,escolaId:string,operation:string){
  if(!archivedStudentConflict(error))return null;
  const requestId=crypto.randomUUID();
  console.warn("[command-center] archived identity conflict",{code:ARCHIVED_STUDENT_CONFLICT,school:escolaId,operation,requestId});
  return NextResponse.json({ok:false,code:ARCHIVED_STUDENT_CONFLICT,requestId,error:"Este registo está protegido pelo KLASSE. O suporte irá tratar do caso."},{status:409,headers:{"Cache-Control":"private, no-store","X-Correlation-ID":requestId}});
}
