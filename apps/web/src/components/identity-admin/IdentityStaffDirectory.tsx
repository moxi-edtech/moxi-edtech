"use client";
import { useEffect, useState } from "react";
import { ChevronLeft, ChevronRight, Eye, Search } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { AuthorityProfileModal, AuthorityRoleSummary, type AuthorityTarget } from "./AuthorityProfileModal";
import { parseIdentityDirectory, identityStates, type IdentityDirectory } from "@/lib/institutional-access/identity-admin";

type Props = { portal: "operacoes" | "admin"; schoolId: string; initial: IdentityDirectory };
/** Opt-in identity administration workspace. Never replace the existing staff
 * directory or use this read-plane response to authorize a business operation. */
export default function IdentityStaffDirectory({portal, schoolId, initial}: Props) {
  const [search,setSearch]=useState("");
  const [cursors,setCursors]=useState<string[]>([]);
  const [revision,setRevision]=useState(0);
  const [requested,setRequested]=useState(false);
  const [directory,setDirectory]=useState<IdentityDirectory|null>(initial);
  const [target,setTarget]=useState<AuthorityTarget|null>(null);
  const [loading,setLoading]=useState(false);
  const [error,setError]=useState(false);
  const after=cursors[cursors.length-1];
  useEffect(()=>{
    if (!requested) return;
    const controller=new AbortController();
    let current=true;
    setLoading(true); setError(false); setDirectory(null);
    const timer=setTimeout(async()=>{
      try {
        const params=new URLSearchParams({authority:portal});
        if(after)params.set("after",after);
        if(search.trim())params.set("q",search.trim());
        const response=await fetch(`/api/escolas/${schoolId}/funcionarios?${params}`,{cache:"no-store",signal:controller.signal});
        if(!response.ok)throw new Error("directory");
        const json=await response.json();
        const parsed=json.ok===true?parseIdentityDirectory(json.directory,schoolId,portal):null;
        if(!parsed)throw new Error("directory");
        if(current)setDirectory(parsed);
      } catch {
        if(current){setDirectory(null);setError(true);}
      } finally {
        if(current)setLoading(false);
      }
    },300);
    return ()=>{current=false;clearTimeout(timer);controller.abort();};
  },[after,portal,schoolId,search,requested,revision]);
  const members=directory?.members.slice(0,25)??[];
  const next=directory&&directory.members.length>25?directory.members[24].id:null;
  return <div className="space-y-5">
    <h1 className="text-2xl font-semibold text-klasse-green">Funcionários</h1>
    <div className="relative">
      <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"/>
      <input aria-label="Pesquisar funcionário" value={search} maxLength={100} onChange={e=>{setDirectory(null);setLoading(true);setTarget(null);setSearch(e.target.value);setCursors([]);setRequested(true);}} placeholder="Pesquisar funcionário" className="w-full rounded-xl border border-border bg-card py-2.5 pl-9 pr-3 text-sm outline-none focus:border-klasse-gold focus:ring-4 focus:ring-klasse-gold/20"/>
    </div>
    {loading?<p role="status" className="text-sm text-muted-foreground">A carregar funcionários…</p>:error?<div role="alert" className="space-y-2 text-sm"><p>Não foi possível consultar os funcionários.</p><Button variant="outline" onClick={()=>{setRequested(true);setRevision(n=>n+1);}}>Tentar novamente</Button></div>:!members.length?<p className="text-sm text-muted-foreground">Nenhum funcionário encontrado.</p>:<div className="divide-y divide-border rounded-xl border border-border bg-card">{members.map(member=><article key={member.id} className="flex flex-wrap items-center gap-3 p-4">
      <div className="min-w-0 flex-1 space-y-1"><h2 className="text-sm font-semibold break-words">{member.name}</h2><AuthorityRoleSummary assignments={member.assignments}/><p className="text-xs text-muted-foreground">{identityStates[member.state]}</p></div>
      <Button variant="outline" size="sm" onClick={()=>setTarget({schoolId,memberId:member.id,name:member.name,portal})}><Eye className="size-4"/>Ver perfil</Button>
    </article>)}</div>}
    <div className="flex justify-between gap-2">{cursors.length>0?<Button variant="outline" disabled={loading} onClick={()=>{setTarget(null);setDirectory(null);setLoading(true);setRequested(true);setCursors(c=>c.slice(0,-1));}}><ChevronLeft className="size-4"/>Anterior</Button>:<span/>}{next&&<Button variant="outline" disabled={loading} onClick={()=>{setTarget(null);setDirectory(null);setLoading(true);setRequested(true);setCursors(c=>[...c,next]);}}>Seguinte<ChevronRight className="size-4"/></Button>}</div>
    <AuthorityProfileModal target={target} onClose={()=>setTarget(null)}/>
  </div>;
}
