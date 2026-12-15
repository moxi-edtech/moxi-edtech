export function timetableProposalMessage(before:number,after:number,unmet:readonly {missing:number}[],detail:string){
 const missing=unmet.reduce((n,row)=>n+(Number.isFinite(row.missing)&&row.missing>0?row.missing:0),0);
 return `Tempos no rascunho: ${before} → ${after}. ${missing>0?`${missing} tempo(s) por distribuir. `:""}${detail?detail+". ":""}O horário oficial não é alterado até publicar.`;
}
export function reviewDocumentSelection(selected:ReadonlySet<string>,rows:readonly {id:string;nome:string;pendencias:number}[],options:{historicalCertificate:boolean;unavailable:boolean}):{ok:true;ids:string[]}|{ok:false;message:string}{
 if(options.unavailable)return {ok:false,message:"Não foi possível verificar as turmas. Actualize antes de gerar."};
 const ids=[...selected],byId=new Map(rows.map(row=>[row.id,row]));
 if(!ids.length||ids.some(id=>!byId.has(id)))return {ok:false,message:"A selecção de turmas mudou. Reveja a lista antes de gerar."};
 if(!options.historicalCertificate){
  const blocked=ids.map(id=>byId.get(id)!).filter(row=>!Number.isSafeInteger(row.pendencias)||row.pendencias!==0);
  if(blocked.length)return {ok:false,message:"Reveja as pendências antes de gerar: "+blocked.map(row=>row.nome).slice(0,5).join(", ")+(blocked.length>5?" e outras turmas.":".")};
 }
 return {ok:true,ids};
}
