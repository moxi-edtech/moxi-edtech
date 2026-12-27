// WhatsApp Cloud API (Meta) — canal oficial KLASSE -> escolas, numero
// terminado em 9106 (WABA 1447225556970135). Distinto do WAHA
// (whatsappUtility.ts), que e escola -> encarregados com o numero da escola.
//
// Fail-closed: sem WHATSAPP_CLOUD_ENABLED=true + token permanente +
// phone-number-id, nada e enviado e nenhum fetch e feito. O token nunca
// entra em logs/erros. Templates criados na Meta em 2026-12-24 (POR);
// boas_vindas e novidade foram forcados a Marketing pela Meta
// (~US$0.0225/msg Angola), os restantes Utility (~US$0.004/msg).

// Uma versão suportada comum à pilha, não auto-upgrade nem fallback v21.
export const KLASSE_WHATSAPP_GRAPH_API_VERSION = "v25.0";

export type WhatsappCloudEnv = Record<string, string | undefined>;

export type WhatsappCloudConfig = {
  enabled: boolean;
  token: string;
  phoneNumberId: string;
  apiVersion: string;
};

export function whatsappCloudConfig(env: WhatsappCloudEnv = process.env): WhatsappCloudConfig {
  return {
    enabled: env.WHATSAPP_CLOUD_ENABLED === "true",
    token: (env.WHATSAPP_CLOUD_TOKEN ?? "").trim(),
    phoneNumberId: (env.WHATSAPP_CLOUD_PHONE_NUMBER_ID ?? "").trim(),
    apiVersion: (env.WHATSAPP_CLOUD_API_VERSION ?? KLASSE_WHATSAPP_GRAPH_API_VERSION).trim() || KLASSE_WHATSAPP_GRAPH_API_VERSION,
  };
}

export function isWhatsappCloudReady(env: WhatsappCloudEnv = process.env): boolean {
  const c = whatsappCloudConfig(env);
  return c.enabled && c.token.length > 0 && /^\d+$/.test(c.phoneNumberId) && c.apiVersion === KLASSE_WHATSAPP_GRAPH_API_VERSION;
}

// Angola: 9 digitos comecados por 9, com ou sem indicativo 244 / 00244 / +244.
export function normalizeAngolaWhatsappPhone(raw: string | null | undefined): string | null {
  let digits = String(raw ?? "").replace(/\D/g, "");
  if (digits.startsWith("00244")) digits = digits.slice(2);
  if (digits.length === 9 && digits.startsWith("9")) digits = `244${digits}`;
  if (!/^2449\d{8}$/.test(digits)) return null;
  return digits;
}

export const KLASSE_WHATSAPP_TEMPLATES = {
  boas_vindas: { name: "classe_boas_vindas", category: "marketing", params: 2 },
  mensalidade_vencer: { name: "klasse_mensalidade_vencer", category: "utility", params: 3 },
  mensalidade_atraso: { name: "klasse_mensalidade_atraso", category: "utility", params: 3 },
  pagamento_confirmado: { name: "klasse_pagamento_confirmado", category: "utility", params: 2 },
  novidade: { name: "klasse_novidade", category: "marketing", params: 2 },
  suporte: { name: "klasse_suporte", category: "utility", params: 2 },
  aviso_academico: { name: "klasse_aviso_academico_v1", category: "utility", params: 4 },
  director_fecho_academico: { name: "klasse_director_fecho_academico_v1", category: "utility", params: 6 },
  director_cobrancas: { name: "klasse_director_cobrancas_v1", category: "utility", params: 3 },
} as const;

export type KlasseWhatsappTemplateKey = keyof typeof KLASSE_WHATSAPP_TEMPLATES;

const SCHOOL_UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const DIRECTOR_ACADEMIC_URL = new RegExp('^'+SCHOOL_UUID+'/direccao\\?area=notas$','i');
const DIRECTOR_COLLECTIONS_URL = new RegExp('^'+SCHOOL_UUID+'/operacoes/financeiro/cobrancas\\?ano_letivo_id='+SCHOOL_UUID+'$','i');
export function isDirectorWhatsappTemplate(key:KlasseWhatsappTemplateKey){return key==='director_fecho_academico'||key==='director_cobrancas';}

export function buildWhatsappTemplatePayload(input: {
  to: string;
  template: KlasseWhatsappTemplateKey;
  params: string[];
  urlSuffix?: string;
}) {
  const spec = KLASSE_WHATSAPP_TEMPLATES[input.template];
  if (!spec) throw new Error("WHATSAPP_TEMPLATE_UNKNOWN");
  const to = normalizeAngolaWhatsappPhone(input.to);
  if (!to) throw new Error("WHATSAPP_PHONE_INVALID");
  const params = input.params.map((p) => String(p ?? "").trim());
  if (params.length !== spec.params || params.some((p) => !p || p.length > 200)) {
    throw new Error("WHATSAPP_TEMPLATE_PARAMS_INVALID");
  }
  const director=isDirectorWhatsappTemplate(input.template);
  const suffix=input.urlSuffix;
  if(director ? typeof suffix!=='string'||!(input.template==='director_fecho_academico'?DIRECTOR_ACADEMIC_URL:DIRECTOR_COLLECTIONS_URL).test(suffix) : suffix!==undefined) throw new Error('WHATSAPP_TEMPLATE_URL_INVALID');
  return {
    messaging_product: "whatsapp",
    recipient_type: "individual",
    to,
    type: "template",
    template: {
      name: spec.name,
      // Templates criados como Portugues (POR) no WhatsApp Manager.
      language: { code: "pt_PT" },
      components: [
        {
          type: "body",
          parameters: params.map((text) => ({ type: "text", text })),
        },
        ...(director ? [{type:"button",sub_type:"url",index:"0",parameters:[{type:"text",text:suffix!}]}] : []),
      ],
    },
  };
}

