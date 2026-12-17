import { notFound } from "next/navigation";
import { DashboardHeader } from "@/components/layout/DashboardHeader";
import MapaAproveitamentoClient from "@/app/secretaria/(portal-secretaria)/relatorios/mapa-aproveitamento/ui";
import { supabaseServer } from "@/lib/supabaseServer";
import { resolveEscolaParam } from "@/lib/tenant/resolveEscolaParam";
import { requireRoleInSchool } from "@/lib/authz";
import { K12_ADMIN_ROLE_GROUP } from "@/lib/roles";
export const dynamic="force-dynamic";
export default async function Page({params}:{params:Promise<{id:string}>}){
 const {id}=await params;
 const db=await supabaseServer();
 const {escolaId}=await resolveEscolaParam(db,id);
 if(!escolaId)notFound();
 const access=await requireRoleInSchool({supabase:db,escolaId,roles:[...K12_ADMIN_ROLE_GROUP,"admin_financeiro"],productContext:"k12"});
 if(access.error||!access.user)notFound();
 return <div className="space-y-4"><DashboardHeader title="Mapa de Aproveitamento" breadcrumbs={[{label:"Início",href:`/escola/${id}/admin/dashboard`},{label:"Mapa de Aproveitamento"}]}/><MapaAproveitamentoClient key={escolaId} escolaId={escolaId}/></div>;
}
