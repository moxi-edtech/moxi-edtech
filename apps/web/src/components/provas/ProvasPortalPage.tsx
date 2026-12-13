import { notFound } from "next/navigation";
import ProvasWorkspace from "./ProvasWorkspace";
import { provaAccess } from "@/lib/provas/access";
import { PORTAL_PAGE_INSET } from "@/lib/layout/portal-page";

/** Portal entry points share the same authorized workspace, not another document engine. */
export default async function ProvasPortalPage({escolaParam,portal}:{escolaParam:string;portal:"secretaria"|"operacoes"|"admin"}){
 const access=await provaAccess(escolaParam);
 if(!access.ok||(!access.author&&!access.distribute&&!access.reviewOnly))notFound();
 const printOnly=!access.admin&&!access.author;
 return <div className={PORTAL_PAGE_INSET+" max-sm:px-2 max-sm:py-4"}><ProvasWorkspace key={access.escolaId+":"+portal} escolaId={access.escolaId} printOnly={printOnly} initialReview={access.reviewOnly}/></div>;
}
