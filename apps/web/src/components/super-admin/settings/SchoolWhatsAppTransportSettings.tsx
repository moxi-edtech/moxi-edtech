"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/Button";
import { useWorkspaceGuard } from "@/components/super-admin/workspace-navigation";
import { SchoolWhatsAppSettings } from "@/components/super-admin/settings/SchoolServiceSettings";
import { SchoolMetaSettings } from "@/components/super-admin/settings/SchoolMetaSettings";

type Transport = "whatsapp_waha" | "whatsapp_meta";
type Uncertain = { id: string; queue: "communication" | "notifications"; since: string };
type State = {
  activeTransport: Transport | null;
  waha: { configured: boolean; status: string; active: boolean } | null;
  meta: {
    configured: boolean; active: boolean; revision: number;
    webhookSecretConfigured: boolean;
    connection: { state: string; approvedUtilityTemplates?: unknown[] };
  } | null;
  uncertain: Uncertain[];
  uncertainCount: number;
};

const field = "w-full min-h-10 rounded-xl border border-input bg-background px-3 py-2 text-sm";
const label: Record<Transport, string> = {
  whatsapp_waha: "WAHA",
  whatsapp_meta: "WhatsApp Business",
};

/**
 * Um só lugar por escola: escolher WAHA ou WhatsApp Business, configurar,
 * testar e activar/desactivar. Só um transporte activo de cada vez; os
 * painéis ficam montados ao trocar de escolha.
 */
export function SchoolWhatsAppTransportSettings({ school }: { school: string }) {
  const [state, setState] = useState<State | null>(null);
  const [choice, setChoice] = useState<Transport>("whatsapp_waha");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [providerIds, setProviderIds] = useState<Record<string, string>>({});
  const lock = useRef(false);
  const url = "/api/super-admin/escolas/" + school + "/whatsapp-transport";
  useWorkspaceGuard("whatsapp-transport-school", busy, Boolean(reason));

  const refresh = useCallback(async () => {
    const res = await fetch(url, { cache: "no-store" });
    const result = await res.json();
    if (!res.ok || !result.ok) throw new Error(result.error || "Transporte indisponível.");
    setState(result.data);
    return result.data as State;
  }, [url]);

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const data = await refresh();
        if (active && data.activeTransport) setChoice(data.activeTransport);
      } catch (e) {
        if (active) setError(e instanceof Error ? e.message : "Transporte indisponível.");
      }
    })();
    return () => { active = false; };
  }, [refresh]);

  const refreshQuiet = useCallback(() => {
    void refresh().catch(() => undefined);
  }, [refresh]);

  async function act(body: Record<string, unknown>, done: string) {
    if (lock.current || reason.trim().length < 10) return;
    lock.current = true; setBusy(true); setError(""); setNotice("");
    try {
      const res = await fetch(url, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...body, reason }),
      });
      const result = await res.json();
      if (!res.ok || !result.ok) throw new Error(result.error || "Não foi possível concluir.");
      setReason("");
      await refresh();
      setNotice(done);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Não foi possível concluir.");
    } finally {
      lock.current = false; setBusy(false);
    }
  }

  const active = state?.activeTransport ?? null;
  const metaReady = Boolean(state?.meta?.webhookSecretConfigured
    && state.meta.connection.state === "verified"
    && (state.meta.connection.approvedUtilityTemplates?.length ?? 0) > 0);
  const wahaReady = state?.waha?.status === "connected";
  const canActivate = choice === "whatsapp_meta" ? metaReady : wahaReady;

  return <section className="space-y-4">
    <div className="rounded-xl border border-border bg-card p-4 space-y-4">
      <h2 className="text-base font-semibold">WhatsApp da escola</h2>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      {notice && <p role="status" className="text-sm text-klasse-green">{notice}</p>}
      {!state && !error && <p role="status">A consultar…</p>}
      {state && <>
        <p className="text-sm text-muted-foreground">
          {active ? "A enviar por " + label[active] : "Nenhum transporte activo"}
        </p>
        <div className="flex flex-wrap gap-2" role="group" aria-label="Transporte WhatsApp">
          {(Object.keys(label) as Transport[]).map((transport) =>
            <Button key={transport} variant={choice === transport ? "default" : "outline"}
              aria-pressed={choice === transport}
              onClick={() => setChoice(transport)}>
              {label[transport]}{active === transport ? " · activo" : ""}
            </Button>)}
        </div>
        {choice !== active && !canActivate && <p className="text-sm">
          {choice === "whatsapp_meta"
            ? "Configure, guarde o segredo da aplicação e teste a ligação com um modelo Utility aprovado para activar."
            : "Ligue a sessão WAHA para activar."}
        </p>}
        <label className="text-sm space-y-1 block">Motivo da activação ou desactivação
          <input className={field} maxLength={500} value={reason}
            onChange={(e) => setReason(e.target.value)} />
        </label>
        <div className="flex flex-wrap gap-2">
          {choice !== active &&
            <Button disabled={busy || !canActivate || reason.trim().length < 10}
              onClick={() => void act({
                action: "activate", transport: choice, expectedActive: active,
                revision: choice === "whatsapp_meta" ? state.meta?.revision : null,
              }, label[choice] + " activo. As próximas mensagens usam este transporte.")}>
              Activar {label[choice]}
            </Button>}
          {active &&
            <Button variant="outline" disabled={busy || reason.trim().length < 10}
              onClick={() => void act(
                { action: "deactivate", expectedActive: active },
                "Transporte desactivado. As mensagens ficam na fila.")}>
              Desactivar
            </Button>}
        </div>
        {state.uncertainCount > 0 && <div className="border-t border-border pt-3 space-y-3">
          <p className="text-sm font-medium">
            {state.uncertainCount} {state.uncertainCount === 1 ? "mensagem" : "mensagens"} por confirmar
          </p>
          <p className="text-sm text-muted-foreground">
            O envio pode ter sido aceite pela Meta. Não serão reenviadas;
            confirme no painel da Meta e registe o resultado.
          </p>
          {state.uncertain.map((item) =>
            <div key={item.queue + item.id} className="flex flex-wrap items-end gap-2">
              <label className="text-sm space-y-1 grow min-w-52">ID da mensagem na Meta
                <input className={field} value={providerIds[item.id] ?? ""}
                  onChange={(e) => setProviderIds({ ...providerIds, [item.id]: e.target.value })} />
              </label>
              <Button variant="outline" disabled={busy || reason.trim().length < 10 || !providerIds[item.id]?.trim()}
                onClick={() => void act({
                  action: "reconcile", queue: item.queue, id: item.id,
                  resolution: "sent", providerMessageId: providerIds[item.id],
                }, "Mensagem confirmada como enviada.")}>
                Foi enviada
              </Button>
              <Button variant="outline" disabled={busy || reason.trim().length < 10}
                onClick={() => void act({
                  action: "reconcile", queue: item.queue, id: item.id, resolution: "failed",
                }, "Mensagem registada como não enviada.")}>
                Não foi enviada
              </Button>
            </div>)}
        </div>}
      </>}
    </div>
    <div hidden={choice !== "whatsapp_waha"}>
      <SchoolWhatsAppSettings school={school} active={active === "whatsapp_waha"} />
    </div>
    <div hidden={choice !== "whatsapp_meta"}>
      <SchoolMetaSettings school={school} active={active === "whatsapp_meta"} onChanged={refreshQuiet} />
    </div>
  </section>;
}
