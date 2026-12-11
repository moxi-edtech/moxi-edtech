import {notFound} from "next/navigation";
import {DirectorShell} from "@/components/layout/klasse/DirectorShell";
import FuncionariosPage from "@/app/escola/[id]/(portal)/funcionarios/page";
import {identityUuid} from "@/lib/institutional-access/identity-admin";
import {identityAdminClient,readIdentityDirectory} from "@/lib/institutional-access/identity-admin.server";

// Exact preview route: reuse the current directory, never the permissive
// legacy portal guard. Keep the existing portal layout untouched for other roles.
export async function DirectorIdentityPage({id,portal}:{id:string;portal:"operacoes"|"admin"}){
 if(!identityUuid(id))notFound();
 const db=await identityAdminClient();
 const initial=await readIdentityDirectory(db,id,portal);
 if(!initial)return <p role="alert" className="p-4 text-sm">Não foi possível consultar os funcionários.</p>;
 const base=`/escola/${id}/${portal}/gestao-acessos`;
 const title=portal==="operacoes"?"Direção":"Gestão Pedagógica";
 const items=[{href:`/escola/${id}/direccao`,label:"Visão geral",icon:"LayoutDashboard"},{href:base,label:"Gestão de acessos",icon:"ShieldCheck",children:[{href:base,label:"Funcionários"}]}];
 return <DirectorShell title={title} schoolId={id} items={items}><FuncionariosPage key={id+":"+portal} embedded identity={{portal,schoolId:id,initial}}/></DirectorShell>;
}
