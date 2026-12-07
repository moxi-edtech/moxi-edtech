"use client";

import { useRef, useState } from "react";
import { ModalShell } from "@/components/ui/ModalShell";
import { Check, Eye } from "lucide-react";

type Preview={token:string;matched:number;protected:number;old_price:number;new_price:number;delta:number;generation_enrollments?:number;generation_protected?:number};
const field="w-full rounded-xl border border-border bg-background px-3 py-2 text-sm focus:ring-4 focus:ring-klasse-gold/20";
const primary="inline-flex items-center gap-2 rounded-xl bg-amber px-4 py-2 text-sm font-semibold text-amber-900 disabled:opacity-50";
const money=(n:number)=>new Intl.NumberFormat("pt-AO",{maximumFractionDigits:2}).format(n)+" Kz";
export default function ReaplicarPrecoModal({escolaId,sessionId,tabelaId,classe,valorActual,onClose,onSuccess}:{escolaId:string;sessionId:string;tabelaId:string;classe:string;valorActual:number;onClose:()=>void;onSuccess:(updated:number,protectedCount:number,generated:number,generationProtected:number)=>void}){
  const [value,setValue]=useState(String(valorActual));
  const [scope,setScope]=useState<"future"|"all">("future");
  const [reason,setReason]=useState("");
  const [startMonth,setStartMonth]=useState("");
  const [preview,setPreview]=useState<Preview|null>(null);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const lock=useRef(false);
  const amount=Number(value.replace(",","."));
  const valid=/^\d+(?:[.,]\d{1,2})?$/.test(value.trim())&&Number.isFinite(amount)&&amount>0&&amount<=99999999999.99;
  async function run(dry:boolean){
    if(lock.current||!valid||(!dry&&(!preview||(scope==="all"&&reason.trim().length<10))))return;
    lock.current=true;setBusy(true);setError("");
    try{
      const res=await fetch("/api/financeiro/tabelas-mensalidade/apply",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({escolaId,sessionId,tabelaId,valor:amount,scope,dry_run:dry,...(startMonth?{inicio_financeiro:startMonth+"-01"}:{}),...(!dry?{token:preview?.token,motivo:reason.trim()}: {})})});
      const data=await res.json().catch(()=>null);
      if(!res.ok||!data?.ok)throw new Error(data?.error||"Operação não confirmada.");
      if(dry){if(!data.token)throw new Error("Pré-visualização incompleta.");setPreview(data);}
      else onSuccess(Number(data.updated),Number(data.protected),Number(data.generated??0),Number(data.generation_protected??0));
    }catch(e){setPreview(null);setError(e instanceof Error?e.message:"Não foi possível concluir.");}
    finally{lock.current=false;setBusy(false);}
  }
  return <ModalShell open title="Configurar e actualizar propinas" description={classe} onClose={()=>{if(!busy)onClose();}} mobileFullscreen footer={<div className="flex flex-wrap justify-end gap-2"><button type="button" disabled={busy} className="rounded-xl border border-border px-4 py-2 text-sm" onClick={onClose}>Cancelar</button>{preview?<button type="button" disabled={busy||!valid||(scope==="all"&&reason.trim().length<10)} className={primary} onClick={()=>void run(false)}><Check size={16}/> Confirmar alteração</button>:<button type="button" disabled={busy||!valid} className={primary} onClick={()=>void run(true)}><Eye size={16}/> Pré-visualizar</button>}</div>}>
    <div className="space-y-4 text-sm">
      <p>Preço actual: <strong>{money(valorActual)}</strong></p>
      <label className="block space-y-1 font-medium">Novo valor mensal (Kz)<input className={field} inputMode="decimal" value={value} disabled={busy} onChange={e=>{setValue(e.target.value);setPreview(null);}}/></label>
      <fieldset className="space-y-2"><legend className="mb-2 font-medium">Que competências pretende incluir?</legend><label className="flex items-center gap-2"><input type="radio" checked={scope==="future"} disabled={busy} onChange={()=>{setScope("future");setPreview(null);}}/> Mês actual e meses futuros</label><label className="flex items-center gap-2"><input type="radio" checked={scope==="all"} disabled={busy} onChange={()=>{setScope("all");setPreview(null);}}/> Incluir competências anteriores elegíveis</label></fieldset>
      <label className="block space-y-1 font-medium">Início da cobrança para matrículas ainda por configurar<input type="month" className={field} value={startMonth} disabled={busy} onChange={e=>{setStartMonth(e.target.value);setPreview(null);}}/><span className="block text-xs font-normal text-muted-foreground">Se não seleccionar o mês, estas matrículas continuam sem cobrança.</span></label>
      {scope==="all"&&<label className="block space-y-1 font-medium">Motivo da alteração<textarea className={field} maxLength={300} value={reason} disabled={busy} onChange={e=>setReason(e.target.value)}/></label>}
      <p className="text-muted-foreground">Pagamentos, bolsas, descontos, documentos fiscais e cobranças em processamento não são alterados. O início de cobrança de cada matrícula é respeitado. Matrículas sem propinas podem receber os títulos em falta.</p>
      {preview&&<div role="status" className="space-y-2 rounded-xl border border-border bg-muted p-4"><p className="font-semibold">Impacto previsto</p><p>{preview.matched} propinas elegíveis</p><p>{preview.protected} propinas abertas protegidas</p><p>{preview.generation_enrollments??0} matrícula(s) sem propinas elegíveis para geração</p>{(preview.generation_protected??0)>0&&<p>{preview.generation_protected} matrícula(s) a rever</p>}<p>Variação dos títulos existentes: {money(preview.delta)}</p><p>Preço da classe: {money(preview.old_price)} → {money(preview.new_price)}</p></div>}
      {error&&<p role="alert" className="text-red-600">{error}</p>}
      {busy&&<p role="status">A processar…</p>}
    </div>
  </ModalShell>;
}
