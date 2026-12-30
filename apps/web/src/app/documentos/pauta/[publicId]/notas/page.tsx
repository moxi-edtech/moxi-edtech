import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { supabaseServer } from "@/lib/supabaseServer";
import { resolveVerifiedUser } from "@/lib/auth/verified-user";
import { verifyPublicPauta } from "@/lib/pedagogico/public-pauta-validation";
import { parsePautaVerification } from "@/lib/pedagogico/pauta-validation";
import { studentPautaResultSchema, type StudentPautaResult } from "@/lib/pedagogico/pauta-aluno-snapshot";
import StudentPautaCard from "./StudentPautaCard";

export const dynamic="force-dynamic";
export const revalidate=0;
export const fetchCache="force-no-store";
export const metadata:Metadata={title:"As minhas notas | KLASSE",robots:{index:false,follow:false,nocache:true},referrer:"no-referrer"};

export default async function StudentPautaPage({params,searchParams}:{
  params:Promise<{publicId:string}>;searchParams:Promise<{v?:string}>;
}) {
 const {publicId}=await params,{v}=await searchParams;
 const proof=typeof v==="string"?v:null;
 const parsed=parsePautaVerification(publicId,proof);
 if(!parsed)return <StudentPautaCard result={{status:"unavailable"}} pauta={null} backHref={null}/>;
 const publication=await verifyPublicPauta(publicId,proof);
 if(publication.status!=="valid"||publication.pauta.tipo!=="trimestral"||publication.pauta.publicado_para_alunos!==true)
   return <StudentPautaCard result={{status:"unavailable"}} pauta={null} backHref={null}/>;
 const backHref="/documentos/pauta/"+encodeURIComponent(publicId)+"?v="+encodeURIComponent(parsed.proof);
 const destination="/documentos/pauta/"+encodeURIComponent(publicId)+"/notas?v="+encodeURIComponent(parsed.proof);
 const supabase=await supabaseServer();
 const {user}=await resolveVerifiedUser(supabase as never);
 // Reuse the verified central login (number/password); fixed same-origin
 // return, validated also by the central tenant/role allowlist. No private ID.
 if(!user)redirect("/login?redirect="+encodeURIComponent(destination));
 let result:StudentPautaResult={status:"unavailable"};
 try {
   const client=supabase as unknown as {rpc(name:"pauta_aluno_consulta_v1",args:{p_kind:"oficial"|"parcial";p_public_id:string;p_proof:string}):PromiseLike<{data:unknown;error:unknown}>};
   const {data,error}=await client.rpc("pauta_aluno_consulta_v1",{p_kind:parsed.kind,p_public_id:parsed.id,p_proof:parsed.proof});
   if(!error){const validated=studentPautaResultSchema.safeParse(data);if(validated.success)result=validated.data;}
 }catch{/* No fallback to session hints, live grade tables or service-role. */}
 return <StudentPautaCard result={result} pauta={publication.pauta} backHref={backHref}/>;
}
