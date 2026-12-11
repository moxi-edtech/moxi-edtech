"use server";
import { createClient } from "@/utils/supabase/server";
import { requireRoleInSchool } from "@/lib/authz";
import { K12_FINANCEIRO_OPERACIONAL_ROLE_GROUP } from "@/lib/roles";
import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser";
import { receivingPeriodBounds,type ReceivingPeriodFilter,type ReceivingHistoryRow,type ReceivingHistoryState } from "@/lib/financeiro/receiving-history";

export async function getReceivingHistory(escolaId:string, options:{page:number;state:ReceivingHistoryState|"all";entity:"all"|"mensalidade"|"servico"|"matricula";period:ReceivingPeriodFilter;search?:string}) {
 const db=await createClient();
 const {data:auth}=await db.auth.getUser();
 if(!auth.user)throw new Error("Não autenticado.");
 const school=await resolveEscolaIdForUser(db,auth.user.id,escolaId);
 if(!school)throw new Error("Sem permissão para esta escola.");
 const role=await requireRoleInSchool({supabase:db,escolaId:school,roles:[...K12_FINANCEIRO_OPERACIONAL_ROLE_GROUP]});
 if(role.error)throw new Error("Sem permissão financeira.");
 const page=Number.isSafeInteger(options.page)&&options.page>0?Math.min(options.page,10000):1;
 const bounds=receivingPeriodBounds(options.period);
 let query=(db as any).from("vw_recebimentos_historico_unificado_v1").select("pagamento_id,escola_id,aluno_id,aluno_nome,tipo_entidade,quantidade_itens,valor_declarado,competencias,servico_nome,reference,enviado_em,decidido_em,registado_em,estado,candidatura_id,proof_available",{count:"exact"}).eq("escola_id",school);
 if(["approved","rejected","other","mixed"].includes(options.state))query=query.eq("estado",options.state);
 if(options.entity==="mensalidade"||options.entity==="servico"||options.entity==="matricula")query=query.eq("tipo_entidade",options.entity);
 const search=typeof options.search==="string"?options.search.trim().slice(0,100).replace(/[\\%_*]/g," "):"";
 if(search.trim())query=query.ilike("aluno_nome","%"+search+"%");
 if(bounds)query=query.gte("decidido_em",bounds.from).lt("decidido_em",bounds.toExclusive);
 const {data,count,error}=await query.order("decidido_em",{ascending:false,nullsFirst:false}).order("registado_em",{ascending:false}).order("pagamento_id",{ascending:true}).range((page-1)*15,page*15-1);
 if(error)throw new Error("Não foi possível consultar o histórico.");
 return {rows:(data??[]) as ReceivingHistoryRow[],total:count??0};
}
