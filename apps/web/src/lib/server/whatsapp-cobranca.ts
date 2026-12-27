// Flow de cobrança KLASSE (mensalidade da escola -> KLASSE, numero ...9106).
// Rail escolhido por David: entidade/referencia. Fail-closed em camadas:
// master + infra partilhada (#920/#923/#924) + fornecedor de referencias.
// Sem fornecedor ligado NAO se gera referencia nenhuma e diz-se isso.
// Valor/escola/periodo/vencimento/estado vem sempre do billing SaaS em
// runtime (saas_billing_charges); zero precos no JSON do Flow. Confirmacao
// so por webhook assinado do banco/gateway; nunca por comprovativo na
// conversa nem por conclusao do Flow. Ver docs/qa/WHATSAPP_COBRANCA_FLOW.md.
import { createHmac, timingSafeEqual } from "node:crypto";
import {
  isWhatsappCloudReady, normalizeAngolaWhatsappPhone, whatsappCloudConfig,
} from "./whatsapp-cloud";
import { CENTRAL_GRAPH_API_VERSION, whatsappCentralConfig } from "./whatsapp-central";
import { hashOpaqueToken } from "./whatsapp-reset";

export type WhatsappCobrancaEnv = Record<string, string | undefined>;
export const COBRANCA_FLOW_JSON_VERSION = "7.3";
export const COBRANCA_DATA_API_VERSION = "4.0";

export function whatsappCobrancaConfig(env: WhatsappCobrancaEnv = process.env) {
  const shared = whatsappCentralConfig(env);
  return {
    enabled: env.WHATSAPP_COBRANCA_ENABLED === "true",
    flowId: (env.WHATSAPP_COBRANCA_FLOW_ID ?? "").trim(),
    appSecret: shared.appSecret,
    verifyToken: shared.verifyToken,
    flowPrivateKeyPem: shared.flowPrivateKeyPem,
    // Fornecedor entidade/referencia (contrato em docs/qa). Sem estes
    // valores reais, fornecidos por David, o rail fica desligado.
    providerEnabled: env.WHATSAPP_COBRANCA_PROVIDER_ENABLED === "true",
    providerBaseUrl: (env.WHATSAPP_COBRANCA_PROVIDER_BASE_URL ?? "").trim().replace(/\/+$/, ""),
    providerApiKey: (env.WHATSAPP_COBRANCA_PROVIDER_API_KEY ?? "").trim(),
    entidade: (env.WHATSAPP_COBRANCA_ENTIDADE ?? "").trim(),
    webhookSecret: (env.WHATSAPP_COBRANCA_WEBHOOK_SECRET ?? "").trim(),
  };
}

// Master + infra. Sem isto a cobranca nao actua de todo (nem entrada).
export function isWhatsappCobrancaReady(env: WhatsappCobrancaEnv = process.env): boolean {
  const c = whatsappCobrancaConfig(env);
  return (
    c.enabled &&
    isWhatsappCloudReady(env) &&
    /^\d+$/.test(c.flowId) &&
    c.appSecret.length >= 16 &&
    c.verifyToken.length >= 16 &&
    c.flowPrivateKeyPem.includes("PRIVATE KEY")
  );
}

// Receber confirmações de referências já emitidas é independente do gate
// que permite criar novas. Manter o segredo de assinatura até liquidar as
// referências existentes; a RPC continua a exigir referência e valor exactos.
export function isCobrancaWebhookReady(env: WhatsappCobrancaEnv = process.env): boolean {
  return whatsappCobrancaConfig(env).webhookSecret.length >= 32;
}

// Rail de pagamento: so com fornecedor real configurado. Entidade e codigo
// numerico atribuido pelo fornecedor/banco (nunca inventado aqui).
export function isCobrancaProviderReady(env: WhatsappCobrancaEnv = process.env): boolean {
  const c = whatsappCobrancaConfig(env);
  return (
    isWhatsappCobrancaReady(env) &&
    c.providerEnabled &&
    /^https:\/\/[^\s]+$/.test(c.providerBaseUrl) &&
    c.providerApiKey.length >= 16 &&
    /^\d{4,6}$/.test(c.entidade) &&
    c.webhookSecret.length >= 32
  );
}

