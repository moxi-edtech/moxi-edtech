import { createCipheriv, createDecipheriv, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

// This credential belongs to a school, never the institutional KLASSE sender.
export const SCHOOL_WHATSAPP_GRAPH_VERSION = "v25.0";
type Scope = { school: string; accountId: string; phoneId: string };
// AAD do token é o de #1049 (selados existentes têm de continuar a abrir);
// o segredo do webhook usa propósito próprio e nunca é intercambiável.
const aad = (scope: Scope) => Buffer.from(JSON.stringify(["school-whatsapp-meta-v1", scope.school, scope.accountId, scope.phoneId]));
const aadAppSecret = (scope: Scope) => Buffer.from(JSON.stringify(["school-whatsapp-meta-v1", "app-secret", scope.school, scope.accountId, scope.phoneId]));

export function schoolMetaKey(value: string | undefined) {
  if (!value || !/^[A-Za-z0-9_-]{43}$/.test(value)) return null;
  const key = Buffer.from(value, "base64url");
  return key.length === 32 && key.toString("base64url") === value ? key : null;
}

export const validMetaId = (value: string) => /^\d{5,32}$/.test(value);
export const validMetaToken = (value: string) => /^[A-Za-z0-9._~-]{20,4096}$/.test(value);

export function sealSchoolMetaToken(key: Buffer, scope: Scope, token: string) {
  if (key.length !== 32 || !validMetaId(scope.accountId) || !validMetaId(scope.phoneId) || !validMetaToken(token)) throw new Error("META_CONFIG_INVALID");
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(aad(scope));
  const payload = Buffer.concat([cipher.update(token, "utf8"), cipher.final(), cipher.getAuthTag()]);
  return ["v1", iv.toString("base64url"), payload.toString("base64url")].join(".");
}

export function openSchoolMetaToken(key: Buffer, scope: Scope, sealed: string) {
  const [version, iv, payload, extra] = sealed.split(".");
  if (version !== "v1" || !iv || !payload || extra !== undefined) throw new Error("META_CONFIG_INVALID");
  const nonce = Buffer.from(iv, "base64url");
  const bytes = Buffer.from(payload, "base64url");
  if (nonce.length !== 12 || bytes.length <= 16) throw new Error("META_CONFIG_INVALID");
  const cipher = createDecipheriv("aes-256-gcm", key, nonce);
  cipher.setAAD(aad(scope));
  cipher.setAuthTag(bytes.subarray(-16));
  return Buffer.concat([cipher.update(bytes.subarray(0, -16)), cipher.final()]).toString("utf8");
}

// Read-only Graph check. The fixed origin prevents redirecting a token to another host.
// Reject an incomplete/unknown response rather than claiming the number is available.
export async function checkSchoolMetaConnection(scope: Scope, token: string, fetchImpl: typeof fetch = fetch) {
  if (!validMetaId(scope.accountId) || !validMetaId(scope.phoneId) || !validMetaToken(token)) return false;
  let after: string | null = null;
  const signal=AbortSignal.timeout(5000);
  for (let page=0;page<5;page++) {
    const url = new URL("https://graph.facebook.com/"+SCHOOL_WHATSAPP_GRAPH_VERSION+"/"+scope.accountId+"/phone_numbers");
    url.searchParams.set("fields","id");
    url.searchParams.set("limit","100");
    if(after)url.searchParams.set("after",after);
    try {
      const response=await fetchImpl(url.toString(),{
        headers:{Authorization:"Bearer "+token,Accept:"application/json"},
        cache:"no-store",redirect:"error",signal,
      });
      if(!response.ok)return false;
      const data=await response.json();
      if(!Array.isArray(data?.data))return false;
      if(data.data.some((item:unknown)=>!!item&&typeof item==="object"&&"id" in item&&item.id===scope.phoneId))return true;
      const cursor=data?.paging?.cursors?.after;
      if(!data?.paging?.next||typeof cursor!=="string"||!cursor||cursor===after)return false;
      after=cursor;
    } catch{return false;}
  }
  return false;
}

// ---------------------------------------------------------------------------
// Transporte escolar efectivo: prova completa, envio por modelo aprovado e
// webhook assinado. A conta é sempre a da escola; nunca a institucional.
// ---------------------------------------------------------------------------
export type SchoolMetaTemplate = { name: string; language: string; category: string; status: string };
export type SchoolMetaProof = {
  verified: boolean;
  displayPhoneNumber: string | null;
  verifiedName: string | null;
  messagingLimitTier: string | null;
  qualityRating: string | null;
  approvedUtilityTemplates: SchoolMetaTemplate[];
  /** O primeiro passo que falhou; null quando a ligação está pronta. */
  missing?: "access" | "number" | "sending" | "template" | null;
};

export const SCHOOL_META_MISSING: Record<"access" | "number" | "sending" | "template", string> = {
  access: "A Meta não aceitou a chave para esta conta. Confirme o ID da conta e as permissões da chave.",
  number: "O número não pertence a esta conta WhatsApp. Confirme o ID do número.",
  sending: "O número ainda não está pronto para enviar. Conclua o registo na Meta.",
  template: "Falta um modelo Utility aprovado na conta da escola.",
};

const graphUrl = (path: string) =>
  "https://graph.facebook.com/" + SCHOOL_WHATSAPP_GRAPH_VERSION + "/" + path;

async function graphGet(path: string, token: string, fetchImpl: typeof fetch, signal: AbortSignal) {
  const response = await fetchImpl(graphUrl(path), {
    headers: { Authorization: "Bearer " + token, Accept: "application/json" },
    cache: "no-store", redirect: "error", signal,
  });
  if (!response.ok) return null;
  return response.json().catch(() => null);
}

/**
 * Prova de ligação completa, só leitura: o número pertence à conta, está
 * ligado para envio (CONNECTED) e a conta tem modelos Utility
 * aprovados. Sem qualquer destas partes não há activação.
 */
export async function checkSchoolMetaConnectionDetailed(
  scope: Scope, token: string, fetchImpl: typeof fetch = fetch,
): Promise<SchoolMetaProof> {
  const empty: SchoolMetaProof = {
    verified: false, displayPhoneNumber: null, verifiedName: null,
    messagingLimitTier: null, qualityRating: null, approvedUtilityTemplates: [],
    missing: "access",
  };
  if (!validMetaId(scope.accountId) || !validMetaId(scope.phoneId) || !validMetaToken(token)) return empty;
  const signal = AbortSignal.timeout(8000);
  try {
    let phone: Record<string, unknown> | null = null;
    let after: string | null = null;
    for (let page = 0; page < 5 && !phone; page++) {
      const query = new URLSearchParams({
        fields: "id",
        limit: "100",
      });
      if (after) query.set("after", after);
      const data = await graphGet(scope.accountId + "/phone_numbers?" + query, token, fetchImpl, signal);
      if (!Array.isArray(data?.data)) return empty;
      phone = data.data.find((item: unknown) =>
        !!item && typeof item === "object" && (item as { id?: unknown }).id === scope.phoneId) ?? null;
      const cursor = data?.paging?.cursors?.after;
      if (!phone && (!data?.paging?.next || typeof cursor !== "string" || !cursor || cursor === after)) return { ...empty, missing: "number" };
      after = cursor;
    }
    if (!phone) return { ...empty, missing: "number" };
    // O número é desta conta; estado e limite lêem-se no próprio número.
    phone = await graphGet(scope.phoneId + "?" + new URLSearchParams({
      fields: "id,display_phone_number,verified_name,quality_rating,status,whatsapp_business_manager_messaging_limit",
    }), token, fetchImpl, signal) as Record<string, unknown> | null;
    if (!phone || phone.id !== scope.phoneId) return empty;
    const connected = phone.status === "CONNECTED";

    const templates: SchoolMetaTemplate[] = [];
    after = null;
    for (let page = 0; page < 5; page++) {
      const query = new URLSearchParams({
        fields: "name,language,status,category", limit: "100",
      });
      if (after) query.set("after", after);
      const data = await graphGet(scope.accountId + "/message_templates?" + query, token, fetchImpl, signal);
      if (!Array.isArray(data?.data)) return empty;
      for (const item of data.data) {
        if (!item || typeof item !== "object") continue;
        const t = item as Record<string, unknown>;
        if (typeof t.name !== "string" || typeof t.language !== "string") continue;
        templates.push({
          name: t.name, language: t.language,
          category: String(t.category ?? ""), status: String(t.status ?? ""),
        });
      }
      const cursor = data?.paging?.cursors?.after;
      if (!data?.paging?.next || typeof cursor !== "string" || !cursor || cursor === after) break;
      after = cursor;
    }
    const approvedUtilityTemplates = templates.filter(
      (t) => t.status === "APPROVED" && t.category === "UTILITY");
    const tier = typeof phone.whatsapp_business_manager_messaging_limit === "string"
      ? phone.whatsapp_business_manager_messaging_limit : null;
    return {
      // A Meta só envia com o número CONNECTED; o limite é informativo.
      verified: connected && approvedUtilityTemplates.length > 0,
      missing: !connected ? "sending" : approvedUtilityTemplates.length === 0 ? "template" : null,
      displayPhoneNumber: typeof phone.display_phone_number === "string" ? phone.display_phone_number : null,
      verifiedName: typeof phone.verified_name === "string" ? phone.verified_name : null,
      messagingLimitTier: tier,
      qualityRating: typeof phone.quality_rating === "string" ? phone.quality_rating : null,
      approvedUtilityTemplates,
    };
  } catch {
    return empty;
  }
}

export type SchoolMetaSendResult =
  | { kind: "accepted"; providerMessageId: string }
  /** A Meta respondeu que não aceitou. refused = credencial deixou de servir. */
  | { kind: "not_sent"; errorCode: string; refused?: boolean; retryable?: boolean }
  /** Sem resposta fiável: a mensagem pode existir. Nunca reenviar. */
  | { kind: "uncertain"; errorCode: string };

const REFUSED_CODES = new Set([0, 190, 200, 10, 131031, 133010]);
const RETRYABLE_CODES = new Set([1, 2, 4, 80007, 130429, 131056, 133016]);

/**
 * Envia um modelo Utility aprovado da conta da escola. Texto livre nunca é
 * convertido em modelo: sem modelo aprovado correspondente não há envio.
 * Parâmetros posicionais na ordem de required_variables do modelo interno.
 */
export async function sendSchoolMetaTemplate(params: {
  scope: Scope; token: string; toPhone: string;
  templateName: string; language: string; parameters: string[];
}, fetchImpl: typeof fetch = fetch): Promise<SchoolMetaSendResult> {
  const { scope, token, toPhone, templateName, language, parameters } = params;
  if (!validMetaId(scope.accountId) || !validMetaId(scope.phoneId) || !validMetaToken(token)
      || !/^\d{11,15}$/.test(toPhone)
      || !/^[a-z0-9_]{1,512}$/.test(templateName)
      || !/^[a-z]{2,3}(_[A-Z]{2})?$/.test(language)
      || parameters.length > 20
      || parameters.some((p) => typeof p !== "string" || p.length > 1024 || /[\n\t]{2,}| {5,}/.test(p))) {
    return { kind: "not_sent", errorCode: "META_TEMPLATE_PARAMS_INVALID" };
  }
  let response: Response;
  try {
    response = await fetchImpl(graphUrl(scope.phoneId + "/messages"), {
      method: "POST",
      headers: {
        Authorization: "Bearer " + token,
        "Content-Type": "application/json", Accept: "application/json",
      },
      cache: "no-store", redirect: "error", signal: AbortSignal.timeout(15000),
      body: JSON.stringify({
        messaging_product: "whatsapp",
        recipient_type: "individual",
        to: toPhone,
        type: "template",
        template: {
          name: templateName,
          language: { code: language },
          ...(parameters.length ? {
            components: [{
              type: "body",
              parameters: parameters.map((text) => ({ type: "text", text })),
            }],
          } : {}),
        },
      }),
    });
  } catch {
    return { kind: "uncertain", errorCode: "META_SEND_UNCERTAIN" };
  }
  const data = await response.json().catch(() => null);
  if (response.ok) {
    const id = data?.messages?.[0]?.id;
    // 200 sem id fiável é incerto: pode ter sido aceite.
    return typeof id === "string" && id
      ? { kind: "accepted", providerMessageId: id }
      : { kind: "uncertain", errorCode: "META_SEND_UNCERTAIN" };
  }
  const code = Number(data?.error?.code);
  const subcode = Number(data?.error?.error_subcode);
  if (response.status >= 500) return { kind: "uncertain", errorCode: "META_SEND_UNCERTAIN" };
  return {
    kind: "not_sent",
    errorCode: Number.isFinite(code) && code > 0 ? "META_" + code : "META_HTTP_" + response.status,
    refused: REFUSED_CODES.has(code) || REFUSED_CODES.has(subcode) || response.status === 401,
    retryable: RETRYABLE_CODES.has(code) || response.status === 429,
  };
}

/** Assinatura do webhook Meta: HMAC-SHA256 do corpo cru com o segredo da aplicação da escola. */
export function verifySchoolMetaWebhookSignature(
  rawBody: string, signatureHeader: string | null, appSecret: string,
) {
  if (!signatureHeader || !appSecret) return false;
  const expected = "sha256=" + createHmac("sha256", appSecret).update(rawBody, "utf8").digest("hex");
  const a = Buffer.from(expected);
  const b = Buffer.from(signatureHeader.trim());
  return a.length === b.length && timingSafeEqual(a, b);
}

export type SchoolMetaWebhookEvent = {
  key: string; kind: "status" | "message";
  providerMessageId: string | null; status: string | null;
  errorCode: string | null; costCategory: string | null; billable: boolean | null;
  fromPhone: string | null; optOut: boolean;
  payload: Record<string, unknown>;
};

const OPT_OUT_WORDS = new Set(["stop", "parar", "sair", "cancelar", "remover"]);

/**
 * Extrai eventos de um payload de webhook já assinado. A identidade
 * (conta/número) é validada contra a credencial da escola na base de dados;
 * aqui só se normaliza e se constrói a chave de dedup.
 */
export function parseSchoolMetaWebhook(payload: unknown): {
  accountId: string; phoneId: string; events: SchoolMetaWebhookEvent[];
} | null {
  const root = payload as { object?: unknown; entry?: unknown };
  if (!root || root.object !== "whatsapp_business_account" || !Array.isArray(root.entry)) return null;
  let accountId = ""; let phoneId = "";
  const events: SchoolMetaWebhookEvent[] = [];
  for (const entry of root.entry) {
    const e = entry as { id?: unknown; changes?: unknown };
    if (typeof e?.id !== "string" || !Array.isArray(e.changes)) continue;
    accountId = e.id;
    for (const change of e.changes) {
      const value = (change as { value?: Record<string, unknown> })?.value;
      if (!value || typeof value !== "object") continue;
      const metadata = value.metadata as { phone_number_id?: unknown } | undefined;
      if (typeof metadata?.phone_number_id === "string") phoneId = metadata.phone_number_id;
      const statuses = Array.isArray(value.statuses) ? value.statuses : [];
      for (const raw of statuses) {
        const s = raw as Record<string, unknown>;
        if (typeof s?.id !== "string" || typeof s?.status !== "string") continue;
        const pricing = s.pricing as Record<string, unknown> | undefined;
        const errors = Array.isArray(s.errors) ? s.errors : [];
        const firstError = errors[0] as Record<string, unknown> | undefined;
        events.push({
          key: "status:" + s.id + ":" + s.status + ":" + String(s.timestamp ?? ""),
          kind: "status",
          providerMessageId: s.id,
          status: s.status,
          errorCode: firstError?.code != null ? "META_" + String(firstError.code) : null,
          costCategory: typeof pricing?.category === "string" ? pricing.category : null,
          billable: typeof pricing?.billable === "boolean" ? pricing.billable : null,
          fromPhone: null, optOut: false,
          payload: {
            status: s.status, timestamp: s.timestamp ?? null,
            pricing: pricing ? {
              category: pricing.category ?? null, billable: pricing.billable ?? null,
              pricing_model: pricing.pricing_model ?? null,
            } : null,
            errorCode: firstError?.code ?? null,
          },
        });
      }
      const messages = Array.isArray(value.messages) ? value.messages : [];
      for (const raw of messages) {
        const m = raw as Record<string, unknown>;
        if (typeof m?.id !== "string" || typeof m?.from !== "string") continue;
        const text = (m.text as { body?: unknown } | undefined)?.body;
        const word = typeof text === "string"
          ? text.trim().toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "") : "";
        events.push({
          key: "message:" + m.id,
          kind: "message",
          providerMessageId: m.id,
          status: null, errorCode: null, costCategory: null, billable: null,
          fromPhone: m.from.replace(/\D/g, ""),
          optOut: OPT_OUT_WORDS.has(word),
          payload: { type: typeof m.type === "string" ? m.type : null, timestamp: m.timestamp ?? null },
        });
      }
    }
  }
  if (!validMetaId(accountId) || !validMetaId(phoneId)) return null;
  return { accountId, phoneId, events };
}

