"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/Button";
import { useWorkspaceGuard } from "@/components/super-admin/workspace-navigation";

type Transport = "connect" | "external";
type Provider = { code: string; label: string; accountLabel: string; secretLabel: string };
type Saved = {
  school_id: string; transport: Transport; modem_bound: boolean; revision: number;
  external: { provider: string; account: string; sender: string; refused: boolean } | null;
  usage: { sent: number; delivered: number; failed: number; without_cost: number; costs: { currency: string; total: number }[] };
};
const endpoint = "/api/super-admin/klasse-connect/transport";
const field = "w-full min-h-10 rounded-xl border border-input bg-background px-3 py-2 text-sm";
const empty = { provider: "", account: "", sender: "", secret: "" };
const choices: [Transport, string, string][] = [
  ["connect", "Modem da escola", "Envia pelo cartão SIM da escola."],
  ["external", "Fornecedor externo", "Envia pela conta da escola no fornecedor."],
];

export function SmsTransportSettings({ school }: { school: string }) {
  const [saved, setSaved] = useState<Saved | null>(null);
  const [providers, setProviders] = useState<Provider[]>([]);
  const [available, setAvailable] = useState(false);
  const [view, setView] = useState<Transport>("connect");
  const [draft, setDraft] = useState(empty);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [reload, setReload] = useState(0);
  const lock = useRef(false);

  type Answer = { data: Saved; providers: Provider[]; available: boolean };
  function apply(answer: Answer) {
    setSaved(answer.data); setProviders(answer.providers); setAvailable(answer.available);
    const external = answer.data.external;
    setDraft({ provider: external?.provider ?? answer.providers[0]?.code ?? "", account: external?.account ?? "", sender: external?.sender ?? "", secret: "" });
  }
  useEffect(() => {
    const controller = new AbortController();
    void (async () => {
      try {
        const response = await fetch(`${endpoint}?${new URLSearchParams({ school })}`, { cache: "no-store", signal: controller.signal });
        const result = await response.json();
        if (!response.ok || !result.ok || result.data?.school_id !== school) throw new Error(result.error || "Configuração indisponível.");
        if (!controller.signal.aborted) { apply(result); setView(result.data.transport); setError(""); }
      } catch (e) { if (!controller.signal.aborted) setError(e instanceof Error ? e.message : "Configuração indisponível."); }
    })();
    return () => controller.abort();
  }, [school, reload]);

  const external = saved?.external ?? null;
  const provider = providers.find((item) => item.code === draft.provider);
  const dirty = !!saved && (draft.account !== (external?.account ?? "") || draft.sender !== (external?.sender ?? "") || draft.provider !== (external?.provider ?? providers[0]?.code ?? "") || !!draft.secret);
  const complete = !!draft.provider && !!draft.account.trim() && !!draft.sender.trim() && (!!draft.secret || (!!external && draft.account === external.account));
  useWorkspaceGuard("sms-transport", !!busy, dirty);

  async function run(action: "test" | "configure" | "select", extra: object, done: string) {
    if (!saved || lock.current) return;
    lock.current = true; setBusy(action); setError(""); setNotice("");
    try {
      const response = await fetch(endpoint, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action, school, revision: saved.revision, ...extra }) });
      const result = await response.json();
      if (!response.ok || !result.ok) throw new Error(result.error || "Não foi possível concluir.");
      if (result.data) apply(result);
      setNotice(done);
    } catch (e) { setError(e instanceof Error ? e.message : "Não foi possível concluir."); }
    finally { lock.current = false; setBusy(""); }
  }
  const connection = { provider: draft.provider, account: draft.account.trim(), sender: draft.sender.trim(), secret: draft.secret };
  const set = (key: keyof typeof empty) => (event: { target: { value: string } }) => { setDraft((value) => ({ ...value, [key]: event.target.value })); setNotice(""); setError(""); };
  const status = !saved ? "" : saved.transport === "connect"
    ? saved.modem_bound ? "Modem da escola em uso" : "A aguardar associação do modem"
    : external?.refused ? "O fornecedor recusou a ligação. Envios parados." : "Fornecedor externo em uso";

  return <section className="space-y-4 rounded-xl border border-border bg-card p-4">
    <h2 className="text-base font-semibold text-foreground">SMS · Ligação</h2>
    {error && <p role="alert" className="text-sm text-destructive">{error} {!saved && <button type="button" className="underline" onClick={() => { setError(""); setReload((value) => value + 1); }}>Tentar novamente</button>}</p>}
    {notice && <p role="status" className="text-sm text-klasse-green">{notice}</p>}
    {!saved && !error && <p role="status" className="text-sm text-muted-foreground">A carregar…</p>}
    {saved && <>
      <p className={`text-sm ${external?.refused && saved.transport === "external" ? "text-destructive" : "text-muted-foreground"}`}>{status}</p>
      <fieldset disabled={!!busy} className="grid gap-2 sm:grid-cols-2">
        <legend className="sr-only">Como enviar SMS</legend>
        {choices.map(([value, label, hint]) => <label key={value} className={`flex min-h-12 cursor-pointer items-start gap-3 rounded-xl border p-3 text-sm ${view === value ? "border-klasse-gold bg-klasse-gold/10" : "border-border"}`}>
          <input type="radio" name="sms-transport" className="mt-1 accent-klasse-gold" checked={view === value} onChange={() => { setView(value); setNotice(""); setError(""); }} />
          <span><span className="font-medium">{label}</span><span className="block text-xs text-muted-foreground">{hint}</span></span>
        </label>)}
      </fieldset>
      {view === "external" && <>
        <fieldset disabled={!!busy} className="grid gap-3 sm:grid-cols-2">
          <label className="space-y-1 text-sm">Fornecedor<select className={field} value={draft.provider} onChange={set("provider")}>{providers.map((item) => <option key={item.code} value={item.code}>{item.label}</option>)}</select></label>
          <label className="space-y-1 text-sm">Remetente<input className={field} maxLength={34} value={draft.sender} placeholder="Nome ou número" onChange={set("sender")} /></label>
          <label className="space-y-1 text-sm">{provider?.accountLabel ?? "Conta"}<input className={field} maxLength={80} autoComplete="off" value={draft.account} onChange={set("account")} /></label>
          <label className="space-y-1 text-sm">{provider?.secretLabel ?? "Chave"}<input className={field} type="password" maxLength={4096} autoComplete="new-password" value={draft.secret} placeholder={external ? "Guardada. Introduzir para alterar" : "Introduzir chave"} onChange={set("secret")} /></label>
        </fieldset>
        {saved.usage.sent > 0 && <p className="text-sm text-muted-foreground">Últimos 30 dias: {saved.usage.sent} aceites · {saved.usage.delivered} entregues · {saved.usage.failed} não entregues
          {saved.usage.costs.map((cost) => ` · ${new Intl.NumberFormat("pt-PT", { style: "currency", currency: cost.currency, maximumFractionDigits: 4 }).format(cost.total)}`).join("")}
          {saved.usage.without_cost > 0 && ` · ${saved.usage.without_cost} sem custo confirmado`}</p>}
        {!available && <p className="text-sm text-muted-foreground">O envio externo ainda não está disponível na plataforma.</p>}
      </>}
      <div className="flex flex-wrap gap-2">
        {view === "external" && <>
          <Button variant="outline" disabled={!!busy || !complete} loading={busy === "test"} onClick={() => void run("test", connection, "Ligação verificada. Nenhum SMS enviado.")}>Testar ligação</Button>
          <Button variant={external && !dirty ? "outline" : "default"} tone={external && !dirty ? undefined : "gold"} disabled={!!busy || !complete || (!dirty && !external?.refused)} loading={busy === "configure"} onClick={() => void run("configure", connection, "Ligação verificada e guardada.")}>Guardar ligação</Button>
        </>}
        {view !== saved.transport && <Button tone="gold" disabled={!!busy || (view === "external" && (!external || external.refused || dirty || !available))} loading={busy === "select"}
          onClick={() => void run("select", { transport: view }, view === "external" ? "Os próximos SMS saem pelo fornecedor externo." : "Os próximos SMS saem pelo modem da escola.")}>{view === "external" ? "Usar fornecedor externo" : "Usar modem da escola"}</Button>}
      </div>
    </>}
  </section>;
}
