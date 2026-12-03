import { NextResponse } from "next/server";
import { createRouteClient } from "@/lib/supabase/route-client";
import { requireRoleInSchool } from "@/lib/authz";
import { K12_FINANCEIRO_OPERACIONAL_ROLE_GROUP } from "@/lib/roles";
import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser";
import { storedProofPath } from "@/lib/financeiro/manual-proof";
export const dynamic = "force-dynamic";
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const fail=(status:number)=>new NextResponse("Comprovativo indisponível.",{status,headers:{"Cache-Control":"private, no-store","Content-Type":"text/plain; charset=utf-8"}});
export async function GET(request: Request) {
  try {
    const url=new URL(request.url);
    const school=url.searchParams.get("escolaId")||"",id=url.searchParams.get("pagamentoId")||"";
    if(!UUID.test(school)||!UUID.test(id))return fail(400);
    const db=await createRouteClient();
    const {data:auth}=await db.auth.getUser();
    if(!auth.user)return fail(401);
    if(await resolveEscolaIdForUser(db,auth.user.id,school)!==school)return fail(403);
    const allowed=await requireRoleInSchool({supabase:db,escolaId:school,roles:[...K12_FINANCEIRO_OPERACIONAL_ROLE_GROUP]});
    if(allowed.error)return fail(403);
    const {data:payment,error}=await db.from("pagamentos").select("aluno_id,evidence_url").eq("id",id).eq("escola_id",school).maybeSingle();
    if(error)return fail(404);
    const row=payment??(await db.from("pagamento_intents").select("aluno_id,evidence_url").eq("id",id).eq("escola_id",school).maybeSingle()).data;
    if(!row?.evidence_url||!row.aluno_id)return fail(404);
    const path=storedProofPath(row.evidence_url,process.env.NEXT_PUBLIC_SUPABASE_URL??"",school,row.aluno_id);
    if(!path)return fail(404);
    const {data:proof,error:signError}=await db.storage.from("billing-proofs").createSignedUrl(path,120);
    if(signError||!proof?.signedUrl)return fail(404);
    return NextResponse.redirect(proof.signedUrl,{status:302,headers:{"Cache-Control":"private, no-store","Referrer-Policy":"no-referrer"}});
  } catch {return fail(500);}
}
