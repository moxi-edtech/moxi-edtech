"use client";
import { useId,useState } from "react";
import { receivingPeriodBounds,type ReceivingPeriodFilter } from "@/lib/financeiro/receiving-history";
export function ReceivingPeriodControl({value,onChange}:{value:ReceivingPeriodFilter;onChange:(value:ReceivingPeriodFilter)=>void}) {
 const id=useId();
 const [custom,setCustom]=useState(value.period==="custom");
 const [from,setFrom]=useState(value.from??"");
 const [to,setTo]=useState(value.to??"");
 const [error,setError]=useState("");
 return <div className="space-y-2">
 <label htmlFor={id} className="block text-xs font-semibold text-muted-foreground">Período</label>
 <select id={id} value={custom?"custom":value.period} onChange={e=>{
   const period=e.target.value;
   setError("");setCustom(period==="custom");
   if(period==="all"||period==="today"||period==="week"||period==="month")onChange({period});
 }} className="min-h-11 w-full rounded-xl border border-border bg-background px-3 text-sm text-foreground">
   <option value="all">Todos os períodos</option><option value="today">Hoje</option><option value="week">Últimos 7 dias</option><option value="month">Este mês</option><option value="custom">Personalizado</option>
 </select>
 {custom&&<div className="flex flex-wrap items-end gap-2">
 <label className="min-w-0 flex-1 text-xs text-muted-foreground">De<input type="date" value={from} onChange={e=>setFrom(e.target.value)} className="mt-1 min-h-11 w-full rounded-xl border border-border bg-background px-2 text-foreground"/></label>
 <label className="min-w-0 flex-1 text-xs text-muted-foreground">Até<input type="date" value={to} min={from||undefined} onChange={e=>setTo(e.target.value)} className="mt-1 min-h-11 w-full rounded-xl border border-border bg-background px-2 text-foreground"/></label>
 <button type="button" onClick={()=>{try{const next={period:"custom" as const,from,to};receivingPeriodBounds(next);setError("");onChange(next);}catch(e){setError(e instanceof Error?e.message:"Período inválido.");}}} className="min-h-11 rounded-xl bg-primary px-3 text-sm font-semibold text-primary-foreground">Aplicar</button>
 {error&&<p role="alert" className="w-full text-xs text-destructive">{error}</p>}
 </div>}
 </div>;
}
