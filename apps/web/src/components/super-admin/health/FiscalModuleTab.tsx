"use client";

import { useEffect, useRef, useState } from "react";
import { FileCheck2, PlayCircle, RefreshCw, Unlock } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { useWorkspaceGuard } from "@/components/super-admin/workspace-navigation";
import { fieldControlClass, fieldFocusClass } from "@/components/ui/fieldStyles";
import { angolaDate } from "@/lib/financeiro/payment-priority";

type Amount = { count: number; total: string };
type Entitlement = { status: "active" | "suspended"; contract_reference: string; valid_from: string; valid_until: string | null; revision: number; effective: boolean };
type Rule = { id: string; service_key: string; tax_rate: number; exemption_code: string | null; legal_basis: string; evidence_reference: string; effective_from: string; effective_to: string | null };
type Exception = { payment_id: string; date: string; amount: string; bucket: string; code: string | null; service_key: string | null };
type Snapshot = {
  empresa_id: string | null; fiscal_active: boolean; shared: boolean; entitlement: Entitlement | null; rules: Rule[]; services: { key: string; name: string }[]; worker_enabled: boolean;
  report: { ledger: Amount; buckets: Record<string, Amount>; exceptions: Exception[] };
  documents: { provider_name: string; document_type: string; simulated: boolean; agt_status: string; count: number; net: string; tax: string; total: string }[];
  pending_credits: { id: string; payment_id: string; blocked_code: string | null; created_at: string }[];
  history: { action_id: string; actor_id: string; created_at: string; request: { action: string; reason: string } }[];
};
type Action = "entitlement_set" | "tax_rule_publish" | "held_release";
type Command = { escolaId: string; key: string; action: Action; payload: Record<string, unknown>; reason: string };

