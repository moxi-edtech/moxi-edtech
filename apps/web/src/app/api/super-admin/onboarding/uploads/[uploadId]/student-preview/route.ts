import { createHash } from "node:crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { requireCrmRoute } from "@/lib/auth/requireCrmRoute";
import { intakeBatchRows, intakeFields, parseIntakeWorkbook, reviewIntakeRows, registrationRows, reconcileIntakeRows, suggestIntakeMapping, type IntakeMapping } from "@/lib/crm/student-intake";
export const dynamic="force-dynamic";
const schema=z.object({operation:z.enum(["matricula","bolsa","preparar"]).optional(),confirmUnlisted:z.boolean().default(false),defaultStart:z.string().max(10).optional(),justification:z.string().trim().max(500).optional(),apply:z.boolean().default(false),sheet:z.number().int().min(0).max(100).default(0),header:z.number().int().min(0).max(100).optional(),mapping:z.record(z.string(),z.number().int().min(0).max(119)).optional()});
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
  const sourceHash=createHash("sha256").update(bytes).digest("hex");
  const sourceMapping={sheet:parsed.data.sheet,header:workbook.headerIndex,mapping,ano_letivo:String(school.ano_letivo)};
  if(parsed.data.operation){
   if(!school.escola_id||upload.status!=="aprovado"||!parsed.data.mapping)return json({error:"Associe a escola, aprove o documento e confira as colunas."},409);
   const preparing=parsed.data.operation==="preparar";
   if(preparing&&upload.intake_category!=="bolseiros")return json({error:"Seleccione uma lista de bolseiros."},400);
   const batchRows=intakeBatchRows(reviewed,upload.intake_category,parsed.data.operation==="matricula"?"matricula":"bolsa",parsed.data.defaultStart);
   if(batchRows.length>1000)return json({error:"Use listas de até 1.000 alunos."},409);
   const {data,error}=await db.rpc(preparing?"crm_intake_prepare_scholarships":"crm_intake_apply_batch",{p_upload_id:uploadId,...(preparing?{}:{p_operation:parsed.data.operation}),p_hash:sourceHash,p_mapping:parsed.data.operation==="matricula"?{...sourceMapping,confirm_unlisted:parsed.data.confirmUnlisted}:sourceMapping,p_rows:batchRows,p_apply:parsed.data.apply,p_justification:parsed.data.justification||null});
   if(error||!data?.ok){
    const message=String(error?.message||"");
    const line=message.match(/\(line (\d+)\)/)?.[1];
    return json({error:message.includes("scholarship documents not reconciled")?"Confira e prepare todas as listas de bolseiros recebidas antes de confirmar matrículas.":line?`Linha ${line}: existem pagamentos, documentos ou valores que exigem revisão individual. Este bloco não foi aplicado. Os blocos anteriores permanecem concluídos.`:error?.code==="42501"?"Não tem autorização para esta operação.":error?.code==="40001"?"Os dados mudaram durante o processamento. Confira novamente o lote original.":"Não foi possível concluir este lote. Confira o cadastro importado, o ano lectivo, as turmas e a vigência das bolsas."},409);
   }
   return json(data);
  }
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
   const {data,error}=await db.rpc("crm_import_student_registrations",{p_upload_id:uploadId,p_hash:sourceHash,p_mapping:sourceMapping,p_rows:registrationRows(rows)});
   if(error||!data?.ok)return json({error:"Não foi possível importar os cadastros. Confira o ano lectivo, o limite do plano e os conflitos de identidade. Nenhuma alteração parcial foi confirmada."},409);
   return json(data);
  }
  let registered=false;
  if(upload.intake_category==="alunos"&&school.escola_id){const {data:ledger,error:ledgerError}=await db.from("import_migrations").select("id,status,file_hash,column_map").eq("crm_source_upload_id",uploadId).eq("escola_id",school.escola_id).maybeSingle();if(ledgerError)return json({error:"Não foi possível confirmar o cadastro importado."},409);registered=ledger?.status==="imported"&&ledger.file_hash===sourceHash;}
  return json({ok:true,category:upload.intake_category,approved:upload.status==="aprovado",registered,canImport:!registered&&upload.intake_category==="alunos"&&upload.status==="aprovado"&&!!school.escola_id&&rows.length>0&&rows.length<=1000&&!rows.some(r=>r.issues.length),schoolYear:school.ano_letivo,linked:!!school.escola_id,sheetNames:workbook.sheetNames,headerIndex:workbook.headerIndex,headers:workbook.headers,mapping,total:rows.length,issues:rows.filter(r=>r.issues.length).length,scholarships:rows.filter(r=>r.bolsa.kind==="grant").length,rows:rows.slice(0,100).map(({values,bolsa,issues,line,...other})=>({values,bolsa,issues,line,...("match" in other&&"existingScholarship" in other?{match:other.match,existingScholarship:other.existingScholarship}: {})})),truncated:rows.length>100});
 }catch(e){return json({error:e instanceof Error?e.message:"Não foi possível interpretar o ficheiro."},422);}
}
