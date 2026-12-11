"use client";
import { PORTAL_PAGE_INSET } from "@/lib/layout/portal-page";

import { useEffect, useMemo, useState } from "react";
import { useParams } from "next/navigation";
import { Plus, Users, ChevronLeft, ChevronRight, Eye, Search } from "lucide-react";
import { AuthorityProfileModal, AuthorityRoleSummary, type AuthorityTarget } from "@/components/identity-admin/AuthorityProfileModal";
import { parseIdentityDirectory, identityStates, type IdentityDirectory, type IdentityMember } from "@/lib/institutional-access/identity-admin";
import { ModalShell } from "@/components/ui/ModalShell";
import NovoFuncionarioPage from "./novo/page";
import { Button } from "@/components/ui/Button";
import { SCHOOL_STAFF_DISPLAY_LABELS } from "@/lib/auth/institutional-staff";

type Funcionario = {
  user_id: string;
  authority?: IdentityMember;
  nome: string | null;
  email: string | null;
  telefone: string | null;
  numero_processo_login?: string | null;
  papel: string | null;
  created_at: string | null;
  last_login: string | null;
};

const papelLabels: Record<string, string> = {
  ...SCHOOL_STAFF_DISPLAY_LABELS,
  admin: "Administrador",
  staff_admin: "Staff Admin",
  secretaria: "Secretaria",
  financeiro: "Financeiro",
};

