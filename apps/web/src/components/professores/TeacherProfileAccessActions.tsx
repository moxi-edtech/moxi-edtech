"use client";
import {useEffect,useRef,useState} from "react";
import {RefreshCw,KeyRound,Copy} from "lucide-react";
import {RECOVERY_RETRY_SECONDS} from "@/lib/auth/recovery-fragment";

/** Same existing recovery and reset endpoints; never create a second account. */
export default function TeacherProfileAccessActions({schoolId,profileId,email,allowed,onBusyChange,showReset=true}:{schoolId:string;profileId:string;email?:string;allowed:boolean;onBusyChange?:(busy:boolean)=>void;showReset?:boolean}){
 const [status,setStatus]=useState(""),[busy,setBusy]=useState(false),[confirm,setConfirm]=useState(false);
 const [credentials,setCredentials]=useState<{email:string;senha:string}|null>(null);
 const flight=useRef(false);
 const [retryUntil,setRetryUntil]=useState(0);
 useEffect(()=>{if(!retryUntil)return;const t=setTimeout(()=>setRetryUntil(0),Math.max(0,retryUntil-Date.now()));return()=>clearTimeout(t);},[retryUntil]);
 useEffect(()=>{if(!credentials)return;const t=setTimeout(()=>setCredentials(null),300000);return()=>clearTimeout(t);},[credentials]);
 async function run(reset:boolean){
  if(flight.current||!allowed)return;
  if(!reset&&retryUntil>Date.now())return;flight.current=true;setBusy(true);onBusyChange?.(true);setStatus("");setConfirm(false);setCredentials(null);
  try{
   const url="/api/escolas/"+schoolId+(reset?"/professores/"+profileId+"/reset-password":"/usuarios/resend");
   const response=await fetch(url,{method:"POST",cache:"no-store",...(reset?{}:{headers:{"Content-Type":"application/json"},body:JSON.stringify({userId:profileId,email:email||undefined})})});
   const json=await response.json().catch(()=>null);
   if(!reset&&(response.status===429||(response.ok&&json?.ok)))setRetryUntil(Date.now()+RECOVERY_RETRY_SECONDS*1000);
   if(!response.ok||!json?.ok)throw new Error(json?.error||"Não foi possível confirmar a operação.");
   if(reset){if(typeof json.senha_temp!=="string"||typeof json.email!=="string")throw new Error("Senha não confirmada.");setCredentials({email:json.email,senha:json.senha_temp});setStatus("Nova senha temporária confirmada. Entregue-a ao professor.");}
   else setStatus("Pedido aceite. Peça ao professor para utilizar apenas o link mais recente.");
  }catch(e){setStatus(e instanceof Error?e.message:"Não foi possível confirmar a operação.");}
  finally{flight.current=false;setBusy(false);onBusyChange?.(false);}
 }
 return <section className="space-y-3 border-t border-border px-6 py-4">
  <h3 className="text-sm font-semibold">Acesso do professor</h3>
  {!allowed?<p className="text-sm text-muted-foreground">A conta possui outro vínculo ou requer verificação. O acesso está protegido; solicite apoio ao administrador.</p>:<>
  <div className="flex flex-wrap gap-2">
   <button type="button" disabled={busy||retryUntil>0} onClick={()=>void run(false)} className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-border px-3 text-sm"><RefreshCw size={16}/>{retryUntil>0?"Aguarde para reenviar":"Reenviar acesso"}</button>
   {showReset&&<button type="button" disabled={busy} onClick={()=>setConfirm(true)} className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-border px-3 text-sm"><KeyRound size={16}/>Nova senha</button>}
  </div>
  {confirm&&<div className="space-y-2 rounded-xl border border-border p-3"><p className="text-sm">A senha anterior deixará de funcionar. O professor terá de alterar a nova senha no próximo acesso.</p><button type="button" className="rounded-xl bg-klasse-gold px-3 py-2 text-sm text-white" onClick={()=>void run(true)}>Confirmar nova senha</button> <button type="button" className="text-sm underline" onClick={()=>setConfirm(false)}>Cancelar</button></div>}
  {busy&&<p role="status" className="text-sm">A processar…</p>}
  {status&&<p role="status" className="text-sm">{status}</p>}
  {credentials&&<div className="space-y-2 rounded-xl border border-border p-3 text-sm"><p className="break-all">E-mail: {credentials.email}</p><p className="break-all">Senha temporária: <span className="font-mono">{credentials.senha}</span></p><button type="button" className="inline-flex items-center gap-2 rounded-xl border border-border px-3 py-2" onClick={async()=>{try{await navigator.clipboard.writeText("E-mail: "+credentials.email+"\nSenha temporária: "+credentials.senha);setStatus("Credenciais copiadas.");}catch{setStatus("Não foi possível copiar.");}}}><Copy size={16}/>Copiar credenciais</button></div>}
  </>}
 </section>;
}
