"use client";
import {useState} from "react";
import ReaplicarPrecoModal from "./ReaplicarPrecoModal";
import type {SetupFinancialStartTarget,SetupResolutionSnapshot} from "@/lib/setupStateContract";
import {invalidateFinanceiroTabelasCache} from "@/lib/financeiroTabelasClient";
import {invalidateSetupStateCache} from "@/lib/setupStateClient";

export default function PendingFinancialStartResolution({escolaId,snapshot,expectedCount,onSaved}:{escolaId:string;snapshot?:SetupResolutionSnapshot;expectedCount?:number|null;onSaved:()=>void}){
  const [selected,setSelected]=useState<SetupFinancialStartTarget|null>(null);
  const targets=snapshot?.financial_start;
  if(!snapshot?.active||!snapshot.session_id||!Array.isArray(targets)||targets.reduce((n,t)=>n+t.pending_count,0)!==expectedCount)
    return <div className="space-y-2"><p role="alert">Não foi possível confirmar as matrículas pendentes deste ano lectivo.</p><button type="button" className="inline-flex min-h-11 items-center justify-center rounded-xl border border-border px-4 py-2 text-sm font-medium text-foreground transition hover:bg-muted focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-klasse-gold/30 motion-reduce:transition-none" onClick={onSaved}>Actualizar pendências</button></div>;
  const label=(t:SetupFinancialStartTarget)=>[t.curso_nome,t.classe_nome].filter(Boolean).join(" · ")||"Turma por conciliar";
  if(selected?.curso_id&&selected.classe_id&&selected.tabela_id&&selected.valor_mensalidade!==null&&!selected.reason)
    return <ReaplicarPrecoModal embedded startOnly escolaId={escolaId} sessionId={snapshot.session_id}
      pendingCount={selected.pending_count} courseId={selected.curso_id} classId={selected.classe_id} tabelaId={selected.tabela_id} classe={label(selected)} valorActual={selected.valor_mensalidade}
      onClose={()=>setSelected(null)} onSuccess={()=>{invalidateFinanceiroTabelasCache(escolaId);invalidateSetupStateCache(escolaId);onSaved();}}/>;
  return <section className="space-y-3 text-sm">
    <p>{expectedCount} matrícula(s) importadas aguardam confirmação. Escolha a classe para confirmar o mês inicial.</p>
    {targets.map(t=><article key={String(t.curso_id)+":"+String(t.classe_id)} className="space-y-2 rounded-xl border border-border p-3">
      <p className="font-semibold">{label(t)}</p><p>{t.pending_count} matrícula(s) por confirmar</p>
      {t.reason==="scope_missing"?<p>Confirme a turma e o ano lectivo das matrículas.</p>:t.reason==="inherited_price"?<p>A regra de preço desta classe precisa de conciliação. Nenhuma cobrança será alterada.</p>:t.reason==="price_review"?<p>Confirme primeiro o preço e o vencimento da classe.</p>:
      <button type="button" className="inline-flex min-h-11 items-center justify-center rounded-xl bg-klasse-gold px-4 py-2 text-sm font-semibold text-klasse-gold-900 transition hover:brightness-95 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-klasse-gold/30 motion-reduce:transition-none" onClick={()=>setSelected(t)}>Definir mês de início</button>}
    </article>)}
  </section>;
}
