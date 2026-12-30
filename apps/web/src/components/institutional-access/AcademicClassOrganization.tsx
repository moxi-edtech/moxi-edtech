"use client";

import {useEffect,useState} from "react";
import {useRouter} from "next/navigation";
import {ArrowLeftRight,Archive,Pencil,Loader2} from "lucide-react";
import {ModalShell} from "@/components/ui/ModalShell";
import TransferForm, {type Turma} from "@/components/secretaria/TransferForm";
import {ClassOrganizationHistory} from "@/components/aluno/ClassOrganizationHistory";

type Kind="individual"|"class"|"batch"|"archive"|"course";
type Context={matricula_id:string|null;turma_atual_id:string;ano_letivo_id:string;ano_letivo:number;items?:Turma[]};
type Result={archived?:boolean;transferred?:number};
type Props={schoolId:string;studentId?:string;academicYearId?:string;source?:{id:string;name:string;yearId:string};onChanged?:(result:Result)=>void};
const secondary="inline-flex min-h-10 items-center gap-2 rounded-xl border border-border bg-card text-foreground px-3 py-2 text-sm font-semibold hover:border-klasse-gold aria-pressed:border-klasse-gold aria-pressed:bg-klasse-gold/10 disabled:opacity-50";

export default function AcademicClassOrganization({schoolId,studentId,academicYearId,source,onChanged}:Props){
 const router=useRouter();
 const endpoint="/api/escolas/"+encodeURIComponent(schoolId)+"/academico/organizacao-turmas";
 const [ready,setReady]=useState<boolean|null>(null);
 const [courseReady,setCourseReady]=useState(false);
 const [kind,setKind]=useState<Kind|null>(null);
 const [context,setContext]=useState<Context|null>(null);
 const [loading,setLoading]=useState(false);
 const [busy,setBusy]=useState(false);
 const [error,setError]=useState<string|null>(null);
 const [notice,setNotice]=useState<string|null>(null);
 const [reason,setReason]=useState("");
 const [attempt,setAttempt]=useState(0);
 const [historyRevision,setHistoryRevision]=useState(0);
 useEffect(()=>{
  const c=new AbortController();setReady(null);setCourseReady(false);
  void fetch(endpoint+"?ready=1",{signal:c.signal,cache:"no-store"}).then(async r=>{const j=await r.json();if(!c.signal.aborted){setReady(r.ok&&j.ready===true);setCourseReady(r.ok&&j.ready===true&&j.course_ready===true);}}).catch(()=>{if(!c.signal.aborted)setReady(false);});
  return()=>c.abort();
 },[endpoint,attempt]);
 useEffect(()=>{
  if(!kind||kind==="archive")return;
  const c=new AbortController();setContext(null);setLoading(true);setError(null);
  const q=new URLSearchParams({kind});const year=source?.yearId??academicYearId;
  if(year)q.set("year",year);
  if(kind==="batch"&&source?.id)q.set("source",source.id);else if(studentId)q.set("student",studentId);
  void fetch(endpoint+"?"+q.toString(),{signal:c.signal,cache:"no-store"}).then(async r=>{
   const j=await r.json();if(c.signal.aborted)return;
   if(!r.ok||j.ok!==true||typeof j.turma_atual_id!=="string"||typeof j.ano_letivo_id!=="string"||typeof j.ano_letivo!=="number"||(kind!=="batch"&&typeof j.matricula_id!=="string")||(kind==="course"&&!Array.isArray(j.items)))throw new Error(j.error||"Não foi possível consultar a matrícula.");
   setContext(j);
  }).catch(e=>{if(!c.signal.aborted)setError(e instanceof Error?e.message:"Não foi possível consultar a matrícula.");}).finally(()=>{if(!c.signal.aborted)setLoading(false);});
  return()=>c.abort();
 },[endpoint,kind,source?.id,source?.yearId,academicYearId,studentId,attempt]);
 const open=(next:Kind)=>{if(busy)return;setContext(null);setError(null);setReason("");setNotice(null);setKind(next);};
 const close=()=>{if(!busy){setKind(null);setContext(null);setError(null);}};
 const completed=(result:Result)=>{
  setBusy(false);setKind(null);setContext(null);
  setNotice(result.archived?"Turma desactivada.":result.transferred===1?"Matrícula actualizada.":(result.transferred??0)+" matrículas transferidas.");
  setHistoryRevision(v=>v+1);
  if(onChanged)onChanged(result);else router.refresh();
 };
 const archive=async()=>{
  if(!source||busy||reason.trim().length<10||reason.trim().length>300)return;
  setBusy(true);setError(null);
  try{
   const r=await fetch(endpoint,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({action:"archive",source:source.id,reason:reason.trim()})});
   const j=await r.json();if(!r.ok||j.archived!==true)throw new Error(j.error||"Não foi possível confirmar a desactivação.");
   completed({archived:true});
  }catch(e){setError(e instanceof Error?e.message:"Não foi possível confirmar a operação.");}finally{setBusy(false);}
 };
 if(ready===null)return <p role="status" className="text-sm text-muted-foreground">A verificar opções de matrícula…</p>;
 if(!ready)return <p className="text-sm text-muted-foreground">Organização de turmas indisponível. <button type="button" className="font-semibold text-klasse-green underline" onClick={()=>setAttempt(n=>n+1)}>Actualizar</button></p>;
 const title=kind==="archive"?"Desactivar turma":kind==="batch"?"Transferir turma":kind==="class"?"Corrigir classe":kind==="course"?"Mudar curso":"Alterar turma";
 return <div className="space-y-3">
  <div className="flex flex-wrap gap-2">
   {studentId&&<><button type="button" disabled={busy} aria-pressed={kind==="individual"} className={secondary} onClick={()=>open("individual")}><ArrowLeftRight size={16}/>Alterar turma</button><button type="button" disabled={busy} aria-pressed={kind==="class"} className={secondary} onClick={()=>open("class")}><Pencil size={16}/>Corrigir classe</button>{courseReady&&<button type="button" disabled={busy} aria-pressed={kind==="course"} className={secondary} onClick={()=>open("course")}><ArrowLeftRight size={16}/>Mudar curso</button>}</>}
   {source&&<><button type="button" disabled={busy} aria-pressed={kind==="batch"} className={secondary} onClick={()=>open("batch")}><ArrowLeftRight size={16}/>Transferir turma</button><button type="button" disabled={busy} aria-pressed={kind==="archive"} className={secondary+" text-red-700"} onClick={()=>open("archive")}><Archive size={16}/>Desactivar turma</button></>}
  </div>
  {notice&&<p role="status" className="text-sm font-medium text-klasse-green">{notice}</p>}
  {kind&&<ModalShell open title={title} onClose={close} closeDisabled={busy} size="wide">
   {kind==="archive"?<form className="space-y-4" onSubmit={e=>{e.preventDefault();void archive();}}>
    <p className="text-sm">Desactivar <strong>{source?.name}</strong>? A turma deixa de receber matrículas. Só é possível se nunca teve alunos matriculados.</p>
    <label className="block text-sm font-medium">Motivo<textarea required minLength={10} maxLength={300} value={reason} onChange={e=>setReason(e.target.value)} className="mt-1 block w-full rounded-xl border border-border p-3 focus:border-klasse-gold focus:ring-4 focus:ring-klasse-gold/20"/></label>
    {error&&<p role="alert" className="text-sm text-red-700">{error}</p>}
    <div className="flex justify-end gap-2"><button type="button" disabled={busy} className={secondary} onClick={close}>Cancelar</button><button type="submit" disabled={busy||reason.trim().length<10} className="rounded-xl bg-red-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">{busy?"A desactivar…":"Confirmar desactivação"}</button></div>
   </form>:loading?<p role="status" className="flex items-center gap-2 text-sm"><Loader2 size={16} className="animate-spin"/>A consultar matrícula…</p>:context?<TransferForm key={kind} matriculaId={context.matricula_id??""} currentTurmaId={context.turma_atual_id} anoLetivo={context.ano_letivo} anoLetivoId={context.ano_letivo_id}
    academicScope={{schoolId,studentId,batch:kind==="batch",course:kind==="course"}} initialCourseItems={kind==="course"?context.items:undefined} canRectifyClass={kind!=="batch"} defaultRectifyClass={kind==="class"} onCancel={close} onSubmittingChange={setBusy} onSuccess={result=>completed(result??{})}/>:<div className="space-y-2"><p role="alert" className="text-sm text-red-700">{error??"Contexto indisponível."}</p><button type="button" className={secondary} onClick={()=>setAttempt(n=>n+1)}>Tentar novamente</button></div>}
  </ModalShell>}
  {studentId&&<ClassOrganizationHistory schoolId={schoolId} studentId={studentId} yearId={academicYearId} refreshKey={historyRevision} ready/>}
 </div>;
}
