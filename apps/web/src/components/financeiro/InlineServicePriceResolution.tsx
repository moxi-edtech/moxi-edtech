"use client";
import { useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import { Check } from "lucide-react";
import { parseServicePrice } from "@/lib/financeiro/service-price";
import { readActiveServicePrice, saveServicePrice } from "@/lib/financeiro/service-price-client";
import { getSetupStateAuthEpoch, subscribeSetupStateAuthEpoch } from "@/lib/setupStateClient";
import { AssistImpactPreview } from "@/components/assist/AssistExperience";
import { assistErrorMessage, assistMoneyLabel } from "@/lib/assist-experience";

export function InlineServicePriceResolution(props:{school:string;yearId:string;expected:number|null;onSaved:()=>void;onDirtyChange?:(dirty:boolean)=>void}) {
  const epoch=useSyncExternalStore(subscribeSetupStateAuthEpoch,getSetupStateAuthEpoch,()=>0);
  return <PriceForm key={JSON.stringify([props.school,props.yearId,props.expected,epoch])} {...props}/>;
}
function PriceForm({school,yearId,expected,onSaved,onDirtyChange}:{school:string;yearId:string;expected:number|null;onSaved:()=>void;onDirtyChange?:(dirty:boolean)=>void}) {
  const [raw,setRaw]=useState("");
  const [busy,setBusy]=useState(false);
  const [saved,setSaved]=useState(false);
  const [error,setError]=useState("");
  const inputId=useId();
  const saving=useRef(false);
  const live=useRef(true);
  useEffect(()=>{live.current=true;return()=>{live.current=false;};},[]);
  const matchesYear=()=>{const selected=new URLSearchParams(window.location.search).get("ano_letivo_id");return !selected||selected.toLowerCase()===yearId.toLowerCase();};
  const amount=parseServicePrice(raw);
  const valid=amount!==null&&amount>0;
  async function save() {
    if(saving.current||saved||amount===null||amount<=0)return;
    if(!matchesYear()){setError("O ano lectivo mudou entretanto. Verifique o ano seleccionado e tente novamente.");return;}
    saving.current=true;setBusy(true);setError("");
    const epoch=getSetupStateAuthEpoch();
    try{
      const item=await readActiveServicePrice(school,"SERV_REMATRICULA",expected);
      if(!live.current||epoch!==getSetupStateAuthEpoch())return;
      if(!matchesYear())throw new Error("O ano lectivo mudou entretanto. Verifique o ano seleccionado e tente novamente.");
      await saveServicePrice(school,item,amount);
      if(epoch!==getSetupStateAuthEpoch())return;
      setSaved(true);onDirtyChange?.(false);onSaved();
    }catch(e){if(live.current&&epoch===getSetupStateAuthEpoch())setError(assistErrorMessage(e,"Não foi possível guardar. Verifique o valor e tente novamente."));}
    finally{saving.current=false;if(live.current&&epoch===getSetupStateAuthEpoch())setBusy(false);}
  }
  const hintId=inputId+"-hint";
  const invalidId=inputId+"-invalid";
  const errorId=inputId+"-error";
  return <form className="mt-3 max-w-xl space-y-2" onSubmit={e=>{e.preventDefault();void save();}}>
    <label className="block text-xs font-medium text-foreground" htmlFor={inputId}>Taxa geral de rematrícula</label>
    <div className="flex flex-wrap items-center gap-2">
      <div className="flex min-w-0 flex-1 items-center gap-2 rounded-xl border border-border bg-background px-3 focus-within:border-klasse-gold focus-within:ring-4 focus-within:ring-klasse-gold/20">
        <input id={inputId} aria-describedby={error?errorId:raw.trim()&&!valid?`${hintId} ${invalidId}`:hintId} aria-invalid={raw.trim()&&!valid?true:undefined} className="min-h-11 min-w-0 w-full bg-transparent py-2.5 text-sm text-foreground outline-none" inputMode="decimal" placeholder="Insira o valor…" value={raw} disabled={busy||saved} onChange={e=>{setRaw(e.target.value);setError("");onDirtyChange?.(e.target.value.trim().length>0);}}/>
        <span className="shrink-0 text-xs text-muted-foreground">Kz</span>
      </div>
      {raw.trim()&&!saved&&<button type="submit" disabled={!valid||busy} className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-klasse-gold px-4 py-2.5 text-sm font-semibold text-klasse-gold-900 transition hover:brightness-95 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-klasse-gold/30 disabled:opacity-50 motion-reduce:transition-none"><Check size={16} aria-hidden="true"/>{busy?"A guardar…":"Guardar"}</button>}
    </div>
    <p id={hintId} className="text-xs text-muted-foreground">
      {expected===null||expected===0
        ? "Ainda não há um valor geral definido. Este valor passa a ser utilizado nas classes sem taxa própria."
        : `Valor actual: ${assistMoneyLabel(expected)}. É utilizado nas classes sem taxa própria.`}
    </p>
    {valid&&amount!==null&&!saved&&<AssistImpactPreview impact={{scope:"Taxa geral de rematrícula",changes:[{label:"Valor",before:assistMoneyLabel(expected),after:assistMoneyLabel(amount)}],note:"Aplica-se às classes sem taxa própria de rematrícula."}}/>}
    {raw.trim()&&!valid&&<p id={invalidId} className="text-xs text-muted-foreground">Introduza um valor positivo com até duas casas decimais.</p>}
    {error&&<p id={errorId} role="alert" aria-live="assertive" className="text-xs text-red-600 dark:text-red-400">{error}</p>}
    {saved&&<p role="status" aria-live="polite" className="flex items-center gap-1.5 text-xs text-muted-foreground"><Check size={14} aria-hidden="true"/>A verificar…</p>}
  </form>;
}
