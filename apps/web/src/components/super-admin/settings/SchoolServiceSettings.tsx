"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { createClient } from "@/lib/supabaseClient";
import type { Json } from "~types/supabase";
import { DEFAULT_AI_ALLOWED_FEATURES } from "@/lib/ai/default-features";
import { parsePlanTier } from "@/config/plans";
import { Button } from "@/components/ui/Button";
import { useWorkspaceGuard } from "@/components/super-admin/workspace-navigation";
import EscolaSettingsClient from "@/components/super-admin/EscolaSettingsClient";
import type { SchoolNotificationProvider } from "@/app/super-admin/escolas/[id]/types";

const field = "w-full min-h-10 rounded-xl border border-input bg-background px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-klasse-gold/40";
const card = "rounded-xl border border-border bg-card p-4 space-y-4";
const message = (e: unknown) => e instanceof Error ? e.message : "Não foi possível concluir.";

export function SchoolPlanSettings({ school }: { school: string }) {
  const db = useMemo(() => createClient(), []);
  const [data, setData] = useState<{ enabled: boolean; plan: ReturnType<typeof parsePlanTier> } | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const { data: row, error } = await db.from("escolas").select("id,aluno_portal_enabled,plano_atual").eq("id", school).single();
        if (error || !row || row.id !== school || typeof row.aluno_portal_enabled !== "boolean" || !row.plano_atual) throw new Error("Plano e acesso indisponíveis.");
        if (active) setData({ enabled: row.aluno_portal_enabled, plan: parsePlanTier(row.plano_atual) });
      } catch (e) { if (active) setError(message(e)); }
    })();
    return () => { active = false; };
  }, [db, school]);
  return data ? <EscolaSettingsClient escolaId={school} initialAlunoPortalEnabled={data.enabled} initialPlano={data.plan} /> : <p role={error ? "alert" : "status"}>{error || "A carregar plano e acessos…"}</p>;
}

type Waha = { displayName: string; status: SchoolNotificationProvider["status"]; dailyLimit: number; monthlyLimit: number; sessionName: string; fallbackPhone: string };
const wahaLabels: Record<Waha["status"], string> = { disabled: "Inactivo", pending_qr: "A aguardar ligação", connected: "Ligado", disconnected: "Desligado", error: "Erro" };

