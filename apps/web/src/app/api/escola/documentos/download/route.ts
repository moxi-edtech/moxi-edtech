import { supabaseServerTyped } from "@/lib/supabaseServer";
import { isRevocableSchoolBucket, validSchoolDocumentPath } from "@/lib/documentos/revocable-school-document";
import { directPartialPautaTurma, pautaContentDisposition } from "@/lib/documentos/pauta-filename";
import { readPautaFilename } from "@/lib/documentos/pauta-filename.server";
export const dynamic = "force-dynamic";
export const revalidate = 0;
export const fetchCache = "force-no-store";
const headers = { "Cache-Control": "private, no-store, max-age=0", "Referrer-Policy": "no-referrer", "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "sandbox; default-src 'none'; frame-ancestors 'self'" };
function deny(status: number) { return Response.json({ok:false,error:"Documento indisponível."},{status,headers}); }
export async function GET(req: Request) {
  const query = new URL(req.url).searchParams;
  const bucket = query.get("bucket") ?? "", path = query.get("path") ?? "";
  if (!isRevocableSchoolBucket(bucket) || !validSchoolDocumentPath(path)) return deny(400);
  const db = await supabaseServerTyped<any>();
  const {data:auth,error:authError}=await db.auth.getUser();
  if(authError||!auth?.user) return deny(401);
  // The authoritative checks are in Storage RLS (school, role, object and
  // current session). No cached membership, caller-selected role or service key.
  const {data:live,error:liveError}=await db.rpc("klasse_auth_session_live");
  if(liveError||live!==true) return deny(403);
  const school=path.split("/")[0];
  let pautaTurmaId: string | null = null;
  // Do not expose an unpublished artifact merely because a storage path is known.
  if(bucket==="pautas_oficiais_fechadas"){
    const {data:publication,error}=await db.from("pautas_oficiais").select("id,turma_id").eq("escola_id",school).eq("pdf_path",path).eq("status","SUCCESS").limit(1).maybeSingle();
    if(error)return deny(404);
    if(publication) pautaTurmaId = publication.turma_id;
    if(!publication){
      const {data:partial,error:partialError}=await db.rpc("pauta_direct_partial_read_v1",{p_path:path});
      if(partialError||partial!==true)return deny(404);
      pautaTurmaId = directPartialPautaTurma(path, school);
    }
  }
  if(bucket==="fichas-inscricao"){
    const {data:application,error}=await db.from("candidaturas").select("id").eq("escola_id",school).eq("ficha_pdf_path",path).limit(1).maybeSingle();
    if(error||!application)return deny(404);
  }
  // Only raster images and PDFs are eligible for inline display. Validate
  // bytes instead of trusting user-controlled Storage metadata or extension.
  const {data:blob,error}=await db.storage.from(bucket).download(path);
  if(error||!blob)return deny(404);
  if(blob.size>25*1024*1024)return deny(413);
  const bytes=new Uint8Array(await blob.slice(0,16).arrayBuffer());
  const ascii=(start:number,end:number)=>String.fromCharCode(...bytes.slice(start,end));
  const type=ascii(0,5)==="%PDF-"?"application/pdf":
    bytes[0]===255&&bytes[1]===216&&bytes[2]===255?"image/jpeg":
    bytes[0]===137&&ascii(1,4)==="PNG"&&bytes[4]===13&&bytes[5]===10&&bytes[6]===26&&bytes[7]===10?"image/png":
    ascii(0,4)==="RIFF"&&ascii(8,12)==="WEBP"?"image/webp":null;
  if(!type || (bucket!=="candidaturas"&&type!=="application/pdf"))return deny(422);
  const disposition = bucket === "pautas_oficiais_fechadas"
    ? pautaContentDisposition(await readPautaFilename(db, school, pautaTurmaId))
    : "inline";
  return new Response(blob,{headers:{...headers,"Content-Type":type,"Content-Disposition":disposition}});
}
