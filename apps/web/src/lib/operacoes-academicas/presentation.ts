/** Presentation boundary: do not expose raw operational identifiers or status codes. */
export function academicYearLabel(year:number):string {
  return Number.isInteger(year)&&year>=2000&&year<=2100 ? `${year}/${year+1}` : "Ano lectivo não identificado";
}

export function academicActivityState(value:string|null|undefined):{label:string;tone:"success"|"warning"|"neutral"} {
  const state=value?.trim().toUpperCase();
  if(state==="DONE"||state==="SUCCESS")return {label:"Concluído",tone:"success"};
  if(state==="FAILED"||state==="ERROR")return {label:"Por rever",tone:"warning"};
  if(state==="PENDING"||state==="QUEUED"||state==="PENDING_VALIDATION")return {label:"A aguardar",tone:"neutral"};
  if(["RUNNING","PROCESSING","STARTED","CLOSING_PERIOD","FINALIZING_ENROLLMENTS","GENERATING_HISTORY","OPENING_NEXT_PERIOD"].includes(state??""))return {label:"Em curso",tone:"neutral"};
  if(state==="CANCELLED"||state==="CANCELED")return {label:"Cancelado",tone:"neutral"};
  return {label:"Estado por confirmar",tone:"neutral"};
}
export function academicActivityLabel(kind:"fechamento"|"documentos",value:string|null|undefined):string {
  const key=(value??"").toLowerCase().trim().replace(/[- ]/g,"_");
  if(kind==="fechamento"){
    if(["ano","anual","fechar_ano","fechamento_anual"].includes(key))return "Fecho do ano lectivo";
    if(["trimestre","periodo","trimestral","fechar_periodo","fechar_trimestre"].includes(key))return "Fecho do trimestre";
    if(key==="turma"||key==="fechar_turma")return "Fecho de turma";
    return "Fecho de notas";
  }
  if(["pauta","pautas","pauta_anual","pauta_trimestral","anual","trimestral"].includes(key))return "Emissão de pautas";
  if(["boletim","boletins"].includes(key))return "Emissão de boletins";
  if(["certificado","certificados"].includes(key))return "Emissão de certificados";
  if(["declaracao","declaracoes"].includes(key))return "Emissão de declarações";
  return "Emissão de documentos";
}