function fold(text: string | null | undefined): string {
  return String(text ?? "").trim().toLowerCase()
    .normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[!?.]+$/g, "").trim();
}

// Palavra de entrada da cobranca. "senha" continua do reset (#923) e
// "ajuda" da Central; precedencia no webhook unico.
export function isCobrancaEntryIntent(text: string | null | undefined): boolean {
  return ["pagamento", "mensalidade", "cobranca", "pagar mensalidade", "mensalidade klasse", "pagar klasse", "pagamento klasse", "pagar mensalidade klasse", "factura klasse", "facturas klasse", "recibo klasse", "recibos klasse", "documentos klasse"]
    .includes(fold(text));
}

// Link autenticado da assinatura existente; nunca aceita URL nem escola do cliente.
export function cobrancaPortalUrl(escolaId: unknown): string | null {
  if (typeof escolaId !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(escolaId)) return null;
  return "https://app.klasse.ao/escola/" + encodeURIComponent(escolaId) + "/operacoes/configuracoes/assinatura";
}

// Copy honesta e generica onde a identidade nao esta provada: numero
// partilhado, nao verificado ou sem acesso financeiro recebem EXACTAMENTE
// a mesma resposta (nao revelar se a conta/escola existe).
export const COBRANCA_GENERIC =
  "Se este número estiver ligado à conta autorizada da escola, podes ver a mensalidade. Precisas de ajuda? Escreve «ajuda».";
export const COBRANCA_UNAVAILABLE =
  "Serviço indisponível de momento. Escreve «ajuda».";
export const COBRANCA_PROVIDER_UNAVAILABLE =
  "Pagamento por referência indisponível. Não foi gerada nenhuma referência. Usa o meio habitual ou escreve «ajuda».";
export const COBRANCA_NO_CHARGE =
  "Não há mensalidades em aberto. Precisas de ajuda? Escreve «ajuda».";
export const COBRANCA_PENDING =
  "Pagamento a aguardar confirmação. Não pagues novamente.";
export const COBRANCA_REFERENCE_NOTE =
  "Paga na app do banco ou no Multicaixa. O pagamento fica confirmado pelo banco. Não precisas de enviar comprovativo.";
export const COBRANCA_DONE_AGUARDA =
  "Referência gerada. Aguardamos a confirmação do banco. Se expirar, escreve «mensalidade» para gerar outra.";

// --- router allowlist (Data API 4.0, ecras proprios; despacho final e por
// kind da sessao no endpoint unico, porque Central tambem e 4.0) ---
export type CobrancaRoute =
  | { kind: "ping" }
  | { kind: "inicio" }
  | { kind: "ver_mensalidade" }
  | { kind: "pagar" }
  | { kind: "concluir" }
  | { kind: "reject" };

export function routeCobrancaPayload(payload: any): CobrancaRoute {
  if (!payload || payload.version !== COBRANCA_DATA_API_VERSION) return { kind: "reject" };
  if (payload.action === "ping") return { kind: "ping" };
  if (payload.action === "INIT" || payload.action === "BACK") return { kind: "inicio" };
  if (payload.action !== "data_exchange") return { kind: "reject" };
  const screen = String(payload.screen ?? "");
  const acao = String((payload.data ?? {}).acao ?? "");
  if (screen === "INICIO" && acao === "ver_mensalidade") return { kind: "ver_mensalidade" };
  if (screen === "MENSALIDADE" && acao === "pagar") return { kind: "pagar" };
  if (screen === "REFERENCIA" && acao === "concluir") return { kind: "concluir" };
  return { kind: "reject" };
}

export function cobrancaIdempotencyKey(flowToken: string): string {
  return hashOpaqueToken(`cobranca:referencia:${flowToken}`);
}