export function SchoolWhatsAppSettings({ school, active }: { school: string; active?: boolean }) {
  const db = useMemo(() => createClient(), []);
  const [saved, setSaved] = useState<Waha | null>(null);
  const [draft, setDraft] = useState<Waha | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const revision = useRef<string | null>(null);
  const [manual, setManual] = useState<SchoolNotificationProvider | null>(null);
  const locked = useRef(false);
  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const { data, error } = await db.from("school_notification_providers").select("school_id,provider_type,display_name,status,daily_limit,monthly_limit,session_name,config,id,updated_at").eq("school_id", school);
        if (error || !data) throw new Error("Não foi possível consultar os canais.");
        const providers = data as unknown as SchoolNotificationProvider[];
        if (providers.some(row => row.school_id !== school)) throw new Error("Escola inválida.");
        const provider = providers.find(row => row.provider_type === "whatsapp_waha");
        const initial: Waha = { displayName: provider?.display_name ?? "WhatsApp automático", status: provider?.status ?? "disabled", dailyLimit: provider?.daily_limit ?? 50, monthlyLimit: provider?.monthly_limit ?? 500, sessionName: provider?.session_name ?? ("klasse_school_"+school.replace(/-/g,"").toLowerCase()), fallbackPhone: provider?.config?.fallback_phone ?? "" };
        if (active) { revision.current = data.find(row => row.provider_type === "whatsapp_waha")?.updated_at ?? null; setSaved(initial); setDraft(initial); setManual(providers.find(row => row.provider_type === "whatsapp_manual") ?? null); }
      } catch (e) { if (active) setError(message(e)); }
    })();
    return () => { active = false; };
  }, [db, school]);
  const dirty = !!draft && JSON.stringify(saved) !== JSON.stringify(draft);
  useWorkspaceGuard("whatsapp-school", busy, dirty);
  async function save() {
    if (!draft || !dirty || locked.current) return;
    locked.current = true; setBusy(true); setError(""); setNotice("");
    try {
      const res = await fetch(`/api/super-admin/escolas/${school}/providers`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ providerType: "whatsapp_waha", displayName: draft.displayName, dailyLimit: draft.dailyLimit, monthlyLimit: draft.monthlyLimit, fallbackPhone: draft.fallbackPhone, expected: revision.current }) });
      const result = await res.json();
      if (!res.ok || !result.ok) throw new Error(result.error || "Não foi possível guardar.");
      revision.current = result.revision;
      setSaved(draft); setNotice("Configuração guardada.");
    } catch(e) { setError(message(e)); }
    finally { locked.current = false; setBusy(false); }
  }
  return <section className={card}>
    <h3 className="text-base font-semibold">WAHA</h3>
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    {notice && <p role="status" className="text-sm text-klasse-green">{notice}</p>}
    {!draft && !error && <p role="status">A consultar…</p>}
    {draft && <>
      <p className="text-sm text-muted-foreground">WhatsApp automático · ligação experimental · {active ? "Transporte activo" : "Envio inactivo"}</p>
      <fieldset disabled={busy} className="grid gap-3 sm:grid-cols-2">
        <label className="space-y-1 text-sm">Nome<input className={field} maxLength={120} value={draft.displayName} onChange={e=>setDraft({...draft,displayName:e.target.value})}/></label>
        <p className="text-sm">Estado da ligação · {wahaLabels[draft.status]}</p>
        <label className="space-y-1 text-sm">Limite diário<input className={field} type="number" min={0} max={500} value={draft.dailyLimit} onChange={e=>setDraft({...draft,dailyLimit:Number(e.target.value)})}/></label>
        <label className="space-y-1 text-sm">Limite mensal<input className={field} type="number" min={0} max={5000} value={draft.monthlyLimit} onChange={e=>setDraft({...draft,monthlyLimit:Number(e.target.value)})}/></label>
        <p className="text-sm">Sessão · {draft.sessionName}</p>
        <label className="space-y-1 text-sm">Telefone alternativo<input className={field} type="tel" maxLength={40} value={draft.fallbackPhone} onChange={e=>setDraft({...draft,fallbackPhone:e.target.value})}/></label>
      </fieldset>
      <Button disabled={!dirty || busy || !draft.displayName.trim() || !Number.isInteger(draft.dailyLimit) || draft.dailyLimit<0 || draft.dailyLimit>500 || !Number.isInteger(draft.monthlyLimit) || draft.monthlyLimit<0 || draft.monthlyLimit>5000} onClick={()=>void save()}>{busy?"A guardar…":"Guardar"}</Button>
      <div className="border-t border-border pt-3 text-sm space-y-2"><p>WhatsApp manual · {manual ? wahaLabels[manual.status] : "Sem configuração registada"}</p>{manual&&<p className="text-muted-foreground">{manual.display_name} · {manual.daily_limit} mensagens/dia · {manual.monthly_limit} mensagens/mês</p>}</div>
    </>}
  </section>;
}

