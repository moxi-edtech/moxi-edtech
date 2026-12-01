"use client";

import { useEffect, useRef, useState } from "react";
import { Check, Settings } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { ModalShell } from "@/components/ui/ModalShell";

type Flags={test:boolean;manual:boolean;finance:boolean;automation:boolean};
type School={id:string;nome:string|null};
type Provision={school_id:string;modem_bound:boolean;flags:Flags};
const fields:[keyof Flags,string][]=[["test","SMS de teste"],["manual","Envio manual"],["finance","Cobranças"],["automation","Automações"]];
const allFlags={test:true,manual:true,finance:true,automation:true};
const endpoint="/api/super-admin/klasse-connect/provisioning";

export function ConnectProvisioning() {
  const [open,setOpen]=useState(false),[schools,setSchools]=useState<School[]>([]),[school,setSchool]=useState("");
  const [current,setCurrent]=useState<Provision|null>(null),[draft,setDraft]=useState<Flags|null>(null);
  const [error,setError]=useState(""),[notice,setNotice]=useState(""),[listing,setListing]=useState(false);
  const [loading,setLoading]=useState(false),[saving,setSaving]=useState(false),[revision,setRevision]=useState(0);
  const saveLock=useRef(false);
  useEffect(()=>{
    if(!open)return;
    const controller=new AbortController();
    setListing(true);setError("");
    void (async()=>{try {
      const res=await fetch("/api/super-admin/escolas/list",{cache:"no-store",signal:controller.signal});
      const json=await res.json();
      if(!res.ok||!json.ok||!Array.isArray(json.items))throw new Error("Não foi possível carregar as escolas.");
      if(!controller.signal.aborted)setSchools(json.items);
    } catch(e) {if(!controller.signal.aborted)setError(e instanceof Error?e.message:"Escolas indisponíveis.");}
    finally {if(!controller.signal.aborted)setListing(false);}})();
    return ()=>controller.abort();
  },[open]);
  useEffect(()=>{
    if(!open||!school)return;
    const controller=new AbortController();
    setCurrent(null);setDraft(null);setLoading(true);setError("");
    void (async()=>{try{
      const res=await fetch(endpoint+"?"+new URLSearchParams({school}),{cache:"no-store",signal:controller.signal});
      const json=await res.json();
      if(!res.ok||!json.ok||json.data?.school_id!==school)throw new Error(json.error||"Configuração indisponível.");
      if(!controller.signal.aborted){setCurrent(json.data);setDraft(json.data.flags);}
    }catch(e){if(!controller.signal.aborted)setError(e instanceof Error?e.message:"Configuração indisponível.");}
    finally{if(!controller.signal.aborted)setLoading(false);}})();
    return ()=>controller.abort();
  },[open,school,revision]);

  const changed=!!current&&!!draft&&fields.some(([key])=>draft[key]!==current.flags[key]);
  function close(){
    if(saveLock.current)return;
    setOpen(false);setSchool("");setSchools([]);setCurrent(null);setDraft(null);setNotice("");setError("");setLoading(false);
  }
  async function save(){
    if(saveLock.current||!changed||!current||!draft||current.school_id!==school)return;
    saveLock.current=true;setSaving(true);setError("");setNotice("");
    try {
      const res=await fetch(endpoint,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({school,expected:current.flags,flags:draft})});
      const json=await res.json();
      if(res.status===409&&json.code==="PROVISIONING_CONFLICT"){setNotice("A configuração mudou. Reveja as opções actualizadas.");setRevision(v=>v+1);return;}
      if(!res.ok||!json.ok||json.data?.school_id!==school)throw new Error(json.error||"Não foi possível guardar.");
      setCurrent(json.data);setDraft(json.data.flags);setNotice("Configuração guardada.");
    }catch(e){setError(e instanceof Error?e.message:"Não foi possível guardar.");}
    finally{saveLock.current=false;setSaving(false);}
  }
  return <div className="mt-4">
    <Button className="bg-klasse-gold text-white hover:bg-klasse-gold/90" onClick={()=>setOpen(true)}><Settings className="size-4"/> Activação por escola</Button>
    <ModalShell open={open} title="Activação do KLASSE Connect" onClose={close} footer={
      <div className="flex justify-end"><Button className="bg-klasse-gold text-white hover:bg-klasse-gold/90" disabled={!changed||loading} loading={saving} onClick={()=>void save()}><Check className="size-4"/> Guardar</Button></div>
    }>
      <div className="space-y-4 text-sm">
        <label className="block space-y-1">
          <span className="font-medium">Escola</span>
          <select value={school} disabled={listing||saving} onChange={e=>{setSchool(e.target.value);setCurrent(null);setDraft(null);setNotice("");setError("");}} className="w-full min-h-11 rounded-xl border border-input bg-background px-3 focus:outline-none focus:ring-4 focus:ring-klasse-gold/20">
            <option value="">{listing?"A carregar escolas…":"Seleccionar escola"}</option>
            {schools.map(s=><option key={s.id} value={s.id}>{s.nome||s.id}</option>)}
          </select>
        </label>
        {loading&&<p role="status" className="text-muted-foreground">A carregar configuração…</p>}
        {error&&<p role="alert" className="text-destructive">{error}</p>}
        {notice&&<p role="status" className="text-muted-foreground">{notice}</p>}
        {current&&draft&&current.school_id===school&&<>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-muted-foreground">{current.modem_bound?"Modem associado":"A aguardar associação do modem"}</span>
            <Button variant="secondary" disabled={saving} onClick={()=>setDraft({...allFlags})}>Activar todos</Button>
          </div>
          <div className="divide-y divide-border rounded-xl border border-border px-3">
            {fields.map(([key,label])=><label key={key} className="flex min-h-12 items-center justify-between gap-3 py-2">
              <span>{label}</span><input type="checkbox" checked={draft[key]} disabled={saving} onChange={e=>setDraft(v=>v?{...v,[key]:e.target.checked}:v)} className="size-5 accent-klasse-green"/>
            </label>)}
          </div>
        </>}
      </div>
    </ModalShell>
  </div>;
}
