"use client";

import {useEffect,useRef,useState} from "react";
import {useOfflineStatus} from "@/hooks/useOfflineStatus";
import {usePortalDrawerNavigation} from "@/components/portal/ui/PortalDrawerNavigator";
import {groupedAttendanceMarks,groupedAttendancePayload,parseGroupedAttendance,type GroupedAttendanceRef,
 type GroupedAttendanceSnapshot,type GroupedAttendanceStatus} from "@/lib/professor/shared-attendance-ui";

const statuses=[["presente","Presente"],["falta","Falta"],["atraso","Atraso"]] as const;
const buttonStyle="min-h-11 rounded-lg border border-border px-3 text-sm font-medium disabled:opacity-50";

export function ProfessorGroupedAttendanceWorkspace({reference}:{reference:GroupedAttendanceRef|null}){
 const {online}=useOfflineStatus();
 const navigation=usePortalDrawerNavigation();
 const [snapshot,setSnapshot]=useState<GroupedAttendanceSnapshot|null>(null);
 const [marks,setMarks]=useState<Record<string,GroupedAttendanceStatus>>({});
 const [loading,setLoading]=useState(true);
 const [busy,setBusy]=useState(false);
 const [notice,setNotice]=useState("");
 const [error,setError]=useState("");
 const [revision,setRevision]=useState(0);
 const lock=useRef(false);
 const pending=useRef<ReturnType<typeof groupedAttendancePayload>>(null);
 const [uncertain,setUncertain]=useState(false);
 const [stale,setStale]=useState(false);
 const groupId=reference?.groupId, day=reference?.day, occurrenceNo=reference?.occurrenceNo;
 useEffect(()=>{
  if(!groupId||!day||!occurrenceNo)return;
  const ref={groupId,day,occurrenceNo},controller=new AbortController();
  setLoading(true);setSnapshot(null);setError("");setNotice("");setUncertain(false);setStale(false);pending.current=null;
  void (async()=>{
   try {
    const response=await fetch("/api/professor/presencas/conjuntas/resolver",{method:"POST",cache:"no-store",
     headers:{"Content-Type":"application/json"},body:JSON.stringify(ref),signal:controller.signal});
    const data=response.ok?parseGroupedAttendance(await response.json(),ref):null;
    if(!data)throw new Error("Não foi possível confirmar a lista desta aula conjunta.");
    if(!controller.signal.aborted){setSnapshot(data);setMarks(groupedAttendanceMarks(data));}
   }catch(e){
    if(!controller.signal.aborted)setError(e instanceof Error?e.message:"Não foi possível consultar a chamada.");
   }finally{if(!controller.signal.aborted)setLoading(false);}
  })();
  return ()=>controller.abort();
 },[groupId,day,occurrenceNo,revision]);

 const closed=snapshot?.members.some(m=>m.closed)??false;
 const remaining=snapshot?.members.reduce((total,m)=>total+m.students.filter(s=>!marks[s.matriculaId]).length,0)??0;
 const changed=!!snapshot&&snapshot.members.some(member=>member.students.some(student=>marks[student.matriculaId]!==member.marks[student.alunoId]));
 async function save(){
  if(!snapshot||lock.current||!online||closed||stale)return;
  const payload=pending.current??groupedAttendancePayload(snapshot,marks,crypto.randomUUID());
  if(!payload)return;
  pending.current=payload;lock.current=true;setBusy(true);setError("");setNotice("");
  try{
   const response=await fetch("/api/professor/presencas/conjuntas",{method:"POST",cache:"no-store",
     headers:{"Content-Type":"application/json"},body:JSON.stringify(payload)});
   const result=await response.json().catch(()=>null);
   if(!response.ok||result?.ok!==true){
    if(response.status===409){setStale(true);setUncertain(false);pending.current=null;setError(typeof result?.error==="string"?result.error:"A chamada mudou no servidor. Atualiza a lista antes de guardar.");return;}
    if(response.status>=400&&response.status<500){pending.current=null;setUncertain(false);}
    else setUncertain(true);
    setError("Não foi possível confirmar a gravação da chamada.");return;
   }
   pending.current=null;setUncertain(false);
   // Refresh the server revision before allowing another write.
   setStale(true);setNotice("Chamada guardada para todas as turmas.");
   navigation?.notifyChanged("/api/professor/frequencias");
  }catch{
   setUncertain(true);setError("A resposta não chegou. Tenta novamente para confirmar a mesma gravação.");
  }finally{lock.current=false;setBusy(false);}
 }
 if(!reference)return <p role="status" className="text-sm text-muted-foreground">A chamada desta aula conjunta ainda não está disponível.</p>;
 if(loading)return <p role="status" className="text-sm">A carregar chamada das turmas…</p>;
 if(!snapshot)return <div className="space-y-3"><p role="alert" className="text-sm text-destructive">{error}</p><button type="button" className={buttonStyle} onClick={()=>setRevision(v=>v+1)}>Tentar novamente</button></div>;
 const disabled=busy||closed||uncertain||stale;
 return <section className="space-y-4" aria-label="Chamada da aula conjunta">
  <p className="text-sm text-muted-foreground">Aula conjunta · {snapshot.members.length} turmas</p>
  {closed&&<p role="status" className="text-sm">A chamada está encerrada para pelo menos uma das turmas.</p>}
  {!online&&<p role="status" className="text-sm">Liga-te à internet para guardar esta chamada.</p>}
  {remaining>0&&<button type="button" className={buttonStyle} disabled={disabled} onClick={()=>setMarks(previous=>({
   ...Object.fromEntries(snapshot.members.flatMap(m=>m.students.map(s=>[s.matriculaId,"presente" as const]))),...previous,
  }))}>Marcar restantes como presentes ({remaining})</button>}
  {snapshot.members.map(member=><fieldset key={member.turmaId} disabled={disabled} className="min-w-0 rounded-xl border border-border p-3">
   <legend className="px-1 text-sm font-semibold">{member.turmaNome}</legend>
   {member.students.length===0?<p className="text-sm text-muted-foreground">Sem alunos nesta turma.</p>:
    <ul className="divide-y divide-border">{member.students.map(student=><li key={student.matriculaId} className="flex flex-wrap items-center justify-between gap-2 py-2">
     <span className="min-w-0 break-words text-sm">{student.nome}</span>
     <div className="flex flex-wrap gap-1" role="group" aria-label={`Presença de ${student.nome}`}>
      {statuses.map(([value,label])=><button type="button" className={buttonStyle+" aria-pressed:bg-accent aria-pressed:text-accent-foreground"} key={value}
        aria-pressed={marks[student.matriculaId]===value} onClick={()=>setMarks(previous=>({...previous,[student.matriculaId]:value}))}>{label}</button>)}
     </div>
    </li>)}</ul>}
  </fieldset>)}
  {error&&<p role="alert" className="text-sm text-destructive">{error}</p>}
  {notice&&<p role="status" className="text-sm text-klasse-green">{notice}</p>}
  {stale?<button type="button" className={buttonStyle} onClick={()=>setRevision(v=>v+1)}>Atualizar chamada</button>:
   <button type="button" className={buttonStyle+" bg-primary text-primary-foreground"} disabled={busy||closed||!online||(!uncertain&&(!changed||remaining>0))} onClick={()=>void save()}>{busy?"A guardar…":uncertain?"Confirmar a mesma gravação":"Guardar chamada"}</button>}
 </section>;
}
