import Link from "next/link";
import {Users,ShieldCheck,KeyRound,UserX} from "lucide-react";
import {identityAdminClient,readIdentityOverview} from "@/lib/institutional-access/identity-admin.server";
import {authorityActions} from "@/lib/institutional-access/identity-admin";
export const dynamic="force-dynamic";
export default async function Page(){
 const db=await identityAdminClient();
 const overview=await readIdentityOverview(db);
 if(!overview)return <p role="alert" className="rounded-xl border border-border p-4 text-sm">Não foi possível consultar as identidades.</p>;
 const metrics=[{label:"Identidades activas",value:overview.active_identities,icon:Users},{label:"Atribuições activas",value:overview.active_assignments,icon:ShieldCheck},{label:"Delegações activas",value:overview.active_delegations,icon:KeyRound},{label:"Vínculos suspensos",value:overview.suspended_memberships,icon:UserX}];
 return <section className="space-y-5"><header className="flex flex-wrap items-start justify-between gap-3"><div><h1 className="text-2xl font-semibold text-klasse-green">Identidades e acessos</h1><p className="mt-1 text-sm text-muted-foreground">{overview.schools} escolas K12 com consulta de identidades habilitada.</p></div><Link href="/super-admin/usuarios" className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-klasse-gold px-4 py-2 text-sm font-medium text-white hover:brightness-95 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-klasse-gold/20"><Users className="size-4" aria-hidden="true"/>Gerir utilizadores</Link></header>
 <div className="grid gap-3 sm:grid-cols-2">{metrics.map(({label,value,icon:Icon})=><div key={label} className="rounded-xl border border-border bg-card p-4"><div className="flex items-center justify-between"><p className="text-sm text-muted-foreground">{label}</p><Icon className="size-5 text-klasse-green"/></div><p className="mt-3 text-3xl font-semibold tabular-nums">{value.toLocaleString("pt-AO")}</p></div>)}</div>
 <h2 className="font-semibold text-klasse-green">Actividade recente</h2>
 {overview.events.length?overview.events.map((e,i)=><article key={i} className="rounded-xl border border-border bg-card p-4"><h3 className="font-medium text-sm">{e.role??authorityActions[e.action]}</h3><p className="mt-1 text-sm text-muted-foreground">{authorityActions[e.action]} · {e.school}</p><p className="text-xs text-muted-foreground">{new Intl.DateTimeFormat("pt-AO",{dateStyle:"medium",timeZone:"Africa/Luanda"}).format(new Date(e.at))}</p></article>):<p className="rounded-xl border border-border p-6 text-sm text-muted-foreground">Sem actividade de autoridade registada.</p>}
 </section>;
}
