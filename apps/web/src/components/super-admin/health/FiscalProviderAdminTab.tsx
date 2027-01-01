"use client";
import { useEffect, useRef, useState } from "react";
import { Plus, RefreshCw, Plug, Check, Power, ArrowRightLeft } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { useWorkspaceGuard } from "@/components/super-admin/workspace-navigation";
import { fieldControlClass, fieldFocusClass } from "@/components/ui/fieldStyles";
type Plug={code:string;display_name:string;state:"draft"|"sandbox";capabilities:string[];installed:boolean};
type Connection={id:string;provider_code:string;status:"disabled"|"active";tested:boolean};
type History={action_id:string;actor_id:string;created_at:string;request:{action:string;reason:string};result:{connection_id:string;previous_active:string|null;active_connection_id:string|null}};
type Snapshot={plugs:Plug[];empresa_id:string|null;shared:boolean;connections:Connection[];counts:Record<string,number>;history:History[]};
type Action="create"|"test"|"activate"|"disable";
type Command={escolaId:string;key:string;action:Action;provider:string|null;connectionId:string|null;expectedActive:string|null;reason:string};
const actions:Record<Action,string>={create:"Adicionar ligação",test:"Testar ligação",activate:"Activar / trocar",disable:"Desactivar"};
const statuses:Record<string,string>={queued:"Em fila",leased:"Em processamento",retry:"Nova tentativa",reconcile:"A reconciliar",dead:"Paradas",succeeded:"Simuladas com sucesso",failed:"Encerradas"};
const abilities:Record<string,string>={issue:"emitir",lookup:"consultar",reconcile:"reconciliar",creditNote:"nota de crédito",cancel:"anular",pdf:"PDF oficial",saft:"SAF-T"};
const usable=(plug:Plug|undefined)=>plug?.state==="sandbox"&&plug.installed;
const readiness=(plug:Plug|undefined)=>!plug||plug.state==="draft"?"rascunho, por homologar":!plug.installed?"adaptador não instalado":"disponível para teste";
const field=fieldControlClass+" "+fieldFocusClass;
const url="/api/super-admin/fiscal/central";
export function FiscalProviderAdminTab({school,onChanged}:{school:string;onChanged?:()=>void}) {
 const [snapshot,setSnapshot]=useState<Snapshot|null>(null);
 const [revision,setRevision]=useState(0);
 const [error,setError]=useState("");
 const [loading,setLoading]=useState(false);
 const [saving,setSaving]=useState(false);
 const [readError,setReadError]=useState("");
 const readFailed=!!readError;
 const busy=loading||saving;
 const [form,setForm]=useState<{action:Action;connectionId:string|null;provider:string|null;expectedActive:string|null}|null>(null);
 const [provider,setProvider]=useState("");
 const [reason,setReason]=useState("");
 const [pending,setPending]=useState<Command|null>(null);
 const submitting=useRef(false);
 useEffect(()=>{
  const ctrl=new AbortController(); setReadError("");
  if(!school) return;
  setLoading(true);
  void (async()=>{try{
   const res=await fetch(url+"?escolaId="+encodeURIComponent(school),{cache:"no-store",signal:ctrl.signal});
   const data=await res.json(); if(!res.ok||!data.ok) throw Error(data.error??"Dados indisponíveis.");
   if(!ctrl.signal.aborted){setSnapshot(data.data);setReadError("");}
  }catch(e){if(!ctrl.signal.aborted){setReadError(e instanceof Error?e.message:"Dados indisponíveis.");}}
  finally{if(!ctrl.signal.aborted)setLoading(false);}})();
  return ()=>ctrl.abort();
 },[school,revision]);
 const plugOf=(code:string)=>snapshot?.plugs.find(p=>p.code===code);
 const chosen=snapshot?.plugs.some(p=>p.code===provider)?provider:snapshot?.plugs.find(usable)?.code||snapshot?.plugs[0]?.code||"";
 const active=snapshot?.connections.find(c=>c.status==="active");
 const pendingCount=Object.entries(snapshot?.counts??{}).reduce((n,[k,v])=>n+(["succeeded","failed"].includes(k)?0:Number(v)),0);
 function open(action:Action,connectionId:string|null=null) {if(pending||busy||readFailed)return;setForm({action,connectionId,provider:action==="create"?chosen:null,expectedActive:active?.id??null});setReason("");setError("");}
 async function submit(){
  if(submitting.current||loading||(!pending&&readFailed)||!form||!snapshot||reason.trim().length<10)return;
  const body=pending??{escolaId:school,key:crypto.randomUUID(),action:form.action,provider:form.provider,connectionId:form.connectionId,expectedActive:form.expectedActive,reason:reason.trim()};
  submitting.current=true;setPending(body);setError("");setSaving(true);
  try{
   const res=await fetch(url,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body),cache:"no-store"});
   const data=await res.json();if(!res.ok||!data.ok){setError(data.error??"Não foi possível concluir.");if(res.status>=400&&res.status<500){setPending(null);setForm(null);}return;}
   setPending(null);setForm(null);setLoading(true);setRevision(v=>v+1);if(body.action==="activate"||body.action==="disable")onChanged?.();
  }catch{setError("Sem confirmação. Repita a mesma decisão para recuperar o resultado.");}
  finally{submitting.current=false;setSaving(false);}
 }
 useWorkspaceGuard("fiscal-connection",!!pending||saving,!!form);
 return <section className="space-y-4 rounded-xl border border-border bg-card p-4">
 <div className="flex items-center justify-between gap-2"><h2 className="font-semibold text-foreground">Fornecedor fiscal</h2><span className="rounded-full bg-muted px-3 py-1 text-xs">Teste</span></div>
 <div className="flex flex-wrap items-end gap-2">

 <Button variant="outline" disabled={!school||busy||!!pending||!!form} onClick={()=>{setError("");setLoading(true);setRevision(v=>v+1);onChanged?.();}}><RefreshCw className="h-4 w-4"/> Actualizar</Button></div>
 {loading&&!pending&&<p role="status" className="text-sm text-muted-foreground">{snapshot?"A actualizar dados…":"A consultar…"}</p>}
 {snapshot&&!snapshot.empresa_id&&<p className="text-sm">Escola sem vínculo fiscal primário. A associação de entidade fiscal aguarda configuração.</p>}
 {snapshot?.empresa_id&&<>
 {snapshot.shared&&<p role="alert" className="text-sm text-muted-foreground">Empresa fiscal partilhada. Alterações por escola bloqueadas.</p>}
 <div className="grid grid-cols-2 gap-2 md:grid-cols-4">{Object.entries(statuses).map(([key,label])=><div key={key} className="rounded-xl border border-border p-3"><p className="text-xs text-muted-foreground">{label}</p><p className="text-lg font-semibold tabular-nums">{snapshot.counts[key]??0}</p></div>)}</div>
 <div className="flex flex-wrap items-end gap-2"><label className="space-y-1 text-sm">Fornecedor<select aria-label="Fornecedor" className={field} value={chosen} disabled={busy||readFailed||!!form} onChange={e=>setProvider(e.target.value)}>{snapshot.plugs.map(p=><option key={p.code} value={p.code}>{p.display_name} ({readiness(p)})</option>)}</select></label><Button disabled={busy||readFailed||snapshot.shared||!!form||!chosen} onClick={()=>open("create")}><Plus className="h-4 w-4"/> Adicionar ligação</Button></div>
 <div className="space-y-2">{snapshot.connections.length===0&&<p className="text-sm text-muted-foreground">Sem ligações.</p>}{snapshot.connections.map(c=>{const plug=plugOf(c.provider_code);return <div key={c.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border p-3"><div><p className="flex items-center gap-2 font-medium"><Plug className="h-4 w-4"/>{plug?.display_name??c.provider_code} · {c.status==="active"?"Activa":"Desactivada"}</p><p className="text-xs text-muted-foreground">{usable(plug)?(c.tested?"Ligação testada":"Teste pendente"):readiness(plug)}</p>{!!plug?.capabilities.length&&<p className="text-xs text-muted-foreground">Permite: {plug.capabilities.map(a=>abilities[a]??a).join(", ")}</p>}</div><div className="flex flex-wrap gap-2">
 <Button variant="outline" size="sm" disabled={busy||readFailed||snapshot.shared||!!form||!usable(plug)} onClick={()=>open("test",c.id)}><Check className="h-4 w-4"/> Testar</Button>
 {c.status==="active"?<Button variant="outline" size="sm" disabled={busy||readFailed||snapshot.shared||!!form||pendingCount>0} onClick={()=>open("disable",c.id)}><Power className="h-4 w-4"/> Desactivar</Button>:<Button variant="outline" size="sm" disabled={busy||readFailed||snapshot.shared||!!form||!usable(plug)||!c.tested||(!!active&&pendingCount>0)} onClick={()=>open("activate",c.id)}><ArrowRightLeft className="h-4 w-4"/> {active?"Trocar":"Activar"}</Button>}
 </div></div>;})}</div>
 {pendingCount>0&&<p className="text-sm text-muted-foreground">Resolva as operações no fornecedor original antes de desactivar ou trocar. Utilize a fila de operações paradas abaixo.</p>}
 {form&&<div className="space-y-2 rounded-xl border border-border p-3"><h3 className="font-semibold">{actions[form.action]}</h3><p className="break-all text-xs text-muted-foreground">{plugOf(snapshot.connections.find(c=>c.id===form.connectionId)?.provider_code??form.provider??"")?.display_name}</p><label className="block text-sm">Motivo<textarea className={field} value={reason} disabled={!!pending||busy} maxLength={500} onChange={e=>setReason(e.target.value)}/></label><div className="flex gap-2"><Button disabled={busy||(!pending&&readFailed)||reason.trim().length<10} onClick={()=>void submit()}>{pending?"Repetir decisão":"Confirmar"}</Button><Button variant="outline" disabled={busy||!!pending} onClick={()=>setForm(null)}>Cancelar</Button></div></div>}
 <details className="rounded-xl border border-border p-3"><summary className="cursor-pointer text-sm font-medium">Histórico de decisões (20 últimas)</summary><div className="mt-2 space-y-2">{snapshot.history.map(h=><div key={h.action_id} className="border-b border-border pb-2 text-xs break-words"><p className="font-medium">{h.request.action} · {new Date(h.created_at).toLocaleString("pt-AO")}</p><p>{h.request.reason}</p><p className="text-muted-foreground">Actor: {h.actor_id}</p><p className="text-muted-foreground">Anterior: {h.result.previous_active??"—"} → Activa: {h.result.active_connection_id??"—"}</p></div>)}</div></details>
 </>}
 {readError&&<p role="alert" className="text-sm text-foreground">{readError}</p>}
 {error&&<p role="alert" className="text-sm text-foreground">{error}</p>}
 </section>;
}
