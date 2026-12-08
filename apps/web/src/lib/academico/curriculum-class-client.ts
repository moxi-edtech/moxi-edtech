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
