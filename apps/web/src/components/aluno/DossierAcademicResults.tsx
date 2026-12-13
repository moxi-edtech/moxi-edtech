"use client";
import {useEffect,useState} from "react";
import {ChevronLeft,ChevronRight,RefreshCw} from "lucide-react";
import type {AlunoNormalizado} from "@/lib/aluno/types";

type Grade={id:string;disciplina:string|null;avaliacao:string|null;tipo:string|null;trimestre:number|null;valor:number|null;nota_max:number|null;is_isento:boolean};
type Classification={disciplina_id:string;disciplina_nome:string|null;trimestres:{trimestre:number;nota:number|null;status:"disponivel"|"pendente"}[]};
type Exam={id:string;disciplina:string|null;tipo:string;modalidade:string;componente:string;nota:number|null;nota_max:number|null;estado:string};
type Official={resultado:string|null;media:number|null;data_fechamento:string|null;disciplinas:{id:string;disciplina_nome:string|null;nota_final:number|null;resultado:string|null}[]};
type Result={studentId:string;schoolId:string;matriculaId:string;year:number;page:number;term:number|null;hasMore:boolean;notas:Grade[];classificacoes:Classification[];exames:Exam[];oficial:Official|null};
const grade=(value:number|null|undefined)=>value==null?"—":Number.isFinite(Number(value))?Number(value).toLocaleString("pt-PT",{maximumFractionDigits:2}):"—";
const label=(value:string|null|undefined)=>value?value.replaceAll("_"," "):"—";
const field="mt-1 block w-full rounded-xl border border-border bg-card px-3 py-2 text-sm";
const th="px-3 py-2 text-left text-xs font-semibold text-muted-foreground";
const td="px-3 py-2 text-sm";
const panel="overflow-hidden rounded-xl border border-border bg-card";
const empty="p-3 text-sm text-muted-foreground";