type AiSettings = { enabled: boolean; daily_limit: number; monthly_limit: number };
export function SchoolAiSettings({ school }: { school: string }) {
  const db = useMemo(() => createClient(), []);
  const [saved, setSaved] = useState<AiSettings | null>(null);
  const [features,setFeatures] = useState<Json>([...DEFAULT_AI_ALLOWED_FEATURES]);
  const [draft, setDraft] = useState<AiSettings | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const locked = useRef(false);
  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const { data, error } = await db.from("ai_school_settings").select("enabled,daily_limit,monthly_limit,allowed_features").eq("school_id",school).maybeSingle();
        if (error) throw new Error("Configuração de IA indisponível.");
        const initial = data ? {enabled:data.enabled,daily_limit:data.daily_limit,monthly_limit:data.monthly_limit} : {enabled:false,daily_limit:20,monthly_limit:500};
        if (active) {setSaved(initial);setDraft(initial);if(data)setFeatures(data.allowed_features);}
      } catch(e) {if(active)setError(message(e));}
    })();
    return () => { active=false; };
  }, [db,school]);
  const dirty=!!draft&&JSON.stringify(saved)!==JSON.stringify(draft);
  useWorkspaceGuard("ai-school",busy,dirty);
  async function save(next: AiSettings | null) {
    if(!next||!draft||locked.current)return;
    locked.current=true;setDraft({...draft,enabled:next.enabled});setBusy(true);setError("");setNotice("");
    try {
      const { error } = await db.from("ai_school_settings").upsert({school_id:school,...next,allowed_features:features,updated_at:new Date().toISOString()},{onConflict:"school_id"});
      if(error)throw new Error("Não foi possível guardar.");
      setSaved(next);setNotice("Configuração guardada.");
    } catch(e){setDraft(draft);setError(message(e));}
    finally{locked.current=false;setBusy(false);}
  }
  return <section className={card}>
    <h2 className="text-base font-semibold">KLASSE AI</h2>
    {error&&<p role="alert" className="text-sm text-destructive">{error}</p>}
    {notice&&<p role="status" className="text-sm text-klasse-green">{notice}</p>}
    {!draft&&!error&&<p role="status">A consultar…</p>}
    {draft&&<>
      <fieldset disabled={busy} className="space-y-3">
        <label className="flex items-center justify-between gap-3 text-sm">Activar assistente<input type="checkbox" checked={draft.enabled} className="size-5 accent-klasse-green" onChange={e=>void save(saved?{...saved,enabled:e.target.checked}:null)}/></label>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="space-y-1 text-sm">Limite diário<input className={field} type="number" min={0} value={draft.daily_limit} onChange={e=>setDraft({...draft,daily_limit:Number(e.target.value)})}/></label>
          <label className="space-y-1 text-sm">Limite mensal<input className={field} type="number" min={0} value={draft.monthly_limit} onChange={e=>setDraft({...draft,monthly_limit:Number(e.target.value)})}/></label>
        </div>
      </fieldset>
      {dirty&&<Button tone="gold" disabled={busy||!Number.isInteger(draft.daily_limit)||draft.daily_limit<0||!Number.isInteger(draft.monthly_limit)||draft.monthly_limit<0} onClick={()=>void save(draft)}>{busy?"A guardar…":"Guardar limites"}</Button>}
    </>}
  </section>;
}


export function InstitutionalEmailSettings() {
  const [data,setData]=useState<{provider:string;configured:boolean;from:string|null}|null>(null);
  const [error,setError]=useState("");
  const [attempt,setAttempt]=useState(0);
  useEffect(()=>{
    const controller=new AbortController();
    void(async()=>{
      try{
        const res=await fetch("/api/super-admin/mailer/settings",{cache:"no-store",signal:controller.signal});
        const result=await res.json();
        if(!res.ok||!result.ok)throw new Error("Não foi possível consultar o e-mail.");
        if(!controller.signal.aborted)setData(result.data);
      }catch(e){if(!controller.signal.aborted)setError(message(e));}
    })();
    return()=>controller.abort();
  },[attempt]);
  return <section className={card}>
    <h2 className="text-base font-semibold">E-mail institucional</h2>
    {error&&<p role="alert" className="text-sm text-destructive">{error} <button type="button" className="underline" onClick={()=>{setError("");setAttempt(v=>v+1);}}>Tentar novamente</button></p>}
    {!data&&!error&&<p role="status">A consultar…</p>}
    {data&&<dl className="grid gap-3 text-sm sm:grid-cols-2">
      <div><dt className="text-muted-foreground">Fornecedor</dt><dd>{data.provider}</dd></div>
      <div><dt className="text-muted-foreground">Estado</dt><dd>{data.configured?"Configurado por padrão":"Por configurar"}</dd></div>
      {data.from&&<div className="sm:col-span-2"><dt className="text-muted-foreground">Remetente</dt><dd>{data.from}</dd></div>}
    </dl>}
  </section>;
}
