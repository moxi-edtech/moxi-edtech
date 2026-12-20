import { z } from "zod";
export const PROVA_BATCH=40;
export const MAX_PROVA_PRINT_ALL=1000;
export const MAX_PROVA_TURMAS=10;
export const PROVA_BATCH_SIZES=[40,20,10,5,1] as const;
export const turmaSchema=z.object({id:z.string().uuid(),nome:z.string().nullable(),letra:z.string().nullable(),curso:z.string().nullable(),turno:z.string().nullable(),sala:z.string().nullable(),total:z.number().int().nonnegative()});
export const recipientSchema=z.object({matricula_id:z.string().uuid(),turma_id:z.string().uuid(),turma:z.string().nullable(),letra:z.string().nullable(),curso:z.string().nullable(),turno:z.string().nullable(),sala:z.string().nullable(),nome:z.string(),numero_processo:z.string().nullable(),numero_chamada:z.number().int().nullable()});
export type PrintRecipient=z.infer<typeof recipientSchema>;
export type PrintTurma=z.infer<typeof turmaSchema>;
export const distributionResult=z.object({items:z.array(z.unknown()),total:z.number().int().nonnegative(),offset:z.number().int().nonnegative(),limit:z.number().int().refine(n=>PROVA_BATCH_SIZES.some(size=>size===n)),snapshot:z.string().regex(/^[a-f0-9]{32}$/)});
export const distributionQuery=z.object({
 prova:z.string().uuid(),versao:z.coerce.number().int().positive(),modo:z.enum(["turmas","alunos","imprimir"]),
 turmas:z.string().transform(s=>s?s.split(","):[]).pipe(z.array(z.string().uuid()).max(MAX_PROVA_TURMAS).refine(v=>new Set(v).size===v.length)),
 matricula:z.string().uuid().nullable(),offset:z.coerce.number().int().min(0).max(10000),limit:z.coerce.number().int().refine(n=>PROVA_BATCH_SIZES.some(size=>size===n)),
}).strict().superRefine((v,ctx)=>{
 const ok=v.modo==="turmas"?v.turmas.length===0&&!v.matricula&&!v.offset:v.modo==="alunos"?v.turmas.length===1&&!v.matricula&&!v.offset:v.turmas.length>0&&(!v.matricula||(v.turmas.length===1&&!v.offset));
 if(!ok)ctx.addIssue({code:z.ZodIssueCode.custom,message:"Selecção inválida."});
});
export function parseDistribution(q:URLSearchParams){
 return distributionQuery.safeParse({prova:q.get("prova"),versao:q.get("versao"),modo:q.get("modo"),turmas:q.get("turmas")??"",matricula:q.get("matricula"),offset:q.get("offset")??"0",limit:q.get("limit")??String(PROVA_BATCH)});
}
export function distributionError(error:{code?:string;message?:string}){
 if(error.code==="42501")return {status:403,message:"Prova ou destinatário não autorizado."};
 if(error.code==="40001")return {status:409,message:"A prova mudou. Reabra a versão aprovada."};
 if(error.code==="22023")return {status:409,message:error.message==="duplicate_active_enrollment"?"Existem matrículas activas duplicadas. Regularize antes de imprimir.":error.message==="no_eligible_students"?"Nenhum aluno elegível para esta selecção.":"Selecção indisponível ou acima do limite."};
 return {status:500,message:"Não foi possível consultar os destinatários."};
}
export function rpcArgs(escola:string,d:z.infer<typeof distributionQuery>){
 return {p_escola:escola,p_prova:d.prova,p_versao:d.versao,p_modo:d.modo,p_turmas:d.turmas,p_matricula:d.matricula,p_offset:d.offset,p_limit:d.limit};
}

/** Collect a bounded, complete roster using the existing authorized paginated RPC.
 * Never return a partial roster when a page fails or the ordered membership changes.
 */
export async function collectPrintRecipients(
 read:(offset:number,limit:number)=>PromiseLike<{data:unknown;error:{code?:string;message?:string}|null}>,
 options:{offset:number;limit:number;snapshot:string;all:boolean}
):Promise<{ok:true;recipients:PrintRecipient[]}|{ok:false;status:number;message:string}>{
 const invalid=()=>({ok:false as const,status:500,message:"Resposta de distribuição inválida."});
 const changed=()=>({ok:false as const,status:409,message:"A lista de destinatários mudou. Reabra a distribuição antes de imprimir."});
 const recipients:PrintRecipient[]=[];
 const seen=new Set<string>();
 let total:number|undefined;
 let offset=options.offset;
 const limit=options.all?PROVA_BATCH:options.limit;
 do{
  const result=await read(offset,limit);
  if(result.error)return {ok:false,...distributionError(result.error)};
  const page=distributionResult.safeParse(result.data);
  if(!page.success)return invalid();
  const data=page.data;
  if(data.snapshot!==options.snapshot||(total!==undefined&&data.total!==total))return changed();
  if(data.offset!==offset||data.limit!==limit||data.total<=offset)return invalid();
  total=data.total;
  if(options.all&&total>MAX_PROVA_PRINT_ALL)return {ok:false,status:413,message:"A selecção excede o máximo de 1000 provas num documento. Seleccione menos turmas ou um lote menor."};
  const items=recipientSchema.array().length(Math.min(limit,total-offset)).safeParse(data.items);
  if(!items.success)return invalid();
  for(const item of items.data){
   if(seen.has(item.matricula_id))return invalid();
   seen.add(item.matricula_id);
   recipients.push(item);
  }
  offset+=items.data.length;
 }while(options.all&&offset<total);
 return {ok:true,recipients};
}
