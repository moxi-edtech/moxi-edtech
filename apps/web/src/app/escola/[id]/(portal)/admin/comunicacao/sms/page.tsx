"use client";

import { use, useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ArrowLeft, Check, Copy, Laptop, RadioTower, Download, RefreshCw, Send, Usb, Trash2, Settings, History, Search } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/Card";
import { Badge } from "@/components/ui/Badge";
import { ModalShell } from "@/components/ui/ModalShell";
import { fieldControlClass, fieldFocusClass } from "@/components/ui/fieldStyles";
import { PORTAL_PAGE_INSET } from "@/lib/layout/portal-page";
import { buildContextualPortalHref } from "@/lib/navigation";
import { filterSmsHistory, smsJobLabel, smsJobStateLabel, smsStateLabel, smsWindowMetrics } from "@/lib/klasse-connect/communication-view";

type Host = {id:string;label:string;connection_state:string;modem_state:string;active_host:boolean;last_seen_at:string|null};
type Job = {id:string;state:string;recipient:string;created_at:string;finished_at:string|null;host:string|null;is_test:boolean;origin_kind?:string|null;automation_event?:string|null;via?:string|null;delivery?:string|null};
type AutomationEvent={key:string;category:string;label:string;implemented:boolean;enabled:boolean};
type Data = {manual_enabled?:boolean;windows_release?:{url:string;sha256:string;version:string}|null;automations?:{pilot_enabled:boolean;events:AutomationEvent[];daily_limit:number|null;daily_ceiling:number|null;used_today:number}|null;metrics_24h?:Record<string,number>;items:Host[];queue:Job[];modem_bound:boolean;transport?:"connect"|"external";provider_ready?:boolean;test_enabled:boolean;as_of:string};
type Modal = "setup"|"test"|"revoke"|null;
const labels:Record<string,string> = {
  online:"Online",offline:"Offline",pending:"Por associar",expired:"Expirado",revoked:"Revogado",
  ready_for_test:"Detectado",absent:"Sem modem",unverified:"Por verificar",not_ready:"Indisponível",
  queued:"Na fila",leased:"Reservado",sending:"Em processamento",accepted:"Aceite pelo modem",
  uncertain:"Resultado incerto",not_sent:"Não enviado",
};
const stateLabel=(s:string)=>labels[s]??s;
const date=(s:string|null)=>s?new Intl.DateTimeFormat("pt-PT",{dateStyle:"short",timeStyle:"short",timeZone:"Africa/Luanda"}).format(new Date(s)):"—";
const field=fieldControlClass+" "+fieldFocusClass;
const phonePattern=/^\+2449[0-9]{8}$/;

export default function SmsPage({params}:{params:Promise<{id:string}>}) {
  const {id}=use(params);
  // Tenant changes unmount all transient pairing codes, drafts and requests.
  return <SmsCentral key={id} id={id}/>;
}

