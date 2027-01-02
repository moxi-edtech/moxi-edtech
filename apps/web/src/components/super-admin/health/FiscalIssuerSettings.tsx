"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/Button";
import { fieldControlClass, fieldFocusClass } from "@/components/ui/fieldStyles";
import { useWorkspaceGuard } from "@/components/super-admin/workspace-navigation";

type Configuration = {provider:string;baseUrl:string;companyReference:string;revision:number;updatedAt:string;verifiedAt:string|null};
type Issuer = {own:string[];external:{code:string;name:string;testOnly:boolean;missing:string[]}[];testProvider:string|null};
type Snapshot = {binding:boolean;shared:boolean;keyReady:boolean;providers:{code:string;name:string;testable:boolean}[];issuer:Issuer;configurations:Configuration[]};
const url="/api/super-admin/fiscal/configuracao";
const field=fieldControlClass+" "+fieldFocusClass;

const missing:Record<string,string>={
  ENTITY_MISSING:"Associar a entidade fiscal da escola",ENTITY_SHARED:"Entidade fiscal partilhada com outra escola",
  NOT_SUBSCRIBED:"Registar a subscrição do Fiscal",TAX_RULES_MISSING:"Publicar as regras de imposto",
  CERTIFICATION_MISSING:"Número de certificado da AGT",SIGNING_KEY_MISSING:"Chave de assinatura",SERIES_MISSING:"Séries de factura-recibo e nota de crédito",
  CREDENTIAL_MISSING:"Guardar a chave da API",CREDENTIAL_UNTESTED:"Testar a ligação",
  PROVIDER_NOT_APPROVED:"Aprovação do fornecedor pelo KLASSE",OFFICIAL_ISSUANCE_CLOSED:"Abertura da emissão oficial pelo KLASSE",
};
const Missing=({items}:{items:string[]})=>items.length===0?null:<div className="text-sm"><p className="font-medium">Falta para activar</p>
  <ul className="mt-1 list-disc space-y-0.5 pl-5 text-muted-foreground">{items.map(code=><li key={code}>{missing[code]??"Revisão do KLASSE"}</li>)}</ul></div>;

