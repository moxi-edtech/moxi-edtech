// Central de Atendimento WhatsApp KLASSE (numero institucional ...9106).
// Canal INSTITUCIONAL apenas: recuperar acesso, suporte tecnico, formacao,
// planos, demonstracao e pedido de contacto humano. NAO e portal escolar:
// sem operacoes de escola, sem dados de outra escola, sem IA generativa,
// tudo deterministico e fail-closed por servico (env, desligado por defeito).
// Reutiliza #920 (config Cloud) e #923 (assinatura, cripto Flow, dedupe,
// identidade verificada, mailer). Ver docs/qa/WHATSAPP_CENTRAL_ATENDIMENTO.md.
import { KLASSE_WHATSAPP_GRAPH_API_VERSION, normalizeAngolaWhatsappPhone, whatsappCloudConfig, isWhatsappCloudReady } from "./whatsapp-cloud";
import { hashOpaqueToken } from "./whatsapp-reset";
import { publicK12PlanDetails, quotePublicK12, formatPublicKz } from "../../../../../packages/commercial-pricing.mjs";

import { schoolProgress, stepLabel, type SchoolStep } from "../crm/school-tracking";

export type WhatsappCentralEnv = Record<string, string | undefined>;

// Uma única versão Graph pinada e homologada na base #920.
export const CENTRAL_GRAPH_API_VERSION = KLASSE_WHATSAPP_GRAPH_API_VERSION;
export const CENTRAL_FLOW_JSON_VERSION = "7.3";
export const CENTRAL_DATA_API_VERSION = "4.0";

export const CENTRAL_SERVICES = [
  "recuperar_acesso", "suporte", "formacao", "planos", "demonstracao", "humano",
] as const;
export type CentralService = (typeof CENTRAL_SERVICES)[number];

const SERVICE_GATE_ENV: Record<CentralService, string> = {
  recuperar_acesso: "WHATSAPP_CENTRAL_RECUPERAR_ACESSO_ENABLED",
  suporte: "WHATSAPP_CENTRAL_SUPORTE_ENABLED",
  formacao: "WHATSAPP_CENTRAL_FORMACAO_ENABLED",
  planos: "WHATSAPP_CENTRAL_PLANOS_ENABLED",
  demonstracao: "WHATSAPP_CENTRAL_DEMONSTRACAO_ENABLED",
  humano: "WHATSAPP_CENTRAL_HUMANO_ENABLED",
};

export function whatsappCentralConfig(env: WhatsappCentralEnv = process.env) {
  return {
    enabled: env.WHATSAPP_CENTRAL_ENABLED === "true",
    flowId: (env.WHATSAPP_CENTRAL_FLOW_ID ?? "").trim(),
    // Segredos partilhados com a #923 (mesma app Meta, mesmo endpoint).
    appSecret: (env.WHATSAPP_META_APP_SECRET ?? "").trim(),
    verifyToken: (env.WHATSAPP_WEBHOOK_VERIFY_TOKEN ?? "").trim(),
    flowPrivateKeyPem: (env.WHATSAPP_FLOW_PRIVATE_KEY_PEM ?? "").replace(/\\n/g, "\n").trim(),
    notifyEmail: (env.WHATSAPP_CENTRAL_NOTIFY_EMAIL ?? "").trim().toLowerCase(),
  };
}

// Master + infra partilhada. Sem isto a Central nao actua de todo.
export function isWhatsappCentralReady(env: WhatsappCentralEnv = process.env): boolean {
  const c = whatsappCentralConfig(env);
  return (
    c.enabled &&
    isWhatsappCloudReady(env) &&
    /^\d+$/.test(c.flowId) &&
    c.appSecret.length >= 16 &&
    c.verifyToken.length >= 16 &&
    c.flowPrivateKeyPem.includes("PRIVATE KEY")
  );
}

// Gate por servico: master ligado nao liga servicos; cada um e opt-in env.
export function isCentralServiceEnabled(
  service: CentralService, env: WhatsappCentralEnv = process.env,
): boolean {
  return isWhatsappCentralReady(env) && env[SERVICE_GATE_ENV[service]] === "true";
}

