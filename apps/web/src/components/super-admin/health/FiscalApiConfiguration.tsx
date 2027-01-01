"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/Button";
import { fieldControlClass, fieldFocusClass } from "@/components/ui/fieldStyles";
import { useWorkspaceGuard } from "@/components/super-admin/workspace-navigation";

type Configuration = {provider:string;baseUrl:string;companyReference:string;revision:number;updatedAt:string};
type Snapshot = {binding:boolean;shared:boolean;keyReady:boolean;providers:{code:string;name:string}[];configurations:Configuration[]};
const url="/api/super-admin/fiscal/configuracao";
const field=fieldControlClass+" "+fieldFocusClass;

export function FiscalApiConfiguration({school}:{school:string}) {
  const [snapshot,setSnapshot]=useState<Snapshot|null>(null);
  const [loading,setLoading]=useState(false);
  const [readError,setReadError]=useState("");
  const [refresh,setRefresh]=useState(0);
  const [editing,setEditing]=useState(false);
  const [provider,setProvider]=useState("");
  const [baseUrl,setBaseUrl]=useState("");
  const [companyReference,setCompanyReference]=useState("");
  const [secret,setSecret]=useState("");
  const [reason,setReason]=useState("");
  const [saving,setSaving]=useState(false);
  const [notice,setNotice]=useState("");
  const [error,setError]=useState("");
  const submitting=useRef(false);
  useEffect(()=>{
    if(!school) return;
    const ctrl=new AbortController();
    setLoading(true);setReadError("");
    void (async()=>{try{
      const res=await fetch(url+"?escolaId="+encodeURIComponent(school),{cache:"no-store",signal:ctrl.signal});
      const body=await res.json();
      if(!res.ok||!body.ok)throw new Error(body.error??"Configuração indisponível.");
      if(!ctrl.signal.aborted)setSnapshot(body.data);
    }catch(e){if(!ctrl.signal.aborted)setReadError(e instanceof Error?e.message:"Configuração indisponível.");}
    finally{if(!ctrl.signal.aborted)setLoading(false);}})();
    return()=>ctrl.abort();
  },[school,refresh]);
  const selected=snapshot?.configurations.find(c=>c.provider===provider);
  const ready=!!snapshot?.binding&&!snapshot.shared&&snapshot.keyReady&&!readError;
  function open(code:string){
    const current=snapshot?.configurations.find(c=>c.provider===code);
    setProvider(code);setBaseUrl(current?.baseUrl??"");setCompanyReference(current?.companyReference??"");
    setSecret("");setReason("");setError("");setNotice("");setEditing(true);
  }
  function close(){setEditing(false);setSecret("");setReason("");setError("");}
  useWorkspaceGuard("fiscal-api-configuration",saving,editing);
  const complete=provider&&baseUrl&&companyReference.trim()&&secret.trim()&&reason.trim().length>=10;
  async function save(){
    if(!ready||loading||!editing||!complete||submitting.current)return;
    submitting.current=true;setSaving(true);setError("");setNotice("");
    try{
      const res=await fetch(url,{method:"POST",headers:{"Content-Type":"application/json"},cache:"no-store",
        body:JSON.stringify({escolaId:school,provider,baseUrl,companyReference,apiKey:secret,reason,revision:selected?.revision??0})});
      const body=await res.json();
      if(!res.ok||!body.ok){
        setError(body.error??"Não foi possível guardar.");
        if(res.status===409) { setSecret(""); setEditing(false); setRefresh(v=>v+1); }
        return;
      }
      const saved=body.data as Configuration;
      setSnapshot(current=>current?{...current,configurations:[...current.configurations.filter(c=>c.provider!==saved.provider),saved]}:current);
      close();setNotice("Configuração guardada. O fiscal permanece desactivado.");
    }catch{
      // Never automatically replay a credential write; reread before allowing a new decision.
      setSecret("");setEditing(false);setRefresh(v=>v+1);setError("Sem confirmação. Consulte a configuração antes de voltar a guardar.");
    }finally{submitting.current=false;setSaving(false);}
  }
  if(!school)return null;
  return <section className="space-y-4 rounded-xl border border-border bg-card p-4">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div><h2 className="font-semibold text-foreground">API do fornecedor fiscal</h2><p className="text-sm text-muted-foreground">Configure a ligação desta escola sem activar a emissão.</p></div>
      <span className="rounded-full bg-muted px-3 py-1 text-xs">Por homologar</span>
    </div>
    {loading&&<p role="status" className="text-sm">A consultar…</p>}
    {readError&&<p role="alert" className="text-sm">{readError} <Button size="sm" variant="outline" disabled={loading||saving} onClick={()=>setRefresh(v=>v+1)}>Tentar novamente</Button></p>}
    {snapshot&&!snapshot.binding&&<p className="text-sm">Associe primeiro a entidade fiscal da escola.</p>}
    {snapshot?.shared&&<p className="text-sm">Esta entidade fiscal é partilhada por mais de uma escola. A configuração individual não está disponível.</p>}
    {snapshot&&!snapshot.keyReady&&<p className="text-sm">O armazenamento seguro das chaves ainda não está disponível. Não introduza credenciais.</p>}
    {snapshot?.providers.map(p=>{
      const saved=snapshot.configurations.find(c=>c.provider===p.code);
      return <div key={p.code} className="flex flex-wrap justify-between items-center gap-2 rounded-xl border border-border p-3">
        <div><p className="font-medium">{p.name}</p><p className="text-sm text-muted-foreground">{saved?"Credencial guardada · por testar":"Por configurar"}</p>
        {saved&&<p className="text-xs break-all">{saved.baseUrl} · {saved.companyReference}</p>}</div>
        <Button variant="outline" size="sm" disabled={!ready||loading||saving||editing} onClick={()=>open(p.code)}>{saved?"Alterar API":"Configurar API"}</Button>
      </div>;
    })}
    {editing&&<form className="space-y-3 rounded-xl border border-border p-3" onSubmit={e=>{e.preventDefault();void save();}}>
      <div className="grid gap-3 md:grid-cols-2">
        <label className="text-sm">Endereço da API<input className={field} type="url" value={baseUrl} maxLength={400} disabled={saving} onChange={e=>setBaseUrl(e.target.value)} required /></label>
        <label className="text-sm">Identificador de empresa<input className={field} value={companyReference} maxLength={200} disabled={saving} onChange={e=>setCompanyReference(e.target.value)} required /></label>
        <label className="text-sm md:col-span-2">Chave da API<input className={field} type="password" autoComplete="new-password" value={secret} maxLength={4096} disabled={saving} onChange={e=>setSecret(e.target.value)} required /></label>
      </div>
      <label className="block text-sm">Motivo<textarea placeholder="Não inclua credenciais" className={field} value={reason} disabled={saving} maxLength={500} onChange={e=>setReason(e.target.value)} required /></label>
      <div className="flex flex-wrap gap-2"><Button type="submit" disabled={!ready||!complete||saving||loading}>{saving?"A guardar…":"Guardar configuração"}</Button><Button type="button" variant="outline" disabled={saving} onClick={close}>Cancelar</Button></div>
    </form>}
    {error&&<p role="alert" className="text-sm">{error}</p>}{notice&&<p role="status" className="text-sm">{notice}</p>}
    <p className="text-xs text-muted-foreground">O teste da ligação e a activação serão disponibilizados após homologação do fornecedor. Nenhum documento é emitido nesta configuração.</p>
  </section>;
}