type IdentityContext = {portal:"operacoes"|"admin";schoolId:string;initial:IdentityDirectory};
const toFuncionario = (m:IdentityMember):Funcionario => ({user_id:m.user_id,nome:m.name,email:null,telefone:null,papel:null,created_at:null,last_login:null,authority:m});
export default function FuncionariosPage({ embedded = false, secretaryOnly = false, identity }: { embedded?: boolean; secretaryOnly?: boolean; identity?:IdentityContext } = {}) {
  const p = useParams() as Record<string, string | string[] | undefined>;
  const escolaId = useMemo(() => (Array.isArray(p.id) ? p.id[0] : (p.id ?? "")), [p.id]);
  const [search, setSearch] = useState("");
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [revision, setRevision] = useState(0);
  const [items, setItems] = useState<Funcionario[]>(()=>identity?.initial.members.slice(0,25).map(toFuncionario)??[]);
  const [cursors,setCursors]=useState<string[]>([]);
  const [nextCursor,setNextCursor]=useState<string|undefined>(()=>identity&&identity.initial.members.length>25?identity.initial.members[24].id:undefined);
  const [authorityTarget,setAuthorityTarget]=useState<AuthorityTarget|null>(null);
  const [identityRequested,setIdentityRequested]=useState(false);
  const identityPortal=identity?.portal;
  const identitySchool=identity?.schoolId;
  const after=cursors[cursors.length-1];
  const [loading, setLoading] = useState(!identity);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!escolaId) return;
    if(identityPortal&&!identityRequested)return;
    let active = true;
    const timer = setTimeout(async () => {
      try {
        setLoading(true);
        setError(null);
        const params = new URLSearchParams();
        if(identityPortal&&identitySchool){
          params.set("authority",identityPortal);
          if(after)params.set("after",after);
          if(search.trim())params.set("q",search.trim());
          const res=await fetch(`/api/escolas/${identitySchool}/funcionarios?${params}`,{cache:"no-store"});
          if(!res.ok)throw new Error("Não foi possível consultar os funcionários.");
          const json=await res.json();
          const directory=parseIdentityDirectory(json.directory,identitySchool,identityPortal);
          if(!directory)throw new Error("Não foi possível consultar os funcionários.");
          if(active){setItems(directory.members.slice(0,25).map(toFuncionario));setNextCursor(directory.members.length>25?directory.members[24].id:undefined);}
          return;
        }
        if (secretaryOnly) { params.set("papel", "secretaria"); params.set("page", String(page)); }
        else if (search.trim()) params.set("q", search.trim());
        const res = await fetch(`/api/escolas/${escolaId}/funcionarios?${params.toString()}`, {
          cache: "no-store",
        });
        const json = await res.json().catch(() => null);
        if (!res.ok || !json?.ok) throw new Error(json?.error || "Falha ao carregar funcionários");
        if (active) { setItems(json.items || []); setTotal(json.total ?? 0); }
      } catch (err) {
        if (active) {setError(err instanceof Error ? err.message : "Erro ao carregar funcionários");if(identityPortal){setItems([]);setNextCursor(undefined);}}
      } finally {
        if (active) setLoading(false);
      }
    }, 300);

    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [escolaId, search, secretaryOnly, page, revision, identityPortal,identitySchool,after,identityRequested]);

  if (secretaryOnly) return (
    <div className={`${PORTAL_PAGE_INSET} space-y-5`}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="flex items-center gap-2 text-2xl font-semibold text-klasse-green"><Users className="h-6 w-6" /> Funcionários</h1>
        <Button tone="gold" onClick={() => setOpen(true)}><Plus className="h-4 w-4" /> Novo secretário</Button>
      </div>
      <section className="rounded-xl border border-border bg-card">
        <div className="border-b border-border p-4"><h2 className="font-semibold">Secretaria</h2></div>
        {loading ? <p role="status" className="p-4 text-sm text-muted-foreground">A carregar…</p> : error ? <div role="alert" className="p-4 text-sm"><p>Não foi possível carregar os funcionários.</p><Button variant="outline" tone="gray" onClick={() => setRevision(n => n + 1)}>Tentar novamente</Button></div> : !items.length ? <p className="p-6 text-sm text-muted-foreground">Nenhum secretário cadastrado.</p> : (
          <div className="divide-y divide-border">
            {items.map(item => <div key={item.user_id} className="flex flex-wrap items-center justify-between gap-3 p-4 text-sm">
              <div className="min-w-0"><div className="font-medium break-words">{item.nome || "Sem nome"}</div><div className="break-all text-muted-foreground">{item.email || "—"}</div>{item.telefone && <div className="text-muted-foreground">{item.telefone}</div>}</div>
              <span className="rounded-full bg-muted px-2.5 py-1 text-xs">{item.last_login ? "Já acedeu" : "Primeiro acesso pendente"}</span>
            </div>)}
          </div>
        )}
        {total > 20 && <div className="flex items-center justify-between gap-2 border-t border-border p-3 text-sm"><Button tone="gray" variant="outline" disabled={page <= 1 || loading} onClick={() => setPage(n => n - 1)}><ChevronLeft className="h-4 w-4" /> Anterior</Button><span>Página {page} de {Math.ceil(total / 20)}</span><Button tone="gray" variant="outline" disabled={page * 20 >= total || loading} onClick={() => setPage(n => n + 1)}>Seguinte <ChevronRight className="h-4 w-4" /></Button></div>}
      </section>
      <ModalShell open={open} title="Novo secretário" onClose={() => { if (!busy) setOpen(false); }} surfaceClassName="max-w-lg">
        {open && <NovoFuncionarioPage embedded secretaryOnly onBusyChange={setBusy} onClose={() => setOpen(false)} onCreated={() => { setPage(1); setRevision(n => n + 1); }} />}
      </ModalShell>
    </div>
  );

  return (
    <div className={embedded ? "space-y-5" : `${PORTAL_PAGE_INSET} space-y-5`}>
      <header><p className="text-sm text-muted-foreground">{identity?"Gestão de acessos":"Equipa da escola"}</p><h1 className="mt-1 text-2xl font-semibold text-klasse-green">Funcionários</h1></header>
      <div className="flex flex-wrap items-center gap-3">
        <div className="relative min-w-0 flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"/>
          <input aria-label="Pesquisar funcionário" value={search} maxLength={100} onChange={e=>{setSearch(e.target.value);setPage(1);setCursors([]);setIdentityRequested(true);}} placeholder="Pesquisar funcionário" className="w-full rounded-xl border border-border bg-card py-2.5 pl-9 pr-3 text-sm outline-none focus:border-klasse-gold focus:ring-4 focus:ring-klasse-gold/20"/>
        </div>
        {identity?<Button tone="gold" disabled title="Convites ainda não habilitados para este perfil"><Plus/>Convidar</Button>:!embedded&&<Button tone="gold" onClick={()=>setOpen(true)}><Plus/>Convidar</Button>}
      </div>
      {loading?<p role="status" className="rounded-xl border border-border p-4 text-sm text-muted-foreground">A carregar funcionários…</p>:error?<div role="alert" className="rounded-xl border border-border p-4 text-sm"><p>{error}</p><Button variant="outline" onClick={()=>{setIdentityRequested(true);setRevision(n=>n+1);}}>Tentar novamente</Button></div>:!items.length?<p className="rounded-xl border border-border p-6 text-sm text-muted-foreground">Nenhum funcionário encontrado.</p>:(
        <div className="space-y-3">
          {items.map(item=><article key={item.authority?.id??item.user_id} className="flex flex-wrap items-center gap-3 rounded-xl border border-border bg-card p-4">
            <div aria-hidden="true" className="flex size-10 shrink-0 items-center justify-center rounded-full bg-muted text-sm font-semibold text-foreground">{(item.nome??"").trim().split(/\s+/).filter(Boolean).slice(0,2).map(n=>n[0].toUpperCase()).join("")||"—"}</div>
            <div className="min-w-0 flex-1 space-y-1">
              <h2 className="text-sm font-semibold break-words">{item.nome||"Nome não registado"}</h2>
              {item.authority?<><AuthorityRoleSummary assignments={item.authority.assignments}/><p className="text-xs text-muted-foreground">{identityStates[item.authority.state]}</p></>:<><p className="text-sm text-muted-foreground">{item.papel?(papelLabels[item.papel]??item.papel):"Sem papel registado"}</p><p className="text-xs text-muted-foreground break-all">{[item.email,item.telefone].filter(Boolean).join(" · ")||"Sem contacto registado"}</p></>}
            </div>
            {item.authority&&identity?<Button variant="outline" size="sm" onClick={()=>setAuthorityTarget({schoolId:identity.schoolId,memberId:item.authority!.id,name:item.nome??"Funcionário",portal:identity.portal})}><Eye/>Ver perfil</Button>:<span className="rounded-full bg-muted px-2.5 py-1 text-xs text-muted-foreground">{item.last_login?"Já acedeu":"Primeiro acesso pendente"}</span>}
          </article>)}
        </div>
      )}
      {identity&&<div className="flex justify-between gap-2">{cursors.length>0?<Button variant="outline" disabled={loading} onClick={()=>{setIdentityRequested(true);setCursors(c=>c.slice(0,-1));}}><ChevronLeft/>Anterior</Button>:<span/>}{nextCursor&&<Button variant="outline" disabled={loading} onClick={()=>{setIdentityRequested(true);setCursors(c=>[...c,nextCursor]);}}>Seguinte<ChevronRight/></Button>}</div>}
      {!identity&&!embedded&&<ModalShell open={open} title="Convidar funcionário" onClose={()=>{if(!busy)setOpen(false);}} size="wide">{open&&<NovoFuncionarioPage embedded onBusyChange={setBusy} onClose={()=>setOpen(false)} onCreated={()=>{setPage(1);setRevision(n=>n+1);}}/>}</ModalShell>}
      <AuthorityProfileModal target={authorityTarget} onClose={()=>setAuthorityTarget(null)}/>
    </div>
  );
}
