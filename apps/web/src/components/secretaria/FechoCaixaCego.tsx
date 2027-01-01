"use client";

import { useRef, useState, type FormEvent } from "react";
import { Banknote, CreditCard, CheckCircle2, AlertTriangle, Loader2, Calculator } from "lucide-react";
import { Button } from "@/components/ui/Button";

const NOTES = [5000, 2000, 1000, 500, 200, 100, 50, 20, 10, 5, 2, 1, 0.5, 0.2, 0.1, 0.05];
const format = (value: number) => new Intl.NumberFormat("pt-AO", { style: "currency", currency: "AOA", minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value);
const inputClass = "w-full rounded-xl border border-border bg-card px-3 py-2.5 text-sm text-foreground outline-none focus:border-klasse-gold focus:ring-4 focus:ring-klasse-gold/20 disabled:opacity-60";
type Channels = { numerario: number; tpa: number; transferencia: number; mcx: number };
type ResultadoFecho = { sistema: Channels; declarado: Channels; diferenca_total: number; saiu_do_caixa?: number; outros?: number; outros_count?: number; status: "MATCH" | "DIVERGENT" };
type Props = {
  onConfirm: (data: { numerario_declarado: number; tpa_declarado: number; transferencia_declarada: number; mcx_declarado: number; detalhe_notas: Record<string, number> }) => Promise<ResultadoFecho>;
  onClose: () => void;
  completionLabel?:string;
  compact?:boolean;
  onCompleted?:()=>void;
};
const CHANNELS = [["numerario", "Numerário"], ["tpa", "TPA"], ["transferencia", "Transferências"], ["mcx", "Multicaixa Express"]] as const;

export default function FechoCaixaCego({ onConfirm, onClose, completionLabel="Voltar à secretaria", compact=false, onCompleted }: Props) {
  const [cashMode,setCashMode]=useState<"total"|"count">("total");
  const [cashTotal,setCashTotal]=useState("");
  const [counts, setCounts] = useState<Record<number, string>>({});
  const [digital, setDigital] = useState({ tpa: "", transferencia: "", mcx: "" });
  const [submitting, setSubmitting] = useState(false);
  const pending = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const [zeroConfirmed,setZeroConfirmed]=useState(false);
  const [result, setResult] = useState<ResultadoFecho | null>(null);
  const cash = cashMode==="total"?Number(cashTotal||0):NOTES.reduce((sum, note) => sum + Math.round(note*100) * Number(counts[note] || 0), 0)/100;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending.current || result) return;
    const values = [cash, ...Object.values(digital).map(Number)];
    if (!values.every(value => Number.isFinite(value) && value >= 0 && value <= 9999999999.99 && Math.abs(value*100-Math.round(value*100))<0.0001)) {
      setError("Informe valores válidos e não negativos.");
      return;
    }
    if(values.every(value=>value===0)&&!zeroConfirmed){setError("Confirme que não houve movimento financeiro.");return;}
    pending.current = true;
    setSubmitting(true);
    setError(null);
    try {
      setResult(await onConfirm({
        numerario_declarado: cash,
        tpa_declarado: Number(digital.tpa),
        transferencia_declarada: Number(digital.transferencia),
        mcx_declarado: Number(digital.mcx),
        detalhe_notas: cashMode==="total"?{}:Object.fromEntries(NOTES.map(note => [String(note), Number(counts[note] || 0)])),
      }));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Não foi possível registar o fecho. Tente novamente.");
    } finally {
      pending.current = false;
      setSubmitting(false);
    }
  }

  if (result) return (
    <section className={compact?"space-y-4":"space-y-4 rounded-xl border border-border bg-card p-4 sm:p-6"}>
      <div role="status" className="flex items-start gap-3">
        {result.status === "MATCH" ? <CheckCircle2 className="h-5 w-5 text-klasse-green" /> : <AlertTriangle className="h-5 w-5 text-red-600" />}
        <div><h2 className="font-semibold text-foreground">{result.status === "MATCH" ? "Fecho sem divergências" : "Fecho com divergências"}</h2><p className="text-sm text-muted-foreground">Declaração registada. Consulte os valores por meio de pagamento.</p></div>
      </div>
      <details open={!compact||result.status==="DIVERGENT"} className="text-sm"><summary className="cursor-pointer font-medium">Valores por meio de pagamento</summary>
      <div className="mt-3 overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="border-b border-border text-muted-foreground"><tr><th scope="col" className="p-2 text-left">Meio</th><th scope="col" className="p-2 text-right">Declarado</th><th scope="col" className="p-2 text-right">Sistema</th><th scope="col" className="p-2 text-right">Diferença</th></tr></thead>
          <tbody className="divide-y divide-border">{CHANNELS.map(([key, label]) => {
            const delta = Math.round((result.declarado[key] - result.sistema[key]) * 100) / 100;
            return <tr key={key}><th scope="row" className="p-2 text-left font-medium">{label}</th><td className="p-2 text-right font-mono">{format(result.declarado[key])}</td><td className="p-2 text-right font-mono">{format(result.sistema[key])}</td><td className={`p-2 text-right font-mono ${delta !== 0 ? "text-red-600" : "text-foreground"}`}>{format(delta)}</td></tr>;
          })}</tbody>
        </table>
      </div></details>
      {!!result.saiu_do_caixa&&<p className="text-sm text-muted-foreground">Saíram {format(result.saiu_do_caixa)} do caixa, já descontados no numerário do sistema.</p>}
      {!!result.outros_count&&<p role="status" className="rounded-xl border border-amber-200 p-3 text-sm">Pagamentos sem meio classificado: {format(result.outros??0)} ({result.outros_count}). A conferência exige justificação.</p>}
      <p className="text-sm text-muted-foreground">Diferença líquida dos quatro meios: <span className="font-mono text-foreground">{format(result.diferenca_total)}</span></p>
      <Button tone="gold" onClick={()=>{onClose();onCompleted?.();}}>{completionLabel}</Button>
    </section>
  );

  return (
    <form onSubmit={submit} className={compact?"space-y-5":"space-y-4"} aria-busy={submitting}>
      <section className={compact?"space-y-3":"space-y-4 rounded-xl border border-border bg-card p-4 sm:p-6"}>
        <div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="flex items-center gap-2 font-semibold text-foreground"><Banknote className="h-5 w-5 text-klasse-green" /> Numerário</h2>{!compact&&<p className="mt-1 text-sm text-muted-foreground">Informe o total contado ou utilize a contagem por denominação.</p>}</div>{(!compact||cashMode==="count")&&<div className="text-right"><p className="text-xs text-muted-foreground">Total contado</p><p className="font-mono text-xl font-semibold text-foreground">{format(cash)}</p></div>}</div>
        <div className="flex flex-wrap gap-2"><Button type="button" aria-pressed={cashMode==="total"} variant={cashMode==="total"?"default":"outline"} disabled={submitting} onClick={()=>{setCashMode("total");setZeroConfirmed(false);}}>Valor total</Button><Button type="button" aria-pressed={cashMode==="count"} variant={cashMode==="count"?"default":"outline"} disabled={submitting} onClick={()=>{setCashMode("count");setZeroConfirmed(false);}}>Contar notas e moedas</Button></div>{cashMode==="total"?<label className="block space-y-1 text-sm">Numerário contado (Kz)<input type="number" min="0" max="9999999999.99" step="0.01" inputMode="decimal" className={inputClass} value={cashTotal} placeholder="0,00" disabled={submitting} onChange={e=>{setCashTotal(e.target.value);setZeroConfirmed(false);}}/></label>:<div className="grid grid-cols-2 gap-3 sm:grid-cols-3">{NOTES.map(note => <label key={note} className="space-y-1 rounded-xl border border-border p-3 text-sm"><span className="font-medium">{format(note)}</span><input className={inputClass} inputMode="numeric" pattern="[0-9]*" maxLength={8} placeholder="0" value={counts[note] || ""} disabled={submitting} onChange={event => { if (/^\d*$/.test(event.target.value)) {setCounts(prev => ({ ...prev, [note]: event.target.value }));setZeroConfirmed(false);} }} /><span className="block text-xs text-muted-foreground">{format(note * Number(counts[note] || 0))}</span></label>)}</div>}
      </section>
      <section className={compact?"space-y-3 border-t border-border pt-4":"space-y-4 rounded-xl border border-border bg-card p-4 sm:p-6"}>
        <div><h2 className="flex items-center gap-2 font-semibold text-foreground"><CreditCard className="h-5 w-5 text-klasse-green" /> Pagamentos digitais</h2><p className="mt-1 text-xs text-muted-foreground">Deixe vazio se não houve movimento.</p></div>
        <div className="grid gap-3 sm:grid-cols-3">{CHANNELS.slice(1).map(([key, label]) => {
          const channel = key as keyof typeof digital;
          return <label key={channel} className="space-y-1 text-sm"><span className="font-medium">{label} (Kz)</span><input type="number" min="0" max="9999999999.99" step="0.01" inputMode="decimal" className={inputClass} value={digital[channel]} placeholder="0,00" disabled={submitting} onChange={event=>{setDigital(prev=>({...prev,[channel]:event.target.value}));setZeroConfirmed(false);}} /></label>;
        })}</div>
      </section>
      {cash===0&&Object.values(digital).every(v=>Number(v)===0)&&<label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={zeroConfirmed} disabled={submitting} onChange={e=>setZeroConfirmed(e.target.checked)}/> Confirmo que não houve movimento financeiro.</label>}
      {error && <p role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      <div className="flex flex-wrap justify-end gap-2">
        <Button type="button" disabled={submitting} onClick={onClose} variant="outline">Cancelar</Button>
        <Button type="submit" disabled={submitting} tone="gold">{submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Calculator className="h-4 w-4" />}{submitting ? "A registar..." : "Declarar fecho"}</Button>
      </div>
    </form>
  );
}