// --- formatacao runtime (valores vem da BD, nunca do JSON/cliente) ---
export function formatKz(value: unknown): string | null {
  const n = Number(value);
  if (!Number.isInteger(n) || n <= 0) return null;
  return `${n.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ".")} Kz`;
}

const MESES = ["janeiro", "fevereiro", "março", "abril", "maio", "junho",
  "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];
export function formatPeriodo(dueOn: unknown, periodEnd: unknown): string | null {
  const due = String(dueOn ?? "").slice(0, 10);
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(due);
  if (!m) return null;
  const mes = MESES[Number(m[2]) - 1];
  if (!mes) return null;
  const end = String(periodEnd ?? "").slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(end) && end !== due
    ? `${mes} de ${m[1]} (até ${formatData(end)})`
    : `${mes} de ${m[1]}`;
}
export function formatData(value: unknown): string {
  const s = String(value ?? "").slice(0, 10);
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : s;
}
export function formatValidade(value: unknown): string {
  const d = new Date(String(value ?? ""));
  if (Number.isNaN(d.getTime())) return String(value ?? "");
  return d.toLocaleString("pt-PT", {
    timeZone: "Africa/Luanda", day: "2-digit", month: "2-digit",
    year: "numeric", hour: "2-digit", minute: "2-digit",
  });
}
export function formatReferencia(referencia: unknown): string {
  const digits = String(referencia ?? "").replace(/\D/g, "");
  return digits.replace(/(\d{3})(?=\d)/g, "$1 ").trim();
}

export type CobrancaCharge = {
  escola_nome: string; due_on: string; period_end: string;
  amount_kz: number; estado: string;
};
const ESTADO_LABEL: Record<string, string> = {
  aberta: "Em aberto", vencida: "Vencida", aguarda_confirmacao: "Aguarda confirmação",
};
export function mensalidadeScreenData(charge: CobrancaCharge): Record<string, string> | null {
  const valor = formatKz(charge.amount_kz);
  const periodo = formatPeriodo(charge.due_on, charge.period_end);
  const estado = ESTADO_LABEL[charge.estado];
  if (!valor || !periodo || !estado || !charge.escola_nome?.trim()) return null;
  return {
    escola: charge.escola_nome.trim(), periodo, valor,
    vencimento: formatData(charge.due_on), estado,
  };
}

// --- fornecedor entidade/referencia (interface; sem fornecedor real nao
// ha implementacao ligada e nada e gerado) ---
export type PaymentReference = {
  entidade: string; referencia: string; expiresAt: string; providerRef: string | null;
};
export interface PaymentReferenceProvider {
  createReference(input: {
    amountKz: number; idempotencyKey: string; description: string;
  }): Promise<PaymentReference>;
}

// Contrato HTTP exigido ao fornecedor (docs/qa): POST {base}/references
// Bearer + Idempotency-Key; resposta {entidade, referencia, expires_at,
// provider_ref?}. Resposta invalida ou entidade divergente = erro, nunca
// mostrar referencia nao confirmada pelo fornecedor.
export function createHttpReferenceProvider(
  env: WhatsappCobrancaEnv = process.env, fetchImpl = globalThis.fetch,
): PaymentReferenceProvider | null {
  if (!isCobrancaProviderReady(env)) return null;
  const c = whatsappCobrancaConfig(env);
  return {
    async createReference(input) {
      if (!Number.isInteger(input.amountKz) || input.amountKz <= 0) {
        throw new Error("COBRANCA_AMOUNT_INVALID");
      }
      const res = await fetchImpl(`${c.providerBaseUrl}/references`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${c.providerApiKey}`,
          "Content-Type": "application/json",
          "Idempotency-Key": input.idempotencyKey,
        },
        body: JSON.stringify({
          entidade: c.entidade, amount_kz: input.amountKz,
          description: input.description,
        }),
        signal: AbortSignal.timeout(8000),
      });
      if (!res.ok) throw new Error(`COBRANCA_PROVIDER_FAILED:${res.status}`);
      const body: any = await res.json().catch(() => null);
      const entidade = String(body?.entidade ?? "").replace(/\D/g, "");
      const referencia = String(body?.referencia ?? "").replace(/\D/g, "");
      const expiresAt = String(body?.expires_at ?? "");
      if (entidade !== c.entidade || !/^\d{6,15}$/.test(referencia) ||
          Number.isNaN(Date.parse(expiresAt)) || Date.parse(expiresAt) <= Date.now()) {
        throw new Error("COBRANCA_PROVIDER_RESPONSE_INVALID");
      }
      return {
        entidade, referencia, expiresAt,
        providerRef: body?.provider_ref ? String(body.provider_ref).slice(0, 120) : null,
      };
    },
  };
}

// --- webhook do banco/gateway: assinatura HMAC-SHA256 sobre o corpo cru,
// header x-klasse-payment-signature: sha256=<hex>. Sem segredo configurado
// o handler responde 503 e nao confirma nada. ---
export function verifyPaymentWebhookSignature(
  rawBody: string, header: string | null, secret: string,
): boolean {
  if (!secret || secret.length < 32 || !header) return false;
  const given = header.trim().toLowerCase().replace(/^sha256=/, "");
  if (!/^[0-9a-f]{64}$/.test(given)) return false;
  const expected = createHmac("sha256", secret).update(rawBody, "utf8").digest("hex");
  return timingSafeEqual(Buffer.from(given, "hex"), Buffer.from(expected, "hex"));
}

export type PaymentWebhookEvent = {
  eventId: string; entidade: string; referencia: string;
  amountKz: number; paidOn: string;
};
// Payload exigido: {event_id, status:"paid", entidade, referencia,
// amount_kz, paid_on:"YYYY-MM-DD"}. Qualquer outro estado nao confirma.
export function parsePaymentWebhookEvent(body: unknown): PaymentWebhookEvent | null {
  const b = (body ?? {}) as Record<string, unknown>;
  if (b.status !== "paid") return null;
  const eventId = String(b.event_id ?? "").trim();
  const entidade = String(b.entidade ?? "").replace(/\D/g, "");
  const referencia = String(b.referencia ?? "").replace(/\D/g, "");
  const amountKz = Number(b.amount_kz);
  const paidOn = String(b.paid_on ?? "").slice(0, 10);
  if (!eventId || eventId.length > 160 || !/^\d{4,6}$/.test(entidade) ||
      !/^\d{6,15}$/.test(referencia) ||
      !Number.isInteger(amountKz) || amountKz <= 0 ||
      !/^\d{4}-\d{2}-\d{2}$/.test(paidOn)) return null;
  return { eventId, entidade, referencia, amountKz, paidOn };
}

export function cobrancaLog(
  event: string, fields: Record<string, string | number | boolean> = {},
) {
  console.info(JSON.stringify({ evt: "wa_cobranca", event, ...fields }));
}

// --- envio da mensagem Flow de cobranca (gate proprio) ---
export function buildCobrancaFlowMessagePayload(input: {
  to: string; flowId: string; flowToken: string;
}) {
  const to = normalizeAngolaWhatsappPhone(input.to);
  if (!to) throw new Error("WHATSAPP_PHONE_INVALID");
  return {
    messaging_product: "whatsapp", recipient_type: "individual", to,
    type: "interactive",
    interactive: {
      type: "flow",
      body: { text: "Consulta a mensalidade e paga por referência." },
      action: { name: "flow", parameters: {
        flow_message_version: "3", flow_token: input.flowToken, flow_id: input.flowId,
        flow_cta: "Ver mensalidade", flow_action: "data_exchange",
      } },
    },
  };
}

export async function sendCobrancaWhatsappPayload(
  payload: unknown, env: WhatsappCobrancaEnv = process.env, fetchImpl = globalThis.fetch,
) {
  if (!isWhatsappCobrancaReady(env)) return { ok: true as const, skipped: "disabled" as const };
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
  if (!res.ok) throw new Error(`WHATSAPP_COBRANCA_SEND_FAILED:${res.status}`);
  return { ok: true as const, skipped: null };
}
