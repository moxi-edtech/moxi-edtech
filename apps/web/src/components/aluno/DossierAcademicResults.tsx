"use client";
import {useEffect,useRef,useState} from "react";
import PedagogicalGradeEntryModal from "@/components/academico/PedagogicalGradeEntryModal";
import type {IndividualGradeScope} from "@/components/academico/GradeEntryWorkspace";
import {ChevronLeft,ChevronRight,RefreshCw} from "lucide-react";
import {AcademicAssessmentRows,AcademicGradeValue} from "@/components/aluno/academico/AcademicAssessmentRows";
import {formatPublishedGrade} from "@/lib/aluno/gradesPresentation";
import type {AlunoNormalizado} from "@/lib/aluno/types";

import {DossierGradeMatrix} from "@/components/aluno/academico/DossierGradeMatrix";
import type {DossierGrade as Grade,DossierClassification as Classification} from "@/lib/aluno/dossier-grade-matrix";
type Exam={id:string;disciplina:string|null;tipo:string;modalidade:string;componente:string;nota:number|null;nota_max:number|null;estado:string};
type Official={resultado:string|null;media:number|null;data_fechamento:string|null;disciplinas:{id:string;disciplina_nome:string|null;nota_final:number|null;resultado:string|null}[]};
type Result={studentId:string;schoolId:string;matriculaId:string;year:number;page:number;term:number|null;hasMore:boolean;notas:Grade[];classificacoes:Classification[];exames:Exam[];oficial:Official|null;individual?:IndividualGradeScope|null};
const grade=(value:number|null|undefined)=>value==null?"—":Number.isFinite(Number(value))?formatPublishedGrade(Number(value)):"—";
const label=(value:string|null|undefined)=>value?value.replace(/_/g," "):"—";
const field="mt-1 block w-full rounded-xl border border-border bg-card px-3 py-2 text-sm";
const th="px-3 py-2 text-left text-xs font-semibold text-muted-foreground";
const td="px-3 py-2 text-sm";
const panel="overflow-hidden rounded-xl border border-border bg-card";
const empty="p-3 text-sm text-muted-foreground";

