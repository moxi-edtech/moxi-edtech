"use client";
import { useEffect, useMemo, useState } from "react";
import { Eye, Save, Settings2 } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { useWorkspaceGuard } from "@/components/super-admin/workspace-navigation";

type CommercialSettings = {
  banco: string;
  titular_conta: string;
  iban: string;
  numero_conta: string;
  kwik_chave: string;
  email_comercial: string;
  telefone_comercial: string;
  whatsapp_comercial: string;
  link_pagamento: string;
  lembrete_trial_template: string;
  lembrete_expirado_template: string;
  lembrete_onboarding_template: string;
  lembrete_inatividade_template: string;
  auto_reminders_enabled: boolean;
};

const emptySettings: CommercialSettings = {
  banco: "",
  titular_conta: "",
  iban: "",
  numero_conta: "",
  kwik_chave: "",
  email_comercial: "",
  telefone_comercial: "",
  whatsapp_comercial: "",
  link_pagamento: "",
  lembrete_trial_template: "",
  lembrete_expirado_template: "",
  lembrete_onboarding_template: "",
  lembrete_inatividade_template: "",
  auto_reminders_enabled: false,
};


export default function CommercialSettingsPanel() {
  const [settings,setSettings]=useState<CommercialSettings>(emptySettings);
  const [saved,setSaved]=useState<CommercialSettings|null>(null);
  const [saving,setSaving]=useState(false);
  const [previewOpen,setPreviewOpen]=useState(false);
  const [status,setStatus]=useState<{error:boolean;text:string}|null>(null);
  const dirty=!!saved&&JSON.stringify(settings)!==JSON.stringify(saved);
  useWorkspaceGuard("commercial-settings",saving,dirty);
  const notifySuccess=(text:string)=>setStatus({error:false,text});
  const notifyError=(text:string)=>setStatus({error:true,text});
  useEffect(()=>{
    const controller=new AbortController();
    void(async()=>{try{
      const res=await fetch("/api/super-admin/subscricoes/config",{cache:"no-store",signal:controller.signal});
      const json=await res.json();
      if(!res.ok||!json.ok||!json.item)throw new Error("Configuração comercial indisponível.");
      if(!controller.signal.aborted){const current={...emptySettings,...json.item};setSettings(current);setSaved(current);}
    }catch(e){if(!controller.signal.aborted)setStatus({error:true,text:e instanceof Error?e.message:"Configuração indisponível."});}})();
    return()=>controller.abort();
  },[]);
  const previewMessage = useMemo(() => {
    const days = 3;
    const paymentData = [
      settings.banco ? `Banco: ${settings.banco}` : "",
      settings.titular_conta ? `Titular: ${settings.titular_conta}` : "",
      settings.iban ? `IBAN: ${settings.iban}` : "",
      settings.numero_conta ? `Conta: ${settings.numero_conta}` : "",
      settings.kwik_chave ? `Kwik: ${settings.kwik_chave}` : "",
      settings.link_pagamento ? `Link: ${settings.link_pagamento}` : "",
    ].filter(Boolean).join(" | ") || "dados de pagamento ainda não configurados";
    return (settings.lembrete_trial_template || "Olá {{centro_nome}}, o trial termina em {{dias_restantes}} dia(s). Dados de pagamento: {{dados_pagamento}}")
      .split("{{centro_nome}}").join("Centro Exemplo")
      .split("{{dias_restantes}}").join(String(days))
      .split("{{dados_pagamento}}").join(paymentData)
      .split("{{email_comercial}}").join(settings.email_comercial)
      .split("{{telefone_comercial}}").join(settings.telefone_comercial)
      .split("{{whatsapp_comercial}}").join(settings.whatsapp_comercial)
      .split("{{link_pagamento}}").join(settings.link_pagamento)
      .split("{{dias_sem_onboarding}}").join("3")
      .split("{{progresso_onboarding}}").join("3/6")
      .split("{{etapas_pendentes}}").join("1. Turma em estado Aberto - Mudar o status de pelo menos uma turma para 'aberta'.\n2. Configuração Fiscal - Vincular o centro a uma empresa fiscal.")
      .split("{{dias_sem_acesso}}").join("5")
      .split("{{login_url}}").join("https://app.klasse.ao/login");
  }, [settings]);

  async function saveSettings() {
    if (!saved || saving || !dirty) return;
    setSaving(true);
    try {
      const res = await fetch("/api/super-admin/subscricoes/config", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ item: settings }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.ok) throw new Error(json?.error || "Falha ao guardar configuração");
      const current = { ...emptySettings, ...json.item };
      setSaved(current); setSettings(current);
      notifySuccess("Configuração comercial atualizada");
    } catch (error) {
      notifyError(error instanceof Error ? error.message : "Erro inesperado");
    } finally {
      setSaving(false);
    }
  }


  if(!saved)return <p role={status?"alert":"status"}>{status?.text||"A carregar dados comerciais…"}</p>;
  return (
        <section className="rounded-xl border border-border bg-card p-5 shadow-sm">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="flex items-center gap-2 text-base font-bold text-foreground">
                <Settings2 className="h-4 w-4 text-muted-foreground" />
                Dados comerciais
              </h2>
              <p className="mt-1 text-xs leading-5 text-muted-foreground">Dados usados em lembretes, emails e instruções de pagamento.</p>
            </div>
          </div>

          {previewOpen ? (
            <div className="mt-4 rounded-xl border border-emerald/20 bg-emerald/5 p-4">
              <p className="text-xs font-medium tracking-tight text-emerald">Preview do lembrete</p>
              <p className="mt-2 whitespace-pre-wrap text-sm leading-6 text-foreground">{previewMessage}</p>
            </div>
          ) : null}

          <fieldset disabled={saving} className="mt-6 space-y-4">
            <div className="rounded-xl border border-border bg-muted/50 p-4">
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-xs font-bold text-foreground">Automação de Lembretes</p>
                  <p className="text-xs text-muted-foreground">Trial, onboarding incompleto e centros sem acesso recente.</p>
                </div>
                <input 
                  type="checkbox" 
                  checked={settings.auto_reminders_enabled} 
                  onChange={(e) => setSettings(p => ({ ...p, auto_reminders_enabled: e.target.checked }))}
                  className="h-4 w-4 rounded border-border text-emerald focus:ring-emerald"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <Field label="Banco"><input className={inputClass} value={settings.banco} onChange={(e) => setSettings((p) => ({ ...p, banco: e.target.value }))} /></Field>
              <Field label="Número de conta"><input className={inputClass} value={settings.numero_conta} onChange={(e) => setSettings((p) => ({ ...p, numero_conta: e.target.value }))} /></Field>
            </div>
            <Field label="Titular"><input className={inputClass} value={settings.titular_conta} onChange={(e) => setSettings((p) => ({ ...p, titular_conta: e.target.value }))} /></Field>
            <Field label="IBAN"><input className={inputClass} value={settings.iban} onChange={(e) => setSettings((p) => ({ ...p, iban: e.target.value.toUpperCase() }))} /></Field>
            <Field label="Chave Kwik"><input className={inputClass} value={settings.kwik_chave} onChange={(e) => setSettings((p) => ({ ...p, kwik_chave: e.target.value }))} /></Field>
            
            <div className="h-px bg-muted" />
            
            <Field label="E-mail comercial"><input className={inputClass} value={settings.email_comercial} onChange={(e) => setSettings((p) => ({ ...p, email_comercial: e.target.value }))} /></Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Telefone"><input className={inputClass} value={settings.telefone_comercial} onChange={(e) => setSettings((p) => ({ ...p, telefone_comercial: e.target.value }))} /></Field>
              <Field label="WhatsApp"><input className={inputClass} value={settings.whatsapp_comercial} onChange={(e) => setSettings((p) => ({ ...p, whatsapp_comercial: e.target.value }))} /></Field>
            </div>
            <Field label="Link de pagamento"><input className={inputClass} value={settings.link_pagamento} onChange={(e) => setSettings((p) => ({ ...p, link_pagamento: e.target.value }))} /></Field>
            <Field label="Modelo trial"><textarea className={`${inputClass} min-h-24 resize-y`} value={settings.lembrete_trial_template} onChange={(e) => setSettings((p) => ({ ...p, lembrete_trial_template: e.target.value }))} /></Field>
            <Field label="Modelo expirado"><textarea className={`${inputClass} min-h-24 resize-y`} value={settings.lembrete_expirado_template} onChange={(e) => setSettings((p) => ({ ...p, lembrete_expirado_template: e.target.value }))} /></Field>
            <Field label="Modelo onboarding pendente"><textarea className={`${inputClass} min-h-24 resize-y`} value={settings.lembrete_onboarding_template} onChange={(e) => setSettings((p) => ({ ...p, lembrete_onboarding_template: e.target.value }))} /></Field>
            <Field label="Modelo inatividade"><textarea className={`${inputClass} min-h-24 resize-y`} value={settings.lembrete_inatividade_template} onChange={(e) => setSettings((p) => ({ ...p, lembrete_inatividade_template: e.target.value }))} /></Field>
          </fieldset>

          {status&&<p role={status.error?"alert":"status"} className={status.error?"text-destructive text-sm":"text-klasse-green text-sm"}>{status.text}</p>}
          <div className="mt-6 grid gap-2 sm:grid-cols-2">
            <Button variant="secondary" onClick={() => setPreviewOpen((current) => !current)}>
              <Eye className="mr-2 h-4 w-4" />
              Preview
            </Button>
            <Button className="shadow-sm " onClick={saveSettings} disabled={saving || !dirty}>
              <Save className="mr-2 h-4 w-4" />
              {saving ? "A guardar..." : "Guardar"}
            </Button>
          </div>
        </section>
  );
}
const inputClass = "w-full rounded-xl border border-border bg-muted px-3 py-2 text-sm outline-none focus:border-emerald focus:bg-card";

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block space-y-1.5">
      <span className="ml-1 text-xs font-medium tracking-tight text-muted-foreground">{label}</span>
      {children}
    </label>
  );
}

