"use client";

import { useId, useRef, useState } from "react";
import { Send } from "lucide-react";
import { useToast } from "@/components/feedback/FeedbackSystem";
import { normalizeSmsGuardianPhone, smsFinanceContactVersion } from "@/lib/klasse-connect/communication-view";

type Props = { school: string; matricula: string; phone: string | null; disabled?: boolean };

export function FinanceSmsButton({ school, matricula, phone, disabled }: Props) {
  const contact = normalizeSmsGuardianPhone(phone);
  const description = useId();
  const lock = useRef(false);
  const [busy, setBusy] = useState(false);
  const { success, error } = useToast();

  async function send() {
    if (!contact || disabled || lock.current) return;
    lock.current = true;
    setBusy(true);
    async function request(body: Record<string, unknown>) {
      const response = await fetch("/api/escola/" + encodeURIComponent(school) + "/admin/comunicacao/sms/finance", {
        method: "POST", headers: { "Content-Type": "application/json" }, cache: "no-store",
        body: JSON.stringify(body),
      });
      const payload = await response.json();
      if (!response.ok || !payload.ok) throw new Error(payload.error ?? "SMS indisponível.");
      return payload.data;
    }
    try {
      const preview = await request({ action: "preview", matriculaId: matricula });
      const expected = await smsFinanceContactVersion(school, matricula, contact);
      if (preview.contact_version !== expected) throw new Error("O contacto mudou. Actualize a lista antes de enviar.");
      const result = await request({ action: "enqueue", matriculaId: matricula, contactVersion: expected, consent: true });
      success(result.existing ? "Pedido já registado" : "SMS na fila", result.existing
        ? "Já existe um pedido para este aluno hoje." : "A mensagem aguarda processamento pelo modem da escola.");
    } catch (cause) {
      error("SMS indisponível", cause instanceof Error ? cause.message : "Sem confirmação. Consulte a Central antes de repetir.");
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  if (!contact) return null;
  return <div className="flex min-w-0 flex-col gap-1">
    <button type="button" aria-describedby={description} disabled={disabled || busy} onClick={() => void send()}
      className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-border px-3 py-2 text-xs font-semibold hover:bg-muted disabled:opacity-60">
      <Send className="size-4" /> Enviar SMS
    </button>
    <span id={description} className="max-w-56 text-xs text-muted-foreground">1 SMS · ••••{contact.slice(-4)}. Ao enviar, confirma autorização deste contacto.</span>
  </div>;
}
