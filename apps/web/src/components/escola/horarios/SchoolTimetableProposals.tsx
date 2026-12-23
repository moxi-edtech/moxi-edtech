"use client";
import {useState,useRef} from "react";
import {CalendarCheck,RefreshCw} from "lucide-react";
import type {SchoolPlanningResult} from "@/lib/horarios/school-planning";
export default function SchoolTimetableProposals({escolaId,yearId}:{escolaId:string;yearId:string}){
 const [plan,setPlan]=useState<SchoolPlanningResult|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState("");
 const lock=useRef(false);
 async function generate(){
  if(lock.current)return;lock.current=true;setBusy(true);setError("");setPlan(null);
  try{
   const response=await fetch(`/api/escola/${encodeURIComponent(escolaId)}/admin/setup/timetable-proposals?year=${encodeURIComponent(yearId)}`,{cache:"no-store"});
   const body=await response.json().catch(()=>null);
   if(!response.ok||!body?.ok||body.yearId!==yearId||!Array.isArray(body.classes))throw new Error(body?.error??"Propostas indisponíveis.");
   setPlan(body);
  }catch(e){setError(e instanceof Error?e.message:"Propostas indisponíveis.");}
  finally{lock.current=false;setBusy(false);}
 }
 const slotById=new Map(plan?.slots.map(s=>[s.id,s])),teacherById=new Map(plan?.faculty.map(f=>[f.id,f.name])),roomById=new Map(plan?.rooms.map(r=>[r.id,r.name]));
 const days=["","Segunda","Terça","Quarta","Quinta","Sexta","Sábado","Domingo"];
 return <section className="space-y-3 rounded-xl border border-border p-4 text-sm">
  <h3 className="font-semibold text-klasse-green">Preparação em lote</h3>
  <p className="text-muted-foreground">Simule todas as turmas sem horário. Os horários publicados e rascunhos existentes são preservados. Nenhuma proposta é guardada automaticamente.</p>
  <button type="button" disabled={busy} onClick={()=>void generate()} className="inline-flex items-center gap-2 rounded-xl bg-klasse-gold px-3 py-2 font-semibold text-klasse-gold-900 disabled:opacity-50">{plan?<RefreshCw size={16}/>:<CalendarCheck size={16}/>} {busy?"A preparar…":plan?"Recalcular propostas":"Preparar horários"}</button>
  {error&&<p role="alert" className="text-destructive">{error}</p>}
  {plan&&plan.classes.length===0&&<p className="rounded-xl border border-border p-3 text-muted-foreground">Nenhuma turma elegível para proposta em lote. {plan.protectedCount>0?`${plan.protectedCount} turma(s) com horário publicado ou rascunho existente foram preservadas sem alterações.`:"Não há rascunhos preservados para rever."} Continue no editor de horários abaixo.</p>}
  {plan&&plan.classes.length>0&&<div className="space-y-3">
   <div className="grid grid-cols-2 gap-2"><div className="rounded-xl border border-border p-3"><p className="text-muted-foreground">Tempos propostos</p><p className="text-lg font-semibold">{plan.scheduled}/{plan.required}</p></div><div className="rounded-xl border border-border p-3"><p className="text-muted-foreground">Turmas preservadas</p><p className="text-lg font-semibold">{plan.protectedCount}</p></div></div>
   {(plan.unknownTeacherLessons>0||plan.unknownRoomLessons>0)&&<p className="rounded-xl border border-border p-3 text-muted-foreground">Horários existentes: {plan.unknownTeacherLessons} aula(s) com professor por identificar e {plan.unknownRoomLessons} com sala por identificar. Não é possível verificar conflitos dos recursos ainda desconhecidos.</p>}
   {plan.classes.map(c=><details key={c.turmaId} className="rounded-xl border border-border p-3"><summary className="cursor-pointer font-medium">{c.name} · {c.issue??`${c.assignments.length}/${c.required} tempos`}</summary>
    {!c.room&&<p className="mt-2 text-muted-foreground">Sala não definida. A proposta não reserva uma sala.</p>}
    {c.unmet.map(u=><p key={u.disciplina_id} className="mt-2 text-muted-foreground">{u.disciplina_nome??"Disciplina"} · {u.missing} tempo(s) por resolver ({u.reason==="SEM_PROF"?"Professor por confirmar":u.reason==="PROF_TURNO"?"Turno do professor por rever":"Distribuição por rever"})</p>)}
    <div className="mt-2 space-y-1">{[...c.assignments].sort((a,b)=>{const x=slotById.get(a.slot_id),y=slotById.get(b.slot_id);return (x?.day??0)-(y?.day??0)||(x?.ordem??0)-(y?.ordem??0)}).map(a=>{const slot=slotById.get(a.slot_id);return <p key={a.slot_id}>{days[slot?.day??0]} · {slot?.start.slice(0,5)}–{slot?.end.slice(0,5)} · {c.subjects[a.disciplina_id]??"Disciplina"} · {teacherById.get(a.professor_id??"")??"Professor"}{a.sala_id?" · "+(roomById.get(a.sala_id)??"Sala"):""}</p>;})}</div>
   </details>)}
   <h4 className="font-semibold">Propostas docentes entre turmas</h4><p className="text-muted-foreground">Projecções separadas, não atribuições confirmadas. {plan.unassigned} disciplina(s) sem proposta viável.{plan.unreviewed>0?` ${plan.unreviewed} por analisar devido ao limite de cálculo.`:""}</p>
   {plan.staffing.map(p=><div key={p.turmaId+":"+p.matrixId} className="rounded-xl border border-border p-3"><p className="font-medium">{p.turma} · {p.subject}</p><p>{p.professor} · {p.projectedPeriods} tempos previstos{p.aboveReference?" · Acima da referência":""}</p><p className="text-muted-foreground">{p.slotIds.map(id=>{const slot=slotById.get(id);return slot?days[slot.day]+" "+slot.start.slice(0,5):"Tempo por verificar";}).join(" · ")}</p></div>)}
   <p className="text-muted-foreground">Reveja as propostas no montador e nas atribuições antes de guardar ou publicar.</p>
  </div>}
 </section>;
}
