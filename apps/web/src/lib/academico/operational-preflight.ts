export function timetableProposalMessage(before:number,after:number,unmet:readonly {missing:number}[],detail:string){
 const missing=unmet.reduce((n,row)=>n+(Number.isFinite(row.missing)&&row.missing>0?row.missing:0),0);
 return `Tempos no rascunho: ${before} → ${after}. ${missing>0?`${missing} tempo(s) por distribuir. `:""}${detail?detail+". ":""}O horário oficial não é alterado até publicar.`;
}
export function reviewDocumentSelection(selected:ReadonlySet<string>,rows:readonly {id:string;nome:string;pendencias:number}[],options:{historicalCertificate:boolean;unavailable:boolean;allowPendingQuarterly?:boolean}):{ok:true;ids:string[]}|{ok:false;message:string}{
 if(options.unavailable)return {ok:false,message:"Não foi possível verificar as turmas. Actualize antes de gerar."};
 const ids=[...selected],byId=new Map(rows.map(row=>[row.id,row]));
 if(!ids.length||ids.some(id=>!byId.has(id)))return {ok:false,message:"A selecção de turmas mudou. Reveja a lista antes de gerar."};
 if(!options.historicalCertificate){
  const blocked=ids.map(id=>byId.get(id)!).filter(row=>!Number.isSafeInteger(row.pendencias)||row.pendencias<0||(!options.allowPendingQuarterly&&row.pendencias!==0));
  if(blocked.length)return {ok:false,message:"Reveja as pendências antes de gerar: "+blocked.map(row=>row.nome).slice(0,5).join(", ")+(blocked.length>5?" e outras turmas.":".")};
 }
 return {ok:true,ids};
}

/** Keyset pagination over the exact reviewed scope. Reject partial or drifting reads. */
export async function readCurriculumVersionScope<T extends {id:string}>(
 fetchPage:(after:string|null,limit:number)=>Promise<{data:T[]|null;count:number|null;error:unknown}>,
):Promise<T[]|null>{
 const pageSize=50,maxScope=200; // SQL reviewed-scope contract; never request >50 rows.
 const rows:T[]=[];
 let after:string|null=null,total:number|null=null;
 for(let page=0;page<Math.ceil(maxScope/pageSize);page++){
  const {data,count,error}=await fetchPage(after,pageSize);
  if(error||!data||count===null||!Number.isSafeInteger(count)||count<0)return null;
  if(total===null){total=count;if(total>maxScope)return null;}
  const remaining=total-rows.length;
  if(count!==remaining||data.length!==Math.min(pageSize,remaining))return null;
  for(const row of data){
   if(typeof row.id!=="string"||!row.id||(after!==null&&row.id<=after))return null;
   rows.push(row);after=row.id;
  }
  if(rows.length===total)return rows;
 }
 return null;
}