/** One place to choose who issues, configure the connection and see what is still missing. */
export function FiscalIssuerSettings({school,revision=0}:{school:string;revision?:number}) {
  const [choice,setChoice]=useState<"own"|"external">("external");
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
  const [testing,setTesting]=useState("");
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
  },[school,refresh,revision]);
  const selected=snapshot?.configurations.find(c=>c.provider===provider);
  const ready=!!snapshot?.binding&&!snapshot.shared&&snapshot.keyReady&&!readError;
  function open(code:string){
    const current=snapshot?.configurations.find(c=>c.provider===code);
    setProvider(code);setBaseUrl(current?.baseUrl??"");setCompanyReference(current?.companyReference??"");
    setSecret("");setReason("");setError("");setNotice("");setEditing(true);
  }
  function close(){setEditing(false);setSecret("");setReason("");setError("");}
  useWorkspaceGuard("fiscal-api-configuration",saving||!!testing,editing);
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
      close();setNotice("Ligação guardada. O fiscal continua desactivado.");setRefresh(v=>v+1);
    }catch{
      // Never automatically replay a credential write; reread before allowing a new decision.
      setSecret("");setEditing(false);setRefresh(v=>v+1);setError("Sem confirmação. Consulte a configuração antes de voltar a guardar.");
    }finally{submitting.current=false;setSaving(false);}
  }
  async function test(code:string){
    const saved=snapshot?.configurations.find(c=>c.provider===code);
    if(!saved||!ready||submitting.current)return;
    submitting.current=true;setTesting(code);setError("");setNotice("");
    try{
      const res=await fetch(url,{method:"POST",headers:{"Content-Type":"application/json"},cache:"no-store",body:JSON.stringify({action:"test",escolaId:school,provider:code,revision:saved.revision})});
      const body=await res.json();
      if(body.data)setSnapshot(current=>current?{...current,configurations:current.configurations.map(c=>c.provider===code?body.data:c)}:current);
      if(!res.ok||!body.ok)setError(body.error??"Não foi possível testar.");
      else setNotice("Ligação verificada. Nenhum documento emitido.");
      if(res.ok||res.status===422||res.status===409)setRefresh(v=>v+1);
    }catch{setError("Sem resposta. Tente novamente.");}
    finally{submitting.current=false;setTesting("");}
  }
  if(!school)return null;
  return <section className="space-y-4 rounded-xl border border-border bg-card p-4">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="font-semibold text-foreground">Fiscal · Emissão</h2>
      <span className="rounded-full bg-muted px-3 py-1 text-xs">Emissão oficial desactivada</span>
    </div>
    {loading&&!snapshot&&<p role="status" className="text-sm">A consultar…</p>}
    {snapshot&&<fieldset disabled={saving||editing} className="grid gap-2 sm:grid-cols-2"><legend className="sr-only">Quem emite os documentos fiscais</legend>
      {([["external","Fornecedor externo","Documentos emitidos pela conta da escola no fornecedor."],["own","Emissão própria","Documentos emitidos e assinados pelo KLASSE."]] as const).map(([value,label,hint])=>
        <label key={value} className={`flex min-h-12 cursor-pointer items-start gap-3 rounded-xl border p-3 text-sm ${choice===value?"border-klasse-gold bg-klasse-gold/10":"border-border"}`}>
          <input type="radio" name="fiscal-issuer" className="mt-1 accent-klasse-gold" checked={choice===value} onChange={()=>{setChoice(value);setError("");setNotice("");}}/>
          <span><span className="font-medium">{label}</span><span className="block text-xs text-muted-foreground">{hint}</span></span>
        </label>)}
    </fieldset>}
    {snapshot&&choice==="own"&&<Missing items={snapshot.issuer.own}/>}
    {readError&&<p role="alert" className="text-sm">{readError} <Button size="sm" variant="outline" disabled={loading||saving} onClick={()=>setRefresh(v=>v+1)}>Tentar novamente</Button></p>}
    {choice==="external"&&snapshot&&!snapshot.binding&&<p className="text-sm">Associe primeiro a entidade fiscal da escola.</p>}
    {choice==="external"&&snapshot?.shared&&<p className="text-sm">Esta entidade fiscal é partilhada por mais de uma escola. A configuração individual não está disponível.</p>}
    {choice==="external"&&snapshot&&!snapshot.keyReady&&<p className="text-sm">O armazenamento seguro das chaves ainda não está disponível.</p>}
    {choice==="external"&&snapshot?.providers.map(p=>{
      const saved=snapshot.configurations.find(c=>c.provider===p.code);
      return <div key={p.code} className="space-y-3 rounded-xl border border-border p-3"><div className="flex flex-wrap items-center justify-between gap-2">
        <div><p className="font-medium">{p.name}</p><p className="text-sm text-muted-foreground">{!saved?"Por configurar":saved.verifiedAt?"Ligação verificada":p.testable?"Chave guardada · por testar":"Chave guardada · teste ainda indisponível para este fornecedor"}</p>
        {saved&&<p className="text-xs break-all">{saved.baseUrl} · {saved.companyReference}</p>}</div>
        <div className="flex flex-wrap gap-2">{saved&&p.testable&&<Button variant="outline" size="sm" loading={testing===p.code} disabled={!ready||loading||saving||editing||!!testing} onClick={()=>void test(p.code)}>Testar ligação</Button>}
        <Button variant="outline" size="sm" disabled={!ready||loading||saving||editing||!!testing} onClick={()=>open(p.code)}>{saved?"Alterar API":"Configurar API"}</Button></div></div>
        {snapshot.binding&&<Missing items={snapshot.issuer.external.find(x=>x.code===p.code)?.missing??[]}/>}
      </div>;
    })}
    {editing&&<form className="space-y-3 rounded-xl border border-border p-3" onSubmit={e=>{e.preventDefault();void save();}}>
      <div className="grid gap-3 md:grid-cols-2">
        <label className="text-sm">Endereço da API<input className={field} type="url" value={baseUrl} maxLength={400} disabled={saving} onChange={e=>setBaseUrl(e.target.value)} required /></label>
        <label className="text-sm">Identificador de empresa<input className={field} value={companyReference} maxLength={200} disabled={saving} onChange={e=>setCompanyReference(e.target.value)} required /></label>
        <label className="text-sm md:col-span-2">Chave da API<input className={field} type="password" autoComplete="new-password" value={secret} maxLength={4096} disabled={saving} onChange={e=>setSecret(e.target.value)} required /></label>
      </div>
      <label className="block text-sm">Motivo<textarea placeholder="Não inclua credenciais" className={field} value={reason} disabled={saving} maxLength={500} onChange={e=>setReason(e.target.value)} required /></label>
      <div className="flex flex-wrap gap-2"><Button type="submit" tone="gold" disabled={!ready||!complete||saving||loading}>{saving?"A guardar…":"Guardar ligação"}</Button><Button type="button" variant="outline" disabled={saving} onClick={close}>Cancelar</Button></div>
    </form>}
    {error&&<p role="alert" className="text-sm">{error}</p>}{notice&&<p role="status" className="text-sm">{notice}</p>}
  </section>;
}
