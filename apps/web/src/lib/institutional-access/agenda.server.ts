import "server-only";
import type {SupabaseClient} from "@supabase/supabase-js";

export class PedagogicalAgendaError extends Error {
 constructor(readonly status:403|400|503,message:string){super(message);}
}
export function agendaRpcError(error:{code?:string}|null|undefined):never {
 throw new PedagogicalAgendaError(error?.code==="42501"?403:error?.code==="22023"?400:503,
  error?.code==="42501"?"Sem competência ou âmbito para esta agenda.":"Não foi possível confirmar o contrato da agenda.");
}
/** Paginate the purpose-bound reader; never fall back to raw tenant data or zero. */
export async function readPedagogicalAgenda(db:SupabaseClient<any>,schoolId:string,yearId:string){
 const items:Record<string,unknown>[]=[];
 for(let offset=0;offset<300;offset+=50){
  const {data,error}=await db.rpc("klasse_pedagogical_agenda_page_v1",{p_school:schoolId,p_year:yearId,p_offset:offset});
  if(error)agendaRpcError(error);
  if(!data||!Array.isArray(data.items)||data.items.length>50||
    data.items.some((item:Record<string,unknown>)=>item.escola_id!==schoolId)||
    (data.nextOffset!==null&&data.nextOffset!==offset+50))
   throw new PedagogicalAgendaError(503,"A agenda devolveu um âmbito inconsistente.");
  items.push(...data.items);
  if(data.nextOffset===null)return {data:items,error:null};
 }
 throw new PedagogicalAgendaError(503,"A agenda excede o limite de eventos desta consulta.");
}
