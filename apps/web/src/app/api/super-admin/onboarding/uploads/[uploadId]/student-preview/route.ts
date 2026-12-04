import { createHash } from "node:crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { requireCrmRoute } from "@/lib/auth/requireCrmRoute";
import { intakeFields, parseIntakeWorkbook, reviewIntakeRows, registrationRows, reconcileIntakeRows, suggestIntakeMapping, type IntakeMapping } from "@/lib/crm/student-intake";
export const dynamic="force-dynamic";
const schema=z.object({apply:z.boolean().default(false),sheet:z.number().int().min(0).max(100).default(0),header:z.number().int().min(0).max(100).optional(),mapping:z.record(z.string(),z.number().int().min(0).max(119)).optional()});
const json=(data:unknown,status=200)=>NextResponse.json(data,{status,headers:{"Cache-Control":"no-store"}});
export async function POST(req:Request,{params}:{params:Promise<{uploadId:string}>}){
 if(req.headers.get("content-type")?.split(";")[0].trim().toLowerCase()!=="application/json")return json({error:"Pedido inválido."},415);
 const auth=await requireCrmRoute();if(!auth.ok)return auth.response;if(auth.area!=="admin")return json({error:"Sem permissão."},403);
 const {uploadId}=await params;if(!z.string().uuid().safeParse(uploadId).success)return json({error:"Ficheiro inválido."},400);
 const parsed=schema.safeParse(await req.json().catch(()=>null));if(!parsed.success)return json({error:"Confira a folha e as colunas."},400);
 const db=auth.supabase as any;
 const {data:upload,error}=await db.from("onboarding_uploads").select("id,onboarding_id,file_path,original_name,intake_category,status").eq("id",uploadId).maybeSingle();
 if(error||!upload||!["alunos","bolseiros"].includes(upload.intake_category))return json({error:"Seleccione um ficheiro de alunos ou bolseiros."},404);
 const {data:school,error:schoolError}=await db.from("onboarding_requests").select("escola_id,ano_letivo,status").eq("id",upload.onboarding_id).maybeSingle();
 if(schoolError||!school||school.status==="cancelado")return json({error:"Pedido indisponível."},404);
 const filename=upload.original_name||upload.file_path;
 if(!/\.(xlsx|xls|csv)$/i.test(filename))return json({error:"Este formato exige revisão manual. Descarregue o original."},422);
 const {data:blob,error:downloadError}=await auth.supabase.storage.from("onboarding").download(upload.file_path);
 if(downloadError||!blob||blob.size>4*1024*1024)return json({error:"Não foi possível ler o ficheiro."},422);
 try{
  const bytes=Buffer.from(await blob.arrayBuffer());
  const workbook=parseIntakeWorkbook(bytes,filename,parsed.data.sheet,parsed.data.header);
  const mapping=(parsed.data.mapping??suggestIntakeMapping(workbook.headers)) as IntakeMapping;
  if(Object.entries(mapping).some(([k,v])=>!Object.prototype.hasOwnProperty.call(intakeFields,k)||v>=workbook.headers.length)||new Set(Object.values(mapping)).size!==Object.values(mapping).length)return json({error:"Cada campo deve corresponder a uma coluna diferente."},400);
  const reviewed=reviewIntakeRows(workbook.rows,mapping,upload.intake_category);
  let rows: ReturnType<typeof reconcileIntakeRows> | typeof reviewed=reviewed;
  if(school.escola_id){
   // Read all candidate rows in bounded batches, never choose by name alone.
   const students=new Map<string,any>();
   const process=[...new Set(reviewed.map(r=>r.values.processo).filter(Boolean))];
   const bi=[...new Set(reviewed.map(r=>r.values.bi.trim().toUpperCase().replace(/\s/g,"")).filter(Boolean))];
   for(const [column,values] of [["numero_processo",process],["numero_processo_legado",process],["bi_numero",bi]] as const){
    for(let i=0;i<values.length;i+=100){
     const {data,error}=await db.from("alunos").select("id,nome,nome_completo,numero_processo,numero_processo_legado,bi_numero,deleted_at").eq("escola_id",school.escola_id).in(column,values.slice(i,i+100)).limit(1000);
     if(error||!data||data.length>=1000)return json({error:"Não foi possível confirmar as identidades da lista."},409);
     for(const student of data)students.set(student.id,student);
    }
   }
   const ids=[...students.keys()],enrollments:any[]=[];
   if(!/^20\d{2}$/.test(String(school.ano_letivo)))return json({error:"Confirme o ano lectivo da escola."},409);
   for(let i=0;i<ids.length;i+=100){const {data,error}=await db.from("matriculas").select("id,aluno_id,ano_letivo,turma_id,ativo,status,bolsa_integral,bolsa_parcial_percentagem,percentagem_desconto").eq("escola_id",school.escola_id).eq("ano_letivo",Number(school.ano_letivo)).in("aluno_id",ids.slice(i,i+100)).limit(1000);if(error||!data||data.length>=1000)return json({error:"Não foi possível confirmar as matrículas."},409);enrollments.push(...data);}
   rows=reconcileIntakeRows(reviewed,[...students.values()],enrollments,upload.intake_category);
  }
  if(parsed.data.apply){
   if(upload.intake_category!=="alunos"||upload.status!=="aprovado"||!school.escola_id||!parsed.data.mapping||rows.length>1000||rows.some(r=>r.issues.length))return json({error:"A lista deve estar aprovada, associada à escola e sem divergências. Máximo de 1.000 alunos por ficheiro."},409);
   const {data,error}=await db.rpc("crm_import_student_registrations",{p_upload_id:uploadId,p_hash:createHash("sha256").update(bytes).digest("hex"),p_mapping:{sheet:parsed.data.sheet,header:workbook.headerIndex,mapping,ano_letivo:String(school.ano_letivo)},p_rows:registrationRows(rows)});
   if(error||!data?.ok)return json({error:"Não foi possível importar os cadastros. Confira o ano lectivo, o limite do plano e os conflitos de identidade. Nenhuma alteração parcial foi confirmada."},409);
   return json(data);
  }
  return json({ok:true,canImport:upload.intake_category==="alunos"&&upload.status==="aprovado"&&!!school.escola_id&&rows.length>0&&rows.length<=1000&&!rows.some(r=>r.issues.length),schoolYear:school.ano_letivo,linked:!!school.escola_id,sheetNames:workbook.sheetNames,headerIndex:workbook.headerIndex,headers:workbook.headers,mapping,total:rows.length,issues:rows.filter(r=>r.issues.length).length,scholarships:rows.filter(r=>r.bolsa.kind==="grant").length,rows:rows.slice(0,100).map(({values,bolsa,issues,line,...other})=>({values,bolsa,issues,line,...("match" in other&&"existingScholarship" in other?{match:other.match,existingScholarship:other.existingScholarship}: {})})),truncated:rows.length>100});
 }catch(e){return json({error:e instanceof Error?e.message:"Não foi possível interpretar o ficheiro."},422);}
}
