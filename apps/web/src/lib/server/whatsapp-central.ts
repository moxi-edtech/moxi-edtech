// Central de Atendimento WhatsApp KLASSE (numero institucional ...9106).
// Canal INSTITUCIONAL apenas: recuperar acesso, suporte tecnico, formacao,
// planos, demonstracao e pedido de contacto humano. NAO e portal escolar:
// sem operacoes de escola, sem dados de outra escola, sem IA generativa,
// tudo deterministico e fail-closed por servico (env, desligado por defeito).
// Reutiliza #920 (config Cloud) e #923 (assinatura, cripto Flow, dedupe,
// identidade verificada, mailer). Ver docs/qa/WHATSAPP_CENTRAL_ATENDIMENTO.md.
import { normalizeAngolaWhatsappPhone, whatsappCloudConfig, isWhatsappCloudReady } from "./whatsapp-cloud";
import { hashOpaqueToken } from "./whatsapp-reset";

export type WhatsappCentralEnv = Record<string, string | undefined>;

// Graph API: a #920 usa v21.0 (removida a 21 Jan 2027). A Central nasce numa
// versao corrente e NAO herda o default da #920; subir a #920 (env
// WHATSAPP_CLOUD_API_VERSION) e retestar payloads antes de activar qualquer
// canal. Nao editar a branch da #920 a partir daqui.
export const CENTRAL_GRAPH_API_VERSION = "v25.0";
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
  return ["ajuda", "atendimento", "menu", "central", "ola", "bom dia", "boa tarde", "boa noite"]
    .includes(fold(text));
}

export const CENTRAL_ENTRY_HINT =
  "Olá, aqui é a Central de Atendimento KLASSE. Escreve «ajuda» para veres as opções: recuperar acesso, suporte técnico, formação, planos, demonstração ou falar com a nossa equipa.";

export const CENTRAL_GENERIC_FAILURE =
  "Não conseguimos registar o pedido neste momento. Tenta novamente dentro de alguns minutos. Se o problema continuar, escreve «ajuda» para recomeçar.";

export const CENTRAL_SERVICE_UNAVAILABLE =
  "Este serviço não está disponível neste momento. Escreve «ajuda» para veres as outras opções da Central de Atendimento KLASSE.";

// Copy honesta: nunca prometer humano imediato (nao ha inbox humano na Cloud
// API hoje) nem confirmacao automatica de data.
export const CENTRAL_COPY = {
  suporteOk: (ref: string) =>
    `Pedido de suporte registado. A tua referência é ${ref}. A equipa KLASSE vai analisar e responder neste número. Guarda a referência para qualquer contacto sobre este pedido.`,
  demoOk:
    "Pedido de demonstração registado. A nossa equipa comercial vai entrar em contacto neste número para combinar o melhor momento. A data só fica confirmada depois desse contacto.",
  demoExisting:
    "Já existe um pedido em curso associado a este número. A nossa equipa comercial vai entrar em contacto neste número; não precisas de repetir o pedido.",
  formacaoOk: (ref: string) =>
    `Pedido de formação registado. A tua referência é ${ref}. Vamos entrar em contacto para combinar formato e data; nenhuma data fica confirmada automaticamente.`,
  humanoOk: (ref: string) =>
    `Pedido registado. A tua referência é ${ref}. A nossa equipa vai responder neste número assim que estiver disponível — não é uma conversa imediata. Se for urgente, regista também um pedido de suporte técnico em «ajuda».`,
  humanoExisting: (ref: string) =>
    `Já tens um pedido de contacto em curso, referência ${ref}. A nossa equipa vai responder neste número assim que estiver disponível; não precisas de repetir.`,
  recuperarAcesso:
    "Se este número estiver ligado a uma conta KLASSE, vais receber os passos para redefinir a senha. Se não receberes, usa a recuperação por e-mail ou fala com a secretaria da tua escola.",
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
export type CentralPlanRow = {
  plan: string; price_mensal_kz: number; price_anual_kz?: number | null;
  max_alunos?: number | null; max_admin_users?: number | null; trial_days?: number | null;
};
const PLAN_LABEL: Record<string, string> = {
  essencial: "Essencial", profissional: "Profissional", premium: "Premium",
};
function kz(value: number): string {
  return `${Math.round(value).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ".")} Kz`;
}
export function formatCentralPlans(rows: unknown): string | null {
  if (!Array.isArray(rows) || rows.length === 0) return null;
  const lines: string[] = [];
  for (const raw of rows as CentralPlanRow[]) {
    const label = PLAN_LABEL[String(raw?.plan ?? "")];
    const mensal = Number(raw?.price_mensal_kz);
    if (!label || !Number.isFinite(mensal) || mensal < 0) return null;
    const parts = [mensal > 0 ? `${kz(mensal)}/mês` : "preço sob consulta"];
    if (raw.max_alunos != null && Number(raw.max_alunos) > 0) {
      parts.push(`até ${Number(raw.max_alunos)} alunos`);
    }
    if (raw.trial_days != null && Number(raw.trial_days) > 0) {
      parts.push(`${Number(raw.trial_days)} dias de teste`);
    }
    lines.push(`${label}: ${parts.join(" · ")}`);
  }
  return lines.length ? lines.join("\n") : null;
}
export const CENTRAL_PLANS_FALLBACK =
  "Os planos KLASSE adaptam-se ao tamanho da escola. Pede uma demonstração e a nossa equipa comercial apresenta a opção certa para a tua escola, sem compromisso.";

// --- router allowlist do endpoint Flow (contratos versionados) ---
// Um endpoint serve reset (data_api_version 3.0) e Central (4.0). Qualquer
// outra versao/ecra/acao e recusada de forma generica, sem executar nada.
export type CentralRoute =
  | { kind: "ping" }
  | { kind: "home" }
  | { kind: "select_service"; service: CentralService }
  | { kind: "submit"; service: Exclude<CentralService, "recuperar_acesso" | "planos"> }
  | { kind: "planos_next"; service: "demonstracao" | "humano" }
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
    return isCentralService(data.servico)
      ? { kind: "select_service", service: data.servico }
      : { kind: "reject" };
  }
  if (screen === "PLANOS") {
    return data.proximo === "demonstracao" || data.proximo === "humano"
      ? { kind: "planos_next", service: data.proximo }
      : { kind: "reject" };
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
      body: { text: "Central de Atendimento KLASSE. Como podemos ajudar?" },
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