/** Segredo da aplicação (webhook), selado com AAD próprio. */
export function sealSchoolMetaAppSecret(key: Buffer, scope: Scope, secret: string) {
  if (key.length !== 32 || !validMetaId(scope.accountId) || !validMetaId(scope.phoneId)
      || secret.length < 16 || secret.length > 512) throw new Error("META_CONFIG_INVALID");
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(aadAppSecret(scope));
  const payload = Buffer.concat([cipher.update(secret, "utf8"), cipher.final(), cipher.getAuthTag()]);
  return ["v1", iv.toString("base64url"), payload.toString("base64url")].join(".");
}
export function openSchoolMetaAppSecret(key: Buffer, scope: Scope, sealed: string) {
  const [version, iv, payload, extra] = sealed.split(".");
  if (version !== "v1" || !iv || !payload || extra !== undefined) throw new Error("META_CONFIG_INVALID");
  const nonce = Buffer.from(iv, "base64url");
  const bytes = Buffer.from(payload, "base64url");
  if (nonce.length !== 12 || bytes.length <= 16) throw new Error("META_CONFIG_INVALID");
  const cipher = createDecipheriv("aes-256-gcm", key, nonce);
  cipher.setAAD(aadAppSecret(scope));
  cipher.setAuthTag(bytes.subarray(-16));
  return Buffer.concat([cipher.update(bytes.subarray(0, -16)), cipher.final()]).toString("utf8");
}