// Administrative templates are never sent purely on the basis of a stale local flag.
export function isPilotUtilityTemplate(key:KlasseWhatsappTemplateKey){
  return key==='aviso_academico'||isDirectorWhatsappTemplate(key);
}
function pilotTemplateAllowed(key:KlasseWhatsappTemplateKey,env:WhatsappCloudEnv){
  if(key==='aviso_academico')return env.WHATSAPP_ACADEMIC_PILOT_ENABLED==='true'&&env.WHATSAPP_ACADEMIC_TEMPLATE_APPROVED==='true';
  if(key==='director_fecho_academico')return env.WHATSAPP_DIRECTOR_PILOT_ENABLED==='true'&&env.WHATSAPP_DIRECTOR_ACADEMIC_TEMPLATE_APPROVED==='true';
  if(key==='director_cobrancas')return env.WHATSAPP_DIRECTOR_PILOT_ENABLED==='true'&&env.WHATSAPP_DIRECTOR_COLLECTIONS_TEMPLATE_APPROVED==='true';
  return true;
}
export type WhatsappSendResult =
  | { ok: true; skipped: "disabled" }
  | { ok: true; skipped: null; providerMessageId: string | null };

type FetchLike = (
  url: string,
  init: { method: string; headers: Record<string, string>; body?: string; signal?: AbortSignal }
) => Promise<{ ok: boolean; status: number; json: () => Promise<any> }>;

export async function sendKlasseWhatsappTemplate(
  input: { to: string; template: KlasseWhatsappTemplateKey; params: string[]; urlSuffix?: string },
  deps: { env?: WhatsappCloudEnv; fetchImpl?: FetchLike } = {}
): Promise<WhatsappSendResult> {
  const env = deps.env ?? process.env;
  if (!isWhatsappCloudReady(env)||!pilotTemplateAllowed(input.template,env)) return { ok: true, skipped: "disabled" };
  const config = whatsappCloudConfig(env);
  const payload = buildWhatsappTemplatePayload(input);
  const fetchImpl = deps.fetchImpl ?? (globalThis.fetch as unknown as FetchLike);
  // Check the current category from Meta immediately before a billable call.
  // Permission or network failure suppresses any pilot delivery; no Marketing fallback.
  if(isPilotUtilityTemplate(input.template)){
    const waba=(env.WHATSAPP_CLOUD_WABA_ID??'').trim();
    if(!/^\d+$/.test(waba))throw new Error('WHATSAPP_UTILITY_VERIFICATION_UNAVAILABLE');
    const q=new URLSearchParams({name:payload.template.name,fields:'name,language,category,status',limit:'10'});
    let verified=false;
    try{
      const rr=await fetchImpl('https://graph.facebook.com/'+config.apiVersion+'/'+waba+'/message_templates?'+q.toString(),{
        method:'GET',headers:{Authorization:'Bearer '+config.token},signal:AbortSignal.timeout(5000)
      });
      const body=rr.ok?await rr.json().catch(()=>null):null;
      const match=Array.isArray(body?.data)?body.data.filter((v:any)=>v?.name===payload.template.name&&v?.language==='pt_PT'):[];
      verified=match.length===1&&match[0].category==='UTILITY'&&match[0].status==='APPROVED'&&!body?.paging?.next;
    }catch{}
    if(!verified)throw new Error('WHATSAPP_UTILITY_VERIFICATION_UNAVAILABLE');
  }
  let res: Awaited<ReturnType<FetchLike>>;
  try { res = await fetchImpl(
    `https://graph.facebook.com/${config.apiVersion}/${config.phoneNumberId}/messages`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${config.token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(5000),
    }
  ); } catch { throw new Error("WHATSAPP_CLOUD_TRANSPORT_UNCERTAIN"); }
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    // Codigo Meta apenas; nunca token, telefone ou corpo integral.
    const code = data?.error?.code;
    throw new Error(`WHATSAPP_CLOUD_SEND_FAILED:${res.status}:${typeof code === "number" ? code : "unknown"}`);
  }
  const providerMessageId =
    typeof data?.messages?.[0]?.id === "string" ? data.messages[0].id.trim() : "";
  if (!providerMessageId) throw new Error("WHATSAPP_CLOUD_ACCEPTANCE_UNCONFIRMED");
  return { ok: true, skipped: null, providerMessageId };
}

// Mapeamento dos eventos SaaS billing existentes (mesmos kinds/marcos do
// e-mail saas_billing_email) para templates. Marcos agrupados 7/3/0 =
// a vencer, -1/-7 = atraso; renewal/rejected sem template: nao inventar.
export function billingWhatsappTemplate(input: {
  kind: string;
  milestone?: number | null;
  recipientName: string;
  schoolName: string;
  dueOn?: string | null;
}): { template: KlasseWhatsappTemplateKey; params: string[] } | null {
  const name = String(input.recipientName ?? "").trim() || "Direcção";
  const school = String(input.schoolName ?? "").trim();
  if (!school) return null;
  if (input.kind === "confirmed") {
    return { template: "pagamento_confirmado", params: [name, school] };
  }
  if (input.kind === "charge") {
    const day = String(input.dueOn ?? "").slice(8, 10).replace(/^0/, "");
    if (!day) return null;
    if (input.milestone !== null && input.milestone !== undefined && input.milestone < 0) {
      return { template: "mensalidade_atraso", params: [name, school, day] };
    }
    return { template: "mensalidade_vencer", params: [name, school, day] };
  }
  return null;
}
