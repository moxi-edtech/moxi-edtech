"use client";

import { useEffect, useState } from "react";
import { RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { ConnectDiagnostics } from "@/components/super-admin/ConnectDiagnostics";
import { ConnectProvisioning } from "@/components/super-admin/ConnectProvisioning";
import { ConnectAutomationPolicy } from "@/components/super-admin/ConnectAutomationPolicy";

type Summary = {schools_bound:number; schools_online:number; messages_24h:Record<string,number>};
export default function ConnectPage() {
  const [data,setData]=useState<Summary|null>(null);
  const [error,setError]=useState("");
  const [loading,setLoading]=useState(true);
  const [revision,setRevision]=useState(0);
  useEffect(()=>{
    const controller=new AbortController();
    setLoading(true);setError("");
    void (async()=>{
      try {
        const response=await fetch("/api/super-admin/diagnostics?view=sms-summary",{cache:"no-store",signal:controller.signal});
        const result=await response.json();
        if(!response.ok||!result.ok||!result.sms)throw new Error(result.error||"Diagnóstico indisponível.");
        if(!controller.signal.aborted)setData(result.sms);
      } catch(e) {
        if(!controller.signal.aborted){setData(null);setError(e instanceof Error?e.message:"Diagnóstico indisponível.");}
      } finally {if(!controller.signal.aborted)setLoading(false);}
    })();
    return ()=>controller.abort();
  },[revision]);
  const m=data?.messages_24h;
  const metrics=[["Escolas associadas",data?.schools_bound],["Modems disponíveis",data?.schools_online],["Na fila",m?(m.queued??0)+(m.leased??0)+(m.sending??0):undefined],["Aceites pelo modem",m?m.accepted??0:undefined],["Por confirmar",m?m.uncertain??0:undefined],["Não enviados",m?(m.not_sent??0)+(m.expired??0):undefined]] as const;
  return <section className="min-w-0 space-y-5">
    <header className="flex flex-wrap items-center justify-between gap-3">
      <h1 className="text-2xl font-semibold text-klasse-green">KLASSE Connect</h1>
      <Button variant="outline" disabled={loading} onClick={()=>setRevision(v=>v+1)}><RefreshCw/> Actualizar</Button>
    </header>
    {error&&<p role="alert" className="text-sm text-destructive">{error}</p>}
    {loading&&<p role="status" className="text-sm text-muted-foreground">A carregar...</p>}
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
      {metrics.map(([label,value])=><div key={label} className="min-w-0 rounded-xl border border-border bg-card p-4">
        <p className="text-xs text-muted-foreground">{label}</p>
        <p className="mt-2 text-2xl font-semibold tabular-nums text-klasse-green">{value??"—"}</p>
      </div>)}
    </div>
    <div className="flex flex-wrap items-center gap-3"><ConnectProvisioning/><ConnectAutomationPolicy/><ConnectDiagnostics/></div>
  </section>;
}