export function isCentralService(value: unknown): value is CentralService {
  return typeof value === "string" && (CENTRAL_SERVICES as readonly string[]).includes(value);
}

function fold(text: string | null | undefined): string {
  return String(text ?? "").trim().toLowerCase()
    .normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[!?.]+$/g, "").trim();
}

// Palavra de entrada da Central. "senha" continua a ser da #923 (precedencia
// no webhook); texto livre desconhecido nao abre a Central (anti-loop e sem
// fingir conversa humana/IA).
export function isCentralEntryIntent(text: string | null | undefined): boolean {
  return ["ajuda", "atendimento", "menu", "central", "ola", "bom dia", "boa tarde", "boa noite", "apoio", "apoio ao cliente", "suporte", "planos", "precos", "informacoes", "facturacao", "facturacao electronica", "fiscal", "adesao", "primeiros passos", "formacao", "demonstracao", "falar com a equipa"]
    .includes(fold(text));
}

export const CENTRAL_ENTRY_HINT =
  "Olá! Escreve «ajuda» para abrir o atendimento KLASSE.";

export const CENTRAL_GENERIC_FAILURE =
  "Não conseguimos registar o pedido. Tenta novamente ou escreve «ajuda».";

export const CENTRAL_SERVICE_UNAVAILABLE =
  "Serviço indisponível de momento. Escreve «ajuda» para outras opções.";

// Copy honesta: nunca prometer humano imediato (nao ha inbox humano na Cloud
// API hoje) nem confirmacao automatica de data.
export const CENTRAL_COPY = {
  suporteOk: (ref: string) =>
    `Pedido recebido! Referência: ${ref}. Respondemos por aqui.`,
  demoOk:
    "Pedido recebido! Vamos contactar-te para combinar a demonstração.",
  demoExisting:
    "Já recebemos o teu pedido. Entraremos em contacto por aqui.",
  formacaoOk: (ref: string) =>
    `Pedido recebido! Referência: ${ref}. Vamos combinar a formação contigo.`,
  humanoOk: (ref: string) =>
    `Pedido recebido! Referência: ${ref}. A equipa responde por aqui.`,
  humanoExisting: (ref: string) =>
    `Já recebemos o teu pedido. Referência: ${ref}.`,
  recuperarAcesso:
    "Se este número estiver ligado à tua conta, recebes os passos para recuperar o acesso. Também podes recuperar por e-mail.",
} as const;

// --- catalogos fechados (allowlist; cliente nunca inventa categoria) ---
export const SUPORTE_CATEGORIAS = [
  "nao_consigo_entrar", "erro_plataforma", "dificuldade_funcionalidade",
  "desempenho", "outro",
] as const;
export const FORMACAO_TIPOS = [
  "primeiros_passos", "secretaria", "pedagogico", "financeiro", "direccao", "outro",
] as const;
export const DEMO_ALUNOS_FAIXAS = ["ate_300", "301_600", "601_1500", "mais_1500"] as const;
export const PREFERENCIA_HORARIO = ["manha", "tarde", "qualquer"] as const;
export const HUMANO_ASSUNTOS = ["suporte", "comercial", "formacao", "outro"] as const;