export function DossierAcademicResults({aluno,escolaId,academicYearId}:{aluno:AlunoNormalizado;escolaId:string;academicYearId?:string}){
 // The explicit year filter is already validated by the dossier; never select
 // a different enrollment when the chosen academic context has no enrollment.
 const enrollments=aluno.historico.filter(m=>m.matricula_id&&(!academicYearId||m.ano_letivo===aluno.matricula_atual?.ano_letivo));
 const [id,setId]=useState(aluno.matricula_atual?.matricula_id??(!academicYearId?enrollments[0]?.matricula_id:null)??"");
 return <div className="space-y-4">
  {enrollments.length?<><label className="block max-w-md text-sm font-medium">Matrícula
   <select value={id} onChange={e=>setId(e.target.value)} className={field}>
    {enrollments.map(m=><option key={m.matricula_id!} value={m.matricula_id!}>{m.ano_letivo} · {m.turma}</option>)}
   </select></label>
   {id&&enrollments.some(m=>m.matricula_id===id)&&<ResultsEvidence key={id} id={id} studentId={aluno.id} escolaId={escolaId} academicYearId={academicYearId}/>}</>:<p className={empty}>Sem matrícula disponível para consultar resultados.</p>}
 </div>;
}
function ResultsEvidence({id,studentId,escolaId,academicYearId}:{id:string;studentId:string;escolaId:string;academicYearId?:string}){
 const [page,setPage]=useState(1),[term,setTerm]=useState<number|null>(null),[retry,setRetry]=useState(0);
 const [snapshot,setSnapshot]=useState<{key:string;data:Result}|null>(null),[failure,setFailure]=useState<{key:string;message:string}|null>(null);
 const key=JSON.stringify([id,studentId,escolaId,academicYearId,page,term,retry]);
 useEffect(()=>{
  const controller=new AbortController();
  const params=new URLSearchParams({escola_id:escolaId,context:"academic",section:"grades",matricula_id:id,page:String(page)});
  if(academicYearId)params.set("ano_letivo_id",academicYearId);
  if(term!==null)params.set("term",String(term));
  fetch("/api/secretaria/alunos/"+encodeURIComponent(studentId)+"/dossier?"+params,{cache:"no-store",signal:controller.signal})
   .then(async r=>{const body=await r.json();if(!r.ok||!body.ok||body.academicOnly!==true||body.studentId!==studentId||body.schoolId!==escolaId||body.matriculaId!==id||body.page!==page||body.term!==term||!Array.isArray(body.notas)||!Array.isArray(body.classificacoes)||!Array.isArray(body.exames))throw Error(body.error||"Resultados indisponíveis.");if(!controller.signal.aborted)setSnapshot({key,data:body});})
   .catch(e=>{if(!controller.signal.aborted)setFailure({key,message:e instanceof Error?e.message:"Resultados indisponíveis."});});
  return()=>controller.abort();
 },[id,studentId,escolaId,academicYearId,page,term,retry,key]);
 const result=snapshot?.key===key?snapshot.data:null;
 const error=failure?.key===key?failure.message:null;
 return <div className="space-y-4">
  <div className="flex flex-wrap items-end justify-between gap-3"><h3 className="font-semibold">Aproveitamento por disciplina</h3>
   <label className="text-xs font-medium">Avaliações do período<select value={term??""} onChange={e=>{setTerm(e.target.value?Number(e.target.value):null);setPage(1);}} className={field}><option value="">Todos os trimestres</option>{[1,2,3].map(n=><option key={n} value={n}>{n}.º trimestre</option>)}</select></label>
  </div>
  {error?<div role="alert" className={empty}><p>{error}</p><button type="button" onClick={()=>setRetry(v=>v+1)} className="mt-2 inline-flex items-center gap-2 rounded-xl border border-border px-3 py-2"><RefreshCw size={16}/>Tentar novamente</button></div>:!result?<p role="status" className={empty}>A consultar resultados académicos…</p>:<>
   <section className={panel}><header className="border-b border-border p-3"><h4 className="text-sm font-semibold">Classificações trimestrais</h4><p className="mt-1 text-xs text-muted-foreground">Projecção do motor académico. Pode não reflectir lançamentos recentes; não substitui resultados encerrados.</p></header>
    {result.classificacoes.length?<div className="overflow-x-auto"><table className="w-full"><thead className="bg-muted"><tr><th className={th}>Disciplina</th>{[1,2,3].map(n=><th key={n} className={th}>{n}.º trimestre</th>)}</tr></thead><tbody>{result.classificacoes.map(row=><tr className="border-t border-border" key={row.disciplina_id}><td className={td}>{row.disciplina_nome??"Disciplina"}</td>{[1,2,3].map(n=>{const t=row.trimestres.find(v=>v.trimestre===n);return <td key={n} className={td}>{t?.status==="disponivel"?grade(t.nota):t?"Pendente":"—"}</td>})}</tr>)}</tbody></table></div>:<p className={empty}>Sem classificações calculadas disponíveis.</p>}
   </section>
   <section className={panel}><header className="border-b border-border p-3"><h4 className="text-sm font-semibold">Notas lançadas</h4><p className="mt-1 text-xs text-muted-foreground">MAC, NPP, NPT e demais avaliações registadas, sem médias recalculadas.</p></header>
    {result.notas.length?<div className="overflow-x-auto"><table className="w-full"><thead className="bg-muted"><tr>{["Disciplina","Avaliação","Tipo","Trimestre","Nota"].map(t=><th key={t} className={th}>{t}</th>)}</tr></thead><tbody>{result.notas.map(row=><tr className="border-t border-border" key={row.id}><td className={td}>{row.disciplina??"Disciplina"}</td><td className={td}>{row.avaliacao??"—"}</td><td className={td}>{row.tipo??"—"}</td><td className={td}>{row.trimestre??"—"}</td><td className={td}>{row.is_isento?"Isento":grade(row.valor)+(row.nota_max!=null?" / "+grade(row.nota_max):"")}</td></tr>)}</tbody></table></div>:<p className={empty}>Sem notas registadas nesta página.</p>}
    <div className="flex items-center gap-3 border-t border-border p-3 text-sm"><button type="button" disabled={page===1} className="inline-flex items-center rounded-xl border border-border px-2 py-1 disabled:opacity-40" onClick={()=>setPage(v=>v-1)}><ChevronLeft size={16}/>Anterior</button><span>Página {page}</span><button type="button" disabled={!result.hasMore} className="inline-flex items-center rounded-xl border border-border px-2 py-1 disabled:opacity-40" onClick={()=>setPage(v=>v+1)}>Seguinte<ChevronRight size={16}/></button></div>
   </section>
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
