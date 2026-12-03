"use client";
import { useState } from "react";
import { Copy, Check, Wallet } from "lucide-react";
export type ManualBankData = { banco?: string; iban?: string; titular?: string; titular_conta?: string; kwik_chave?: string };
export function ManualBankDetails({ data }: { data: ManualBankData | null }) {
  const [copied, setCopied] = useState("");
  const [copyError, setCopyError] = useState(false);
  const copy = async (label: string, value: string) => {
    try { await navigator.clipboard.writeText(value); setCopied(label); setCopyError(false); }
    catch { setCopyError(true); }
  };
  return <section className="space-y-3 rounded-xl border border-border bg-card p-4">
    <div className="flex items-center gap-2 text-primary"><Wallet className="h-5 w-5" aria-hidden /><h3 className="text-sm font-semibold">1. Faz a transferência</h3></div>
    <p className="text-sm text-muted-foreground">Usa a tua aplicação bancária e guarda o comprovativo.</p>
    {!data?.iban && !data?.kwik_chave ? <p role="status" className="rounded-xl border border-amber-500/40 p-3 text-sm">Confirma os dados bancários com a escola antes de transferir. Se já pagaste, podes enviar o comprovativo abaixo.</p> : <>
      {data.banco && <p className="text-sm"><span className="text-muted-foreground">Banco: </span>{data.banco}</p>}
      {(data.titular_conta || data.titular) && <p className="text-sm"><span className="text-muted-foreground">Titular: </span>{data.titular_conta || data.titular}</p>}
      {([["IBAN",data.iban],["KWIK",data.kwik_chave]] as const).map(([label,value]) => value && <div key={label} className="flex items-center gap-2 rounded-xl bg-muted p-3"><div className="min-w-0 flex-1"><p className="text-xs text-muted-foreground">{label}</p><p className="select-all break-all text-sm font-medium">{value}</p></div><button type="button" onClick={()=>void copy(label,value)} className="inline-flex min-h-11 shrink-0 items-center gap-1 rounded-xl border border-border bg-card px-3 text-xs font-semibold">{copied===label?<Check className="h-4 w-4"/>:<Copy className="h-4 w-4"/>}{copied===label?"Copiado":"Copiar"}</button></div>)}
    </>}
    {copyError && <p role="status" className="text-xs text-muted-foreground">Selecciona o número para copiar manualmente.</p>}
  </section>;
}
