import { NextResponse } from "next/server";
import { getAlunoContext } from "@/lib/alunoContext";
import { resolveSelectedStudentId } from "@/lib/portalAlunoAuth";
import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser";
import { storedProofPath, proofExtension } from "@/lib/financeiro/manual-proof";
import { proofTimestamp,proofState } from "@/lib/financeiro/receiving-history";
export const dynamic="force-dynamic";
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const headers={"Cache-Control":"private, no-store","Referrer-Policy":"no-referrer"};
const fail=(status:number)=>NextResponse.json({ok:false,error:"Comprovativo indisponível."},{status,headers});
/** Never return persisted signed URLs or allow the caller to choose a storage path. */
export async function GET(request:Request) {
 try{
  const {supabase:db,ctx}=await getAlunoContext();
  if(!ctx?.userId||!ctx.escolaId)return fail(401);
  if(await resolveEscolaIdForUser(db,ctx.userId,ctx.escolaId)!==ctx.escolaId)return fail(403);
  const params=new URL(request.url).searchParams;
  const selected=params.get("studentId");
  if(selected&&!ctx.alunoIds.includes(selected))return fail(403);
  const student=resolveSelectedStudentId({selectedId:selected,authorizedIds:ctx.alunoIds,fallbackId:ctx.alunoId});
  if(!student)return fail(403);
  const kind=params.get("kind"),target=params.get("obligationId")??"",id=params.get("pagamentoId");
  if((kind!=="monthly"&&kind!=="service")||!UUID.test(target)||(id!==null&&!UUID.test(id)))return fail(400);
  const pageValue=Number(params.get("page")??"1");
  const page=Number.isSafeInteger(pageValue)&&pageValue>0?Math.min(pageValue,10000):1;
  // RLS plus explicit scope for both listing and issuing a fresh URL.
  let q=kind==="monthly"
   ? db.from("pagamentos").select("id,status,meta,evidence_url,created_at,settled_at",{count:"exact"}).eq("mensalidade_id",target)
   : db.from("pagamento_intents").select("id,status,meta,evidence_url,created_at,settled_at",{count:"exact"}).eq("servico_pedido_id",target);
  q=q.eq("escola_id",ctx.escolaId).eq("aluno_id",student).not("evidence_url","is",null);
  if(id){
   const {data,error}=await q.eq("id",id).maybeSingle();
   if(error||!data?.evidence_url)return fail(404);
   const path=storedProofPath(data.evidence_url,process.env.NEXT_PUBLIC_SUPABASE_URL??"",ctx.escolaId,student);
   if(!path)return fail(404);
   const {data:proof,error:downloadError}=await db.storage.from("billing-proofs").download(path);
   if(downloadError||!proof)return fail(404);
   const safeMime=Boolean(proofExtension(proof.type,new Uint8Array(await proof.slice(0,12).arrayBuffer())));
   return new NextResponse(proof.stream(),{headers:{...headers,"Content-Type":safeMime?proof.type:"application/octet-stream","Content-Disposition":safeMime?"inline":"attachment","X-Content-Type-Options":"nosniff","Content-Security-Policy":safeMime?"default-src 'none'; frame-ancestors 'self'":"sandbox; default-src 'none'"}});
  }
  const {data,count,error}=await q.order("created_at",{ascending:false}).order("id",{ascending:false}).range((page-1)*10,page*10-1);
  if(error)return fail(500);
  return NextResponse.json({ok:true,total:count??0,proofs:(data??[]).map(row=>({id:row.id,estado:proofState(row.status),enviado_em:proofTimestamp(row.meta),confirmado_em:row.status==="settled"?row.settled_at:null,disponivel:Boolean(row.evidence_url&&storedProofPath(row.evidence_url,process.env.NEXT_PUBLIC_SUPABASE_URL??"",ctx.escolaId!,student))}))},{headers});
 }catch{return fail(500);}
}
