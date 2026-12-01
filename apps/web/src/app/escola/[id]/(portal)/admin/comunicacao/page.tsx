import Link from "next/link";
import { notFound } from "next/navigation";
import { MessageSquare, RadioTower, Megaphone, Wallet, ChevronRight } from "lucide-react";
import { supabaseServer } from "@/lib/supabaseServer";
import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser";
import { communicationAccess, canComposeSms, manualSmsEnabled } from "@/lib/klasse-connect/communication-view";
import { PORTAL_PAGE_INSET } from "@/lib/layout/portal-page";
import { buildPortalHref } from "@/lib/navigation";

export const dynamic = "force-dynamic";
export default async function CommunicationsPage({params}:{params:Promise<{id:string}>}) {
  const {id}=await params;
  const db=await supabaseServer();
  const {data:{user},error}=await db.auth.getUser();
  if(error||!user)notFound();
  const school=await resolveEscolaIdForUser(db,user.id,id);
  if(!school)notFound();
  // Use fresh membership, never the normalized sidebar role as authorization.
  const {data:membership,error:membershipError}=await db.from("escola_users").select("papel,role,tenant_type").eq("escola_id",school).eq("user_id",user.id).maybeSingle();
  if(membershipError||!membership||membership.tenant_type!=="k12")notFound();
  const access=communicationAccess(membership.papel??membership.role,membership.tenant_type);
  const enabled=process.env.KLASSE_CONNECT_ENABLED==="true";
  const financeEnabled=enabled&&process.env.KLASSE_CONNECT_QUEUE_ENABLED==="true"&&process.env.KLASSE_CONNECT_FINANCE_ENABLED==="true";
  // Channel cards link to existing, independently authorized operations.
  const manualEnabled=enabled&&process.env.KLASSE_CONNECT_QUEUE_ENABLED==="true"&&process.env.KLASSE_CONNECT_AUTOMATIONS_ENABLED==="true";
  const manualStatus=manualEnabled&&canComposeSms(membership.papel??membership.role,membership.tenant_type)
    ? await db.rpc("klasse_sms_manual" as never,{p_school:school,p_action:"status",p_kind:"student"} as never):null;
  const mayCompose=!manualStatus?.error&&manualSmsEnabled(manualStatus?.data);
  const items=[
    ...(mayCompose?[{title:"Enviar SMS",icon:MessageSquare,path:"/operacoes/comunicacao/enviar"}]:[]),
    ...(enabled&&access.smsManagement?[{title:"Central de SMS",icon:RadioTower,path:"/operacoes/comunicacao/sms"}]:[]),
    ...(financeEnabled&&access.finance?[{title:"Cobranças por SMS",icon:Wallet,path:"/operacoes/financeiro/cobrancas"}]:[]),
    ...(access.notices?[{title:"Avisos no portal",icon:Megaphone,path:"/operacoes/avisos/novo"}]:[]),
    {title:"WhatsApp",icon:MessageSquare,path:"/operacoes/comunicacao/whatsapp"}
  ];
  return <main className={PORTAL_PAGE_INSET+" space-y-4"}>
    <header><h1 className="text-2xl font-semibold text-klasse-green">Comunicações</h1></header>
    <div className="grid gap-3 sm:grid-cols-2">
      {items.map(({title,icon:Icon,path})=><Link key={path} href={buildPortalHref(id,path)} className="group flex min-h-14 items-center gap-3 rounded-xl border border-border bg-card p-4 hover:border-klasse-gold focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-klasse-gold/20">
        <Icon aria-hidden="true" className="size-5 shrink-0 text-muted-foreground group-hover:text-klasse-gold"/><div className="min-w-0 flex-1"><h2 className="font-semibold text-foreground">{title}</h2></div><ChevronRight className="size-4 shrink-0 text-muted-foreground"/>
      </Link>)}
    </div>
  </main>;
}
