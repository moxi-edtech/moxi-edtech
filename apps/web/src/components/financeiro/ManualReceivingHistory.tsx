"use client";
import { useEffect, useState } from "react";
import { History, ExternalLink } from "lucide-react";
import { getManualReceivingHistory } from "@/features/financeiro/actions";
import { ReceivingDateTime } from "./ReceivingDateTime";
import { manualProofHref } from "./ManualProofPreview";
import { competenceLabel } from "@/lib/financeiro/payment-priority";
import type { ManualReceivingHistoryItem } from "@/lib/financeiro/manual-history";
const money = new Intl.NumberFormat("pt-AO",{style:"currency",currency:"AOA",maximumFractionDigits:0});

export function ManualReceivingHistory({ escolaId }: { escolaId:string }) {
  const [open,setOpen] = useState(false);
  return <section className="rounded-xl border border-border bg-card">
    <button type="button" aria-expanded={open} onClick={()=>setOpen(v=>!v)} className="flex min-h-11 w-full items-center justify-between gap-2 px-3 text-sm font-semibold text-foreground"><span className="inline-flex items-center gap-2"><History aria-hidden className="h-4 w-4"/>Histórico de recebimentos</span><span className="text-xs text-muted-foreground">{open?"Fechar":"Ver histórico"}</span></button>
    {open && <HistoryList key={escolaId} escolaId={escolaId}/>}
  </section>;
}
function HistoryList({escolaId}:{escolaId:string}) {
  const [entity,setEntity]=useState<"mensalidade"|"servico">("mensalidade");
  const [state,setState]=useState<"todos"|"approved"|"other">("todos");
  const [page,setPage]=useState(1);
  const [revision,setRevision]=useState(0);
  const [result,setResult]=useState<{rows:ManualReceivingHistoryItem[];total:number}|null>(null);
  const [error,setError]=useState(false);
  useEffect(()=>{
    let active=true;
    setResult(null); setError(false);
    void getManualReceivingHistory(escolaId,{entity,page,state}).then(value=>{if(active)setResult(value);}).catch(()=>{if(active)setError(true);});
    return()=>{active=false;};
  },[escolaId,entity,state,page,revision]);
  useEffect(()=>{
    const refresh=(event:Event)=>{if((event as CustomEvent<string>).detail===escolaId)setRevision(v=>v+1);};
    window.addEventListener("klasse:manual-receivings",refresh);
    return()=>window.removeEventListener("klasse:manual-receivings",refresh);
  },[escolaId]);
  return <div className="space-y-3 border-t border-border p-3">
    <div className="flex flex-wrap gap-2">
      <label className="min-w-0 flex-1 text-xs text-muted-foreground">Tipo<select value={entity} onChange={e=>{setResult(null);setEntity(e.target.value==="servico"?"servico":"mensalidade");setPage(1);}} className="mt-1 min-h-11 w-full rounded-xl border border-border bg-background px-2 text-sm text-foreground"><option value="mensalidade">Propinas</option><option value="servico">Serviços</option></select></label>
      <label className="min-w-0 flex-1 text-xs text-muted-foreground">Estado<select value={state} onChange={e=>{setResult(null);setState(e.target.value==="approved"?"approved":e.target.value==="other"?"other":"todos");setPage(1);}} className="mt-1 min-h-11 w-full rounded-xl border border-border bg-background px-2 text-sm text-foreground"><option value="todos">Todos</option><option value="approved">Aprovados</option><option value="other">Não aprovados</option></select></label>
      <button type="button" onClick={()=>setRevision(v=>v+1)} className="min-h-11 self-end rounded-xl border border-border px-3 text-sm font-semibold">Actualizar</button>
    </div>
    {entity==="mensalidade" && <p className="text-xs text-muted-foreground">Por competência. Um comprovativo conjunto pode estar associado a várias propinas.</p>}
    {error ? <p role="alert" className="text-sm text-destructive">Não foi possível carregar o histórico. Tenta actualizar.</p> : !result ? <p role="status" className="text-sm text-muted-foreground">A carregar histórico…</p> : result.rows.length===0 ? <p className="text-sm text-muted-foreground">Nenhum comprovativo neste filtro.</p> : <>
      <ul aria-label="Comprovativos processados" className="divide-y divide-border lg:hidden">
        {result.rows.map(row=><li key={row.pagamentoId} className="space-y-2 py-3 text-sm">
          <HistoryStudent row={row} entity={entity}/>
          <dl className="grid grid-cols-2 gap-2 rounded-xl bg-muted p-2 text-xs">
            <div><dt className="text-muted-foreground">Enviado em</dt><dd><ReceivingDateTime value={row.enviadoEm}/></dd></div>
            <div><dt className="text-muted-foreground">{row.estado==="approved"?"Confirmado em":"Decisão em"}</dt><dd><ReceivingDateTime value={row.decididoEm}/></dd></div>
          </dl><HistoryStatus row={row}/><HistoryProof row={row}/>
        </li>)}
      </ul>
      <div className="hidden overflow-x-auto lg:block"><table aria-label="Histórico de comprovativos" className="w-full min-w-[700px] text-left text-sm">
        <thead className="border-b border-border text-xs text-muted-foreground"><tr>{["Aluno / serviço","Enviado em","Decisão em","Estado","Comprovativo"].map(label=><th scope="col" key={label} className="px-3 py-2 font-semibold">{label}</th>)}</tr></thead>
        <tbody className="divide-y divide-border">{result.rows.map(row=><tr key={row.pagamentoId}><td className="px-3 py-3"><HistoryStudent row={row} entity={entity}/></td><td className="px-3 py-3"><ReceivingDateTime value={row.enviadoEm}/></td><td className="px-3 py-3"><ReceivingDateTime value={row.decididoEm}/></td><td className="px-3 py-3"><HistoryStatus row={row}/></td><td className="px-3 py-3"><HistoryProof row={row}/></td></tr>)}</tbody>
      </table></div>
    </>}
    {result && result.total>15 && <div className="flex items-center justify-between gap-2 text-xs"><button type="button" disabled={page<=1} onClick={()=>{setResult(null);setPage(v=>v-1);}} className="min-h-11 rounded-xl border border-border px-3 disabled:opacity-50">Anterior</button><span>{page} de {Math.ceil(result.total/15)}</span><button type="button" disabled={page*15>=result.total} onClick={()=>{setResult(null);setPage(v=>v+1);}} className="min-h-11 rounded-xl border border-border px-3 disabled:opacity-50">Seguinte</button></div>}
  </div>;
}

function HistoryStudent({row,entity}:{row:ManualReceivingHistoryItem;entity:string}) {
  return <div className="min-w-0"><p className="break-words font-semibold">{row.alunoNome}</p><p className="text-muted-foreground">{entity==="mensalidade"&&/^\d{4}-\d{2}$/.test(row.descricao)?competenceLabel(row.descricao):row.descricao} · {money.format(row.valor)}</p>{row.motivo && <p className="break-words text-xs text-destructive">{row.motivo}</p>}</div>;
}
function HistoryStatus({row}:{row:ManualReceivingHistoryItem}) {
  return <span className={"inline-flex rounded-full border border-border px-2 py-1 text-xs font-semibold "+(row.estado==="approved"?"text-primary":"text-destructive")}>{row.estado==="approved"?"Aprovado":row.estado==="rejected"?"Rejeitado":"Falhou"}</span>;
}
function HistoryProof({row}:{row:ManualReceivingHistoryItem}) {
  return <a href={manualProofHref({escola_id:row.escolaId,pagamento_id:row.pagamentoId})} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center gap-1 text-sm font-semibold text-primary underline"><ExternalLink aria-hidden className="h-4 w-4"/>Abrir comprovativo</a>;
}
