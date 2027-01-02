import { inngest } from "../client";
import { supabaseServerRole } from "@/lib/supabaseServerRole";
import { processCommunicationOutbox } from "@/lib/server/communication-outbox";
import { hasWhatsappOutboxWork } from "@/lib/server/whatsapp-outbox-probe";

export const WHATSAPP_OUTBOX_EVENT = "klasse/whatsapp.outbox.requested";

/** Chamada no ciclo de cinco minutos existente. Nunca o atrasa nem o faz falhar; fila vazia não gera execução. */
export async function wakeWhatsappOutbox(): Promise<void> {
  try {
    if (await hasWhatsappOutboxWork(supabaseServerRole<any>())) {
      await inngest.send({ name: WHATSAPP_OUTBOX_EVENT, data: {} });
    }
  } catch { console.warn("[whatsapp-outbox] wake skipped"); }
}

export const whatsappOutboxWorker = inngest.createFunction(
  {
    id: "whatsapp-outbox",
    name: "Envio de WhatsApp das escolas",
    concurrency: 1,
    // A fila decide o que volta a sair; repetir a execução nunca é a via.
    retries: 0,
    // Sem horário próprio: o ciclo de recuperação pede quando há mensagens.
    triggers: [{ event: WHATSAPP_OUTBOX_EVENT }],
  },
  async () => {
    const results = await processCommunicationOutbox(supabaseServerRole<any>());
    return { processed: results.length, sent: results.filter((r) => r.status === "sent").length };
  },
);
