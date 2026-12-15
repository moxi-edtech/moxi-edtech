"use client";
import { useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import { Check } from "lucide-react";
import { parseServicePrice } from "@/lib/financeiro/service-price";
import { readActiveServicePrice, saveServicePrice } from "@/lib/financeiro/service-price-client";
import { getSetupStateAuthEpoch, subscribeSetupStateAuthEpoch } from "@/lib/setupStateClient";

export function InlineServicePriceResolution(props:{school:string;yearId:string;expected:number|null;onSaved:()=>void}) {
  const epoch=useSyncExternalStore(subscribeSetupStateAuthEpoch,getSetupStateAuthEpoch,()=>0);
  return <PriceForm key={JSON.stringify([props.school,props.yearId,props.expected,epoch])} {...props}/>;
}
function PriceForm({school,yearId,expected,onSaved}:{school:string;yearId:string;expected:number|null;onSaved:()=>void}) {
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
    if(!matchesYear()){setError("O ano lectivo mudou. Actualize o Radar.");return;}
    saving.current=true;setBusy(true);setError("");
    const epoch=getSetupStateAuthEpoch();
    try{
      const item=await readActiveServicePrice(school,"SERV_REMATRICULA",expected);
      if(!live.current||epoch!==getSetupStateAuthEpoch())return;
      if(!matchesYear())throw new Error("O ano lectivo mudou. Actualize o Radar.");
      await saveServicePrice(school,item,amount);
      if(epoch!==getSetupStateAuthEpoch())return;
      setSaved(true);onSaved();
    }catch(e){if(live.current&&epoch===getSetupStateAuthEpoch())setError(e instanceof Error?e.message:"Não foi possível guardar.");}
    finally{saving.current=false;if(live.current&&epoch===getSetupStateAuthEpoch())setBusy(false);}
  }
  return <form className="mt-3 max-w-xl space-y-2" onSubmit={e=>{e.preventDefault();void save();}}>
    <label className="block text-xs font-medium text-foreground" htmlFor={inputId}>Insira o valor global da rematrícula</label>
    <div className="flex flex-wrap items-center gap-2">
      <div className="flex min-w-0 flex-1 items-center gap-2 rounded-xl border border-border bg-background px-3 focus-within:border-klasse-gold focus-within:ring-4 focus-within:ring-klasse-gold/20">
        <input id={inputId} className="min-w-0 w-full bg-transparent py-2.5 text-sm text-foreground outline-none" inputMode="decimal" placeholder="Insira o valor…" value={raw} disabled={busy||saved} onChange={e=>{setRaw(e.target.value);setError("");}}/>
        <span className="shrink-0 text-xs text-muted-foreground">Kz</span>
      </div>
      {raw.trim()&&!saved&&<button type="submit" disabled={!valid||busy} className="inline-flex items-center gap-2 rounded-xl bg-klasse-gold px-4 py-2.5 text-sm font-semibold text-klasse-gold-900 disabled:opacity-50"><Check size={16}/>{busy?"A guardar…":"Guardar"}</button>}
    </div>
    <p className="text-xs text-muted-foreground">Aplica-se ao catálogo da escola, quando não existe taxa própria. Não altera propinas nem cria cobranças.</p>
    {raw.trim()&&!valid&&<p className="text-xs text-muted-foreground">Introduza um valor positivo com até duas casas decimais.</p>}
    {error&&<p role="alert" className="text-xs text-foreground">{error}</p>}
    {saved&&<p role="status" className="text-xs text-muted-foreground">Valor guardado. A actualizar o estado…</p>}
  </form>;
}
