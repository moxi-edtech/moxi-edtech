import {AcademicGradeValue} from "@/components/aluno/academico/AcademicAssessmentRows";
import {buildDossierGradeMatrix,type DossierClassification,type DossierGrade} from "@/lib/aluno/dossier-grade-matrix";

type Props={grades:readonly DossierGrade[];classifications:readonly DossierClassification[];term:number|null;partial:boolean};
export function DossierGradeMatrix({grades,classifications,term,partial}:Props){
 const rows=buildDossierGradeMatrix(grades,classifications);
 const columns:(number|null)[]=term===null?[1,2,3]:[term];
 if(term===null&&rows.some(row=>row.notas.has(null)))columns.push(null);
 if(!rows.length)return <p className="p-3 text-sm text-muted-foreground">{partial?"Ainda há notas por carregar.":"Sem notas disponíveis para esta matrícula."}</p>;
 return <div className="overflow-x-auto">
  <table className="w-full min-w-[24rem] text-left text-sm">
   <caption className="sr-only">Notas do aluno por disciplina e trimestre</caption>
   <thead className="bg-muted text-xs font-semibold text-muted-foreground"><tr>
    <th scope="col" className="px-3 py-2">Disciplina</th>
    {columns.map(n=><th scope="col" key={n??"other"} className="min-w-28 px-3 py-2">{n===null?"Sem trimestre":n+".º trimestre"}</th>)}
   </tr></thead>
   <tbody>{rows.map(row=><tr key={row.id} className="border-t border-border align-top">
    <th scope="row" className="min-w-32 max-w-60 break-words px-3 py-2.5 font-medium text-foreground">{row.nome}</th>
    {columns.map(n=>{
     const notes=row.notas.get(n)??[];
     const classification=n==null?undefined:row.classificacoes.get(n);
     return <td key={n??"other"} className="px-3 py-2.5">
      {notes.length>0&&<ul className="space-y-1.5">{notes.map(note=><li key={note.id} className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
       <span className="min-w-0 break-words text-xs text-muted-foreground">{note.avaliacao||note.tipo||"Avaliação"}</span>
       <strong className="font-semibold text-foreground"><AcademicGradeValue value={note.valor} maximum={note.nota_max} exempt={note.is_isento}/></strong>
      </li>)}</ul>}
      {classification&&<p className={(notes.length?"mt-2 ":"")+"text-xs text-muted-foreground"}>{classification.status==="disponivel"?<>MT: <AcademicGradeValue value={classification.nota}/></>:"MT pendente"}</p>}
      {!classification&&!notes.length&&<span className="text-muted-foreground">—</span>}
     </td>;
    })}
   </tr>)}</tbody>
  </table>
 </div>;
}
