"use client";

import { use, useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ArrowLeft, Check, Copy, Laptop, Plus, RadioTower, RefreshCw, Send, Usb, Trash2, Settings, History, Zap, Search } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/Card";
import { Badge } from "@/components/ui/Badge";
import { ModalShell } from "@/components/ui/ModalShell";
import { fieldControlClass, fieldFocusClass } from "@/components/ui/fieldStyles";
import { PORTAL_PAGE_INSET } from "@/lib/layout/portal-page";
import { buildContextualPortalHref } from "@/lib/navigation";
import { filterSmsHistory, smsJobLabel, smsStateLabel, smsWindowMetrics } from "@/lib/klasse-connect/communication-view";

type Host = {id:string;label:string;connection_state:string;modem_state:string;active_host:boolean;last_seen_at:string|null};
type Job = {id:string;state:string;recipient:string;created_at:string;finished_at:string|null;host:string|null;is_test:boolean;origin_kind?:string|null;automation_event?:string|null};
type AutomationEvent={key:string;category:string;label:string;implemented:boolean;enabled:boolean};
type Data = {automations?:{pilot_enabled:boolean;events:AutomationEvent[];daily_limit:number|null;daily_ceiling:number|null;used_today:number}|null;metrics_24h?:Record<string,number>;items:Host[];queue:Job[];modem_bound:boolean;test_enabled:boolean;as_of:string};
type Modal = "setup"|"test"|"revoke"|"automations"|null;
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
const fpPattern=/^[a-f0-9]{64}$/;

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
  const [step,setStep]=useState(0);
  const [name,setName]=useState("");
  const [fingerprint,setFingerprint]=useState("");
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
  function setup(){setStep(data?.modem_bound?1:0);setName("");setFingerprint("");setPair(null);setPairHostId(null);setNotice("");setModal("setup");}
  function openTest(){setPhone("+244");setKey(crypto.randomUUID());setAttempted(false);setNotice("");setModal("test");}
  const pairingHost=data?.items.find(h=>h.id===pairHostId);
  const pairingConfirmed=pairingHost?.connection_state==="online"||pairingHost?.connection_state==="offline";
  const pairingReady=pairingHost?.connection_state==="online"&&pairingHost.modem_state==="ready_for_test";
  // Remove the consumed code from the UI; keep the gateway identity to display its actual status.
  useEffect(()=>{if(pairingConfirmed)setPair(null);},[pairingConfirmed]);
  const host=data?.items.find(h=>h.active_host);
  const ready=data?.items.some(h=>h.connection_state==="online"&&h.modem_state==="ready_for_test");
  const eventLabels=new Map(data?.automations?.events.map(e=>[e.key,e.label])??[]);
  const jobs=filterSmsHistory(data?.queue??[],filter,search,eventLabels);
  const metrics=smsWindowMetrics(data?.metrics_24h);
  return <main className={PORTAL_PAGE_INSET+" space-y-6"}>
    <header className="flex flex-wrap items-center justify-between gap-3">
      <div className="space-y-2">
        <Link href={configHref} className="inline-flex items-center gap-2 text-sm text-muted-foreground"><ArrowLeft className="size-4"/> Comunicação</Link>
        <h1 className="text-2xl font-semibold text-klasse-green">Central de SMS</h1>
      </div>
      <Button variant="outline" onClick={()=>void refresh()} disabled={busy}><RefreshCw/> Actualizar</Button>
    </header>
    {loading&&!data?<p role="status" className="text-sm text-muted-foreground">A carregar...</p>:error&&!data?<Card><CardContent className="pt-6"><p role="alert">{error}</p></CardContent></Card>:data&&<>
      <Card className="border-border"><CardContent className="space-y-4 pt-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div><p className="text-sm font-medium text-muted-foreground">Aceites pelo modem · últimas 24h</p><p className="mt-1 text-3xl font-semibold tabular-nums text-klasse-green">{metrics.accepted}</p></div>
          <Badge variant="outline">{host?"Modem activo":!data.modem_bound?"Por configurar":ready?"A verificar":"Indisponível"}</Badge>
        </div>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {[[metrics.pending,"Em processamento"],[metrics.uncertain,"Por confirmar"],[metrics.notSent+metrics.expired,"Não enviados"],[data.automations?.used_today??"—","SMS reservados hoje"]].map(([value,label])=><div key={label} className="rounded-xl border border-border p-3"><p className="text-lg font-semibold tabular-nums">{value}</p><p className="text-xs text-muted-foreground">{label}</p></div>)}
        </div>
        <p className="text-xs text-muted-foreground">Mensagens registadas nas últimas 24h. Aceitação pelo modem não confirma entrega ao destinatário.</p>
        {!data.modem_bound&&<Button tone="gold" onClick={()=>{setView("equipment");setup();}}><Usb/> Configurar SMS</Button>}
        {data.modem_bound&&!host&&<Button variant="outline" onClick={()=>setView("equipment")}><Settings/> Ver ligação</Button>}
        {data.automations&&<p className="text-sm text-muted-foreground">{data.automations.events.filter(e=>e.implemented&&e.enabled).length} automações seleccionadas{!data.automations.pilot_enabled?" · Envio automático ainda indisponível":""}</p>}
      </CardContent></Card>
      <div className="flex flex-wrap gap-2">
        <Button variant={view==="history"?"default":"outline"} tone={view==="history"?"gold":undefined} aria-pressed={view==="history"} onClick={()=>setView("history")}><History/> Histórico</Button>
        {data.automations&&<Button variant="outline" disabled={busy} onClick={()=>{setNotice("");setModal("automations");}}><Zap/> Automações</Button>}
        <Button variant={view==="equipment"?"default":"outline"} tone={view==="equipment"?"gold":undefined} aria-pressed={view==="equipment"} onClick={()=>setView("equipment")}><Settings/> Equipamento</Button>
      </div>
      {feedback&&<p role="status" className="text-sm text-foreground">{feedback}</p>}
      {view==="equipment"&&<>
      <div className="grid gap-4 md:grid-cols-2">
        <Card><CardHeader><CardTitle className="flex items-center gap-2"><RadioTower className="size-5 text-klasse-green"/> Modem da escola</CardTitle></CardHeader>
          <CardContent className="space-y-3">
            <Badge variant="outline">{host?"Activo":!data.modem_bound?"Por configurar":ready?"A verificar":"Indisponível"}</Badge>
            <p className="text-sm text-muted-foreground">{host?host.label:data.modem_bound?"Conecte o modem num computador autorizado.":"Associe o modem e os computadores da escola."}</p>
            <div className="flex flex-wrap gap-2">
              <Button tone="gold" onClick={setup}><Plus/> {data.modem_bound?"Associar computador":"Configurar"}</Button>
              <Button variant="outline" disabled={!data.test_enabled||!data.modem_bound||!ready} onClick={openTest}><Send/> SMS de teste</Button>
            </div>
          </CardContent>
        </Card>
        <Card><CardHeader><CardTitle className="flex items-center gap-2"><Laptop className="size-5 text-klasse-green"/> Computadores</CardTitle></CardHeader>
          <CardContent><div className="text-3xl font-semibold tabular-nums">{data.items.filter(h=>h.connection_state==="online").length}</div><p className="text-sm text-muted-foreground">Online · {data.items.filter(h=>!["revoked","expired"].includes(h.connection_state)).length} registados</p></CardContent>
        </Card>
      </div>

      <Card><CardHeader><CardTitle>Computadores autorizados</CardTitle></CardHeader><CardContent className="divide-y divide-border">
        {!data.items.length&&<p className="text-sm text-muted-foreground">Nenhum computador associado.</p>}
        {data.items.map(h=><div key={h.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
          <div className="min-w-0"><p className="flex items-center gap-2 font-medium"><Laptop className="size-4 shrink-0 text-muted-foreground"/><span className="break-all">{h.label}</span></p><p className="text-xs text-muted-foreground">{date(h.last_seen_at)} · {stateLabel(h.modem_state)}</p></div>
          <div className="flex flex-wrap items-center gap-2"><Badge variant="outline">{h.active_host?"Modem activo":stateLabel(h.connection_state)}</Badge>
            {!["revoked","expired"].includes(h.connection_state)&&<Button variant="outline" tone="red" size="sm" onClick={()=>{setTarget(h);setNotice("");setModal("revoke");}}><Trash2/> Revogar</Button>}
          </div>
        </div>)}
      </CardContent></Card>
      </>}
      {view==="history"&&
      <Card><CardHeader className="flex-row flex-wrap items-center justify-between gap-3"><CardTitle>Mensagens recentes</CardTitle>
        <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
          <label className="relative min-w-0 flex-1"><Search className="pointer-events-none absolute left-3 top-3 size-4 text-muted-foreground"/><input aria-label="Pesquisar mensagens recentes" placeholder="Destino ou operação" className={field+" w-full pl-9"} value={search} maxLength={80} onChange={e=>setSearch(e.target.value)}/></label>
          <select aria-label="Filtrar estado" className={field+" max-w-full"} value={filter} onChange={e=>setFilter(e.target.value)}><option value="all">Todos os estados</option>{["queued","sending","accepted","uncertain","not_sent","expired"].map(s=><option key={s} value={s}>{smsStateLabel(s)}</option>)}</select>
        </div>
      </CardHeader><CardContent>
        {!jobs.length?<p className="text-sm text-muted-foreground">{search.trim()||filter!=="all"?"Nenhuma mensagem corresponde aos filtros.":"Ainda não existem mensagens recentes."}</p>:<div className="overflow-x-auto"><table className="w-full text-left text-sm"><thead className="text-muted-foreground"><tr><th className="py-2 pr-3">Destino</th><th className="py-2 pr-3">Estado</th><th className="hidden py-2 pr-3 md:table-cell">Computador</th><th className="py-2">Registo</th></tr></thead><tbody>{jobs.map(j=><tr key={j.id} className="border-t border-border"><td className="py-3 pr-3 font-mono">{j.recipient}{(j.is_test||j.origin_kind==="finance_charge"||j.origin_kind==="automation"||j.origin_kind==="manual")&&<span className="block font-sans text-xs text-muted-foreground">{smsJobLabel(j,eventLabels)}</span>}</td><td className="py-3 pr-3"><Badge variant="outline">{smsStateLabel(j.state)}</Badge></td><td className="hidden py-3 pr-3 md:table-cell">{j.host??"—"}</td><td className="py-3 whitespace-nowrap">{date(j.created_at)}</td></tr>)}</tbody></table></div>}
        <p className="mt-3 text-xs text-muted-foreground">Últimos 50 registos · Actualizado {date(data.as_of)}</p>
      </CardContent></Card>}
    </>}
    <ModalShell open={modal!==null} title={modal==="setup"?"Configuração do KLASSE Connect":modal==="test"?"Enviar SMS de teste":modal==="automations"?"Automações SMS":"Revogar computador"} onClose={close} mobileFullscreen keyboardAware>
      <div className="space-y-4 text-sm">
        {modal==="setup"&&<>
          <p className="text-xs text-muted-foreground">Passo {step+1} de 3</p>
          {step===0?<><h2 className="font-semibold">Identificar o modem</h2><p>Abra o pacote Windows fornecido pelo suporte KLASSE e execute Instalar.cmd. Ligue o modem, escolha o dispositivo no assistente e clique em Copiar código do modem. Cole-o abaixo.</p><label className="block">Código do modem<input className={field+" mt-2 w-full font-mono"} value={fingerprint} maxLength={64} onChange={e=>setFingerprint(e.target.value.trim())}/></label><Button tone="gold" loading={busy} disabled={!fpPattern.test(fingerprint)} onClick={async()=>{if(await act({action:"bind_modem",fingerprint}))setStep(1);}}><Usb/> Associar modem</Button></>:step===1?<><h2 className="font-semibold">Associar computador</h2><p>Abra o KLASSE Connect no computador que pretende associar. Dê-lhe um nome fácil de reconhecer na escola.</p><label className="block">Nome do computador<input className={field+" mt-2 w-full"} value={name} maxLength={80} onChange={e=>setName(e.target.value)} placeholder="Secretaria"/></label><Button tone="gold" loading={busy} disabled={!name.trim()} onClick={async()=>{const r=await act({action:"issue",label:name.trim()});if(r?.pairing_code&&r?.gateway_id){setPair(r);setPairHostId(r.gateway_id);setStep(2);}}}>Gerar código</Button></>:<><h2 className="font-semibold">Ligar o computador</h2>
          {pairingConfirmed?<div className="space-y-2 rounded-xl border border-border p-3"><p className="flex items-center gap-2 font-medium"><Check className="size-4 text-klasse-green"/> Computador associado</p><p className="text-sm text-muted-foreground">{pairingReady?"Computador online e modem detectado.":pairingHost?.connection_state==="online"?"Computador online. Ligue o modem da escola se pretender utilizá-lo neste computador.":"Associação confirmada. Abra o assistente Windows para iniciar o agente."}</p></div>:pair?<><p>Copie o código para o assistente Windows e clique em «Associar e iniciar». Expira às {date(pair.expires_at)}.</p><div className="break-all rounded-xl border border-border p-3 font-mono select-all">{pair.pairing_code}</div><Button variant="outline" onClick={async()=>{try{await navigator.clipboard.writeText(pair.pairing_code);setNotice("Código copiado.");}catch{setNotice("Seleccione o código para copiar.");}}}><Copy/> Copiar código</Button><p role="status" className="text-xs text-muted-foreground">À espera da associação do computador. A ligação é verificada automaticamente.</p></>:<p>{pairingHost?.connection_state==="revoked"?"A associação foi revogada.":"Código expirado ou indisponível."} Consulte os computadores e gere outro código, se necessário.</p>}
          <div className="flex flex-wrap gap-2"><Button variant="outline" disabled={busy} onClick={()=>void refresh()}><RefreshCw/> Verificar ligação</Button><Button tone="gold" onClick={close}>{pairingConfirmed?"Concluir":"Fechar"}</Button></div></>}
        </>}
        {modal==="test"&&<>
          <p>Mensagem: KLASSE: teste de SMS da escola.</p>
          <label className="block">Número angolano<input className={field+" mt-2 w-full"} type="tel" value={phone} onChange={e=>setPhone(e.target.value)} maxLength={13} disabled={busy||attempted}/></label>
          <p id="sms-test-consent" className="text-xs text-muted-foreground">Ao enviar, confirma que este número autorizou o SMS de teste.</p>
          <Button tone="gold" loading={busy} aria-describedby="sms-test-consent" disabled={!phonePattern.test(phone)||(!attempted && (!data?.test_enabled || !ready))} onClick={async()=>{setAttempted(true);if(await act({action:"test",key,phone,consent:true})){close();if(alive.current){setFeedback("SMS de teste registado na fila. Consulte o histórico para acompanhar o resultado.");setView("history");}}}}><Send/> {attempted?"Repetir pedido":"Enviar SMS"}</Button>
        </>}
        {modal==="automations"&&data?.automations&&<>
          <p className="text-sm font-medium">{data.automations.pilot_enabled?"Automações disponíveis":"Automações ainda não libertadas para envio"}</p><p className="text-sm text-muted-foreground">{data.automations.used_today} SMS reservados hoje</p>
          <details className="rounded-xl border border-border p-3"><summary className="cursor-pointer font-medium">Controlo de consumo (opcional)</summary><p className="mt-2 text-xs text-muted-foreground">Por defeito não há limite diário. O saldo do SIM e o consumo são da responsabilidade da escola.</p><form key={String(data.automations.daily_limit)} className="mt-3 flex flex-wrap items-end gap-2" onSubmit={e=>{e.preventDefault();const raw=String(new FormData(e.currentTarget).get("limit")??"").trim();const value=raw===""?null:Number(raw);if(value!==null&&(!Number.isInteger(value)||value<1||value>2147483647))return;void act({action:"automation_limit",limit:value});}}><label className="min-w-0 flex-1 text-sm">Limite diário<input name="limit" type="number" min={1} max={2147483647} step={1} placeholder="Sem limite" defaultValue={data.automations.daily_limit??""} className={field+" mt-1 w-full"} disabled={busy}/></label><Button type="submit" variant="outline" loading={busy}>Guardar</Button></form>{data.automations.daily_limit!==null&&<Button type="button" variant="outline" className="mt-2" disabled={busy} onClick={()=>void act({action:"automation_limit",limit:null})}>Remover limite</Button>}</details>
          {["financeiro","academico","secretaria","operacional"].map(category=><section key={category} className="space-y-2"><h3 className="font-semibold capitalize">{category==="academico"?"Académico":category}</h3>
            {data.automations!.events.filter(e=>e.category===category).map(e=><label key={e.key} className="flex items-center justify-between gap-3 rounded-xl border border-border p-3"><span>{e.label}{!e.implemented&&<span className="block text-xs text-muted-foreground">Ainda não disponível</span>}</span><input type="checkbox" checked={e.enabled&&e.implemented} disabled={busy||!e.implemented} onChange={event=>void act({action:"automation",event:e.key,enabled:event.target.checked})} aria-label={e.label}/></label>)}
          </section>)}
          <Button variant="outline" onClick={close}>Concluir</Button>
        </>}
        {modal==="revoke"&&target&&<><p>O computador {target.label} deixará de poder processar novas mensagens. A fila da escola será preservada.</p><Button tone="red" loading={busy} onClick={async()=>{if(await act({action:"revoke",id:target.id}))close();}}><Trash2/> Confirmar revogação</Button></>}
        {notice&&<p role="status" className="text-muted-foreground">{notice}</p>}
      </div>
    </ModalShell>
  </main>;
}
