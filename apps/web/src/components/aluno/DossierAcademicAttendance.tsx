"use client";
import {useEffect,useState} from "react";
import {ChevronLeft,ChevronRight,RefreshCw} from "lucide-react";
import type {AlunoNormalizado} from "@/lib/aluno/types";
type Entry={id:string;data:string;status:string};
type Summary={id:string;aulas_previstas:number|null;presencas:number|null;faltas:number|null;atrasos:number|null;percentual_presenca:number|null};
type Result={items:Entry[];resumos:Summary[];page:{nextOffset:number|null}};
export function DossierAcademicAttendance({aluno,escolaId}:{aluno:AlunoNormalizado;escolaId:string}){
 const enrollments=aluno.historico.filter(m=>Boolean(m.matricula_id));
 const [id,setId]=useState(aluno.matricula_atual?.matricula_id??enrollments[0]?.matricula_id??"");
 return <div className="space-y-3">
  {enrollments.length?<><label className="block max-w-md text-sm font-medium">Matrícula
   <select value={id} onChange={e=>setId(e.target.value)} className="mt-1 block w-full rounded-xl border border-border bg-card px-3 py-2 text-sm">
    {enrollments.map(m=><option key={m.matricula_id!} value={m.matricula_id!}>{m.ano_letivo} · {m.turma}</option>)}
   </select></label>
   {id&&enrollments.some(m=>m.matricula_id===id)&&<AttendanceEvidence key={id} id={id} studentId={aluno.id} escolaId={escolaId}/>}</>:<p className="text-sm text-muted-foreground">Sem matrícula disponível para consultar frequência.</p>}
 </div>;
}
function AttendanceEvidence({id,studentId,escolaId}:{id:string;studentId:string;escolaId:string}){
 const [page,setPage]=useState(1),[retry,setRetry]=useState(0);
 const [snapshot,setSnapshot]=useState<{page:number;data:Result}|null>(null),[error,setError]=useState<string|null>(null);
 useEffect(()=>{
  const controller=new AbortController();setSnapshot(null);setError(null);
  const params=new URLSearchParams({aluno_id:studentId,escola_id:escolaId,page:String(page),limit:"50"});
  fetch("/api/secretaria/matriculas/"+encodeURIComponent(id)+"/frequencia?"+params,{cache:"no-store",signal:controller.signal})
   .then(async r=>{const body=await r.json();if(!r.ok||!body.ok||!Array.isArray(body.items)||!Array.isArray(body.resumos)||!body.page)throw Error(body.error||"Frequência indisponível.");if(!controller.signal.aborted)setSnapshot({page,data:body});})
   .catch(e=>{if(!controller.signal.aborted)setError(e instanceof Error?e.message:"Frequência indisponível.");});
  return()=>controller.abort();
 },[id,studentId,escolaId,page,retry]);
 const result=snapshot?.page===page?snapshot.data:null;
 if(error)return <div role="alert" className="space-y-2 text-sm"><p>{error}</p><button type="button" className="inline-flex gap-2 rounded-xl border border-border px-3 py-2" onClick={()=>setRetry(v=>v+1)}><RefreshCw size={16}/>Tentar novamente</button></div>;
 if(!result)return <p role="status" className="text-sm text-muted-foreground">A consultar frequência…</p>;
 return <div className="space-y-4">
  <section className="space-y-2"><h3 className="text-sm font-semibold">Resumos registados por período</h3>
  {!result.resumos.length?<p className="text-sm text-muted-foreground">Sem resumo de frequência disponível.</p>:result.resumos.map(r=><div key={r.id} className="grid grid-cols-2 gap-3 rounded-xl border border-border p-3 text-sm sm:grid-cols-4">
    <span>Presenças: {r.presencas??"—"}</span><span>Faltas: {r.faltas??"—"}</span><span>Aulas: {r.aulas_previstas??"—"}</span><span>Frequência: {r.percentual_presenca==null?"—":r.percentual_presenca+"%"}</span>
  </div>)}</section>
  <section><h3 className="mb-2 text-sm font-semibold">Registos de frequência</h3>
  {!result.items.length?<p className="text-sm text-muted-foreground">Sem registos nesta página.</p>:<table className="w-full text-left text-sm"><thead><tr className="border-b border-border"><th className="py-2">Data</th><th>Estado</th></tr></thead><tbody>{result.items.map(row=><tr key={row.id} className="border-b border-border"><td className="py-2">{row.data}</td><td>{row.status}</td></tr>)}</tbody></table>}
  <div className="mt-3 flex items-center gap-3 text-sm"><button type="button" disabled={page===1} className="inline-flex items-center rounded-xl border border-border px-2 py-1 disabled:opacity-40" onClick={()=>setPage(v=>v-1)}><ChevronLeft size={16}/>Anterior</button><span>Página {page}</span><button type="button" disabled={result.page.nextOffset===null} className="inline-flex items-center rounded-xl border border-border px-2 py-1 disabled:opacity-40" onClick={()=>setPage(v=>v+1)}>Seguinte<ChevronRight size={16}/></button></div>
  </section>
 </div>;
}
