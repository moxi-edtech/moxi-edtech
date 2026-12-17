import { notFound } from "next/navigation";
import { supabaseServer } from "@/lib/supabaseServer";
import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser";
import { canComposeSms } from "@/lib/klasse-connect/communication-view";
import { buildPortalHref } from "@/lib/navigation";
import { ManualSmsComposer, type SmsRecipientItem } from "@/components/klasse-connect/ManualSmsComposer";

export default async function ComposePage({params,searchParams}:{params:Promise<{id:string}>;searchParams:Promise<{alunoId?:string|string[]}>}){
 if(process.env.KLASSE_CONNECT_ENABLED!=="true"||process.env.KLASSE_CONNECT_QUEUE_ENABLED!=="true"||process.env.KLASSE_CONNECT_AUTOMATIONS_ENABLED!=="true")notFound();
 const {id}=await params;
 const db=await supabaseServer();
 const {data:{user},error}=await db.auth.getUser();
 if(error||!user)notFound();
 const school=await resolveEscolaIdForUser(db,user.id,id);
 if(!school)notFound();
 const {data:member,error:membershipError}=await db.from("escola_users").select("papel,role,tenant_type").eq("escola_id",school).eq("user_id",user.id).maybeSingle();
 if(membershipError||!member||!canComposeSms(member.papel??member.role,member.tenant_type))notFound();
 const {alunoId}=await searchParams;
 let student:SmsRecipientItem|null=null;
 if(alunoId!==undefined){
  if(typeof alunoId!=="string"||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(alunoId))notFound();
  const {data:aluno,error:studentError}=await db.from("alunos").select("id,nome,nome_completo").eq("escola_id",school).eq("id",alunoId).is("deleted_at",null).maybeSingle();
  if(studentError||!aluno)notFound();
  student={id:aluno.id,label:aluno.nome_completo||aluno.nome||"Aluno seleccionado"};
 }
 return <ManualSmsComposer key={id+":"+(student?.id??"all")} school={id} initialStudent={student} backHref={student?buildPortalHref(id,"/operacoes/alunos/"+encodeURIComponent(student.id)):undefined}/>;
}