export function DossierAcademicResults({aluno,escolaId,academicYearId,selectedYear,context="academic"}:{aluno:AlunoNormalizado;escolaId:string;academicYearId?:string;selectedYear?:number|null;context?:"academic"|"staff"}){
 // The explicit year filter is already validated by the dossier; never select
 // a different enrollment when the chosen academic context has no enrollment.
 const year=selectedYear??(academicYearId?aluno.matricula_atual?.ano_letivo:null);
 const enrollments=aluno.historico.filter(m=>m.matricula_id&&(year==null?!academicYearId:Number(m.ano_letivo)===Number(year)));
 const [chosen,setId]=useState(aluno.matricula_atual?.matricula_id??"");
 const id=enrollments.some(m=>m.matricula_id===chosen)?chosen:enrollments[0]?.matricula_id??"";
 return <div className="space-y-4">
  {enrollments.length?<><label className="block max-w-md text-sm font-medium">Matrícula
   <select value={id} onChange={e=>setId(e.target.value)} className={field}>
    {enrollments.map(m=><option key={m.matricula_id!} value={m.matricula_id!}>{m.ano_letivo} · {m.turma}</option>)}
   </select></label>
   {id&&enrollments.some(m=>m.matricula_id===id)&&<ResultsEvidence key={id} id={id} studentId={aluno.id} escolaId={escolaId} academicYearId={academicYearId} selectedYear={selectedYear} context={context}/>}</>:<p className={empty}>Sem matrícula disponível para consultar resultados.</p>}
 </div>;
}
function ResultsEvidence({id,studentId,escolaId,academicYearId,selectedYear,context}:{id:string;studentId:string;escolaId:string;academicYearId?:string;selectedYear?:number|null;context:"academic"|"staff"}){
 const [page,setPage]=useState(1),[term,setTerm]=useState<number|null>(null),[retry,setRetry]=useState(0);
 const [entry,setEntry]=useState<IndividualGradeScope|null>(null);
 const entryTrigger=useRef<HTMLButtonElement>(null);
 const [snapshot,setSnapshot]=useState<{key:string;data:Result}|null>(null),[failure,setFailure]=useState<{key:string;message:string}|null>(null);
 const isAcademic=context==="academic";
 const [loaded,setLoaded]=useState<{scope:string;pages:Record<number,Result>}|null>(null);
 const scope=JSON.stringify([id,studentId,escolaId,academicYearId,selectedYear,context,term]);
 const key=JSON.stringify([scope,page,retry]);
 useEffect(()=>{
  const controller=new AbortController();
  const params=new URLSearchParams({escola_id:escolaId,context,section:"grades",matricula_id:id,page:String(page)});
  if(academicYearId)params.set("ano_letivo_id",academicYearId);
  if(selectedYear!=null)params.set("ano",String(selectedYear));
  if(term!==null)params.set("term",String(term));
  fetch("/api/secretaria/alunos/"+encodeURIComponent(studentId)+"/dossier?"+params,{cache:"no-store",signal:controller.signal})
   .then(async r=>{const body=await r.json();if(!r.ok||!body.ok||body.academicOnly!==true||body.studentId!==studentId||body.schoolId!==escolaId||body.matriculaId!==id||body.page!==page||body.term!==term||!Array.isArray(body.notas)||!Array.isArray(body.classificacoes)||!Array.isArray(body.exames))throw Error(body.error||"Resultados indisponíveis.");if(!controller.signal.aborted){setSnapshot({key,data:body});if(isAcademic)setLoaded(current=>({scope,pages:{...(current?.scope===scope?current.pages:{}),[page]:body}}));}})
   .catch(e=>{if(!controller.signal.aborted)setFailure({key,message:e instanceof Error?e.message:"Resultados indisponíveis."});});
  return()=>controller.abort();
 },[id,studentId,escolaId,academicYearId,selectedYear,context,page,term,retry,key,isAcademic,scope]);
 const pages=loaded?.scope===scope?loaded.pages:{};
 const result=snapshot?.key===key?snapshot.data:isAcademic?page>1?pages[page-1]??null:null:null;
 const settled=snapshot?.key===key;
 const individual=result?.individual;
 const canLaunch=Boolean(settled&&isAcademic&&individual?.schoolId===escolaId&&individual.alunoId===studentId&&individual.matriculaId===id);
 const loadedGrades=isAcademic?Object.entries(pages).filter(([index])=>Number(index)<=page).flatMap(([,data])=>data.notas):[];
 const error=failure?.key===key?failure.message:null;
 return <div className="space-y-4">
  <div className="flex flex-wrap items-end justify-between gap-3"><h3 className="font-semibold">Aproveitamento por disciplina</h3>
   <label className="text-xs font-medium">Avaliações do período<select value={term??""} onChange={e=>{setTerm(e.target.value?Number(e.target.value):null);setPage(1);}} className={field}><option value="">Todos os trimestres</option>{[1,2,3].map(n=><option key={n} value={n}>{n}.º trimestre</option>)}</select></label>
  </div>
  {entry&&<PedagogicalGradeEntryModal schoolId={escolaId} individual={entry} onClose={()=>{setEntry(null);setRetry(v=>v+1);}} onRestoreFocus={()=>entryTrigger.current?.focus({preventScroll:true})}/>}
  {error&&<div role="alert" className={empty}><p>{error}</p><button type="button" onClick={()=>setRetry(v=>v+1)} className="mt-2 inline-flex items-center gap-2 rounded-xl border border-border px-3 py-2"><RefreshCw size={16}/>Tentar novamente</button></div>}
  {!result ? !error&&<p role="status" className={empty}>A consultar resultados académicos…</p> : <>
   {isAcademic?<section className={panel}>
    <header className="flex flex-wrap items-center justify-between gap-2 border-b border-border p-3"><h4 className="text-sm font-semibold">Grelha de notas</h4>
      {canLaunch&&individual&&<button ref={entryTrigger} type="button" onClick={()=>setEntry(individual)} className="min-h-11 rounded-xl border border-border px-3 text-sm font-semibold text-klasse-green hover:bg-muted">Lançar nota</button>}
    </header>
    <DossierGradeMatrix grades={loadedGrades} classifications={result.classificacoes} term={term} partial={result.hasMore}/>
    {result.hasMore&&<div className="border-t border-border p-3">
     <button type="button" disabled={!settled} onClick={()=>setPage(v=>v+1)} className="min-h-11 rounded-xl border border-border px-3 text-sm font-medium disabled:opacity-60">{settled?"Mostrar mais notas":"A carregar notas…"}</button>
    </div>}
   </section>:<>
   <section className={panel}><header className="border-b border-border p-3"><h4 className="text-sm font-semibold">Classificações trimestrais</h4><p className="mt-1 text-xs text-muted-foreground">Projecção do motor académico. Pode não reflectir lançamentos recentes; não substitui resultados encerrados.</p></header>
    {result.classificacoes.length?<div className="overflow-x-auto"><table className="w-full"><thead className="bg-muted"><tr><th className={th}>Disciplina</th>{[1,2,3].map(n=><th key={n} className={th}>{n}.º trimestre</th>)}</tr></thead><tbody>{result.classificacoes.map(row=><tr className="border-t border-border" key={row.disciplina_id}><td className={td}>{row.disciplina_nome??"Disciplina"}</td>{[1,2,3].map(n=>{const t=row.trimestres.find(v=>v.trimestre===n);return <td key={n} className={td}>{t?.status==="disponivel"?<AcademicGradeValue value={t.nota}/>:t?"Pendente":"—"}</td>})}</tr>)}</tbody></table></div>:<p className={empty}>Sem classificações calculadas disponíveis.</p>}
   </section>
   <section className={panel}><header className="border-b border-border p-3"><h4 className="text-sm font-semibold">Notas lançadas</h4><p className="mt-1 text-xs text-muted-foreground">MAC, NPP, NPT e demais avaliações registadas, sem médias recalculadas.</p></header>
    {result.notas.length?<AcademicAssessmentRows variant="table" rows={result.notas.map(row=>({id:row.id,subject:row.disciplina,name:row.avaliacao,type:row.tipo,term:row.trimestre,value:row.valor,maximum:row.nota_max,exempt:row.is_isento}))}/>:<p className={empty}>Sem notas registadas nesta página.</p>}
    <div className="flex items-center gap-3 border-t border-border p-3 text-sm"><button type="button" disabled={page===1} className="inline-flex items-center rounded-xl border border-border px-2 py-1 disabled:opacity-40" onClick={()=>setPage(v=>v-1)}><ChevronLeft size={16}/>Anterior</button><span>Página {page}</span><button type="button" disabled={!result.hasMore} className="inline-flex items-center rounded-xl border border-border px-2 py-1 disabled:opacity-40" onClick={()=>setPage(v=>v+1)}>Seguinte<ChevronRight size={16}/></button></div>
   </section>
   </>}
   <section className={panel}><header className="border-b border-border p-3"><h4 className="text-sm font-semibold">Resultados de exames</h4></header>
    {result.exames.length?<div className="overflow-x-auto"><table className="w-full"><thead className="bg-muted"><tr>{["Disciplina","Exame","Componente","Nota","Estado"].map(t=><th key={t} className={th}>{t}</th>)}</tr></thead><tbody>{result.exames.map(row=><tr className="border-t border-border" key={row.id}><td className={td}>{row.disciplina??"Disciplina"}</td><td className={td}>{label(row.tipo)} · {label(row.modalidade)}</td><td className={td}>{label(row.componente)}</td><td className={td}>{grade(row.nota)}{row.nota_max!=null?" / "+grade(row.nota_max):""}</td><td className={td}>{label(row.estado)}</td></tr>)}</tbody></table></div>:<p className={empty}>Sem resultados de exames regulares disponíveis.</p>}
   </section>
   <section className={panel}><header className="border-b border-border p-3"><h4 className="text-sm font-semibold">Classificação final oficial</h4></header>
    {!result.oficial?<p className={empty}>Sem resultado anual encerrado disponível para esta matrícula.</p>:<>
     <div className="grid gap-3 p-3 text-sm sm:grid-cols-3"><div><p className="text-xs text-muted-foreground">Resultado</p><strong>{label(result.oficial.resultado)}</strong></div><div><p className="text-xs text-muted-foreground">Média oficial</p><strong>{grade(result.oficial.media)}</strong></div><div><p className="text-xs text-muted-foreground">Fecho</p><strong>{result.oficial.data_fechamento??"—"}</strong></div></div>
     {result.oficial.disciplinas.length?<div className="overflow-x-auto"><table className="w-full"><thead className="bg-muted"><tr>{["Disciplina","Classificação final","Resultado"].map(t=><th key={t} className={th}>{t}</th>)}</tr></thead><tbody>{result.oficial.disciplinas.map(row=><tr className="border-t border-border" key={row.id}><td className={td}>{row.disciplina_nome??"Disciplina"}</td><td className={td}>{grade(row.nota_final)}</td><td className={td}>{label(row.resultado)}</td></tr>)}</tbody></table></div>:<p className={empty}>Sem classificações finais documentadas por disciplina.</p>}
    </>}
   </section>
  </>}
 </div>;
}
