"use client";

import { useRef, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/Button";
import { ModalShell } from "@/components/ui/ModalShell";
import { useToast } from "@/components/feedback/FeedbackSystem";
import { normalizeSmsGuardianPhone, smsFinanceContactVersion } from "@/lib/klasse-connect/communication-view";

export type Destinatario = { alunoId: string; matriculaId: string; escolaId: string; telefone: string | null };

/** A rota de envio preenche {studentName} com o nome de cada aluno. */
const MENSAGEM = "Caro(a) encarregado(a), lembramos que existem propinas em atraso de {studentName}. Agradecemos a regularização. Se já pagou, contacte a escola para conferência.";

type Props = { escolaId: string; anoLetivoId: string | null; destinatarios: Destinatario[]; smsDisponivel: boolean; onClose: () => void; onEnviado: () => void };

/** Um só envio para todos os seleccionados, pelo mesmo caminho do aviso individual. */
export function AvisarVariosModal({ escolaId, anoLetivoId, destinatarios, smsDisponivel, onClose, onEnviado }: Props) {
  const { success, error } = useToast();
  const [canal, setCanal] = useState<"whatsapp" | "sms">("whatsapp");
  const [mensagem, setMensagem] = useState(MENSAGEM);
  const [aEnviar, setAEnviar] = useState(false);
  const trinco = useRef(false);
  const chaveSms = useRef(crypto.randomUUID());
  const total = `${destinatarios.length} ${destinatarios.length === 1 ? "encarregado" : "encarregados"}`;
  const podeSms = smsDisponivel && destinatarios.every((item) => normalizeSmsGuardianPhone(item.telefone));

  const pedir = async (url: string, body: unknown) => {
    const response = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, cache: "no-store", body: JSON.stringify(body) });
    const payload = await response.json().catch(() => null);
    if (!response.ok || payload?.ok !== true) throw new Error(typeof payload?.error === "string" ? payload.error : "Não foi possível enviar os avisos.");
    return payload;
  };

  const porWhatsapp = async () => {
    const { data } = await pedir(`/api/escola/${encodeURIComponent(escolaId)}/admin/comunicacao/whatsapp/bulk`, {
      messageType: "finance_charge",
      ano_letivo_id: anoLetivoId || undefined,
      title: "Aviso de propina",
      body: mensagem,
      filters: { alunoIds: destinatarios.map((item) => item.alunoId) },
      expectedCount: destinatarios.length,
    });
    const criados = `${data.created} ${data.created === 1 ? "aviso" : "avisos"} ${data.requiresApproval ? "à espera de aprovação" : "na fila de envio"}.`;
    return data.skippedInvalidPhone ? `${criados} ${data.skippedInvalidPhone} sem telefone válido.` : criados;
  };

  const porSms = async () => {
    const targets = await Promise.all(destinatarios.map(async (item) => ({
      matricula: item.matriculaId,
      version: await smsFinanceContactVersion(item.escolaId, item.matriculaId, normalizeSmsGuardianPhone(item.telefone)!),
    })));
    targets.sort((a, b) => a.matricula.localeCompare(b.matricula));
    await pedir("/api/financeiro/cobrancas/campanhas/nova", {
      escolaId, nome: "Aviso de propina", canal: "sms", ano_letivo_id: anoLetivoId,
      sms: { school: destinatarios[0]!.escolaId, key: chaveSms.current, consent: true, targets },
    });
    return `SMS na fila para ${total}.`;
  };

  const enviar = async (event: FormEvent) => {
    event.preventDefault();
    if (trinco.current) return;
    trinco.current = true;
    setAEnviar(true);
    try {
      success("Avisos registados", await (canal === "sms" ? porSms() : porWhatsapp()));
      onEnviado();
    } catch (cause) {
      error("Falha no envio", (cause as Error).message);
    } finally {
      trinco.current = false;
      setAEnviar(false);
    }
  };

  const campo = "mt-1.5 w-full rounded-xl border border-border bg-card px-3 py-2 text-sm font-normal text-foreground outline-none focus:ring-2 focus:ring-ring";
  return (
    <ModalShell open title={`Avisar ${total}`} onClose={onClose} closeDisabled={aEnviar}>
      <form onSubmit={enviar} className="space-y-4">
        {podeSms && (
          <label className="block text-sm font-medium text-foreground">Canal
            <select value={canal} onChange={(event) => setCanal(event.target.value as typeof canal)} className={campo}>
              <option value="whatsapp">WhatsApp</option>
              <option value="sms">SMS</option>
            </select>
          </label>
        )}
        {canal === "sms"
          ? <p className="rounded-xl bg-muted p-3 text-sm text-foreground">KLASSE: consulte a situação financeira no portal da escola.</p>
          : <label className="block text-sm font-medium text-foreground">Mensagem
            <textarea required rows={5} maxLength={1000} value={mensagem.split("{studentName}").join("(nome do aluno)")}
              onChange={(event) => setMensagem(event.target.value.split("(nome do aluno)").join("{studentName}"))} className={campo} />
          </label>}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" disabled={aEnviar} onClick={onClose}>Cancelar</Button>
          <Button type="submit" disabled={aEnviar || (canal === "whatsapp" && !mensagem.trim())}>{aEnviar ? "A enviar…" : "Enviar"}</Button>
        </div>
      </form>
    </ModalShell>
  );
}
