"use client";
import { useEffect,useRef,useState } from "react";
import { Button } from "@/components/ui/Button";
import { useWorkspaceGuard } from "@/components/super-admin/workspace-navigation";

type Event={key:string;category:string;label:string;implemented:boolean;default_enabled:boolean;override:boolean|null;enabled:boolean};
type Policy={school_id:string|null;modem_bound:boolean;daily_limit:number|null;events:Event[]};
type Change={action:"event";event:string;expected:{enabled:boolean|null};value:{enabled:boolean|null}}|{action:"limit";expected:{limit:number|null};value:{limit:number|null}};
const endpoint="/api/super-admin/klasse-connect/policy";
const selectStyle="min-h-10 rounded-xl border border-input bg-background px-3 text-sm focus:outline-none focus:ring-4 focus:ring-klasse-gold/20";

export function ConnectAutomationPolicy({school}:{school:string}){
 const [policy,setPolicy]=useState<Policy|null>(null),[error,setError]=useState(""),[notice,setNotice]=useState("");
 const [loading,setLoading]=useState(false),[busy,setBusy]=useState(false),[revision,setRevision]=useState(0);
 const [limit,setLimit]=useState("");
 const [readFailed,setReadFailed]=useState(false);
 const currentLimit=useRef("");
 const limitValue=(value:number|null)=>value===null?"":String(value);
 const locked=useRef(false);
 useEffect(()=>{
  const controller=new AbortController();setLoading(true);setReadFailed(false);setError("");
  void(async()=>{try{
   const r=await fetch(endpoint+(school?"?"+new URLSearchParams({school}):""),{cache:"no-store",signal:controller.signal});const j=await r.json();
   if(!r.ok||!j.ok||j.data?.school_id!==(school||null))throw new Error(j.error||"Política indisponível.");
   if(!controller.signal.aborted){const previous=currentLimit.current;const confirmed=limitValue(j.data.daily_limit);currentLimit.current=confirmed;setPolicy(j.data);setLimit(draft=>draft===previous?confirmed:draft);}
  }catch(e){if(!controller.signal.aborted){setReadFailed(true);setError(e instanceof Error?e.message:"Política indisponível.");}}
  finally{if(!controller.signal.aborted)setLoading(false);}})();
  return()=>controller.abort();
 },[school,revision]);
 useWorkspaceGuard("sms-automation",busy,!!policy&&limit!==(policy.daily_limit===null?"":String(policy.daily_limit)));
 async function save(change:Change){
  if(locked.current||loading||readFailed||!policy||policy.school_id!==(school||null))return;
  locked.current=true;setBusy(true);setError("");setNotice("");
  try{
   const r=await fetch(endpoint,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({school:school||null,...change})});const j=await r.json();
   if(r.status===409&&j.code==="POLICY_CONFLICT"){setNotice("Política actualizada por outro administrador.");setLoading(true);setRevision(v=>v+1);return;}
   if(!r.ok||!j.ok||j.data?.school_id!==(school||null))throw new Error(j.error||"Não foi possível guardar.");
   const previous=currentLimit.current;const confirmed=limitValue(j.data.daily_limit);currentLimit.current=confirmed;setPolicy(j.data);setLimit(draft=>change.action==="limit"||draft===previous?confirmed:draft);setNotice("Política guardada.");
  }catch(e){setError(e instanceof Error?e.message:"Não foi possível guardar.");}
  finally{locked.current=false;setBusy(false);}
 }
 const categories=Array.from(new Set(policy?.events.map(e=>e.category)??[]));
 return <section className="space-y-4 rounded-xl border border-border bg-card p-4">
  <h2 className="text-base font-semibold text-foreground">{school?"SMS · Automações da escola":"SMS · Automações padrão"}</h2>
   <div className="space-y-4 text-sm">
    {loading&&<p role="status" className="text-muted-foreground">{policy?"A actualizar…":"A carregar…"}</p>}
    {error&&<p role="alert" className="text-destructive">{error} {readFailed&&!loading&&<button type="button" className="underline" onClick={()=>setRevision(v=>v+1)}>Tentar novamente</button>}</p>}
    {notice&&<p role="status" className="text-muted-foreground">{notice}</p>}
    {policy&&policy.school_id===(school||null)&&<>
     {categories.map(category=><section key={category} className="space-y-2">
      <h3 className="font-medium capitalize">{category==="academico"?"Académico":category}</h3>
      <div className="divide-y divide-border rounded-xl border border-border px-3">
       {policy.events.filter(e=>e.category===category).map(e=><label key={e.key} className="flex flex-wrap items-center justify-between gap-2 py-3">
        <span>{e.label}{!e.implemented&&<span className="block text-xs text-muted-foreground">Indisponível</span>}</span>
        {school?<select aria-label={e.label} className={selectStyle} disabled={busy||loading||readFailed||!e.implemented} value={e.override===null?"inherit":e.override?"on":"off"} onChange={v=>void save({action:"event",event:e.key,expected:{enabled:e.override},value:{enabled:v.target.value==="inherit"?null:v.target.value==="on"}})}>
         <option value="inherit">Padrão ({e.default_enabled?"activo":"inactivo"})</option><option value="on">Activo</option><option value="off">Inactivo</option>
        </select>:<input type="checkbox" className="size-5 accent-klasse-green" checked={e.default_enabled} disabled={busy||loading||readFailed||!e.implemented} onChange={v=>void save({action:"event",event:e.key,expected:{enabled:e.default_enabled},value:{enabled:v.target.checked}})}/>}
       </label>)}
      </div>
     </section>)}
     {school&&policy.modem_bound&&<form className="flex flex-wrap items-end gap-2" onSubmit={e=>{e.preventDefault();const n=limit.trim()===""?null:Number(limit);if(n!==null&&(!Number.isInteger(n)||n<1||n>2147483647))return;void save({action:"limit",expected:{limit:policy.daily_limit},value:{limit:n}});}}>
      <label className="flex-1 min-w-0 space-y-1"><span>Limite diário opcional</span><input className={selectStyle+" w-full"} type="number" min={1} max={2147483647} step={1} value={limit} placeholder="Sem limite" disabled={busy||loading||readFailed} onChange={e=>setLimit(e.target.value)}/></label>
      <Button type="submit" disabled={busy||loading||readFailed||limit===(policy.daily_limit===null?"":String(policy.daily_limit))}>Guardar limite</Button>
     </form>}
    </>}
   </div>
 </section>;
}
