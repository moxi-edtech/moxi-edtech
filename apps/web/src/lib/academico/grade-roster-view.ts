import { MAX_CLASS_GRADE_ROSTER, orderRosterByStudentName } from "./roster-name-order";

export const PEDAGOGICAL_GRADE_PAGE_SIZE = 50;
type RosterIdentity = { aluno_id: string; matricula_id?: string };
type RosterPage<T,M> = { items: T[]; has_more: boolean; meta: M };

/** Keep every read and write under the established RPC limits; no partial grid. */
export async function loadContinuousGradeRoster<T extends RosterIdentity,M>(
  loadPage: (offset: number) => Promise<RosterPage<T,M>>,
  individual: boolean,
): Promise<{items:T[];meta:M}> {
  const items:T[]=[];
  const students=new Set<string>();
  const enrolments=new Set<string>();
  let first:RosterPage<T,M>|undefined;
  for(let offset=0;offset<MAX_CLASS_GRADE_ROSTER;offset+=PEDAGOGICAL_GRADE_PAGE_SIZE){
    const page=await loadPage(offset);
    if(!Array.isArray(page.items)||typeof page.has_more!=="boolean"||!page.meta||
      page.items.length>PEDAGOGICAL_GRADE_PAGE_SIZE||
      (page.has_more&&page.items.length!==PEDAGOGICAL_GRADE_PAGE_SIZE)||
      (first&&(!page.items.length||JSON.stringify(first.meta)!==JSON.stringify(page.meta)))||
      (individual&&page.has_more))throw new Error("A lista de alunos mudou. Volte a carregar a pauta.");
    first??=page;
    for(const item of page.items){
      if(!item?.aluno_id||!item.matricula_id||students.has(item.aluno_id)||enrolments.has(item.matricula_id))
        throw new Error("A lista de alunos mudou. Volte a carregar a pauta.");
      students.add(item.aluno_id);enrolments.add(item.matricula_id);items.push(item);
    }
    if(!page.has_more)return {items,meta:first.meta};
  }
  throw new Error("A turma excede o limite da grelha. Não foi apresentada uma lista incompleta.");
}

export type GradeRosterOrder = "name" | "roll";

/** Visual position is not an enrolment or grade identifier. */
export function orderGradeRoster<T extends {id:string;nome:string;numero:number;callNumber?:number|null}>(rows:readonly T[],order:GradeRosterOrder):T[]{
  const byName=orderRosterByStudentName(rows,row=>row.nome,row=>row.id);
  if(order==="roll")return byName.sort((a,b)=>(a.callNumber??Infinity)-(b.callNumber??Infinity));
  return byName.map((row,index)=>({...row,numero:index+1}));
}
