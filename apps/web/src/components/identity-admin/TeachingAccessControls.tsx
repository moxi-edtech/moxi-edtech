"use client";
import {createUuid} from "@/lib/browser-compat";
import {useEffect,useRef,useState} from "react";
import {ShieldCheck,ShieldOff} from "lucide-react";
import {Button} from "@/components/ui/Button";
import {identityUuid} from "@/lib/institutional-access/identity-admin";
type Role="teacher"|"class_director";
type State="active"|"suspended"|"scheduled"|"expired";
type RoleRow={role:Role;assignment_id:string;state:State;until:string|null;max_until:string};
type Choice={row:RoleRow;action:"suspend"|"reactivate";operationId:string};
const names:Record<Role,string>={teacher:"Professor",class_director:"Director de turma"};
const states:Record<State,string>={active:"Acesso permitido",suspended:"Acesso suspenso",scheduled:"Agendado",expired:"Expirado"};
const parse=(v:unknown):v is RoleRow=>{
 if(!v||typeof v!=="object")return false;
 const r=v as RoleRow;
 return ["teacher","class_director"].includes(r.role)&&identityUuid(r.assignment_id)&&["active","suspended","scheduled","expired"].includes(r.state)
 &&(r.until===null||(typeof r.until==="string"&&Number.isFinite(Date.parse(r.until))))&&typeof r.max_until==="string"&&Number.isFinite(Date.parse(r.max_until));
};
const displayDay=(s:string)=>new Intl.DateTimeFormat("en-CA",{year:"numeric",month:"2-digit",day:"2-digit",timeZone:"Africa/Luanda"}).format(new Date(s));
export function TeachingAccessControls({schoolId,userId,portal,onChanged}:{schoolId:string;userId:string;portal:"operacoes"|"admin";onChanged:()=>void}){
 const [rows,setRows]=useState<RoleRow[]>([]),[available,setAvailable]=useState(false),[loading,setLoading]=useState(true),[revision,setRevision]=useState(0),[error,setError]=useState<string|null>(null);
 const [choice,setChoice]=useState<Choice|null>(null),[reason,setReason]=useState(""),[until,setUntil]=useState(""),[saving,setSaving]=useState(false);
 const lock=useRef(false),scope=useRef("");
 const key=schoolId+":"+userId+":"+portal;scope.current=key;
 const endpoint=`/api/escolas/${encodeURIComponent(schoolId)}/usuarios/teaching-access`;
 useEffect(()=>{
  const controller=new AbortController();setRows([]);setAvailable(false);setLoading(true);setError(null);setChoice(null);
  fetch(endpoint+"?"+new URLSearchParams({userId,portal}),{cache:"no-store",signal:controller.signal}).then(async response=>{
   const result=await response.json();
   if(!response.ok||result.ok!==true||typeof result.available!=="boolean"||!Array.isArray(result.roles)||result.roles.length>2||!result.roles.every(parse)||new Set(result.roles.map((r:RoleRow)=>r.role)).size!==result.roles.length)throw Error("unavailable");
   if(!controller.signal.aborted){setRows(result.roles);setAvailable(result.available)}
  }).catch(()=>{if(!controller.signal.aborted)setError("Não foi possível consultar os acessos.")}).finally(()=>{if(!controller.signal.aborted)setLoading(false)});
  return()=>controller.abort();
 },[key,endpoint,userId,portal,revision]);
 const start=(row:RoleRow,action:Choice["action"])=>{
  if(lock.current)return;
  setReason("");setUntil("");setError(null);setChoice({row,action,operationId:createUuid()});
 };
 const save=async()=>{
  if(!choice||lock.current||reason.trim().length<5)return;
  const validUntil=choice.action==="reactivate"?until+"T23:59:59+01:00":null;
  if(validUntil&&(!Number.isFinite(Date.parse(validUntil))||Date.parse(validUntil)<=Date.now()||Date.parse(validUntil)>Date.parse(choice.row.max_until))){setError("Escolha uma data dentro do período permitido.");return}
  lock.current=true;setSaving(true);setError(null);
  try{
   const response=await fetch(endpoint,{method:"POST",cache:"no-store",headers:{"Content-Type":"application/json"},body:JSON.stringify({userId,portal,role:choice.row.role,action:choice.action,expectedAssignment:choice.row.assignment_id,operationId:choice.operationId,reason:reason.trim(),validUntil})});
   const result=await response.json();
   if(scope.current!==key)return;
   if(!response.ok||result.ok!==true){setError(result.error||"Não foi possível confirmar a alteração.");return}
   setChoice(null);setRevision(n=>n+1);onChanged();
  }catch{if(scope.current===key)setError("Não foi possível confirmar a alteração. Tente novamente.")}finally{lock.current=false;if(scope.current===key)setSaving(false)}
 };
 if(loading)return <p role="status" className="text-xs text-muted-foreground">A consultar acessos…</p>;
 if(!available&&!error)return null;
 return <section className="space-y-3 rounded-xl border border-border p-4"><h3 className="text-sm font-semibold">Gerir acessos por função</h3>
 {rows.map(row=><div key={row.role} className="flex flex-wrap items-center justify-between gap-2"><div><p className="text-sm font-medium">{names[row.role]}</p><p className="text-xs text-muted-foreground">{states[row.state]}</p></div>
 {!choice&&<Button variant="outline" tone="gray" disabled={saving} onClick={()=>start(row,row.state==="active"||row.state==="scheduled"?"suspend":"reactivate")}>{row.state==="active"||row.state==="scheduled"?<><ShieldOff size={16}/>Suspender acesso</>:<><ShieldCheck size={16}/>Reactivar acesso</>}</Button>}</div>)}
 {choice&&<div className="space-y-3 rounded-xl bg-muted p-3"><p className="text-sm font-medium">{choice.action==="suspend"?"Suspender":"Reactivar"} acesso de {names[choice.row.role]}?</p><p className="text-sm text-muted-foreground">As outras funções e os registos escolares não serão alterados.</p>
 {choice.action==="reactivate"&&<label className="block text-sm">Válido até<input type="date" value={until} max={displayDay(choice.row.max_until)} disabled={saving} onChange={e=>{setUntil(e.target.value);setChoice(c=>c?{...c,operationId:createUuid()}:c)}} className="mt-1 w-full rounded-xl border border-border bg-card p-2"/></label>}
 <label className="block text-sm">Motivo<textarea value={reason} maxLength={450} disabled={saving} onChange={e=>{setReason(e.target.value);setChoice(c=>c?{...c,operationId:createUuid()}:c)}} className="mt-1 w-full rounded-xl border border-border bg-card p-2" rows={2}/></label>
 <div className="flex flex-wrap justify-end gap-2"><Button variant="outline" disabled={saving} onClick={()=>{setChoice(null);setError(null)}}>Cancelar</Button><Button tone="gold" disabled={saving||reason.trim().length<5||(choice.action==="reactivate"&&!until)} onClick={()=>void save()}>{saving?"A guardar…":"Confirmar"}</Button></div></div>}
 {error&&<p role="alert" className="text-sm text-red-600">{error}</p>}
 </section>
}
