"use client";
import { useState } from "react";
import { Check, ClipboardCheck } from "lucide-react";
import type { IntakeMapping } from "@/lib/crm/student-intake";
type Operation="matricula"|"bolsa"|"preparar";
type Batch={total:number;processed:number;changed:number;preserved:number;remaining:number;issues:number;rows:{line:number;error:string}[]};
export function StudentIntakeBatch({uploadId,operation,sheet,header,mapping}:{uploadId:string;operation:Operation;sheet:number;header:number;mapping:IntakeMapping}){
 const [start,setStart]=useState(""),[reason,setReason]=useState(""),[result,setResult]=useState<Batch|null>(null),[busy,setBusy]=useState(false),[confirmed,setConfirmed]=useState(false),[error,setError]=useState(""),[confirmUnlisted,setConfirmUnlisted]=useState(false);
 const scholarship=operation==="bolsa";const preparing=operation==="preparar";const title=preparing?"Preparar lista de bolseiros":scholarship?"Aplicar bolsas":"Confirmar matrículas e bolsas";
 async function run(apply:boolean){
  setBusy(true);setError("");setConfirmed(false);
  try{
   // User confirms the whole reviewed list; sequential bounded transactions keep progress resumable.
   for(let i=0;i<(apply?10:1);i++){
    const res=await fetch(`/api/super-admin/onboarding/uploads/${uploadId}/student-preview`,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({operation,apply,sheet,header,mapping,confirmUnlisted,defaultStart:start||undefined,justification:reason||undefined})});
    const data=await res.json();if(!res.ok)throw new Error(data.error);setResult(data);
    if(!apply||data.issues||!data.remaining)break;
   }
  }catch(e){setError(e instanceof Error?e.message:"Não foi possível concluir.");}finally{setBusy(false);}
 }
 return <section className="space-y-3 rounded-xl border border-border p-4 text-sm"><h4 className="font-semibold text-klasse-green flex items-center gap-2"><ClipboardCheck size={18}/>{title}</h4><p className="text-muted-foreground">{preparing?"Associe os bolseiros aos alunos já cadastrados. Esta etapa prepara as bolsas sem criar matrículas nem cobranças.":scholarship?"Apenas bolsas com percentagem confirmada. Benefícios divergentes e propinas com pagamentos ou documentos exigem revisão individual.":"As listas de bolseiros devem estar preparadas. A matrícula e o benefício são aplicados juntos, antes de gerar propinas. Matrículas existentes não são transferidas."}</p>{<div className="space-y-2"><label className="block">Início da bolsa, se não estiver indicado no ficheiro<input type="month" value={start} disabled={busy||!!result?.processed} onChange={e=>{setStart(e.target.value);setResult(null);setConfirmed(false);}} className="block w-full rounded-xl border border-border bg-background p-2"/></label><label className="block">Justificação, se a bolsa começar num mês anterior<textarea value={reason} disabled={busy||!!result?.processed} onChange={e=>{setReason(e.target.value);setResult(null);setConfirmed(false);}} maxLength={500} className="block w-full rounded-xl border border-border bg-background p-2"/></label></div>}
 {operation==="matricula"&&<label className="flex items-start gap-2"><input type="checkbox" checked={confirmUnlisted} disabled={busy||!!result?.processed} onChange={e=>{setConfirmUnlisted(e.target.checked);setResult(null);setConfirmed(false);}}/> Confirmo que todas as listas de bolseiros foram recebidas e que os alunos sem indicação de bolsa e ausentes dessas listas não são bolseiros.</label>}
 <button type="button" disabled={busy} onClick={()=>void run(false)} className="rounded-xl border border-border px-3 py-2 font-medium">{busy?"A processar…":"Conferir lote"}</button>
 {result&&<><div className="grid grid-cols-2 gap-2 sm:grid-cols-4">{[["Registos",result.total],["Concluídos",result.processed],["Já correctos",result.preserved],["A rever",result.issues]].map(([l,v])=><div key={l} className="rounded-xl bg-muted p-2"><p className="text-xs">{l}</p><strong>{v}</strong></div>)}</div>{result.issues>0&&<div className="max-h-56 overflow-auto space-y-1 text-red-600">{result.rows.map((r,i)=><p key={i}>Linha {r.line}: {r.error}</p>)}</div>}{!result.issues&&result.remaining>0&&<><label className="flex gap-2"><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/> Confirmo a aplicação dos {result.remaining} registos restantes.</label><button type="button" disabled={!confirmed||busy} onClick={()=>void run(true)} className="inline-flex items-center gap-2 rounded-xl bg-klasse-gold text-white px-3 py-2 font-semibold disabled:opacity-50"><Check size={16}/>{result.processed?"Continuar lote":title}</button></>}{result.remaining===0&&<p role="status" className="font-medium text-klasse-green">{preparing?"Lista preparada. Pode confirmar as matrículas dos alunos.":`Concluído: ${result.changed} aplicados e ${result.preserved} já correctos.`}</p>}</>}{error&&<p role="alert" className="text-red-600">{error}</p>}</section>;
}