function clean(value: unknown, max: number): string {
  return String(value ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
}
function oneOf<T extends readonly string[]>(value: unknown, allowed: T): T[number] | null {
  const v = clean(value, 60);
  return (allowed as readonly string[]).includes(v) ? (v as T[number]) : null;
}
const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/;

export type SuporteInput = { categoria: string; descricao: string; nome: string; escola: string };
export function parseSuporteInput(data: Record<string, unknown>): SuporteInput | null {
  const categoria = oneOf(data.categoria, SUPORTE_CATEGORIAS);
  const descricao = clean(data.descricao, 1000);
  const nome = clean(data.nome, 120);
  const escola = clean(data.escola, 160);
  if (!categoria || descricao.length < 10 || nome.length < 2 || escola.length < 2) return null;
  return { categoria, descricao, nome, escola };
}

export type DemoInput = {
  nome: string; escola: string; email: string; alunosFaixa: string; horario: string;
};
export function parseDemoInput(data: Record<string, unknown>): DemoInput | null {
  const nome = clean(data.nome, 120);
  const escola = clean(data.escola, 160);
  const email = clean(data.email, 254).toLowerCase();
  const alunosFaixa = oneOf(data.alunos_faixa, DEMO_ALUNOS_FAIXAS);
  const horario = oneOf(data.horario, PREFERENCIA_HORARIO) ?? "qualquer";
  if (nome.length < 2 || escola.length < 2 || !EMAIL_RE.test(email) || !alunosFaixa) return null;
  return { nome, escola, email, alunosFaixa, horario };
}

export type FormacaoInput = {
  tipo: string; escola: string; nome: string; participantes: string; horario: string;
};
export function parseFormacaoInput(data: Record<string, unknown>): FormacaoInput | null {
  const tipo = oneOf(data.tipo, FORMACAO_TIPOS);
  const escola = clean(data.escola, 160);
  const nome = clean(data.nome, 120);
  const participantes = clean(data.participantes, 60);
  const horario = oneOf(data.horario, PREFERENCIA_HORARIO) ?? "qualquer";
  if (!tipo || escola.length < 2 || nome.length < 2) return null;
  return { tipo, escola, nome, participantes, horario };
}

export type HumanoInput = { assunto: string; mensagem: string; nome: string };
export function parseHumanoInput(data: Record<string, unknown>): HumanoInput | null {
  const assunto = oneOf(data.assunto, HUMANO_ASSUNTOS) ?? "outro";
  const mensagem = clean(data.mensagem, 600);
  const nome = clean(data.nome, 120);
  if (mensagem.length < 5 || nome.length < 2) return null;
  return { assunto, mensagem, nome };
}

// Idempotencia de escrita: uma submissao por sessao Flow + servico. Replay
// (Meta reenvia, utilizador toca duas vezes) devolve a mesma referencia.
export function centralIdempotencyKey(flowToken: string, service: CentralService): string {
  return hashOpaqueToken(`central:${service}:${flowToken}`);
}

// --- planos: SSOT app_plan_limits, lidos em runtime via RPC. Nunca
// hardcoded no Flow JSON nem aqui; sem dados validos, copy generica. ---
// Valores comerciais públicos: os mesmos do site. A tabela financeira
// representa contratos, não a proposta pública (Premium e anual diferem).
export function centralPublicPlanDetails() {
  return publicK12PlanDetails();
}

// --- router allowlist do endpoint Flow (contratos versionados) ---
// Um endpoint serve reset (data_api_version 3.0) e Central (4.0). Qualquer
// outra versao/ecra/acao e recusada de forma generica, sem executar nada.
export function centralQuoteDetails(data: Record<string, unknown>) {
  const quote = quotePublicK12(data.plano, data.alunos, data.periodo, data.fiscal);
  if (!quote) return { titulo: "Confirma os dados", valor: "Número de alunos inválido ou opção por seleccionar.", detalhes: "Escolhe Simular novamente." };
  const label = (id: string) => ({ essencial: "Essencial", profissional: "Profissional", premium: "Premium" })[id as "essencial" | "profissional" | "premium"];
  const changed = quote.plan !== quote.requestedPlan;
  const titulo = changed ? "Plano recomendado: " + label(quote.plan) : "Plano " + label(quote.plan);
  const valor = formatPublicKz(quote.annual ? quote.annualTotal : quote.monthlyTotal) + (quote.annual ? "/ano" : "/mês");
  const details = [
    quote.students.toLocaleString("pt-PT") + " alunos · " + (quote.includeFiscal ? "Com facturação electrónica" : "Sem facturação electrónica"),
    changed ? "O plano " + label(quote.requestedPlan) + " não cobre este número de alunos." : "",
    quote.annual ? "Facturação anual · média de " + formatPublicKz(quote.displayedMonthly) + "/mês." : "",
    quote.includeFiscal ? "A equipa confirma a activação." : "",
  ].filter(Boolean).join("\n");
  return { titulo, valor, detalhes: details };
}

export type CentralExtraService = "tracking" | "onboarding_status" | "feedback";
export function isCentralAgendaEnabled(kind: "demonstracao" | "formacao",env:WhatsappCentralEnv=process.env){return isCentralServiceEnabled(kind,env)&&env.WHATSAPP_CENTRAL_AGENDA_ENABLED==="true";}
export function centralAgendaLabel(value:unknown){const date=new Date(String(value??""));return Number.isFinite(date.getTime())?new Intl.DateTimeFormat("pt-PT",{timeZone:"Africa/Luanda",day:"2-digit",month:"2-digit",year:"2-digit",hour:"2-digit",minute:"2-digit",hour12:false}).format(date):null;}
export function centralAgendaOptions(rows:unknown){const list=[{id:"combinar",title:"Combinar com a equipa"}];if(Array.isArray(rows)){for(const r of rows.slice(0,8)){const label=centralAgendaLabel(r?.starts_at);if(label&&typeof r?.id==="string"&&/^[0-9a-f-]{36}$/i.test(r.id))list.push({id:r.id,title:label});}}return list;}
export function parseCentralAgendaSlot(data:unknown){return typeof data==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(data)?data:null;}
export function isCentralExtraEnabled(service: CentralExtraService, env: WhatsappCentralEnv = process.env) {
  if (service === "onboarding_status") return isCentralServiceEnabled("formacao",env) && env.WHATSAPP_CENTRAL_ONBOARDING_STATUS_ENABLED === "true";
  const tracking = isCentralServiceEnabled("suporte",env) && env.WHATSAPP_CENTRAL_TRACKING_ENABLED === "true";
  return service === "tracking" ? tracking : tracking && env.WHATSAPP_CENTRAL_FEEDBACK_ENABLED === "true";
}
export const CENTRAL_TRACKING_UNAVAILABLE = "Não foi possível localizar o pedido. Confirma a referência ou fala com a equipa.";
export const CENTRAL_ONBOARDING_UNAVAILABLE = "Não foi possível localizar a adesão. Usa o link que recebeste ou fala com a equipa.";
export function parseCentralReference(value: unknown) {
  const ref = String(value ?? "").trim().toUpperCase();
  return /^KLS-[0-9]{6}$/.test(ref) ? ref : null;
}
export function parseCentralTrackingCode(value: unknown) {
  const code = String(value ?? "").trim().toUpperCase();
  return /^[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(code) ? code : null;
}
export function centralTicketStatus(status: unknown): string | null {
  const labels: Record<string,string> = {aberto:"Pedido recebido",em_atendimento:"Em atendimento",aguardando_cliente:"A aguardar a tua resposta",escalado_klasse:"Em análise pela equipa",resolvido:"Resolvido"};
  return typeof status==="string" && Object.prototype.hasOwnProperty.call(labels,status) ? labels[status] : null;
}
export function centralOnboardingStatus(status: unknown, value: unknown) {
  if (!["pendente","em_configuracao","activo"].includes(String(status))) return null;
  if (!Array.isArray(value)) return null;
  const steps: SchoolStep[] = value.filter(s=>s && typeof s.step_code==="string" && typeof s.status==="string").slice(0,20).map(s=>({id:"",title:"",step_code:s.step_code,status:s.status, owner_type:s.owner_type==="escola"?"escola":"klasse"}));
  const step=steps.find(s=>s.status!=="concluido");
  const progress=schoolProgress(String(status),steps,false);
  const next=step ? stepLabel(step.step_code) + " · " + (step.owner_type==="escola"?"A cargo da escola":"A cargo do KLASSE") : "Consulta o teu acompanhamento para veres os próximos passos.";
  return {titulo:progress.title,progresso:progress.total ? progress.completed+" de "+progress.total+" etapas concluídas" : "Acompanhar a adesão",proxima:next};
}

export type CentralRoute =
  | { kind: "ping" }
  | { kind: "home" }
  | { kind: "select_service"; service: CentralService }
  | { kind: "submit"; service: Exclude<CentralService, "recuperar_acesso" | "planos"> }
  | { kind: "planos_next"; service: "demonstracao" | "humano" | "formacao" }
  | { kind: "quote_open" }
  | { kind: "quote_submit" }
  | { kind: "quote_next"; service: "demonstracao" | "humano" }
  | { kind: "tracking_open" }
  | { kind: "tracking_lookup" }
  | { kind: "rating_submit" }
  | { kind: "onboarding_open" }
  | { kind: "onboarding_lookup" }
  | { kind: "primeiros_passos_next"; service: "formacao" | "humano" }
  | { kind: "reject" };

const SUBMIT_SCREENS: Record<string, CentralRoute> = {
  SUPORTE: { kind: "submit", service: "suporte" },
  DEMO: { kind: "submit", service: "demonstracao" },
  FORMACAO: { kind: "submit", service: "formacao" },
  HUMANO: { kind: "submit", service: "humano" },
};

export function routeCentralPayload(payload: any): CentralRoute {
  if (!payload || payload.version !== CENTRAL_DATA_API_VERSION) return { kind: "reject" };
  if (payload.action === "ping") return { kind: "ping" };
  if (payload.action === "INIT" || payload.action === "BACK") return { kind: "home" };
  if (payload.action !== "data_exchange") return { kind: "reject" };
  const screen = String(payload.screen ?? "");
  const data = (payload.data ?? {}) as Record<string, unknown>;
  if (screen === "HOME") {
    if (data.servico === "acompanhar_pedido") return {kind:"tracking_open"};
    return isCentralService(data.servico)
      ? { kind: "select_service", service: data.servico }
      : { kind: "reject" };
  }
  if (screen === "PLANOS") {
    if (data.proximo === "simular") return {kind: "quote_open"};
    return data.proximo === "demonstracao" || data.proximo === "humano" || data.proximo === "formacao"
      ? { kind: "planos_next", service: data.proximo }
      : { kind: "reject" };
  }
  if (screen === "SIMULAR") return {kind:"quote_submit"};
  if (screen === "SIMULACAO") {
    if (data.proximo === "simular") return {kind:"quote_open"};
    return data.proximo === "demonstracao" || data.proximo === "humano" ? {kind:"quote_next",service:data.proximo} : {kind:"reject"};
  }
  if (screen === "PEDIDO") return {kind:"tracking_lookup"};
  if (screen === "PEDIDO_AVALIAR") return {kind:"rating_submit"};
  if (screen === "ADESAO") return {kind:"onboarding_lookup"};
  if (screen === "PRIMEIROS_PASSOS") {
    if (data.proximo === "acompanhar") return {kind:"onboarding_open"};
    return data.proximo === "formacao" || data.proximo === "humano"
      ? { kind: "primeiros_passos_next", service: data.proximo } : { kind: "reject" };
  }
  return SUBMIT_SCREENS[screen] ?? { kind: "reject" };
}

// Observabilidade sem PII: evento/servico/resultado/referencia apenas.
// Nunca telefone, nome, e-mail, descricao, token ou segredo.
export function centralLog(event: string, fields: Record<string, string | number | boolean> = {}) {
  console.info(JSON.stringify({ evt: "wa_central", event, ...fields }));
}

// --- envio Cloud API da Central (gate proprio, timeout, versao corrente) ---
export function buildCentralFlowMessagePayload(input: { to: string; flowId: string; flowToken: string }) {
  const to = normalizeAngolaWhatsappPhone(input.to);
  if (!to) throw new Error("WHATSAPP_PHONE_INVALID");
  return {
    messaging_product: "whatsapp", recipient_type: "individual", to,
    type: "interactive",
    interactive: {
      type: "flow",
      body: { text: "Olá! Como podemos ajudar?" },
      action: { name: "flow", parameters: {
        flow_message_version: "3", flow_token: input.flowToken, flow_id: input.flowId,
        flow_cta: "Abrir atendimento", flow_action: "data_exchange",
      } },
    },
  };
}

export async function sendCentralWhatsappPayload(
  payload: unknown, env: WhatsappCentralEnv = process.env, fetchImpl = globalThis.fetch,
) {
  if (!isWhatsappCentralReady(env)) return { ok: true as const, skipped: "disabled" as const };
  const c = whatsappCloudConfig(env);
  const res = await fetchImpl(
    `https://graph.facebook.com/${CENTRAL_GRAPH_API_VERSION}/${c.phoneNumberId}/messages`,
    {
      method: "POST",
      headers: { Authorization: `Bearer ${c.token}`, "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(5000),
    },
  );
  if (!res.ok) throw new Error(`WHATSAPP_CENTRAL_SEND_FAILED:${res.status}`);
  return { ok: true as const, skipped: null };
}
