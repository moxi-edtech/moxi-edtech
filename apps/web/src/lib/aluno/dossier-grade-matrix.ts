export type DossierGrade={
 id:string;disciplina_id:string;disciplina:string|null;avaliacao:string|null;tipo:string|null;
 trimestre:number|null;valor:number|null;nota_max:number|null;is_isento:boolean;
};
export type DossierClassification={
 disciplina_id:string;disciplina_nome:string|null;
 trimestres:{trimestre:number;nota:number|null;status:"disponivel"|"pendente"}[];
};
type MatrixRow={
 id:string;nome:string;notas:Map<number|null,DossierGrade[]>;
 classificacoes:Map<number,DossierClassification["trimestres"][number]>;
};
/** Only display canonical records; never collapse assessments based on a name or compute a grade. */
export function buildDossierGradeMatrix(grades:readonly DossierGrade[],classifications:readonly DossierClassification[]){
 const rows=new Map<string,MatrixRow>();
 const get=(id:string,nome:string|null)=>{
  let row=rows.get(id);
  if(!row){row={id,nome:nome||"Disciplina",notas:new Map(),classificacoes:new Map()};rows.set(id,row);}
  else if(row.nome==="Disciplina"&&nome)row.nome=nome;
  return row;
 };
 const ids=new Set<string>();
 for(const item of grades){
  if(!item.disciplina_id||ids.has(item.id))continue;
  ids.add(item.id);
  const row=get(item.disciplina_id,item.disciplina);
  const term=item.trimestre!=null&&[1,2,3].includes(item.trimestre)?item.trimestre:null;
  const records=row.notas.get(term)??[];
  records.push(item);
  row.notas.set(term,records);
 }
 for(const item of classifications){
  const row=get(item.disciplina_id,item.disciplina_nome);
  for(const value of item.trimestres)row.classificacoes.set(value.trimestre,value);
 }
 return [...rows.values()].sort((a,b)=>a.nome.localeCompare(b.nome,"pt")||a.id.localeCompare(b.id));
}
