/** Bounded keyset scan of the existing, RLS-protected curriculum status projection. */
export type CurriculumStatusRow={id:string;curso_id:string;classe_id:string|null;status:string;version:number;ano_letivo_id:string};
export async function readLatestCurriculumStatusPages(yearId:string,readPage:(after:string|null,limit:number)=>Promise<CurriculumStatusRow[]>){
  const latest=new Map<string,CurriculumStatusRow>();
  let after:string|null=null;
  const limit=200;
  for(let page=0;page<25;page++){
    const rows=await readPage(after,limit);
    if(!Array.isArray(rows)||rows.length>limit)throw new Error("CURRICULUM_STATUS_PAGE_INVALID");
    for(const row of rows){
      if(!row||typeof row.id!=="string"||!row.id||typeof row.curso_id!=="string"||row.ano_letivo_id!==yearId||
        !Number.isInteger(row.version)||(after!==null&&row.id<=after))throw new Error("CURRICULUM_STATUS_PAGE_INVALID");
      after=row.id;
      const key=row.curso_id+":"+(row.classe_id??"none");
      const current=latest.get(key);
      if(!current||current.version<row.version)latest.set(key,row);
      else if(current.version===row.version&&current.id!==row.id)throw new Error("CURRICULUM_STATUS_VERSION_AMBIGUOUS");
    }
    if(rows.length<limit)return [...latest.values()];
  }
  throw new Error("CURRICULUM_STATUS_SCAN_LIMIT");
}