function SmsCentral({id}:{id:string}) {
  const pathname=usePathname();
  const url="/api/escola/"+encodeURIComponent(id)+"/admin/comunicacao/sms";
  const configHref=buildContextualPortalHref(id,"/admin/comunicacao",pathname);
  const [data,setData]=useState<Data|null>(null);
  const [error,setError]=useState("");
  const [notice,setNotice]=useState("");
  const [loading,setLoading]=useState(true);
  const [busy,setBusy]=useState(false);
  const [modal,setModal]=useState<Modal>(null);
  const [pair,setPair]=useState<{pairing_code:string;expires_at:string;gateway_id:string}|null>(null);
  const [pairHostId,setPairHostId]=useState<string|null>(null);
  const [phone,setPhone]=useState("+244");
  const [key,setKey]=useState("");
  const [attempted,setAttempted]=useState(false);
  const [target,setTarget]=useState<Host|null>(null);
  const [filter,setFilter]=useState("all");
  const [search,setSearch]=useState("");
  const [view,setView]=useState<"history"|"equipment">("history");
  const [feedback,setFeedback]=useState("");
  const activeRequest=useRef<AbortController|null>(null);
  const mutation=useRef(false);
  const alive=useRef(true);
  const refresh=useCallback(async()=>{
    if(activeRequest.current)return;
    const controller=new AbortController();
    activeRequest.current=controller;
    try {
      const res=await fetch(url,{cache:"no-store",signal:controller.signal});
      const json=await res.json();
      if(controller.signal.aborted)return;
      if(!res.ok||!json.ok) {
        setError(json.error??"Central indisponível.");
        if ([401, 403, 404].includes(res.status)) {
          setModal(null);
          setPair(null);setPairHostId(null);
          setTarget(null);
          setPhone("+244");
          
          setNotice("");setFeedback("");setSearch("");setFilter("all");setView("history");
        }
        setData(null);
        return;
      }
      setData(json.data);
      setError("");
    } catch {
      if(!controller.signal.aborted){setError("Não foi possível actualizar.");setData(null);}
    } finally {
      if(activeRequest.current===controller)activeRequest.current=null;
      if(!controller.signal.aborted)setLoading(false);
    }
  },[url]);
  useEffect(()=>{
    alive.current=true;
    void refresh();
    const tick=()=>{if(document.visibilityState==="visible"&&!mutation.current)void refresh();};
    const timer=window.setInterval(tick,30000);
    document.addEventListener("visibilitychange",tick);
    return()=>{alive.current=false;clearInterval(timer);document.removeEventListener("visibilitychange",tick);activeRequest.current?.abort();activeRequest.current=null;};
  },[refresh]);
  useEffect(()=>{
    if(!pair)return;
    const delay=Math.max(0,new Date(pair.expires_at).getTime()-Date.now());
    const timer=window.setTimeout(()=>setPair(null),delay);
    return()=>clearTimeout(timer);
  },[pair]);
  async function act(payload:Record<string,unknown>){
    if(mutation.current)return null;
    mutation.current=true;setBusy(true);setNotice("");
    try {
      const res=await fetch(url,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(payload),cache:"no-store"});
      const json=await res.json();
      if(!alive.current)return null;
      if(!res.ok||!json.ok){setNotice(json.error??"Operação indisponível.");return null;}
      activeRequest.current?.abort();activeRequest.current=null;
      await refresh();
      return json.data??{};
    } catch {if(alive.current)setNotice("Sem confirmação. Verifique o estado antes de repetir.");return null;}
    finally{mutation.current=false;if(alive.current)setBusy(false);}
  }
  function close(){
    if(mutation.current)return;
    setModal(null);setPair(null);setPairHostId(null);setNotice("");setTarget(null);
  }
  function setup(){setPair(null);setPairHostId(null);setNotice("");setModal("setup");}
  function openTest(){setPhone("+244");setKey(crypto.randomUUID());setAttempted(false);setNotice("");setModal("test");}
  const pairingHost=data?.items.find(h=>h.id===pairHostId);
  const pairingConfirmed=pairingHost?.connection_state==="online"||pairingHost?.connection_state==="offline";
  const pairingReady=pairingHost?.connection_state==="online"&&pairingHost.modem_state==="ready_for_test";
  // Remove the consumed code from the UI; keep the gateway identity to display its actual status.
  useEffect(()=>{if(pairingConfirmed)setPair(null);},[pairingConfirmed]);
  const host=data?.items.find(h=>h.active_host);
  const external=data?.transport==="external";
  const ready=external?data?.provider_ready===true:data?.items.some(h=>h.connection_state==="online"&&h.modem_state==="ready_for_test");
  const online=data?.items.some(h=>h.connection_state==="online");
  const connectionLabel=external?ready?"Disponível":"Indisponível":host?"Conectado":!online?"Desconectado":ready?"A ligar":data?.items.some(h=>h.connection_state==="online"&&h.modem_state!=="absent")?"A verificar":"Sem modem";
  const eventLabels=new Map(data?.automations?.events.map(e=>[e.key,e.label])??[]);
  const jobs=filterSmsHistory(data?.queue??[],filter,search,eventLabels);
  const metrics=smsWindowMetrics(data?.metrics_24h);
  return <main className={PORTAL_PAGE_INSET+" space-y-6"}>
    <header className="flex flex-wrap items-center justify-between gap-3">
      <div className="space-y-2">
        <Link href={configHref} className="inline-flex items-center gap-2 text-sm text-muted-foreground"><ArrowLeft className="size-4"/> Comunicação</Link>
        <h1 className="text-2xl font-semibold text-klasse-green">KLASSE Connect</h1>
      </div>
      <Button variant="outline" onClick={()=>void refresh()} disabled={busy}><RefreshCw/> Actualizar</Button>
    </header>
    {loading&&!data?<p role="status" className="text-sm text-muted-foreground">A carregar...</p>:error&&!data?<Card><CardContent className="pt-6"><p role="alert">{error}</p></CardContent></Card>:data&&<>
      <Card className="border-border"><CardContent className="space-y-4 pt-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div><p className="text-sm font-medium text-muted-foreground">{external?"Aceites pelo fornecedor":"Aceites pelo modem"} · últimas 24h</p><p className="mt-1 text-3xl font-semibold tabular-nums text-klasse-green">{metrics.accepted}</p></div>
          <Badge variant="outline">{connectionLabel}</Badge>
        </div>
        <div className="grid grid-cols-2 gap-x-4 gap-y-3 border-t border-border pt-3 sm:grid-cols-4">
          {[[metrics.pending,"Em processamento"],[metrics.uncertain,"Por confirmar"],[metrics.notSent+metrics.expired,"Não enviados"],[data.automations?.used_today??"—","SMS reservados hoje"]].map(([value,label])=><div key={label} className="min-w-0"><p className="text-lg font-semibold tabular-nums">{value}</p><p className="text-xs text-muted-foreground">{label}</p></div>)}
        </div>
        {!external&&!data.modem_bound&&<Button tone="gold" onClick={()=>{setView("equipment");setup();}}><Usb/> Configurar SMS</Button>}
        {!external&&data.modem_bound&&!host&&<Button variant="outline" onClick={()=>setView("equipment")}><Settings/> Ver ligação</Button>}
        {data.automations?.pilot_enabled&&<p className="text-sm text-muted-foreground">Comunicações automáticas activas</p>}
      </CardContent></Card>
      <div className="flex flex-wrap gap-2">
        {data.manual_enabled&&<Button asChild tone="gold"><Link href={buildContextualPortalHref(id,"/admin/comunicacao/enviar",pathname)}><Send/> Enviar SMS</Link></Button>}
        <Button variant={view==="history"?"default":"outline"} tone={view==="history"?"gold":undefined} aria-pressed={view==="history"} onClick={()=>setView("history")}><History/> Histórico</Button>
        <Button variant={view==="equipment"?"default":"outline"} tone={view==="equipment"?"gold":undefined} aria-pressed={view==="equipment"} onClick={()=>setView("equipment")}><Settings/> Equipamento</Button>
      </div>
      {feedback&&<p role="status" className="text-sm text-foreground">{feedback}</p>}
      {view==="equipment"&&<>
      <div className="grid gap-4 md:grid-cols-2">
        <Card><CardHeader><CardTitle className="flex items-center gap-2"><RadioTower className="size-5 text-klasse-green"/> {external?"Fornecedor externo":"Modem da escola"}</CardTitle></CardHeader>
          <CardContent className="space-y-3">
            <Badge variant="outline">{connectionLabel}</Badge>
            <p className="text-sm text-muted-foreground">{external?ready?"Os SMS saem pela conta da escola no fornecedor.":"O envio está parado. Contacte o KLASSE.":host?"O serviço está disponível.":data.modem_bound?"Ligue o modem da escola a um equipamento com o KLASSE Connect associado.":"Instale o KLASSE Connect e associe-o à escola."}</p>
            <div className="flex flex-wrap gap-2">
              {!external&&<Button tone="gold" onClick={setup}><Usb/> Configurar ligação</Button>}
              <Button variant="outline" disabled={!data.test_enabled||!ready} onClick={openTest}><Send/> SMS de teste</Button>
            </div>
          </CardContent>
        </Card>
      </div>
      {/* Emergency revocation remains available to school administrators, not part of setup. */}
      <details className="rounded-xl border border-border px-4 py-3">
        <summary className="cursor-pointer text-sm font-medium">Segurança da ligação</summary>
        <div className="mt-3 divide-y divide-border">
          {data.items.filter(h=>!["revoked","expired"].includes(h.connection_state)).length===0&&<p className="py-2 text-sm text-muted-foreground">Nenhum acesso activo.</p>}
          {data.items.filter(h=>!["revoked","expired"].includes(h.connection_state)).map(h=><div key={h.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
            <div className="min-w-0"><p className="flex items-center gap-2 font-medium"><Laptop className="size-4 shrink-0 text-muted-foreground"/><span className="break-all">{h.label}</span></p><p className="text-xs text-muted-foreground">{date(h.last_seen_at)} · {stateLabel(h.connection_state)}</p></div>
            <Button variant="outline" tone="red" size="sm" onClick={()=>{setTarget(h);setNotice("");setModal("revoke");}}><Trash2/> Revogar acesso</Button>
          </div>)}
        </div>
      </details>
      </>}
      {view==="history"&&
      <Card><CardHeader className="flex-row flex-wrap items-center justify-between gap-3"><CardTitle>Mensagens recentes</CardTitle>
        <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
          <label className="relative min-w-0 flex-1"><Search className="pointer-events-none absolute left-3 top-3 size-4 text-muted-foreground"/><input aria-label="Pesquisar mensagens recentes" placeholder="Destino ou operação" className={field+" w-full pl-9"} value={search} maxLength={80} onChange={e=>setSearch(e.target.value)}/></label>
          <select aria-label="Filtrar estado" className={field+" max-w-full"} value={filter} onChange={e=>setFilter(e.target.value)}><option value="all">Todos os estados</option>{["queued","sending","accepted","uncertain","not_sent","expired"].map(s=><option key={s} value={s}>{smsStateLabel(s)}</option>)}</select>
        </div>
      </CardHeader><CardContent>
        {!jobs.length?<p className="text-sm text-muted-foreground">{search.trim()||filter!=="all"?"Nenhuma mensagem corresponde aos filtros.":"Ainda não existem mensagens recentes."}</p>:<div className="overflow-x-auto"><table className="w-full text-left text-sm"><thead className="text-muted-foreground"><tr><th className="py-2 pr-3">Destino</th><th className="py-2 pr-3">Estado</th><th className="py-2">Registo</th></tr></thead><tbody>{jobs.map(j=><tr key={j.id} className="border-t border-border"><td className="py-3 pr-3 font-mono">{j.recipient}{(j.is_test||j.origin_kind==="finance_charge"||j.origin_kind==="automation"||j.origin_kind==="manual")&&<span className="block font-sans text-xs text-muted-foreground">{smsJobLabel(j,eventLabels)}</span>}</td><td className="py-3 pr-3"><Badge variant="outline">{smsJobStateLabel(j)}</Badge></td><td className="py-3 whitespace-nowrap">{date(j.created_at)}</td></tr>)}</tbody></table></div>}
        <p className="mt-3 text-xs text-muted-foreground">Últimos 50 registos · Actualizado {date(data.as_of)}</p>
      </CardContent></Card>}
    </>}
    <ModalShell open={modal!==null} title={modal==="setup"?"Configuração do KLASSE Connect":modal==="test"?"Enviar SMS de teste":"Revogar computador"} onClose={close} mobileFullscreen keyboardAware>
      <div className="space-y-4 text-sm">
        {modal==="setup"&&<>
          <h2 className="font-semibold">Instalar e associar à escola</h2>
          {data?.windows_release?<div className="space-y-2 rounded-xl border border-border p-3"><Button asChild tone="gold"><a href={data.windows_release.url} rel="noopener noreferrer"><Download/> Descarregar para Windows</a></Button><p className="text-xs text-muted-foreground">Versão {data.windows_release.version}</p></div>:<p className="rounded-xl border border-border p-3 text-sm">O instalador oficial ainda não está disponível.</p>}
          {pairingConfirmed?<div className="space-y-2 rounded-xl border border-border p-3"><p className="flex items-center gap-2 font-medium"><Check className="size-4 text-klasse-green"/> Associação concluída</p><p className="text-sm text-muted-foreground">{pairingReady?"Modem detectado. O serviço está a ligar.":pairingHost?.connection_state==="online"?"Ligue o modem da escola.":"Abra o KLASSE Connect no Windows para iniciar a ligação."}</p></div>:pair?<><p>Cole o código no assistente Windows até {date(pair.expires_at)}.</p><div className="break-all rounded-xl border border-border p-3 font-mono select-all">{pair.pairing_code}</div><Button variant="outline" onClick={async()=>{try{await navigator.clipboard.writeText(pair.pairing_code);setNotice("Código copiado.");}catch{setNotice("Seleccione o código para copiar.");}}}><Copy/> Copiar código</Button><p role="status" className="text-xs text-muted-foreground">A aguardar associação…</p></>:<>
            <p>Abra o assistente Windows e ligue o modem USB. Gere o código quando estiver pronto para associar.</p>
            {pairHostId&&<p className="text-sm text-muted-foreground">Código expirado ou revogado.</p>}
            <Button tone="gold" loading={busy} disabled={busy} onClick={async()=>{const r=await act({action:"issue_setup"});if(r?.pairing_code&&r?.gateway_id){setPair(r);setPairHostId(r.gateway_id);}}}>Gerar código de associação</Button>
          </>}
          <div className="flex flex-wrap gap-2">{(pair||pairingConfirmed)&&<Button variant="outline" disabled={busy} onClick={()=>void refresh()}><RefreshCw/> Verificar ligação</Button>}<Button variant="outline" disabled={busy} onClick={close}>{pairingConfirmed?"Concluir":"Fechar"}</Button></div>
        </>}
        {modal==="test"&&<>
          <p>KLASSE: teste de SMS da escola.</p>
          <label className="block">Número autorizado para o teste<input className={field+" mt-2 w-full"} type="tel" value={phone} onChange={e=>setPhone(e.target.value)} maxLength={13} disabled={busy||attempted}/></label>
          <Button tone="gold" loading={busy} disabled={!phonePattern.test(phone)||(!attempted && (!data?.test_enabled || !ready))} onClick={async()=>{setAttempted(true);if(await act({action:"test",key,phone,consent:true})){close();if(alive.current){setFeedback("SMS de teste registado na fila. Consulte o histórico para acompanhar o resultado.");setView("history");}}}}><Send/> {attempted?"Repetir pedido":"Enviar SMS"}</Button>
        </>}
        {modal==="revoke"&&target&&<><p>Revogar o acesso de {target.label} ao modem?</p><Button tone="red" loading={busy} onClick={async()=>{if(await act({action:"revoke",id:target.id}))close();}}><Trash2/> Confirmar revogação</Button></>}
        {notice&&<p role="status" className="text-muted-foreground">{notice}</p>}
      </div>
    </ModalShell>
  </main>;
}
