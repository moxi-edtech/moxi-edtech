type Row={id:string;nome?:string|null;turma_codigo?:string|null;classe_id?:string|null;classe?:{nome?:string|null}|null};
const grade=(row:Row)=>(row.classe?.nome??row.turma_codigo??row.nome??"").match(/\b(1[0-3]|[1-9])\b/)?.[1]??null;

/** Turmas da mesma classe, também de outros cursos: podem partilhar um tempo fora da grelha. */
export function timetablePeersOfGrade<T extends Row>(rows:readonly T[],turmaId:string):T[]{
 const own=rows.find(row=>row.id===turmaId);
 if(!own?.classe_id)return [];
 const number=grade(own);
 return rows.filter(row=>row.id!==own.id&&(row.classe_id===own.classe_id||number!==null&&grade(row)===number));
}
