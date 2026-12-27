import "server-only";
// Handler data-exchange da Central (Data API 4.0) dentro do endpoint unico
// da #923. Router allowlist + gates por servico + sessao opaca ligada ao
// telefone no servidor. Referencia so depois de persistencia confirmada;
// qualquer falha (Meta/Supabase/timeout) = copy generica, sem referencia,
// sem prometer o que nao foi gravado.
import {
  CENTRAL_COPY, CENTRAL_GENERIC_FAILURE,
  CENTRAL_SERVICE_UNAVAILABLE, centralIdempotencyKey, centralLog,
  centralPublicPlanDetails, centralQuoteDetails, isCentralAgendaEnabled, centralAgendaOptions, centralAgendaLabel, parseCentralAgendaSlot, isCentralExtraEnabled, parseCentralReference, parseCentralTrackingCode, centralTicketStatus, centralOnboardingStatus, CENTRAL_TRACKING_UNAVAILABLE, CENTRAL_ONBOARDING_UNAVAILABLE, isCentralServiceEnabled, isWhatsappCentralReady, parseDemoInput,
  parseFormacaoInput, parseHumanoInput, parseSuporteInput,
  routeCentralPayload, sendCentralWhatsappPayload, whatsappCentralConfig,
  type CentralService,
} from "./whatsapp-central";
import {
  buildFlowMessagePayload, hashOpaqueToken, isWhatsappResetReady,
  mintOpaqueToken, whatsappResetConfig,
} from "./whatsapp-reset";
import { issueFlowSession, resolvePhone } from "./whatsapp-reset-store";
import {
  createCentralDemo, createCentralHandoff, createCentralTicket,
  createCentralTraining, touchCentralSession, readCentralTicketStatus, rateCentralTicket, readCentralOnboardingStatus, readCentralAgenda, bookCentralAgenda,
  type CentralSession,
} from "./whatsapp-central-store";
import { buildKlasseEmailHtml, sendMail } from "@/lib/mailer";

const done = (message: string) => ({ screen: "DONE", data: { message } });
const screen = (id: string, data: Record<string, unknown> = {}) => ({ screen: id, data });

const SERVICE_SCREEN: Partial<Record<CentralService, string>> = {
  suporte: "SUPORTE", formacao: "FORMACAO", demonstracao: "DEMO", humano: "HUMANO",
};

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => (
    { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c] as string
  ));
}

// Aviso interno best-effort (mailer SSOT, template branded). Falha de e-mail
// nunca desfaz nem bloqueia o registo ja persistido.
async function notifyInternal(subject: string, lines: string[]) {
  const to = whatsappCentralConfig().notifyEmail;
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) return;
  await sendMail({
    to, subject,
    html: buildKlasseEmailHtml({
      title: subject,
      bodyHtml: lines.map((l) => `<p>${escapeHtml(l)}</p>`).join(""),
    }),
  }).catch(() => null);
}

async function startResetJourney(phone: string): Promise<void> {
  // Jornada existente da #923, sem duplicar: resolver verificado -> sessao
  // Flow opaca -> mensagem Flow de reset. Senha nunca entra em Flow nenhum.
  if (!isWhatsappResetReady()) return;
  let accountId: string | null = null;
  try {
    const r = await resolvePhone(phone);
    if (!r.rate_limited) accountId = r.account_id;
  } catch { accountId = null; }
  if (!accountId) return;
  const { token, tokenHash } = mintOpaqueToken();
  let issued = false;
  try { issued = await issueFlowSession(accountId, phone, tokenHash); } catch { issued = false; }
  if (!issued) return;
  await sendCentralWhatsappPayload(buildFlowMessagePayload({
    to: phone, flowId: whatsappResetConfig().flowId, flowToken: token,
  })).catch(() => null);
}

