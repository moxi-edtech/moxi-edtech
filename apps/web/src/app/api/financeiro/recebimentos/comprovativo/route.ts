import { NextResponse } from "next/server";
import { createRouteClient } from "@/lib/supabase/route-client";
import { requireRoleInSchool } from "@/lib/authz";
import { K12_FINANCEIRO_OPERACIONAL_ROLE_GROUP } from "@/lib/roles";
import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser";
import { candidateProofPath } from "@/lib/financeiro/receiving-candidature";
import { storedProofPath, proofExtension } from "@/lib/financeiro/manual-proof";
export const dynamic = "force-dynamic";
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const fail=(status:number)=>new NextResponse("Comprovativo indisponível.",{status,headers:{"Cache-Control":"private, no-store","Content-Type":"text/plain; charset=utf-8"}});
export async function GET(request: Request) {
  try {
    const url=new URL(request.url);
    const school=url.searchParams.get("escolaId")||"",id=url.searchParams.get("pagamentoId")||"",candidate=url.searchParams.get("candidaturaId")||"";
    if(!UUID.test(school)||Boolean(id)===Boolean(candidate)||!UUID.test(id||candidate))return fail(400);
    const db=await createRouteClient();
    const {data:auth}=await db.auth.getUser();
    if(!auth.user)return fail(401);
    if(await resolveEscolaIdForUser(db,auth.user.id,school)!==school)return fail(403);
    const allowed=await requireRoleInSchool({supabase:db,escolaId:school,roles:[...K12_FINANCEIRO_OPERACIONAL_ROLE_GROUP]});
    if(allowed.error)return fail(403);
    if(candidate){
      const {data:row,error}=await db.from("candidaturas").select("dados_candidato").eq("id",candidate).eq("escola_id",school).maybeSingle();
      if(error||!row)return fail(404);
      const dados=row.dados_candidato as {pagamento?:unknown}|null;
      const path=candidateProofPath(dados?.pagamento,school,candidate,process.env.NEXT_PUBLIC_SUPABASE_URL??"");
      if(!path)return fail(404);
      const {data:blob,error:downloadError}=await db.storage.from("candidaturas").download(path);
      if(downloadError||!blob)return fail(404);
      return proofResponse(blob);
    }
    const {data:payment,error}=await db.from("pagamentos").select("aluno_id,evidence_url").eq("id",id).eq("escola_id",school).maybeSingle();
    if(error)return fail(404);
    const row=payment??(await db.from("pagamento_intents").select("aluno_id,evidence_url").eq("id",id).eq("escola_id",school).maybeSingle()).data;
    if(!row?.evidence_url||!row.aluno_id)return fail(404);
    const path=storedProofPath(row.evidence_url,process.env.NEXT_PUBLIC_SUPABASE_URL??"",school,row.aluno_id);
    if(!path)return fail(404);
    const {data:proof,error:downloadError}=await db.storage.from("billing-proofs").download(path);
    if(downloadError||!proof)return fail(404);
    return proofResponse(proof);
  } catch {return fail(500);}
}
async function proofResponse(proof:Blob){
    const safeMime=Boolean(proofExtension(proof.type,new Uint8Array(await proof.slice(0,12).arrayBuffer())));
    return new NextResponse(proof.stream(),{headers:{"Cache-Control":"private, no-store","Referrer-Policy":"no-referrer","Content-Type":safeMime?proof.type:"application/octet-stream","Content-Disposition":safeMime?"inline":"attachment","X-Content-Type-Options":"nosniff","Content-Security-Policy":safeMime?"default-src 'none'; frame-ancestors 'self'":"sandbox; default-src 'none'"}});
}
