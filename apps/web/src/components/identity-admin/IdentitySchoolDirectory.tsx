"use client";
import {useEffect,useState} from "react";
import {Search,Eye,ChevronLeft,ChevronRight} from "lucide-react";
import {Button} from "@/components/ui/Button";
import {AuthorityProfileModal,AuthorityRoleSummary,type AuthorityTarget} from "./AuthorityProfileModal";
import {parseIdentityDirectory,identityStates,type IdentityDirectory} from "@/lib/institutional-access/identity-admin";
export function IdentitySchoolDirectory({schoolId,portal,initial}:{schoolId:string;portal:"operacoes"|"admin";initial:IdentityDirectory}) {
 const [directory,setDirectory]=useState(initial), [query,setQuery]=useState(""), [cursors,setCursors]=useState<string[]>([]), [target,setTarget]=useState<AuthorityTarget|null>(null), [revision,setRevision]=useState(0), [busy,setBusy]=useState(false), [error,setError]=useState(false);
 const after=cursors[cursors.length-1];
 useEffect(()=>{
  const controller=new AbortController(); setBusy(true);setError(false);
  const timer=setTimeout(async()=>{try{
   const params=new URLSearchParams({authority:portal,q:query.trim()}); if(after)params.set("after",after);
   const response=await fetch(`/api/escolas/${encodeURIComponent(schoolId)}/funcionarios?${params}`,{cache:"no-store",signal:controller.signal});
   const json=await response.json(); const parsed=response.ok?parseIdentityDirectory(json.directory,schoolId,portal):null;
   if(!parsed)throw Error("unavailable");if(!controller.signal.aborted)setDirectory(parsed);
  }catch{if(!controller.signal.aborted)setError(true)}finally{if(!controller.signal.aborted)setBusy(false)}},250);
  return()=>{clearTimeout(timer);controller.abort()};
 },[schoolId,portal,query,after,revision]);
 const members=directory.members.slice(0,25),next=directory.members.length>25?members[members.length-1]?.id:undefined;
 return <section className="space-y-4"><h1 className="text-2xl font-semibold text-klasse-green">Funções e acessos</h1><div className="relative"><Search size={16} className="absolute left-3 top-3 text-muted-foreground"/><input aria-label="Pesquisar funcionário" placeholder="Pesquisar funcionário" value={query} maxLength={100} onChange={e=>{setQuery(e.target.value);setCursors([])}} className="w-full rounded-xl border border-border bg-card py-2.5 pl-9 pr-3 text-sm focus:border-klasse-gold focus:ring-4 focus:ring-klasse-gold/20"/></div>
 {error?<div role="alert" className="rounded-xl border border-border p-4 text-sm">Não foi possível consultar os funcionários. <Button variant="outline" onClick={()=>setRevision(n=>n+1)}>Tentar novamente</Button></div>:busy?<p role="status" className="text-sm">A carregar…</p>:members.length===0?<p className="text-sm text-muted-foreground">Nenhum funcionário encontrado.</p>:<div className="space-y-2">{members.map(m=><article key={m.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-card p-4"><div><h2 className="text-sm font-semibold">{m.name}</h2><AuthorityRoleSummary assignments={m.assignments}/><p className="text-xs text-muted-foreground">{identityStates[m.state]}</p></div><Button variant="outline" onClick={()=>setTarget({schoolId,memberId:m.id,name:m.name,portal})}><Eye size={16}/> Ver perfil</Button></article>)}</div>}
 <div className="flex justify-between gap-2"><Button variant="outline" disabled={busy||error||!cursors.length} onClick={()=>setCursors(c=>c.slice(0,-1))}><ChevronLeft size={16}/>Anterior</Button><Button variant="outline" disabled={busy||error||!next} onClick={()=>{if(next)setCursors(c=>[...c,next])}}>Seguinte<ChevronRight size={16}/></Button></div><AuthorityProfileModal target={target} onClose={()=>{setTarget(null);setRevision(n=>n+1)}}/></section>
}
