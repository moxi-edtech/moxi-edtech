import {NextResponse} from "next/server";
import {z} from "zod";
import * as XLSX from "xlsx";
import {requireCrmRoute} from "@/lib/auth/requireCrmRoute";
import {documentPreviewKind,safeDocumentMediaType} from "@/lib/crm/document-preview";
export const dynamic="force-dynamic";
export const runtime="nodejs";
const headers={"Cache-Control":"no-store","Referrer-Policy":"no-referrer"};
const json=(data:unknown,status=200)=>NextResponse.json(data,{status,headers});
export async function GET(req:Request,{params}:{params:Promise<{uploadId:string}>}){
 const auth=await requireCrmRoute();if(!auth.ok)return auth.response;if(auth.area!=="admin")return json({error:"Sem permissão."},403);
 const {uploadId}=await params;const index=Number(new URL(req.url).searchParams.get("sheet")??0);
 if(!z.string().uuid().safeParse(uploadId).success||!Number.isInteger(index)||index<0||index>100)return json({error:"Pedido inválido."},400);
 const {data:doc,error}=await (auth.supabase as any).from("onboarding_uploads").select("file_path").eq("id",uploadId).maybeSingle();
 if(error||!doc)return json({error:"Documento indisponível."},404);
 const kind=documentPreviewKind(doc.file_path);
 if(!kind)return json({error:"Descarregue o original para consultar este formato."},422);
 const storage=auth.supabase.storage.from("onboarding");
 const {data:blob,error:downloadError}=await storage.download(doc.file_path);
 if(downloadError||!blob||!blob.size||blob.size>4*1024*1024)return json({error:"Não foi possível ler o ficheiro."},422);
 if(kind==="media"){
  const type=safeDocumentMediaType(new Uint8Array(await blob.slice(0,16).arrayBuffer()),blob.type,doc.file_path);
  if(!type)return json({error:"Formato não confirmado. Descarregue o original."},422);
  // Render on the private Storage origin, not inside the authenticated app DOM.
  const {data:link,error:linkError}=await storage.createSignedUrl(doc.file_path,60);
  if(linkError||!link?.signedUrl)return json({error:"Não foi possível abrir o ficheiro."},404);
  return NextResponse.redirect(link.signedUrl,{status:303,headers});
 }
 try{
  const book=XLSX.read(Buffer.from(await blob.arrayBuffer()),{type:"buffer",cellFormula:false,cellHTML:false,sheetRows:81});
  const name=book.SheetNames[index];if(!name)return json({error:"Folha indisponível."},400);
  const sheet=book.Sheets[name];
  const full=XLSX.utils.decode_range(sheet["!fullref"]??sheet["!ref"]??"A1:A1");
  const rows=XLSX.utils.sheet_to_json<unknown[]>(sheet,{header:1,range:{s:{r:0,c:0},e:{r:Math.min(full.e.r,79),c:Math.min(full.e.c,29)}},raw:false,defval:"",blankrows:true})
   .map(row=>row.map(cell=>String(cell??"").slice(0,200)));
  return json({sheets:book.SheetNames.slice(0,101),rows,truncated:full.e.r>=80||full.e.c>=30});
 }catch{return json({error:"Não foi possível pré-visualizar. Descarregue o original."},422);}
}
