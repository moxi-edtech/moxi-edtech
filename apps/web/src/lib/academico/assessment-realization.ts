export type AssessmentRealizationRecord={
 id:string;data:string;inicio:string;fim:string|null;estado:string;
 published_at?:string|null;updated_at?:string|null;
 realizacao_confirmada_em?:string|null;realizacao_revisao_motivo?:string|null;
};
export function realizationState(row:AssessmentRealizationRecord,now=new Date()):"rascunho"|"cancelada"|"agendada"|"por_confirmar"|"realizada"|"indisponivel"{
 if(row.estado==="rascunho")return "rascunho";
 if(row.estado==="cancelado")return "cancelada";
 if(row.estado!=="publicado"||!row.published_at||!row.updated_at||row.realizacao_confirmada_em===undefined)return "indisponivel";
 if(row.realizacao_confirmada_em)return "realizada";
 // Angola is UTC+01 year-round. For a schedule without an end, use
 // the following civil day; never infer that the event actually occurred.
 const date=row.data+"T"+(row.fim??"00:00:00")+"+01:00";
 let due=Date.parse(date);if(!row.fim)due+=86400000;
 if(!Number.isFinite(due))return "indisponivel";
 return now.getTime()>=due?"por_confirmar":"agendada";
}
export const realizationLabels:Record<ReturnType<typeof realizationState>,string>={
 rascunho:"Rascunho",cancelada:"Cancelada",agendada:"Agendada",
 por_confirmar:"Por confirmar",realizada:"Realizada",indisponivel:"Por verificar",
};
export type RealizationReason="registo_incorrecto"|"nao_realizada"|"reagendamento";
export const realizationReasons:Record<RealizationReason,string>={
 registo_incorrecto:"Registo incorrecto",nao_realizada:"Avaliação não realizada",reagendamento:"Reagendamento",
};
