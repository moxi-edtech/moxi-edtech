import { formatPublishedGrade } from "@/lib/aluno/gradesPresentation";

export type AcademicAssessmentRow={
 id:string;
 subject?:string|null;
 name:string|null;
 type?:string|null;
 term:number|null;
 value:number|null;
 maximum?:number|null;
 exempt?:boolean;
};

export function AcademicGradeValue({value,maximum,exempt=false}:{value:number|null|undefined;maximum?:number|null;exempt?:boolean}){
 if(exempt)return <span>Isento</span>;
 return <span className="tabular-nums">{value!=null&&Number.isFinite(value)?formatPublishedGrade(value):"—"}{maximum!=null&&Number.isFinite(maximum)?" / "+formatPublishedGrade(maximum):""}</span>;
}

/** Presentation only. Callers supply records already authorized for their role.
 * Student mode has no staff fetch, no unpublished data, and no internal actions. */
export function AcademicAssessmentRows({rows,variant,showTerm=true}:{rows:AcademicAssessmentRow[];variant:"table"|"list";showTerm?:boolean}){
 if(variant==="list")return <ul className="space-y-2">{rows.map(row=><li key={row.id} className="flex items-start justify-between gap-3 border-b border-border px-1 py-2 text-sm last:border-b-0">
  <span className="min-w-0"><span className="block break-words font-medium text-foreground">{row.name??"Avaliação"}</span>{showTerm&&row.term!=null&&<span className="text-xs text-muted-foreground">{row.term}.º trimestre</span>}</span>
  <span className="shrink-0 font-semibold text-foreground"><AcademicGradeValue value={row.value} maximum={row.maximum} exempt={row.exempt}/></span>
 </li>)}</ul>;
 const th="px-3 py-2 text-left text-xs font-semibold text-muted-foreground",td="px-3 py-2 text-sm";
 return <div className="overflow-x-auto"><table className="w-full"><thead className="bg-muted"><tr>{["Disciplina","Avaliação","Tipo","Trimestre","Nota"].map(t=><th key={t} className={th}>{t}</th>)}</tr></thead><tbody>{rows.map(row=><tr className="border-t border-border" key={row.id}><td className={td}>{row.subject??"Disciplina"}</td><td className={td}>{row.name??"—"}</td><td className={td}>{row.type??"—"}</td><td className={td}>{row.term??"—"}</td><td className={td}><AcademicGradeValue value={row.value} maximum={row.maximum} exempt={row.exempt}/></td></tr>)}</tbody></table></div>;
}
