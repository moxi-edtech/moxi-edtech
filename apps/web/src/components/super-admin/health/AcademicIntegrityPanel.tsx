"use client";
import { useEffect,useRef,useState } from "react";
import { ClipboardCheck,RefreshCw,Wrench } from "lucide-react";
import { ModalShell } from "@/components/ui/ModalShell";

type School={id:string;nome:string};
type Report={
 escola_id:string;ano_letivo_id:string;ano_letivo:number;
 eligible_turmas:number;eligible_matriculas:number;
 missing_turmas:number;missing_matriculas:number;
 financial_orphans:number;financial_outside_period:number;
 closure_failures_7d:number;document_failures_7d:number;
 fixed_turmas:number;fixed_matriculas:number;
};
const btn="inline-flex min-h-10 items-center justify-center gap-2 rounded-xl border border-border bg-card px-3 text-sm font-medium hover:bg-muted disabled:opacity-50";
export function AcademicIntegrityPanel({schools}:{schools:School[]}){
 const [school,setSchool]=useState("");
 const [report,setReport]=useState<Report|null>(null);
 const [loading,setLoading]=useState(false);
 const [revision,setRevision]=useState(0);
 const [error,setError]=useState("");
 const [success,setSuccess]=useState("");
 const [mutationError,setMutationError]=useState("");
 const [confirm,setConfirm]=useState(false);
 const [reason,setReason]=useState("");
 const [saving,setSaving]=useState(false);
 const inFlight=useRef(false);
 const selected=schools.find(s=>s.id===school);
 useEffect(()=>{
  if(!school)return;
  const ctrl=new AbortController();
  setLoading(true);setError("");setReport(null);
  void(async()=>{try{
    const r=await fetch("/api/super-admin/health/academic-integrity?escolaId="+encodeURIComponent(school),{signal:ctrl.signal,cache:"no-store"});
    const json=await r.json();
    if(!r.ok||!json.ok||json.escola_id!==school)throw Error(json.error||"Diagnóstico indisponível.");
    if(!ctrl.signal.aborted)setReport(json);
  }catch(e){if(!ctrl.signal.aborted)setError(e instanceof Error?e.message:"Diagnóstico indisponível.");}
  finally{if(!ctrl.signal.aborted)setLoading(false);}})();
  return()=>ctrl.abort();
 },[school,revision]);
 const eligible=report?report.eligible_turmas+report.eligible_matriculas:0;
 async function apply(){
  if(!report||report.escola_id!==school||!selected||reason.trim().length<10||eligible<1||eligible>100||inFlight.current)return;
  inFlight.current=true;setSaving(true);setMutationError("");setSuccess("");
  try{
   const r=await fetch("/api/super-admin/health/academic-integrity",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({
     escolaId:school,anoLetivoId:report.ano_letivo_id,reason:reason.trim(),
     expectedTurmas:report.eligible_turmas,expectedMatriculas:report.eligible_matriculas
   })});
   const json=await r.json();
   if(!r.ok||!json.ok)throw Error(json.error||"Não foi possível confirmar a reparação.");
   setSuccess(`${json.fixed_turmas} turma(s) e ${json.fixed_matriculas} matrícula(s) corrigidas. Operação registada.`);
  }catch(e){setMutationError(e instanceof Error?e.message:"Não foi possível confirmar a reparação.");}
  finally{inFlight.current=false;setSaving(false);setConfirm(false);setReason("");setReport(null);setRevision(v=>v+1);}
 }
 return <section className="space-y-3 rounded-xl border border-border bg-card p-4">
  <div><h2 className="flex items-center gap-2 text-base font-semibold"><ClipboardCheck className="h-5 w-5"/> Integridade académica</h2><p className="mt-1 text-sm text-muted-foreground">Diagnóstico por escola. Corrija apenas ligações inequívocas do ano activo.</p></div>
  <div className="flex flex-wrap items-end gap-2">
   <label className="flex min-w-0 flex-1 flex-col gap-1 text-sm">Escola<select value={school} disabled={saving} onChange={e=>{setSchool(e.target.value);setReport(null);setSuccess("");setError("");setMutationError("");}} className="min-h-10 rounded-xl border border-border bg-card px-3 text-sm"><option value="">Seleccionar escola</option>{schools.map(s=><option key={s.id} value={s.id}>{s.nome}</option>)}</select></label>
   <button type="button" className={btn} disabled={!school||loading||saving} onClick={()=>{setSuccess("");setRevision(v=>v+1);}}><RefreshCw size={16}/> Actualizar</button>
  </div>
  {loading&&<p role="status" className="text-sm text-muted-foreground">A consultar…</p>}
  {error&&<p role="alert" className="text-sm text-destructive">{error}</p>}
  {mutationError&&<p role="alert" className="text-sm text-destructive">{mutationError}</p>}
  {success&&<p role="status" className="text-sm text-foreground">{success}</p>}
  {report&&report.escola_id===school&&<div className="space-y-3">
   <p className="text-sm font-semibold">Ano activo: {report.ano_letivo}/{report.ano_letivo+1}</p>
   <div className="divide-y divide-border">
    {[["Turmas sem ligação ao ano",report.missing_turmas],["Matrículas sem ligação ao ano",report.missing_matriculas],["Propinas sem matrícula válida",report.financial_orphans],["Propinas fora do período activo",report.financial_outside_period],["Fechos com falha (7 dias)",report.closure_failures_7d],["Documentos com falha (7 dias)",report.document_failures_7d]].map(([label,n])=><div key={label} className="flex items-center justify-between gap-3 py-2 text-sm"><span>{label}</span><strong className="tabular-nums">{n}</strong></div>)}
   </div>
   <p className="text-sm text-muted-foreground">Elegíveis: {report.eligible_turmas} turmas e {report.eligible_matriculas} matrículas. Os restantes casos exigem investigação.</p>
   <button type="button" className={btn} disabled={saving||eligible<1||eligible>100} onClick={()=>{setReason("");setConfirm(true);}}><Wrench size={16}/> Rever reparação</button>
   {eligible>100&&<p className="text-sm text-muted-foreground">Mais de 100 registos: requer intervenção controlada.</p>}
   <p className="text-xs text-muted-foreground">Diagnóstico financeiro apenas de leitura. Não elimina nem altera propinas, notas ou documentos.</p>
  </div>}
  <ModalShell open={confirm} title="Confirmar reparação técnica" description={selected?.nome} onClose={()=>{if(!saving)setConfirm(false);}} mobileFullscreen>
   <div className="space-y-3">
    <p className="text-sm">Associar {report?.eligible_turmas??0} turmas e {report?.eligible_matriculas??0} matrículas ao ano activo identificado. A operação será registada.</p>
    <label className="block text-sm">Justificação<textarea value={reason} maxLength={500} disabled={saving} onChange={e=>setReason(e.target.value)} className="mt-1 w-full rounded-xl border border-border bg-card p-3 text-sm" rows={3}/></label>
    <div className="flex flex-wrap justify-end gap-2"><button type="button" className={btn} disabled={saving} onClick={()=>setConfirm(false)}>Cancelar</button><button type="button" className="rounded-xl bg-klasse-gold px-4 py-2 text-sm font-semibold text-klasse-gold-900 disabled:opacity-50" disabled={saving||reason.trim().length<10||eligible<1||eligible>100} onClick={()=>void apply()}>{saving?"A reparar…":"Confirmar reparação"}</button></div>
   </div>
  </ModalShell>
 </section>;
}
