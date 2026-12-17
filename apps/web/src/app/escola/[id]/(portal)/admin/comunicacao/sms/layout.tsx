import { notFound } from "next/navigation";
import { supabaseServer } from "@/lib/supabaseServer";
import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser";
import { communicationAccess } from "@/lib/klasse-connect/communication-view";

export default async function ConnectLayout({children,params}:{children:React.ReactNode;params:Promise<{id:string}>}) {
  const {id}=await params;
  const db=await supabaseServer();
  const {data:{user},error}=await db.auth.getUser();
  if(error||!user)notFound();
  const school=await resolveEscolaIdForUser(db,user.id,id);
  if(!school)notFound();
  const {data:member,error:membershipError}=await db.from("escola_users").select("papel,role,tenant_type").eq("escola_id",school).eq("user_id",user.id).maybeSingle();
  if(membershipError||!member||!communicationAccess(member.papel??member.role,member.tenant_type).smsManagement)notFound();
  return children;
}
