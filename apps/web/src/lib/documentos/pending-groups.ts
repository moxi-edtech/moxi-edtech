import type {PendenciaItem,PendenciaTipo} from "~types/pendencia";

/** Adapt the canonical flat pending view to the shared drawer's discipline/period groups. */
export function documentPendingGroups(rows:unknown,turmaId:string,turmaNome:string|null):PendenciaItem[]{
 if(!Array.isArray(rows))throw new Error("Resposta de pendências inválida.");
 const groups=new Map<string,PendenciaItem>();
 for(const row of rows){
  if(!row||typeof row.turma_disciplina_id!=="string"||typeof row.tipo!=="string"||
    !Number.isInteger(row.total_alunos)||!Number.isInteger(row.notas_lancadas)||!Number.isInteger(row.pendentes))
   throw new Error("Resposta de pendências inválida.");
  const key=JSON.stringify([row.turma_disciplina_id,row.trimestre]);
  let group=groups.get(key);
  if(!group){group={turma_disciplina_id:row.turma_disciplina_id,turma_id:turmaId,turma_nome:turmaNome,
   disciplina_id:row.disciplina_id??null,disciplina_nome:row.disciplina_nome??null,trimestre:row.trimestre??null,
   total_alunos:row.total_alunos,tipos:[]};groups.set(key,group);}
  const status:PendenciaTipo["status"]=row.tipo==="MODELO_PENDENTE"||row.status==="MODELO_PENDENTE"?"MODELO_PENDENTE":!row.avaliacao_id?"SEM_AVALIACAO":row.pendentes>0?"NOTAS_PENDENTES":"OK";
  group.tipos.push({tipo:row.tipo,avaliacao_id:row.avaliacao_id??null,notas_lancadas:row.notas_lancadas,pendentes:row.pendentes,status});
 }
 return [...groups.values()];
}
