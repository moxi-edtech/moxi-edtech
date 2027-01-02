import { NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { createServiceRoleClient } from "@moxi/tenant-sdk";
import { requireSuperAdminRoute } from "@/lib/auth/requireSuperAdminRoute";
import { readSmsJson } from "@/lib/klasse-connect/read-sms-json";
import { findSmsProvider, installedSmsProviders } from "@/lib/klasse-connect/sms-providers/registry";
import { openSmsSecret, sealSmsSecret, smsProviderKey } from "@/lib/klasse-connect/sms-providers/secret";

export const dynamic = "force-dynamic";
export const revalidate = 0;
const base = { school: z.string().uuid(), revision: z.number().int().min(0).max(2147483646) };
const connection = { provider: z.string().max(31), account: z.string().max(80), sender: z.string().max(34), secret: z.string().max(4096) };
const mutation = z.discriminatedUnion("action", [
  z.object({ action: z.literal("test"), ...base, ...connection }).strict(),
  z.object({ action: z.literal("configure"), ...base, ...connection }).strict(),
  z.object({ action: z.literal("select"), ...base, transport: z.enum(["connect", "external"]) }).strict(),
]);
const reply = (status: number, body: object) => NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
const enabled = () => process.env.KLASSE_CONNECT_ENABLED === "true";
const externalEnabled = () => process.env.KLASSE_CONNECT_QUEUE_ENABLED === "true" && process.env.KLASSE_SMS_PROVIDER_ENABLED === "true" && !!smsProviderKey();
const MESSAGES: Record<string, [number, string]> = {
  "42501": [403, "Sem acesso."],
  "PT409": [409, "A configuração mudou. Reveja e volte a guardar."],
  "55006": [409, "Há um SMS em envio. Tente dentro de alguns minutos."],
  "22023": [409, "Ligue primeiro o fornecedor."],
};

async function transport(actor: string, school: string, action: string, revision?: number, value?: object) {
  const db = createServiceRoleClient() as unknown as SupabaseClient;
  const { data, error } = await db.rpc("klasse_sms_transport", { p_actor: actor, p_school: school, p_action: action, p_revision: revision ?? null, p_value: value ?? null });
  // Until the external route is installed every school keeps using its modem.
  if (error && ["PGRST202", "42883"].includes(error.code ?? "")) {
    if (action !== "read") return { response: reply(503, { ok: false, error: "O envio externo ainda não está disponível na plataforma." }) };
    const current = await db.rpc("klasse_connect_school_provisioning", { p_actor: actor, p_school: school, p_expected: null, p_flags: null });
    if (!current.error && current.data) return { installed: false, data: { school_id: school, transport: "connect", modem_bound: current.data.modem_bound === true, revision: 0, external: null,
      usage: { sent: 0, delivered: 0, failed: 0, without_cost: 0, costs: [] } } };
  }
  if (error) {
    const [status, message] = MESSAGES[error.code ?? ""] ?? [503, "Configuração indisponível."];
    return { response: reply(status, { ok: false, error: message }) };
  }
  return data ? { installed: true, data } : { response: reply(404, { ok: false, error: "Escola não encontrada." }) };
}
const shown = (data: object, installed = true) => reply(200, { ok: true, data, available: installed && externalEnabled(),
  providers: installedSmsProviders().map(({ code, label, accountLabel, secretLabel }) => ({ code, label, accountLabel, secretLabel })) });

export async function GET(request: Request) {
  try {
    const auth = await requireSuperAdminRoute();
    if (!auth.ok) return auth.response;
    if (!enabled()) return reply(503, { ok: false, error: "SMS indisponível na plataforma." });
    const school = z.string().uuid().safeParse(new URL(request.url).searchParams.get("school"));
    if (!school.success) return reply(400, { ok: false, error: "Escola inválida." });
    const result = await transport(auth.user.id, school.data, "read");
    return result.response ?? shown(result.data, result.installed);
  } catch { return reply(503, { ok: false, error: "Configuração indisponível." }); }
}

export async function POST(request: Request) {
  if (request.headers.get("origin") !== new URL(request.url).origin) return reply(403, { ok: false, error: "Origem inválida." });
  try {
    const auth = await requireSuperAdminRoute();
    if (!auth.ok) return auth.response;
    if (!enabled()) return reply(503, { ok: false, error: "SMS indisponível na plataforma." });
    const body = await readSmsJson(request, 6144);
    if (body.status !== 200) return reply(body.status, { ok: false, error: body.error });
    const parsed = mutation.safeParse(body.value);
    if (!parsed.success) return reply(400, { ok: false, error: "Preencha os dados da ligação." });
    const input = parsed.data;
    if (input.action === "select") {
      // Going back to the modem is always possible; the external route needs the platform switch.
      if (input.transport === "external" && !externalEnabled()) return reply(409, { ok: false, error: "O envio externo ainda não está disponível na plataforma." });
      const result = await transport(auth.user.id, input.school, "select", input.revision, { transport: input.transport });
      return result.response ?? shown(result.data);
    }
    const key = smsProviderKey();
    if (!key) return reply(503, { ok: false, error: "O armazenamento seguro ainda não está disponível." });
    const provider = findSmsProvider(input.provider);
    if (!provider || !provider.validAccount(input.account) || !provider.validSender(input.sender)) return reply(400, { ok: false, error: "Preencha os dados da ligação." });
    // The database authorizes the actor and the school before any external read.
    const current = await transport(auth.user.id, input.school, "secret");
    if (current.response) return current.response;
    let secret = input.secret;
    if (!secret && current.data.sealed && current.data.provider === input.provider && current.data.account === input.account)
      secret = openSmsSecret(key, { school: input.school, provider: current.data.provider, account: current.data.account, sender: current.data.sender }, current.data.sealed);
    if (!provider.validSecret(secret)) return reply(400, { ok: false, error: "Introduza a chave da conta." });
    const check = await provider.check({ account: input.account, sender: input.sender, secret });
    if (check !== "ok") return reply(422, { ok: false, error: check === "refused" ? "O fornecedor recusou esta conta ou chave." : "O fornecedor não respondeu. Tente novamente." });
    if (input.action === "test") return reply(200, { ok: true });
    const scope = { school: input.school, provider: input.provider, account: input.account, sender: input.sender };
    const result = await transport(auth.user.id, input.school, "configure", input.revision, { provider: input.provider, account: input.account, sender: input.sender, sealed: sealSmsSecret(key, scope, secret) });
    return result.response ?? shown(result.data);
  } catch { return reply(503, { ok: false, error: "Configuração indisponível." }); }
}