const url = "/api/super-admin/fiscal/modulo";
const field = fieldControlClass + " " + fieldFocusClass;
const box = "rounded-xl border border-border p-3";
const actionLabels: Record<Action, string> = { entitlement_set: "Subscrição do módulo", tax_rule_publish: "Regra de imposto", held_release: "Libertar pagamento retido" };
const buckets: readonly [string, string][] = [
  ["documented", "Com documento"], ["pending", "Em processamento"], ["held", "Retidos"],
  ["failed", "Falhados"], ["uncovered", "Sem pedido fiscal"], ["resettled", "Pagos após estorno"],
];
const codes: Record<string, string> = {
  TAX_RULE_MISSING: "Falta a regra de imposto do serviço", SERVICE_UNIDENTIFIED: "Serviço não identificado", AMOUNT_INVALID: "Valor inválido",
  SETTLED_AGAIN_AFTER_VOID: "Voltou a ser liquidado depois do estorno", ORIGINAL_UNRESOLVED: "Aguarda o resultado do documento original",
  PLUG_WITHOUT_CREDIT_NOTE: "Este fornecedor não emite notas de crédito pela ligação. Trate directamente com ele",
  ORIGINAL_CONNECTION_INACTIVE: "O fornecedor do documento original está inactivo",
};
const kz = (value: string) => Number(value).toLocaleString("pt-AO", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + " Kz";

export function FiscalModuleTab({ school, connectionRevision = 0, onChanged }: { school: string; connectionRevision?: number; onChanged?: () => void }) {
  const today = angolaDate();
  const [from, setFrom] = useState(today.slice(0, 8) + "01");
  const [to, setTo] = useState(today);
  const [range, setRange] = useState({ from: today.slice(0, 8) + "01", to: today });
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [revision, setRevision] = useState(0);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [readError, setReadError] = useState("");
  const readFailed = !!readError;
  const busy = loading || saving;
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [form, setForm] = useState<{ action: Action; paymentId?: string; expectedRevision: number } | null>(null);
  const [values, setValues] = useState<Record<string, string>>({});
  const [reason, setReason] = useState("");
  // Kept until the server answers, so that a lost answer is recovered with the same key.
  const [pending, setPending] = useState<Command | null>(null);
  const submitting = useRef(false);

  useEffect(() => {
    const ctrl = new AbortController();
    setReadError("");
    if (!school) return;
    setLoading(true);
    void (async () => {
      try {
        const res = await fetch(`${url}?${new URLSearchParams({ escolaId: school, ...range })}`, { cache: "no-store", signal: ctrl.signal });
        const body = await res.json();
        if (!res.ok || !body.ok) throw Error(body.error ?? "Dados indisponíveis.");
        if (!ctrl.signal.aborted) {
          if (!body.data.empresa_id && (form || pending)) {
            setReadError("A associação fiscal mudou. Reveja a decisão antes de continuar.");
          } else { setSnapshot(body.data); setReadError(""); }
        }
      } catch (e) {
        if (!ctrl.signal.aborted) { setReadError(e instanceof Error ? e.message : "Dados indisponíveis."); }
      } finally {
        if (!ctrl.signal.aborted) setLoading(false);
      }
    })();
    return () => ctrl.abort();
  // Keep the command/draft at request start; opening a form must not trigger a read.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [school, range, revision, connectionRevision]);

  function open(action: Action, paymentId?: string, serviceKey?: string) {
    if (pending || busy || readFailed) return;
    const ent = snapshot?.entitlement;
    setValues(action === "entitlement_set"
      ? { status: ent?.status ?? "active", contract_reference: ent?.contract_reference ?? "", valid_from: ent?.valid_from ?? today, valid_until: ent?.valid_until ?? "" }
      : action === "tax_rule_publish" ? { service_key: serviceKey ?? "", tax_rate: "", exemption_code: "", legal_basis: "", evidence_reference: "", effective_from: today } : {});
    setReason(""); setError(""); setNotice(""); setForm({ action, paymentId, expectedRevision: snapshot?.entitlement?.revision ?? 0 });
  }
  const set = (key: string) => (e: { target: { value: string } }) => setValues(v => ({ ...v, [key]: e.target.value }));
  const get = (key: string) => (values[key] ?? "").trim();
  const zeroRate = /^0([.,]0{1,2})?$/.test(get("tax_rate"));

  function payload(): Record<string, unknown> {
    if (form?.action === "entitlement_set") return {
      status: get("status"), contract_reference: get("contract_reference"), valid_from: get("valid_from"),
      valid_until: get("valid_until") || null, expected_revision: form.expectedRevision,
    };
    if (form?.action === "tax_rule_publish") return {
      service_key: values.service_key, tax_rate: get("tax_rate").replace(",", "."),
      exemption_code: zeroRate ? get("exemption_code").toUpperCase() : null,
      legal_basis: get("legal_basis"), evidence_reference: get("evidence_reference"), effective_from: get("effective_from"),
    };
    return { payment_id: form?.paymentId };
  }
  const complete = !form ? false
    : form.action === "entitlement_set" ? Boolean(get("contract_reference") && get("valid_from"))
    : form.action === "tax_rule_publish" ? Boolean(get("tax_rate") && get("legal_basis") && get("evidence_reference") && get("effective_from")
        && get("service_key") && (!zeroRate || get("exemption_code")))
    : true;

  async function submit() {
    if (submitting.current || loading || (!pending && readFailed) || !form || !snapshot || !complete || reason.trim().length < 10) return;
    const body: Command = pending ?? { escolaId: school, key: crypto.randomUUID(), action: form.action, payload: payload(), reason: reason.trim() };
    submitting.current = true; setPending(body); setSaving(true); setError("");
    try {
      const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), cache: "no-store" });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        setError(data.error ?? "Não foi possível concluir.");
        // Refused: nothing was written, so the values can be corrected and sent as a new decision.
        if (res.status >= 400 && res.status < 500) setPending(null);
        return;
      }
      setPending(null); setForm(null); setNotice("Configuração guardada."); setLoading(true); setRevision(v => v + 1);
      if (body.action !== "held_release") onChanged?.();
    } catch {
      setError("Sem confirmação. Repita a mesma decisão para recuperar o resultado.");
    } finally {
      submitting.current = false; setSaving(false);
    }
  }

  async function processBatch() {
    if (submitting.current || busy || readFailed) return;
    submitting.current = true; setSaving(true); setError(""); setNotice("");
    try {
      const res = await fetch(url + "/processar", { method: "POST", cache: "no-store" });
      const data = await res.json();
      if (!res.ok || !data.ok) throw Error(data.error ?? "Não foi possível pedir o processamento.");
      setNotice("Processamento simulado pedido. Actualize dentro de momentos para ver o resultado.");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Não foi possível pedir o processamento.");
    } finally {
      submitting.current = false; setSaving(false);
    }
  }

  // One name for a service everywhere: the school's own catalogue.
  const serviceName = (key: string) => snapshot?.services.find(x => x.key === key)?.name ?? key;
  const locked = busy || readFailed || !!form || !!pending;
  const ent = snapshot?.entitlement;
  const editing = !!pending || busy;

  useWorkspaceGuard("fiscal-module", !!pending || saving, !!form);
  if (snapshot && !snapshot.empresa_id && !error && !readError) return null;
  return <section className="space-y-4 rounded-xl border border-border bg-card p-4">
    <div className="flex items-center justify-between gap-2">
      <h2 className="flex items-center gap-2 font-semibold text-foreground"><FileCheck2 className="h-4 w-4" /> Subscrição e impostos</h2>
      <span className="rounded-full bg-muted px-3 py-1 text-xs">Teste</span>
    </div>
    {loading && !pending && <p role="status" className="text-sm text-muted-foreground">{snapshot ? "A actualizar dados…" : "A consultar…"}</p>}
    {snapshot && !snapshot.empresa_id && <p className="text-sm">Escola sem vínculo fiscal primário. A associação de entidade fiscal aguarda configuração.</p>}

    {snapshot?.empresa_id && <>
      <div className={box + " flex flex-wrap items-center justify-between gap-2"}>
        <div className="min-w-0">
          <p className="font-medium">{snapshot.fiscal_active ? "Fiscal activo" : "Fiscal inactivo"}</p>
          <p className="text-sm">{!ent ? "Sem subscrição" : ent.effective ? "Módulo contratado" : ent.status === "suspended" ? "Módulo suspenso" : "Fora do período contratado"}</p>
          {ent?.effective && !snapshot.fiscal_active && <p className="text-xs text-muted-foreground">Falta activar a ligação ao fornecedor, acima.</p>}
          <p className="break-words text-xs text-muted-foreground">{ent
            ? `${ent.contract_reference} · ${ent.valid_from} a ${ent.valid_until ?? "sem fim"}`
            : "Os pagamentos continuam normais e geram apenas o recibo operacional."}</p>
        </div>
        <Button variant="outline" size="sm" disabled={locked} onClick={() => open("entitlement_set")}>{ent ? "Alterar" : "Registar subscrição"}</Button>
      </div>

      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold">Regras de imposto</h3>
          <Button variant="outline" size="sm" disabled={locked || snapshot.shared} onClick={() => open("tax_rule_publish")}>Publicar regra</Button>
        </div>
        {snapshot.shared && <p className="text-sm text-muted-foreground">Empresa fiscal partilhada por várias escolas: as regras não podem ser alteradas a partir de uma só.</p>}
        {snapshot.rules.length === 0 && <p className="text-sm text-muted-foreground">Sem regras. Os pagamentos de uma escola subscrita ficam retidos até serem classificados.</p>}
        {snapshot.rules.map(r => <div key={r.id} className={box}>
          <p className="text-sm font-medium">{serviceName(r.service_key)} · {r.tax_rate}%{r.exemption_code ? ` · ${r.exemption_code}` : ""}</p>
          <p className="break-words text-xs text-muted-foreground">{r.effective_from} a {r.effective_to ?? "sem fim"} · {r.legal_basis} · Prova: {r.evidence_reference}</p>
        </div>)}
      </div>

      {form && <div className={box + " space-y-3"}>
        <h3 className="font-semibold">{actionLabels[form.action]}</h3>
        <fieldset disabled={editing} className="grid gap-2 sm:grid-cols-2">
          {form.action === "entitlement_set" && <>
            <label className="space-y-1 text-sm">Estado<select className={field} value={values.status} onChange={set("status")}><option value="active">Activa</option><option value="suspended">Suspensa</option></select></label>
            <label className="space-y-1 text-sm">Referência do contrato<input className={field} maxLength={200} value={values.contract_reference} onChange={set("contract_reference")} /></label>
            <label className="space-y-1 text-sm">Início<input type="date" className={field} value={values.valid_from} onChange={set("valid_from")} /></label>
            <label className="space-y-1 text-sm">Fim (opcional)<input type="date" className={field} value={values.valid_until} min={values.valid_from} onChange={set("valid_until")} /></label>
          </>}
          {form.action === "tax_rule_publish" && <>
            <label className="space-y-1 text-sm">Serviço ou artigo do catálogo da escola<select className={field} value={values.service_key} onChange={set("service_key")}>
              <option value="">Seleccionar</option>{snapshot.services.map(x => <option key={x.key} value={x.key}>{x.name}{x.key.startsWith("artigo:") ? " (artigo)" : ""}</option>)}
            </select></label>
            <label className="space-y-1 text-sm">Taxa (%)<input inputMode="decimal" className={field} maxLength={6} value={values.tax_rate} onChange={set("tax_rate")} /></label>
            {zeroRate && <label className="space-y-1 text-sm">Código de isenção<input className={field} maxLength={3} placeholder="Ex.: M21" value={values.exemption_code} onChange={set("exemption_code")} /></label>}
            <label className="space-y-1 text-sm">Base legal<input className={field} maxLength={500} value={values.legal_basis} onChange={set("legal_basis")} /></label>
            <label className="space-y-1 text-sm">Referência da prova<input className={field} maxLength={500} value={values.evidence_reference} onChange={set("evidence_reference")} /></label>
            <label className="space-y-1 text-sm">Em vigor desde<input type="date" className={field} value={values.effective_from} onChange={set("effective_from")} /></label>
          </>}
          {form.action === "held_release" && <p className="break-all text-xs text-muted-foreground sm:col-span-2">{form.paymentId}</p>}
          <label className="space-y-1 text-sm sm:col-span-2">Motivo (mínimo 10 caracteres)<textarea className={field} maxLength={500} value={reason} onChange={e => setReason(e.target.value)} /></label>
        </fieldset>
        <div className="flex gap-2">
          <Button disabled={busy || (!pending && readFailed) || !complete || reason.trim().length < 10} onClick={() => void submit()}>{pending ? "Repetir decisão" : "Confirmar"}</Button>
          <Button variant="outline" disabled={editing} onClick={() => setForm(null)}>Cancelar</Button>
        </div>
      </div>}

      <details className={box}>
        <summary className="cursor-pointer text-sm font-medium">Acompanhar pagamentos e documentos</summary>
        <div className="mt-3 space-y-3">
    <div className="flex flex-wrap items-end gap-2">
      <label className="space-y-1 text-sm">De<input aria-label="De" type="date" className={field} value={from} max={to} disabled={editing} onChange={e => setFrom(e.target.value)} /></label>
      <label className="space-y-1 text-sm">Até<input aria-label="Até" type="date" className={field} value={to} min={from} disabled={editing} onChange={e => setTo(e.target.value)} /></label>
      <Button variant="outline" disabled={!school || editing || !!form || !from || !to || from > to} onClick={() => { setNotice(""); setError(""); setLoading(true); if(from===range.from&&to===range.to)setRevision(v=>v+1);else setRange({from,to}); }}><RefreshCw className="h-4 w-4" /> Actualizar período</Button>
    </div>

        <h3 className="text-sm font-semibold">Pagamentos do período: {snapshot.report.ledger.count} · {kz(snapshot.report.ledger.total)}</h3>
        <div className="grid grid-cols-2 gap-2 md:grid-cols-3">{buckets.map(([key, label]) => <div key={key} className={box}>
          <p className="text-xs text-muted-foreground">{label}</p>
          <p className="text-lg font-semibold tabular-nums">{snapshot.report.buckets[key]?.count ?? 0}</p>
          <p className="text-xs tabular-nums text-muted-foreground">{kz(snapshot.report.buckets[key]?.total ?? "0")}</p>
        </div>)}</div>
        {snapshot.report.exceptions.length > 0 && <details className={box} open>
          <summary className="cursor-pointer text-sm font-medium">Pagamentos a rever (até 50)</summary>
          <ul className="mt-2 space-y-2">{snapshot.report.exceptions.map(x => <li key={x.payment_id} className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-2 text-sm">
            <div className="min-w-0">
              <p className="tabular-nums">{x.date} · {kz(x.amount)}</p>
              <p className="break-words text-xs text-muted-foreground">{buckets.find(([k]) => k === x.bucket)?.[1]}{x.code ? ` · ${codes[x.code] ?? x.code}` : ""}{x.service_key ? ` · ${serviceName(x.service_key)}` : ""}</p>
              <p className="break-all text-xs text-muted-foreground">{x.payment_id}</p>
            </div>
            {x.code === "TAX_RULE_MISSING" && x.service_key && <Button variant="outline" size="sm" disabled={locked || snapshot.shared} onClick={() => open("tax_rule_publish", undefined, x.service_key!)}>Publicar regra</Button>}
            {x.bucket === "held" && <Button variant="outline" size="sm" disabled={locked} onClick={() => open("held_release", x.payment_id)}><Unlock className="h-4 w-4" /> Libertar</Button>}
          </li>)}</ul>
        </details>}
        {snapshot.pending_credits.length > 0 && <div className={box}>
          <p className="text-sm font-medium">Notas de crédito por emitir</p>
          {snapshot.pending_credits.map(c => <p key={c.id} className="break-all text-xs text-muted-foreground">{c.payment_id} · {codes[c.blocked_code ?? ""] ?? "Aguarda processamento"}</p>)}
        </div>}
        {snapshot.documents.map(d => <p key={d.provider_name + d.document_type + d.simulated + d.agt_status} className="text-sm tabular-nums">
          {d.provider_name} · {d.document_type}: {d.count} · base {kz(d.net)} · imposto {kz(d.tax)} · total {kz(d.total)}
          <span className="text-muted-foreground"> · {d.simulated ? "simulação, sem valor fiscal" : d.agt_status === "accepted" ? "aceite pela AGT" : "sem confirmação da AGT"}</span>
        </p>)}
        <Button variant="outline" disabled={locked || !snapshot.worker_enabled} onClick={() => void processBatch()}><PlayCircle className="h-4 w-4" /> Processar simulação</Button>
        {!snapshot.worker_enabled && <p className="text-xs text-muted-foreground">Processamento simulado desligado neste ambiente.</p>}
      </div>
      </details>

      <details className={box}>
        <summary className="cursor-pointer text-sm font-medium">Histórico de decisões (20 últimas)</summary>
        <div className="mt-2 space-y-2">{snapshot.history.map(h => <div key={h.action_id} className="break-words border-b border-border pb-2 text-xs">
          <p className="font-medium">{actionLabels[h.request.action as Action] ?? h.request.action} · {new Date(h.created_at).toLocaleString("pt-AO")}</p>
          <p>{h.request.reason}</p><p className="text-muted-foreground">Actor: {h.actor_id}</p>
        </div>)}</div>
      </details>
    </>}
    {notice && <p role="status" className="text-sm text-foreground">{notice}</p>}
    {readError && <p role="alert" className="text-sm text-foreground">{readError} {!loading&&<button type="button" className="underline" onClick={()=>{setLoading(true);setRevision(v=>v+1);}}>Tentar novamente</button>}</p>}
    {error && <p role="alert" className="text-sm text-foreground">{error}</p>}
  </section>;
}
