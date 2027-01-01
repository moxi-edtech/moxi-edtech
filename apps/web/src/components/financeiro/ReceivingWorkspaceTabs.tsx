"use client";
import { useEffect,useState,type ReactNode,type MutableRefObject } from "react";
import { ExternalLink,Clock,CheckCircle2,XCircle,History } from "lucide-react";
import { getReceivingHistory } from "@/features/financeiro/receiving-history";
import { ReceivingPeriodControl } from "./ReceivingPeriodControl";
import { competenceLabel } from "@/lib/financeiro/payment-priority";
import { receivingDateTime,type ReceivingHistoryRow,type ReceivingPeriodFilter,type ReceivingHistoryState } from "@/lib/financeiro/receiving-history";
const money=new Intl.NumberFormat("pt-AO",{style:"currency",currency:"AOA",maximumFractionDigits:0});
export function ReceivingDate({value}:{value:string|null|undefined}) {
 const parts=receivingDateTime(value);
 if(!parts||!value)return <span className="text-xs text-muted-foreground">Não registado</span>;
 return <time dateTime={value} className="inline-flex flex-col tabular-nums"><span className="whitespace-nowrap font-medium text-foreground">{parts.date}</span><span className="text-xs text-muted-foreground">{parts.time}</span></time>;
}
const tabs=[{id:"pending",label:"Por validar",Icon:Clock},{id:"approved",label:"Aprovados",Icon:CheckCircle2},{id:"rejected",label:"Rejeitados",Icon:XCircle},{id:"all",label:"Histórico",Icon:History}] as const;
type Tab=typeof tabs[number]["id"];
export function ReceivingWorkspaceTabs({escolaId,pending,guard}:{escolaId:string;pending:ReactNode;guard?:MutableRefObject<(()=>boolean)|null>}) {
 const [tab,setTab]=useState<Tab>("pending");
 return <div className="min-w-0 space-y-4">
 <div role="group" aria-label="Estado dos recebimentos" className="flex flex-wrap gap-2 border-b border-border pb-2">
 {tabs.map(({id,label,Icon})=><button type="button" key={id} aria-pressed={tab===id} onClick={()=>{if(!guard?.current?.())setTab(id);}} className={"inline-flex min-h-11 items-center gap-2 rounded-xl border px-3 text-sm font-semibold "+(tab===id?"border-klasse-gold bg-klasse-gold/10 text-foreground":"border-border bg-card text-muted-foreground")}><Icon aria-hidden className="h-4 w-4"/>{label}</button>)}
 </div>
 <div hidden={tab!=="pending"}>{pending}</div>
 {tab!=="pending"&&<HistoryList key={escolaId+":"+tab} escolaId={escolaId} state={tab}/>}
 </div>;
}
function HistoryList({escolaId,state}:{escolaId:string;state:ReceivingHistoryState|"all"}) {
 const [period,setPeriod]=useState<ReceivingPeriodFilter>({period:"all"});
 const [entity,setEntity]=useState<"all"|"mensalidade"|"servico"|"matricula">("all");
 const [query,setQuery]=useState("");
 const [search,setSearch]=useState("");
 const [page,setPage]=useState(1);
 const [revision,setRevision]=useState(0);
 const [result,setResult]=useState<{rows:ReceivingHistoryRow[];total:number}|null>(null);
 const [error,setError]=useState(false);
 const [busy,setBusy]=useState(true);
 useEffect(()=>{let active=true;setBusy(true);setError(false);
  void getReceivingHistory(escolaId,{page,state,entity,period,search}).then(value=>{if(active){setResult(value);if(page>1&&value.total<=(page-1)*15)setPage(Math.max(1,Math.ceil(value.total/15)));}}).catch(()=>{if(active)setError(true);}).finally(()=>{if(active)setBusy(false);});
  return()=>{active=false};
 },[escolaId,state,entity,period,search,page,revision]);
 return <section aria-busy={busy} className="min-w-0 space-y-3 rounded-xl border border-border bg-card p-3 sm:p-4">
 <div className="grid gap-3 sm:grid-cols-2">
 <label className="text-xs font-semibold text-muted-foreground">Pesquisar aluno ou candidato<div className="mt-1 flex gap-2"><input value={query} onChange={e=>setQuery(e.target.value)} onKeyDown={e=>{if(e.key==="Enter"){setSearch(query);setPage(1)}}} placeholder="Nome do aluno ou candidato" className="min-h-11 min-w-0 flex-1 rounded-xl border border-border bg-background px-3 text-sm text-foreground"/><button type="button" onClick={()=>{setSearch(query);setPage(1)}} className="min-h-11 rounded-xl border border-border px-3 text-sm font-semibold text-foreground">Pesquisar</button></div></label>
 <label className="text-xs font-semibold text-muted-foreground">Tipo<select value={entity} onChange={e=>{setEntity(e.target.value as typeof entity);setPage(1)}} className="mt-1 min-h-11 w-full rounded-xl border border-border bg-background px-3 text-sm text-foreground"><option value="all">Todos</option><option value="mensalidade">Propinas</option><option value="servico">Serviços</option><option value="matricula">Matrículas</option></select></label>
 <ReceivingPeriodControl value={period} onChange={next=>{setPeriod(next);setPage(1)}}/>
 <div className="self-end"><button type="button" onClick={()=>setRevision(v=>v+1)} className="min-h-11 rounded-xl border border-border px-3 text-sm font-semibold">Actualizar histórico</button></div>
 </div>
 <p className="text-xs text-muted-foreground">O período refere-se à data da decisão. Cada comprovativo conjunto aparece como uma operação.</p>
 {error?<p role="alert" className="text-sm text-destructive">Não foi possível carregar o histórico.</p>:!result?<p role="status" className="py-4 text-sm text-muted-foreground">A carregar histórico…</p>:result.rows.length===0?<p className="rounded-xl bg-muted p-4 text-sm text-muted-foreground">Nenhum recebimento neste filtro.</p>:<>
 <p aria-live="polite" className="text-xs font-semibold text-muted-foreground">{result.total} operações</p>
 <ul className="divide-y divide-border lg:hidden" aria-label="Histórico de recebimentos">{result.rows.map(row=><li key={row.pagamento_id} className="space-y-3 py-3 text-sm"><Student row={row}/><dl className="grid grid-cols-2 gap-2 rounded-xl bg-muted p-2"><div><dt className="text-xs text-muted-foreground">Enviado em</dt><dd><ReceivingDate value={row.enviado_em}/></dd></div><div><dt className="text-xs text-muted-foreground">Decisão em</dt><dd><ReceivingDate value={row.decidido_em}/></dd></div></dl><div className="flex flex-wrap items-center justify-between gap-2"><Status row={row}/><Proof row={row}/></div></li>)}</ul>
 <div className="hidden overflow-x-auto lg:block"><table aria-label="Histórico de recebimentos" className="min-w-[760px] w-full text-left text-sm"><thead className="border-b border-border text-xs text-muted-foreground"><tr>{["Aluno / serviço","Enviado em","Decisão em","Estado","Comprovativo"].map(h=><th key={h} scope="col" className="p-3 font-semibold">{h}</th>)}</tr></thead><tbody className="divide-y divide-border">{result.rows.map(row=><tr key={row.pagamento_id}><td className="p-3"><Student row={row}/></td><td className="p-3"><ReceivingDate value={row.enviado_em}/></td><td className="p-3"><ReceivingDate value={row.decidido_em}/></td><td className="p-3"><Status row={row}/></td><td className="p-3"><Proof row={row}/></td></tr>)}</tbody></table></div>
 </>}
 {result&&result.total>15&&<div className="flex items-center justify-between gap-2 text-xs"><button type="button" disabled={page<=1} onClick={()=>setPage(v=>v-1)} className="min-h-11 rounded-xl border border-border px-3 disabled:opacity-50">Anterior</button><span>{page} de {Math.ceil(result.total/15)}</span><button type="button" disabled={page*15>=result.total} onClick={()=>setPage(v=>v+1)} className="min-h-11 rounded-xl border border-border px-3 disabled:opacity-50">Seguinte</button></div>}
 </section>;
}
function Student({row}:{row:ReceivingHistoryRow}) {
 return <div className="min-w-0"><p className="break-words font-semibold text-foreground">{row.aluno_nome}</p><p className="text-xs text-muted-foreground">{row.competencias?.length?row.competencias.map(competenceLabel).join(" · "):row.servico_nome??"Serviço"} · {row.valor_declarado===null?"Valor não registado":money.format(row.valor_declarado)}</p></div>;
}
function Status({row}:{row:ReceivingHistoryRow}) {
 return <span className={"inline-flex rounded-full border border-border px-2 py-1 text-xs font-semibold "+(row.estado==="approved"?"text-primary":row.estado==="rejected"?"text-destructive":"text-foreground")}>{{approved:"Aprovado",rejected:"Rejeitado",mixed:"Parcial / rever",other:"Outro estado"}[row.estado]}</span>;
}
function Proof({row}:{row:ReceivingHistoryRow}) {
 if(row.proof_available===false || (row.tipo_entidade==="matricula"&&!row.candidatura_id))return <span className="text-xs text-muted-foreground">Não registado</span>;
 const href="/api/financeiro/recebimentos/comprovativo?"+new URLSearchParams({escolaId:row.escola_id,...(row.tipo_entidade==="matricula"?{candidaturaId:row.candidatura_id!}:{pagamentoId:row.pagamento_id})});
 return <a href={href} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center gap-2 text-sm font-semibold text-primary underline"><ExternalLink aria-hidden className="h-4 w-4"/>Abrir comprovativo</a>;
}
