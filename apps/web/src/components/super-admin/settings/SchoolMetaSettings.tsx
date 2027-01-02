"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/Button";
import { useWorkspaceGuard } from "@/components/super-admin/workspace-navigation";

type Template={name:string;language:string;category:string;status:string};
type Connection={state:"checking"|"verified"|"unverified";checkedAt:string|null;displayPhoneNumber?:string|null;verifiedName?:string|null;messagingLimitTier?:string|null;approvedUtilityTemplates?:Template[]};
type Saved={accountId:string|null;phoneId:string|null;revision:number;updatedAt:string|null;keyReady:boolean;active?:boolean;webhookSecretConfigured?:boolean;connection?:Connection};
const field="w-full min-h-10 rounded-xl border border-input bg-background px-3 py-2 text-sm";
export function SchoolMetaSettings({school,active,onChanged}:{school:string;active?:boolean;onChanged?:()=>void}){
  const [saved,setSaved]=useState<Saved|null>(null);
  const [accountId,setAccount]=useState("");
  const [phoneId,setPhone]=useState("");
  const [token,setToken]=useState("");
  const [appSecret,setAppSecret]=useState("");
  const [reason,setReason]=useState("");
  const [busy,setBusy]=useState(false);
  const [reload,setReload]=useState(0);
  const [error,setError]=useState("");
  const [notice,setNotice]=useState("");
  const lock=useRef(false);
  const url="/api/super-admin/escolas/"+school+"/whatsapp-meta";
  const dirty=!!saved&&(accountId!==(saved.accountId??"")||phoneId!==(saved.phoneId??"")||!!token||!!appSecret||!!reason);
  useWorkspaceGuard("whatsapp-meta-school",busy,dirty);
  useEffect(()=>{
    const controller=new AbortController();
    void(async()=>{
      try {
        const res=await fetch(url,{cache:"no-store",signal:controller.signal});
        const result=await res.json();
        if(!res.ok||!result.ok)throw new Error(result.error||"Configuração indisponível.");
        if(!controller.signal.aborted){setSaved(result.data);setAccount(result.data.accountId??"");setPhone(result.data.phoneId??"");}
      }catch(e){if(!controller.signal.aborted)setError(e instanceof Error?e.message:"Configuração indisponível.");}
    })();
    return()=>controller.abort();
  },[url,reload]);
  const valid=/^\d{5,32}$/.test(accountId)&&/^\d{5,32}$/.test(phoneId)&&/^[A-Za-z0-9._~-]{20,4096}$/.test(token);
  const canTestSaved=!!saved&&saved.revision>0&&saved.keyReady&&!dirty;
  function clearNotice(){setNotice("");setError("");}
  async function submit(test:boolean){
    if(!saved||lock.current||(test?(!valid&&!canTestSaved):(!valid||!saved.keyReady||reason.trim().length<10)))return;
    lock.current=true;setBusy(true);clearNotice();
    try{
      const testSaved=test&&canTestSaved;
      const body=test?(testSaved?{action:"test_saved",revision:saved.revision}:{action:"test",accountId,phoneId,token}):{accountId,phoneId,token,...(appSecret?{appSecret}:{}),reason,revision:saved.revision};
      const res=await fetch(url,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});
      const result=await res.json();
      if(!res.ok||!result.ok)throw new Error(result.error||"Não foi possível concluir.");
      if(testSaved){
        setSaved({...saved,connection:result.connection});onChanged?.();
        if(result.connection?.state==="verified")setNotice("Ligação verificada. Nenhuma mensagem enviada.");
        else setError(result.reason||"Não foi possível validar a ligação à Meta. Confirme os dados e tente novamente.");
      }else if(test)setNotice("Dados verificados. Guarde a configuração para concluir.");
      else{setSaved({...result.data,keyReady:saved.keyReady,connection:{state:"unverified",checkedAt:null,approvedUtilityTemplates:[]}});setToken("");setAppSecret("");setReason("");setNotice("Configuração guardada. Teste a ligação e active quando estiver pronta.");onChanged?.();}
    }catch(e){setError(e instanceof Error?e.message:"Não foi possível concluir.");}
    finally{lock.current=false;setBusy(false);}
  }
  return <section className="rounded-xl border border-border bg-card p-4 space-y-4">
    <h3 className="text-base font-semibold">WhatsApp Business (Meta)</h3>
    {error&&<p role="alert" className="text-sm text-destructive">{error} {!saved&&<button type="button" className="underline" onClick={()=>{setError("");setReload(v=>v+1);}}>Tentar novamente</button>}</p>}
    {notice&&<p role="status" className="text-sm text-klasse-green">{notice}</p>}
    {!saved&&!error&&<p role="status">A consultar…</p>}
    {saved&&<>
      <p className="text-sm text-muted-foreground">{saved.revision===0?"Por configurar":saved.connection?.state==="verified"?"Ligação verificada":saved.connection?.state==="checking"?"Verificação em curso":"Aguardando verificação"} · {(active??saved.active)?"Transporte activo":"Envio inactivo"}</p>
      {saved.connection?.displayPhoneNumber&&<p className="text-sm">{saved.connection.verifiedName?saved.connection.verifiedName+" · ":""}{saved.connection.displayPhoneNumber}{saved.connection.messagingLimitTier?" · Limite "+saved.connection.messagingLimitTier.replace("TIER_",""):""}</p>}
      {!!saved.connection?.approvedUtilityTemplates?.length&&<p className="text-sm text-muted-foreground">Modelos aprovados: {saved.connection.approvedUtilityTemplates.map(t=>t.name).join(", ")}</p>}
      {saved.revision>0&&!saved.webhookSecretConfigured&&<p className="text-sm">Falta o segredo da aplicação para activar.</p>}
      {saved.connection?.checkedAt&&<p className="text-xs text-muted-foreground">Última verificação: {new Date(saved.connection.checkedAt).toLocaleString("pt-PT",{timeZone:"Africa/Luanda"})}</p>}
      {!saved.keyReady&&<p className="text-sm">O armazenamento seguro ainda não está disponível.</p>}
      <fieldset disabled={busy} className="grid gap-3 sm:grid-cols-2">
        <label className="text-sm space-y-1">ID da conta WhatsApp<input className={field} inputMode="numeric" value={accountId} onChange={e=>{setAccount(e.target.value);clearNotice();}}/></label>
        <label className="text-sm space-y-1">ID do número<input className={field} inputMode="numeric" value={phoneId} onChange={e=>{setPhone(e.target.value);clearNotice();}}/></label>
        <label className="text-sm space-y-1 sm:col-span-2">Chave de acesso<input className={field} type="password" autoComplete="new-password" value={token} placeholder={saved.revision>0?"Introduzir apenas para alterar":"Introduzir chave"} onChange={e=>{setToken(e.target.value);clearNotice();}}/></label>
        <label className="text-sm space-y-1 sm:col-span-2">Segredo da aplicação (webhook)<input className={field} type="password" autoComplete="new-password" value={appSecret} placeholder={saved.webhookSecretConfigured?"Introduzir apenas para alterar":"Introduzir segredo"} onChange={e=>{setAppSecret(e.target.value);clearNotice();}}/></label>
        <label className="text-sm space-y-1 sm:col-span-2">Motivo da alteração<input className={field} maxLength={500} value={reason} onChange={e=>setReason(e.target.value)}/></label>
      </fieldset>
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" disabled={busy||(!valid&&!canTestSaved)} onClick={()=>void submit(true)}>Testar ligação</Button>
        <Button aria-label="Guardar configuração Meta" disabled={busy||!valid||!saved.keyReady||reason.trim().length<10} onClick={()=>void submit(false)}>{busy?"A processar…":"Guardar"}</Button>
      </div>
    </>}
  </section>;
}
