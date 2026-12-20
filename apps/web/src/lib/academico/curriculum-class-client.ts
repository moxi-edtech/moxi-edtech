import { invalidateSetupStateCache } from "../setupStateClient";

export async function fetchCurriculumRows(escolaId:string,cursoId:string,yearId:string,classId?:string,signal?:AbortSignal) {
      const rows: any[] = [];
      const seen = new Set<string>();
      let cursor: string | null = null;
      do {
        const query = new URLSearchParams({curso_id:cursoId,curriculum_year_id:yearId,limit:"200"});
        if (classId) query.set("classe_id",classId);
        if (cursor) query.set("cursor",cursor);
        const res = await fetch(`/api/escolas/${encodeURIComponent(escolaId)}/disciplinas?${query}`,{cache:"no-store",signal});
        const json = await res.json();
        if (!res.ok || json?.ok !== true || !Array.isArray(json.data)) throw new Error("Falha ao carregar disciplinas.");
        rows.push(...json.data);
        cursor = json.next_cursor ?? null;
        if (cursor && (seen.has(cursor)||seen.size>=99)) throw new Error("Não foi possível carregar todas as disciplinas.");
        if(cursor) seen.add(cursor);
      } while(cursor);
  return rows;
}
export type DraftMatrixFields = {
  carga_horaria_semanal:number; carga_horaria:number;
  classificacao:"core"|"complementar"|"optativa"; grupo_opcao_turma?:string|null;
  periodos_ativos:number[]; entra_no_horario:boolean; conta_para_media_med:boolean;
  avaliacao_mode:"inherit_school"|"custom"|"inherit_disciplina";
  avaliacao_disciplina_id:string|null; avaliacao_modelo_id:string|null; modelo_excecao_id:string|null;
};
export async function saveDraftMatrixFields(escolaId:string,matrixId:string,yearId:string,curriculumId:string,fields:DraftMatrixFields){
  const response=await fetch(`/api/escolas/${encodeURIComponent(escolaId)}/disciplinas/${encodeURIComponent(matrixId)}`,{
    method:"PUT",headers:{"Content-Type":"application/json"},body:JSON.stringify({...fields,expected_ano_letivo_id:yearId,expected_curriculo_id:curriculumId})
  });
  const json=await response.json().catch(()=>null);
  if(!response.ok||!json?.ok)throw new Error(json?.error??"Não foi possível guardar a disciplina.");
  invalidateSetupStateCache(escolaId);
}

/** Bounded opaque-cursor reader used by the shared curriculum workspace. */
export class AcademicCatalogueReadError extends Error {
  constructor(message:string,readonly status:number){super(message);}
}
export async function fetchAcademicCataloguePages<T extends {id:string}>(path:string, signal?:AbortSignal, request:typeof fetch=fetch):Promise<T[]> {
  const [pathname,query=""]=path.split("?",2);
  const params=new URLSearchParams(query);
  const rows:T[]=[]; const seen=new Set<string>(); const ids=new Set<string>();
  params.set("limit","50");
  params.delete("cursor");
  for(let page=0;page<100;page++){
    const res=await request(pathname+"?"+params.toString(),{cache:"no-store",signal});
    const json=await res.json().catch(()=>null);
    if(!res.ok||json?.ok!==true||!Array.isArray(json.data)||json.data.length>50)throw new AcademicCatalogueReadError(json?.error||"Não foi possível carregar a oferta académica.",res.status);
    for(const item of json.data){
      if(!item||typeof item.id!=="string"||ids.has(item.id))throw new AcademicCatalogueReadError("A listagem mudou. Actualize a página.",409);
      ids.add(item.id);rows.push(item);
    }
    const cursor=json.next_cursor??null;
    if(cursor===null)return rows;
    if(typeof cursor!=="string"||!cursor||seen.has(cursor))throw new AcademicCatalogueReadError("Não foi possível carregar todas as classes e cursos.",409);
    seen.add(cursor);
    params.set("cursor",cursor);
  }
  throw new AcademicCatalogueReadError("Não foi possível carregar todas as classes e cursos.",409);
}
