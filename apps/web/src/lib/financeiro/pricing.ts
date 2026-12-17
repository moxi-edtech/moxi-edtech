import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "~types/supabase";
import { resolveTabelaPreco } from "./tabela-preco";
export type MensalidadeRule = { valor?:number;dia_vencimento?:number|null;source:"classe"|"curso"|"escola"|"none" };
export async function resolveMensalidade(client:SupabaseClient<Database>,escolaId:string,opts:{anoLetivo:number|string;classeId?:string|null;cursoId?:string|null}):Promise<MensalidadeRule>{
 const resolved=await resolveTabelaPreco(client,{escolaId,...opts});
 if(!resolved.tabela||resolved.tabela.valor_mensalidade==null)return {source:"none"};
 return {valor:Number(resolved.tabela.valor_mensalidade),dia_vencimento:resolved.tabela.dia_vencimento,source:resolved.origem==="especifica"||resolved.origem==="classe"?"classe":resolved.origem==="curso"?"curso":"escola"};
}
