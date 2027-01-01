"use client";

import { useEffect, useRef, useState } from "react";
import { Check } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { useWorkspaceGuard } from "@/components/super-admin/workspace-navigation";

type Flags={test:boolean;manual:boolean;finance:boolean;automation:boolean};
type Provision={school_id:string;modem_bound:boolean;flags:Flags};
const fields:[keyof Flags,string][]=[["test","SMS de teste"],["manual","Envio manual"],["finance","Cobranças"],["automation","Automações"]];
const allFlags={test:true,manual:true,finance:true,automation:true};
const endpoint="/api/super-admin/klasse-connect/provisioning";

export function ConnectProvisioning({school}:{school:string}) {
  const [current,setCurrent]=useState<Provision|null>(null),[draft,setDraft]=useState<Flags|null>(null);
  const [error,setError]=useState(""),[notice,setNotice]=useState("");
  const [loading,setLoading]=useState(false),[saving,setSaving]=useState(false),[revision,setRevision]=useState(0);
  const [readFailed,setReadFailed]=useState(false);
  const saveLock=useRef(false);
  useEffect(()=>{
    if(!school)return;
    const controller=new AbortController();
    setLoading(true);setError("");setReadFailed(false);
    void (async()=>{try{
      const res=await fetch(endpoint+"?"+new URLSearchParams({school}),{cache:"no-store",signal:controller.signal});
      const json=await res.json();
      if(!res.ok||!json.ok||json.data?.school_id!==school)throw new Error(json.error||"Configuração indisponível.");
      if(!controller.signal.aborted){setCurrent(json.data);setDraft(json.data.flags);}
    }catch(e){if(!controller.signal.aborted){setReadFailed(true);setError(e instanceof Error?e.message:"Configuração indisponível.");}}
    finally{if(!controller.signal.aborted)setLoading(false);}})();
    return ()=>controller.abort();
  },[school,revision]);

  const changed=!!current&&!!draft&&fields.some(([key])=>draft[key]!==current.flags[key]);
  useWorkspaceGuard("sms-provision", saving, changed);
  async function save(){
    if(saveLock.current||loading||readFailed||!changed||!current||!draft||current.school_id!==school)return;
    saveLock.current=true;setSaving(true);setError("");setNotice("");
    try {
      const res=await fetch(endpoint,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({school,expected:current.flags,flags:draft})});
      const json=await res.json();
      if(res.status===409&&json.code==="PROVISIONING_CONFLICT"){setNotice("A configuração mudou. Reveja as opções actualizadas.");setLoading(true);setRevision(v=>v+1);return;}
      if(!res.ok||!json.ok||json.data?.school_id!==school)throw new Error(json.error||"Não foi possível guardar.");
      setCurrent(json.data);setDraft(json.data.flags);setNotice("Configuração guardada.");
    }catch(e){setError(e instanceof Error?e.message:"Não foi possível guardar.");}
    finally{saveLock.current=false;setSaving(false);}
  }
  return <section className="space-y-4 rounded-xl border border-border bg-card p-4">
    <h2 className="text-base font-semibold text-foreground">SMS · Activação</h2>
      <div className="space-y-4 text-sm">
        {loading&&<p role="status" className="text-muted-foreground">{current?"A actualizar configuração…":"A carregar configuração…"}</p>}
        {error&&<p role="alert" className="text-destructive">{error} {readFailed&&!loading&&<button type="button" className="underline" onClick={()=>setRevision(v=>v+1)}>Tentar novamente</button>}</p>}
        {notice&&<p role="status" className="text-muted-foreground">{notice}</p>}
        {current&&draft&&current.school_id===school&&<>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-muted-foreground">{current.modem_bound?"Modem associado":"A aguardar associação do modem"}</span>
            <Button variant="secondary" disabled={saving||loading||readFailed} onClick={()=>setDraft({...allFlags})}>Activar todos</Button>
          </div>
          <div className="divide-y divide-border rounded-xl border border-border px-3">
            {fields.map(([key,label])=><label key={key} className="flex min-h-12 items-center justify-between gap-3 py-2">
              <span>{label}</span><input type="checkbox" checked={draft[key]} disabled={saving||loading||readFailed} onChange={e=>setDraft(v=>v?{...v,[key]:e.target.checked}:v)} className="size-5 accent-klasse-green"/>
            </label>)}
          </div>
        </>}
      </div>
      <Button disabled={!changed||loading||readFailed} loading={saving} onClick={()=>void save()}><Check className="size-4"/> Guardar activação</Button>
  </section>;
}