export async function handleCentralFlow(
  payload: any, preTouched?: CentralSession,
): Promise<unknown> {
  const route = routeCentralPayload(payload);
  if (route.kind === "ping") return { data: { status: "active" } };
  if (route.kind === "reject") {
    centralLog("reject", { outcome: "allowlist" });
    return done(CENTRAL_GENERIC_FAILURE);
  }

  if (!isWhatsappCentralReady()) return done(CENTRAL_SERVICE_UNAVAILABLE);
  const flowToken = String(payload.flow_token ?? "");
  if (flowToken.length < 32) return done(CENTRAL_GENERIC_FAILURE);
  let session: CentralSession = preTouched ?? null;
  // undefined = chamador não consultou; null = consulta já falhou/expirou.
  if (preTouched === undefined) {
    try { session = await touchCentralSession(hashOpaqueToken(flowToken)); } catch { session = null; }
  }
  if (!session?.phone || (session.kind && session.kind !== "central")) {
    centralLog("session", { outcome: "invalid_or_expired" });
    return done(CENTRAL_GENERIC_FAILURE);
  }
  const phone = session.phone;
  const data = (payload.data ?? {}) as Record<string, unknown>;

  try {
    if (route.kind === "home") return screen("HOME");
    const entry = async (service: CentralService) => {
      const name=SERVICE_SCREEN[service] as string;
      if (service!=="demonstracao"&&service!=="formacao") return screen(name);
      let slots:unknown=[];
      if (isCentralAgendaEnabled(service)) {
        try {slots=await readCentralAgenda(hashOpaqueToken(flowToken),service);} catch {slots=[];}
      }
      return screen(name,{agenda_options:centralAgendaOptions(slots)});
    };

    if (route.kind === "tracking_open" || route.kind === "tracking_lookup" || route.kind === "rating_submit") {
      if (!isCentralExtraEnabled("tracking")) return done(CENTRAL_SERVICE_UNAVAILABLE);
      if (route.kind === "tracking_open") return screen("PEDIDO");
      const ref=parseCentralReference(data.referencia);
      if (!ref) return done(CENTRAL_TRACKING_UNAVAILABLE);
      const sessionHash=hashOpaqueToken(flowToken);
      if (route.kind === "rating_submit") {
        if (data.nota==="saltar") return done("Obrigado pelo teu contacto.");
        if (!isCentralExtraEnabled("feedback") || typeof data.nota!=="string" || !/^[1-5]$/.test(data.nota)) return done(CENTRAL_TRACKING_UNAVAILABLE);
        const saved=await rateCentralTicket(sessionHash,ref,Number(data.nota));
        return done(saved ? "Obrigado pela tua avaliação!" : CENTRAL_TRACKING_UNAVAILABLE);
      }
      const result=await readCentralTicketStatus(sessionHash,ref);
      const status=centralTicketStatus(result?.status);
      if (!status) return done(CENTRAL_TRACKING_UNAVAILABLE);
      return screen(result?.status==="resolvido" && result?.rated===false && isCentralExtraEnabled("feedback") ? "PEDIDO_AVALIAR" : "PEDIDO_ESTADO",{referencia:ref,estado:status});
    }
    if (route.kind === "onboarding_open" || route.kind === "onboarding_lookup") {
      if (!isCentralExtraEnabled("onboarding_status")) return done(CENTRAL_SERVICE_UNAVAILABLE);
      if (route.kind === "onboarding_open") return screen("ADESAO");
      const code=parseCentralTrackingCode(data.codigo);
      if (!code) return done(CENTRAL_ONBOARDING_UNAVAILABLE);
      const result=await readCentralOnboardingStatus(hashOpaqueToken(flowToken),code);
      const details=centralOnboardingStatus(result?.status,result?.steps);
      return details ? screen("ADESAO_ESTADO",details) : done(CENTRAL_ONBOARDING_UNAVAILABLE);
    }

    if (route.kind === "quote_open" || route.kind === "quote_submit" || route.kind === "quote_next") {
      if (!isCentralServiceEnabled("planos")) return done(CENTRAL_SERVICE_UNAVAILABLE);
      if (route.kind === "quote_open") return screen("SIMULAR");
      if (route.kind === "quote_submit") return screen("SIMULACAO", centralQuoteDetails(data));
      if (!isCentralServiceEnabled(route.service)) return done(CENTRAL_SERVICE_UNAVAILABLE);
      return entry(route.service);
    }

    if (route.kind === "planos_next") {
      if (!isCentralServiceEnabled(route.service)) return done(CENTRAL_SERVICE_UNAVAILABLE);
      if (route.service === "formacao") return screen("PRIMEIROS_PASSOS");
      return entry(route.service);
    }
    if (route.kind === "primeiros_passos_next") {
      if (!isCentralServiceEnabled("formacao") || !isCentralServiceEnabled(route.service)) return done(CENTRAL_SERVICE_UNAVAILABLE);
      return entry(route.service);
    }

    if (route.kind === "select_service") {
      const service = route.service;
      if (!isCentralServiceEnabled(service)) {
        centralLog("select", { service, outcome: "gate_off" });
        return done(CENTRAL_SERVICE_UNAVAILABLE);
      }
      centralLog("select", { service, outcome: "ok" });
      if (service === "recuperar_acesso") {
        await startResetJourney(phone);
        return done(CENTRAL_COPY.recuperarAcesso);
      }
      if (service === "planos") {
        return screen("PLANOS", centralPublicPlanDetails());
      }
      if (service === "formacao") return screen("PRIMEIROS_PASSOS");
      return entry(service);
    }

    // submit
    const service = route.service;
    if (!isCentralServiceEnabled(service)) return done(CENTRAL_SERVICE_UNAVAILABLE);
    const key = centralIdempotencyKey(flowToken, service);

    if ((service==="demonstracao" || service==="formacao") && data.agenda!==undefined && data.agenda!=="combinar") {
      const slot=parseCentralAgendaSlot(data.agenda);
      if (!slot||!isCentralAgendaEnabled(service)) return done("Este horário já não está disponível. Escolhe outro ou combina com a equipa.");
      const input=service==="demonstracao"?parseDemoInput(data):parseFormacaoInput(data);
      if (!input) return done(CENTRAL_GENERIC_FAILURE);
      const booking=await bookCentralAgenda(hashOpaqueToken(flowToken),service,slot,key,input);
      const date=centralAgendaLabel(booking?.starts_at);
      if (!booking?.confirmed||!date) return done("Este horário já não está disponível. Escolhe outro ou combina com a equipa.");
      const label=service==="demonstracao"?"Demonstração":"Formação";
      if(booking.created) await notifyInternal(label+" confirmada pelo WhatsApp",["Data: "+date+" (hora de Angola)","Escola: "+input.escola,"Contacto: "+input.nome+" ("+phone+")"]);
      return done(label+" confirmada: "+date+" (hora de Angola).");
    }

    if (service === "suporte") {
      const input = parseSuporteInput(data);
      if (!input) return done(CENTRAL_GENERIC_FAILURE);
      const r = await createCentralTicket({ idempotencyKey: key, phone, ...input });
      if (!r.referencia) return done(CENTRAL_GENERIC_FAILURE);
      centralLog("write", { service, outcome: r.created ? "created" : "replay", ref: r.referencia });
      if (r.created) await notifyInternal(`Suporte WhatsApp ${r.referencia}`, [
        `Referência: ${r.referencia}`, `Categoria: ${input.categoria}`,
        `Escola: ${input.escola}`, `Contacto: ${input.nome} (${phone})`,
        `Descrição: ${input.descricao}`,
      ]);
      return done(CENTRAL_COPY.suporteOk(r.referencia));
    }

    if (service === "demonstracao") {
      const input = parseDemoInput(data);
      if (!input) return done(CENTRAL_GENERIC_FAILURE);
      const r = await createCentralDemo({ idempotencyKey: key, phone, ...input });
      if (r.rate_limited) return done(CENTRAL_GENERIC_FAILURE);
      centralLog("write", { service, outcome: r.existing ? "existing_lead" : "created" });
      if (r.created) await notifyInternal("Demonstração pedida via WhatsApp Central", [
        `Escola: ${input.escola}`, `Contacto: ${input.nome} (${phone})`,
        `E-mail: ${input.email}`, `Alunos (faixa): ${input.alunosFaixa}`,
        `Horário preferido: ${input.horario}`,
      ]);
      return done(r.existing ? CENTRAL_COPY.demoExisting : CENTRAL_COPY.demoOk);
    }

    if (service === "formacao") {
      const input = parseFormacaoInput(data);
      if (!input) return done(CENTRAL_GENERIC_FAILURE);
      const r = await createCentralTraining({ idempotencyKey: key, phone, ...input });
      if (!r.referencia) return done(CENTRAL_GENERIC_FAILURE);
      centralLog("write", { service, outcome: r.created ? "created" : "replay", ref: r.referencia });
      if (r.created) await notifyInternal(`Formação WhatsApp ${r.referencia}`, [
        `Referência: ${r.referencia}`, `Tipo: ${input.tipo}`,
        `Escola: ${input.escola}`, `Contacto: ${input.nome} (${phone})`,
        `Participantes: ${input.participantes || "-"}`, `Horário preferido: ${input.horario}`,
      ]);
      return done(CENTRAL_COPY.formacaoOk(r.referencia));
    }

    // humano: pedido persistido com contexto; nunca prometer imediato.
    const input = parseHumanoInput(data);
    if (!input) return done(CENTRAL_GENERIC_FAILURE);
    const r = await createCentralHandoff({
      idempotencyKey: key, phone, ...input,
      contexto: session.account_id ? "conta_identificada" : "sem_conta_identificada",
    });
    if (!r.referencia) return done(CENTRAL_GENERIC_FAILURE);
    centralLog("write", { service, outcome: r.existing ? "existing_open" : "created", ref: r.referencia });
    if (r.created) await notifyInternal(`Contacto humano WhatsApp ${r.referencia}`, [
      `Referência: ${r.referencia}`, `Assunto: ${input.assunto}`,
      `Contacto: ${input.nome} (${phone})`, `Mensagem: ${input.mensagem}`,
    ]);
    return done(r.existing
      ? CENTRAL_COPY.humanoExisting(r.referencia)
      : CENTRAL_COPY.humanoOk(r.referencia));
  } catch {
    // Supabase/Meta indisponivel: fail-safe generico, sem referencia falsa.
    centralLog("error", { outcome: "generic_failure" });
    return done(CENTRAL_GENERIC_FAILURE);
  }
}
