export async function loadTeacherRegistrationCatalogue(escolaId:string,signal?:AbortSignal):Promise<{id:string;nome:string}[]>{
 const rows:{id:string;nome:string}[]=[];let cursor:string|null=null;
 for(let page=0;page<25;page++){
  const params=new URLSearchParams({catalogue:"1"});if(cursor)params.set("cursor",cursor);
  const res=await fetch(`/api/escolas/${encodeURIComponent(escolaId)}/disciplinas?${params}`,{cache:"no-store",signal});
  const json=await res.json().catch(()=>null);
  if(!res.ok||!json?.ok||!Array.isArray(json.data))throw new Error(json?.error??"Não foi possível carregar as disciplinas.");
  rows.push(...json.data);
  if(!json.next_cursor)return rows.sort((a,b)=>a.nome.localeCompare(b.nome,"pt"));
  if(json.next_cursor===cursor)throw new Error("Não foi possível confirmar a lista de disciplinas.");
  cursor=json.next_cursor;
 }
 throw new Error("Não foi possível carregar todas as disciplinas.");
}
