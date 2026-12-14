"use client";
import {useEffect,useState} from "react";
import {BookOpen,History,ShieldCheck,User} from "lucide-react";
import {ModalShell} from "@/components/ui/ModalShell";
import {Button} from "@/components/ui/Button";
import {TeachingAccessControls} from "./TeachingAccessControls";
import {assignmentScopes,authorityActions,identityStates,parseIdentityDirectory,type IdentityMember,type IdentityAdminPortal,type Assignment} from "@/lib/institutional-access/identity-admin";

const statuses={active:"Em vigor",future:"Agendado",expired:"Expirado",revoked:"Suspenso",blocked:"Bloqueado"};
const labels:Record<string,string>={"academic.summary":"Consultar indicadores académicos","curriculum.read":"Consultar currículos","curriculum.manage":"Gerir currículos","grades.read":"Consultar notas","finance.summary":"Consultar indicadores financeiros","finance.read":"Consultar dados financeiros","payments.receive":"Receber pagamentos","payments.validate":"Validar pagamentos","enrollments.read":"Consultar matrículas","enrollments.create":"Registar matrículas","identity.directory_read":"Consultar directório institucional","identity.academic_directory_read":"Consultar directório académico"};
const date=(v:string)=>new Intl.DateTimeFormat("pt-AO",{dateStyle:"medium",timeZone:"Africa/Luanda"}).format(new Date(v));
export type AuthorityTarget={schoolId:string;memberId:string;name:string;portal:IdentityAdminPortal};
export function AuthorityRoleSummary({assignments}:{assignments:Assignment[]}){
 const active=assignments.filter(a=>a.status==="active");
 if(!active.length)return <span className="text-xs text-muted-foreground">Nenhuma função em vigor</span>;
 return <div className="space-y-1">{active.map(a=><div key={a.role} className="text-sm">{a.role}<span className="ml-2 text-xs text-muted-foreground">{assignmentScopes[a.scope]}</span></div>)}</div>;
}
export function AuthorityProfileModal({target,onClose,inline=false,section}:{target:AuthorityTarget|null;onClose:()=>void;inline?:boolean;section?:"authority"|"history"}){
 const [tab,setTab]=useState<"profile"|"roles"|"access"|"history">("roles");
 const [detail,setDetail]=useState<IdentityMember|null>(null);
 const [school,setSchool]=useState("");
 const [revision,setRevision]=useState(0);
 const [status,setStatus]=useState<"loading"|"ready"|"error">("loading");
 useEffect(()=>{
  setDetail(null);setSchool("");setStatus("loading");setTab("roles");
  if(!target)return;
  const controller=new AbortController();
  const url=target.portal==="superadmin"?"/api/super-admin/users/list?"+new URLSearchParams({authorityMember:target.memberId,school:target.schoolId}):`/api/escolas/${target.schoolId}/funcionarios?`+new URLSearchParams({authority:target.portal,member:target.memberId});
  fetch(url,{cache:"no-store",signal:controller.signal}).then(async res=>{
   if(!res.ok)throw Error("unavailable");
   const json=await res.json();
   const d=parseIdentityDirectory(json.directory,target.schoolId,target.portal,target.memberId);
   if(!d?.members[0])throw Error("unavailable");
   if(!controller.signal.aborted){setDetail(d.members[0]);setSchool(d.school_name);setStatus("ready");}
  }).catch(()=>{if(!controller.signal.aborted)setStatus("error")});
  return ()=>controller.abort();
 },[target,revision]);
 const content=status==="loading"||(detail&&detail.id!==target?.memberId)?<p role="status" className="text-sm text-muted-foreground">A carregar o perfil…</p>:status==="error"||!detail?<p role="alert" className="text-sm">Não foi possível consultar este perfil.</p>:<div className="space-y-4">
   <div className="flex flex-wrap items-center gap-2"><span className="text-sm font-medium">{school}</span><span className="rounded-full bg-muted px-2.5 py-1 text-xs">{identityStates[detail.state]}</span></div>
   {!section&&<div className="flex flex-wrap gap-2 border-b border-border pb-3">
    {([{k:"profile",label:"Perfil",icon:User},{k:"roles",label:"Funções",icon:ShieldCheck},{k:"access",label:"Acessos",icon:BookOpen},{k:"history",label:"Histórico",icon:History}] as const).map(({k,label,icon:Icon})=><Button key={k} variant={tab===k?"default":"outline"} size="sm" onClick={()=>setTab(k)} aria-pressed={tab===k}><Icon/>{label}</Button>)}
   </div>}
   {!section&&tab==="profile"&&<dl className="space-y-3 text-sm"><div><dt className="text-muted-foreground">Nome completo</dt><dd>{detail.name}</dd></div><div><dt className="text-muted-foreground">Instituição</dt><dd>{school}</dd></div><div><dt className="text-muted-foreground">Situação na escola</dt><dd>{identityStates[detail.state]}</dd></div></dl>}
   {target && target.portal!=="superadmin" && !section && tab==="roles" && <TeachingAccessControls key={target.schoolId+":"+detail.user_id+":"+target.portal} schoolId={target.schoolId} userId={detail.user_id} portal={target.portal} onChanged={()=>setRevision(n=>n+1)}/>}
   {(section==="authority"||(!section&&tab==="roles"))&&<div className="space-y-2">{detail.assignments.length?detail.assignments.map((a,i)=><article key={i} className="rounded-xl border border-border p-3"><div className="flex flex-wrap justify-between gap-2"><h3 className="font-semibold text-sm">{a.role}</h3><span className="rounded-full bg-muted px-2 py-1 text-xs">{statuses[a.status]}</span></div><p className="mt-1 text-sm text-muted-foreground">{assignmentScopes[a.scope]}</p>{a.scope_labels.length>0&&<p className="mt-1 text-sm">{a.scope_labels.slice(0,10).join(" · ")}{a.scope_labels.length>10?" · Mais turmas":""}</p>}<p className="mt-2 text-xs text-muted-foreground">{a.until?"Validade até "+date(a.until):"Sem expiração definida"}</p></article>):<p className="text-sm text-muted-foreground">Nenhuma atribuição registada.</p>}<p className="text-xs text-muted-foreground">Até 30 atribuições recentes.</p></div>}
   {(section==="authority"||(!section&&tab==="access"))&&<div className="space-y-3"><p className="text-sm text-muted-foreground">Permissões previstas para as funções em vigor.</p>{detail.assignments.filter(a=>a.status==="active").map((a,i)=><article key={i} className="rounded-xl border border-border p-3"><h3 className="font-medium text-sm">{a.role} · {assignmentScopes[a.scope]}</h3><ul className="mt-2 space-y-1 text-sm text-muted-foreground">{a.capabilities.map(c=><li key={c}>{labels[c]??c}</li>)}</ul></article>)}{!detail.assignments.some(a=>a.status==="active")&&<p className="text-sm">Nenhuma permissão apresentada.</p>}</div>}
   {(section==="history"||(!section&&tab==="history"))&&<div className="space-y-2">{detail.events.length?detail.events.map((e,i)=><article key={i} className="rounded-xl border border-border p-3"><p className="text-sm font-medium">{authorityActions[e.action]}{e.role?" · "+e.role:""}</p><p className="text-xs text-muted-foreground">{date(e.at)}</p></article>):<p className="text-sm text-muted-foreground">Nenhuma alteração registada.</p>}<p className="text-xs text-muted-foreground">Últimos 25 eventos autorizados.</p></div>}
  </div>;
 if(section)return target?content:null;
 if(inline)return target?<section className="space-y-4"><div className="flex items-center justify-between gap-2"><h2 className="text-lg font-semibold text-klasse-green">{target.name}</h2><Button variant="outline" onClick={onClose}>Voltar</Button></div>{content}</section>:null;
 return <ModalShell open={!!target} onClose={onClose} title={target?.name??"Perfil do funcionário"} size="wide" mobileFullscreen footer={<Button variant="outline" onClick={onClose}>Fechar</Button>}>{content}</ModalShell>;
}
