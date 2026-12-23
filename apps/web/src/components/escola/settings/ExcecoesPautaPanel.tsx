"use client";

import { useEffect, useState } from "react";
import { Plus } from "lucide-react";
import { ModalShell } from "@/components/ui/ModalShell";
import NotasReaberturaPanel from "@/components/layout/operacoes/NotasReaberturaPanel";
import ReopeningValidityPicker, { defaultValidity, validityExpiryIso, validityPayload, type ValidityChoice } from "@/components/layout/operacoes/ReopeningValidityPicker";
import { failureMessage, reopeningDecisionImpact } from "@/lib/academico/experience-presentation";

type Teacher = { user_id: string; nome: string | null };
type Assignment = { turma_disciplina_id:string; turma:{id:string;nome:string|null}; disciplina:{id:string;nome:string|null} };
const field = "mt-1 block min-h-11 w-full rounded-xl border-border text-sm focus:border-klasse-gold focus:ring-4 focus:ring-klasse-gold/20";
async function request(url:string, init?:RequestInit) {
  const res=await fetch(url,{cache:"no-store",...init});
  const json=await res.json().catch(()=>null);
  if (!res.ok || !json?.ok) throw new Error(failureMessage(res.ok?null:res.status,json?.error ?? "Não foi possível concluir a operação. Tente novamente."));
  return json;
}
function SchoolExceptions({escolaId}:{escolaId:string}) {
  const endpoint="/api/secretaria/notas/reabertura/administrativa?escolaId="+encodeURIComponent(escolaId);
  const [open,setOpen]=useState(false);
  const [teachers,setTeachers]=useState<Teacher[]>([]);
  const [assignments,setAssignments]=useState<Assignment[]>([]);
  const [teacher,setTeacher]=useState("");
  const [turma,setTurma]=useState("");
  const [subject,setSubject]=useState("");
  const [year,setYear]=useState("");
  const [term,setTerm]=useState("");
  const [validity,setValidity]=useState<ValidityChoice>(defaultValidity);
  const [reason,setReason]=useState("");
  const [loading,setLoading]=useState(false);
  const [saving,setSaving]=useState(false);
  const [error,setError]=useState("");
  const [message,setMessage]=useState("");
  const [retry,setRetry]=useState(0);
  const [confirming,setConfirming]=useState(false);
  const [revision,setRevision]=useState(0);
  useEffect(()=>{
    if(!open)return;
    const controller=new AbortController();
    setLoading(true);setError("");setTeachers([]);setYear("");
    request(endpoint,{signal:controller.signal}).then(json=>{
      if(!controller.signal.aborted){setTeachers(json.professores??[]);setYear(json.ano_letivo_id??"");}
    }).catch(err=>{if(!controller.signal.aborted)setError(err.message);}).finally(()=>{if(!controller.signal.aborted)setLoading(false);});
    return ()=>controller.abort();
  },[endpoint,open,retry]);
  useEffect(()=>{
    setAssignments([]);setTurma("");setSubject("");
    if(!open||!teacher||!year)return;
    const controller=new AbortController();
    setLoading(true);setError("");
    request(endpoint+"&user_id="+encodeURIComponent(teacher),{signal:controller.signal}).then(json=>{
      if(!controller.signal.aborted){
        if(json.ano_letivo_id!==year){setError("O ano lectivo mudou. Reabra o formulário.");return;}
        setAssignments(json.atribuicoes??[]);
      }
    }).catch(err=>{if(!controller.signal.aborted)setError(err.message);}).finally(()=>{if(!controller.signal.aborted)setLoading(false);});
    return ()=>controller.abort();
  },[endpoint,open,teacher,year]);
  const turmas=[...new Map(assignments.map(item=>[item.turma.id,item.turma])).values()];
  const selectedTeacher=teachers.find(t=>t.user_id===teacher)?.nome;
  const selectedAssignment=assignments.find(item=>item.turma.id===turma&&item.disciplina.id===subject);
  const valid=Boolean(teacher&&turma&&subject&&year&&term&&(validity.mode==="preset"||validityExpiryIso(validity))&&reason.trim().length>=5&&assignments.some(item=>item.turma.id===turma&&item.disciplina.id===subject));
  function start(){setConfirming(false);setTeacher("");setTurma("");setSubject("");setTerm("");setValidity(defaultValidity);setReason("");setError("");setMessage("");setOpen(true);}
  async function submit(){
    if(!valid||saving||loading||error)return;
    setSaving(true);setError("");
    try{
      const json=await request(endpoint,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({user_id:teacher,turma_id:turma,disciplina_id:subject,ano_letivo_id:year,trimestre:Number(term),...validityPayload(validity),motivo:reason.trim()})});
      if(!json.item?.id)throw new Error("Não foi possível confirmar a autorização. Consulte a lista antes de repetir.");
      setOpen(false);setConfirming(false);setMessage("Reabertura autorizada · válido até "+new Intl.DateTimeFormat("pt-AO",{dateStyle:"short",timeStyle:"short",timeZone:"Africa/Luanda"}).format(new Date(json.item.expira_em))+".");setRevision(v=>v+1);
      window.dispatchEvent(new Event("klasse:reabertura-atualizada"));
    }catch(err){setError(err instanceof Error?err.message:"Não foi possível confirmar a autorização.");}finally{setSaving(false);}
  }
  return <section className="space-y-4">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div><h2 className="text-lg font-bold text-foreground">Reabertura excecional de pautas</h2><p className="text-sm text-muted-foreground">Gira pedidos ou autorize temporariamente a correcção de notas de um professor.</p></div>
      <button type="button" onClick={start} className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-klasse-gold px-4 py-2 text-sm font-semibold text-klasse-gold-900 hover:brightness-95"><Plus className="h-4 w-4"/> Nova exceção</button>
    </div>
    {message&&<p role="status" className="rounded-xl border border-emerald-200 p-3 text-sm text-emerald-700">{message}</p>}
    <ModalShell open={open} title="Nova exceção de pauta" onClose={()=>{if(!saving)setOpen(false);}} mobileFullscreen>
      <div className="space-y-4">
        <fieldset disabled={saving} className="grid gap-3 sm:grid-cols-2">
          <label className="text-sm font-medium sm:col-span-2">Professor<select className={field} value={teacher} disabled={!year||loading&&!teacher} onChange={e=>setTeacher(e.target.value)}><option value="">Seleccionar professor</option>{teachers.map(t=><option key={t.user_id} value={t.user_id}>{t.nome||"Professor sem nome registado"}</option>)}</select></label>
          <label className="text-sm font-medium">Turma<select className={field} disabled={!teacher||loading} value={turma} onChange={e=>{setTurma(e.target.value);setSubject("");}}><option value="">Seleccionar turma</option>{turmas.map(t=><option key={t.id} value={t.id}>{t.nome||"Turma sem nome"}</option>)}</select></label>
          <label className="text-sm font-medium">Disciplina<select className={field} disabled={!turma||loading} value={subject} onChange={e=>setSubject(e.target.value)}><option value="">Seleccionar disciplina</option>{assignments.filter(a=>a.turma.id===turma).map(a=><option key={a.turma_disciplina_id} value={a.disciplina.id}>{a.disciplina.nome||"Disciplina sem nome"}</option>)}</select></label>
          <label className="text-sm font-medium">Trimestre<select className={field} value={term} onChange={e=>setTerm(e.target.value)}><option value="">Seleccionar trimestre</option>{[1,2,3].map(t=><option key={t} value={t}>{t}.º trimestre</option>)}</select></label>
          <div className="sm:col-span-2"><ReopeningValidityPicker value={validity} onChange={setValidity} disabled={saving}/></div>
          <label className="text-sm font-medium sm:col-span-2">Motivo<textarea className={field} rows={3} maxLength={1000} value={reason} onChange={e=>setReason(e.target.value)} placeholder="Indique por que razão a nota precisa de ser corrigida."/></label>
        </fieldset>
        {loading&&<p role="status" className="text-sm text-muted-foreground">A consultar professores…</p>}
        {!loading&&!error&&year&&!teachers.length&&<p className="text-sm text-muted-foreground">Nenhum professor disponível nesta escola.</p>}
        {!loading&&!error&&teacher&&!assignments.length&&<p className="text-sm text-muted-foreground">Este professor não tem turmas atribuídas no ano lectivo activo.</p>}
        {error&&<div role="alert" className="rounded-xl border border-destructive/30 p-3 text-sm"><p>{error}</p><button type="button" disabled={saving} onClick={()=>{setTeacher("");setError("");setRetry(v=>v+1);}} className="mt-2 font-semibold underline">Actualizar opções</button></div>}
        {confirming?<div className="space-y-3">
          <p role="status" className="rounded-xl bg-muted p-3 text-sm">{reopeningDecisionImpact("APROVADO",{professor:selectedTeacher,turma:selectedAssignment?.turma.nome,disciplina:selectedAssignment?.disciplina.nome,trimestre:Number(term)||null},validity.mode==="preset"?validity.horas:undefined,validityExpiryIso(validity))}</p>
          <div className="flex flex-wrap gap-2">
            <button type="button" disabled={!valid||saving||loading||!!error} onClick={()=>void submit()} className="min-h-11 rounded-xl bg-klasse-gold px-4 py-2 text-sm font-semibold text-klasse-gold-900 disabled:opacity-50">{saving?"A autorizar…":"Confirmar autorização"}</button>
            <button type="button" disabled={saving} onClick={()=>setConfirming(false)} className="inline-flex min-h-11 items-center rounded-xl border border-border px-4 py-2 text-sm font-medium">Voltar</button>
          </div>
        </div>:<button type="button" disabled={!valid||saving||loading||!!error} onClick={()=>setConfirming(true)} className="min-h-11 rounded-xl bg-klasse-gold px-4 py-2 text-sm font-semibold text-klasse-gold-900 disabled:opacity-50">Rever e conceder autorização</button>}
      </div>
    </ModalShell>
    <NotasReaberturaPanel key={revision} escolaId={escolaId}/>
  </section>;
}
export default function ExcecoesPautaPanel({escolaId}:{escolaId?:string}) {
  return escolaId?<SchoolExceptions key={escolaId} escolaId={escolaId}/>:<p role="status" className="text-sm text-muted-foreground">A identificar a escola…</p>;
}
