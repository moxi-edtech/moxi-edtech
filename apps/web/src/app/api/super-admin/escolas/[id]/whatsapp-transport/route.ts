import { NextResponse } from "next/server";
import { z } from "zod";
import { requireSuperAdminRoute } from "@/lib/auth/requireSuperAdminRoute";

export const dynamic = "force-dynamic";
const reply = (body: object, status = 200) =>
  NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } });

const reason = z.string().trim().min(10).max(500);
const schema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("activate"),
    transport: z.enum(["whatsapp_waha", "whatsapp_meta"]),
    expectedActive: z.enum(["whatsapp_waha", "whatsapp_meta"]).nullable(),
    revision: z.number().int().min(1).max(2147483647).nullable().optional(),
    reason,
  }).strict(),
  z.object({
    action: z.literal("deactivate"),
    expectedActive: z.enum(["whatsapp_waha", "whatsapp_meta"]).nullable(),
    reason,
  }).strict(),
  z.object({
    action: z.literal("reconcile"),
    queue: z.enum(["communication", "notifications"]),
    id: z.string().uuid(),
    resolution: z.enum(["sent", "failed"]),
    providerMessageId: z.string().trim().min(1).max(256).nullable().optional(),
    reason,
  }).strict(),
]);

type Ctx = { params: Promise<{ id: string }> };

const failure = (error: { code?: string; message?: string }) =>
  error.code === "42501" ? reply({ ok: false, error: "Sem autorização." }, 403)
  : error.code === "40001" ? reply({ ok: false, error: "O transporte mudou entretanto. Volte a abrir a escola." }, 409)
  : error.message?.includes("SCHOOL_WHATSAPP_WAHA_NOT_CONNECTED")
    ? reply({ ok: false, error: "A sessão WAHA não está ligada. Ligue-a antes de activar." }, 409)
  : error.message?.includes("SCHOOL_WHATSAPP_WEBHOOK_SECRET_MISSING")
    ? reply({ ok: false, error: "Falta o segredo da aplicação para o webhook. Guarde-o na configuração Meta." }, 409)
  : error.message?.includes("SCHOOL_WHATSAPP_META_NOT_VERIFIED")
    ? reply({ ok: false, error: "Teste a ligação Meta com um modelo Utility aprovado antes de activar." }, 409)
  : reply({ ok: false, error: "Transporte indisponível." }, 503);

export async function GET(_: Request, { params }: Ctx) {
  const auth = await requireSuperAdminRoute();
  if (!auth.ok) return auth.response;
  const id = z.string().uuid().safeParse((await params).id);
  if (!id.success) return reply({ ok: false, error: "Escola inválida." }, 400);
  const { data, error } = await (auth.supabase as any)
    .rpc("school_whatsapp_transport_read_v1", { p_school: id.data });
  if (error || !data) return failure(error ?? {});
  return reply({ ok: true, data });
}

export async function POST(req: Request, { params }: Ctx) {
  const auth = await requireSuperAdminRoute();
  if (!auth.ok) return auth.response;
  const id = z.string().uuid().safeParse((await params).id);
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!id.success || !parsed.success) {
    return reply({ ok: false, error: "Preencha a acção e o motivo." }, 400);
  }
  const input = parsed.data;
  const rpc = (name: string, args: Record<string, unknown>) =>
    (auth.supabase as any).rpc(name, args);

  if (input.action === "activate") {
    // A conta institucional KLASSE nunca é activada como transporte escolar.
    if (input.transport === "whatsapp_meta") {
      const { data: config, error } = await rpc(
        "school_whatsapp_meta_read_v1", { p_school: id.data });
      if (error || !config) return failure(error ?? {});
      if (process.env.WHATSAPP_CLOUD_PHONE_NUMBER_ID
          && config.phoneId === process.env.WHATSAPP_CLOUD_PHONE_NUMBER_ID) {
        return reply({ ok: false, error: "Utilize o número da escola." }, 409);
      }
      if (config.revision !== input.revision) return failure({ code: "40001" });
    }
    const { data, error } = await rpc("school_whatsapp_transport_activate_v1", {
      p_school: id.data, p_transport: input.transport,
      p_expected_active: input.expectedActive,
      p_revision: input.transport === "whatsapp_meta" ? input.revision : null,
      p_reason: input.reason,
    });
    if (error || !data) return failure(error ?? {});
    return reply({ ok: true, data });
  }
  if (input.action === "deactivate") {
    const { data, error } = await rpc("school_whatsapp_transport_deactivate_v1", {
      p_school: id.data, p_expected_active: input.expectedActive, p_reason: input.reason,
    });
    if (error || !data) return failure(error ?? {});
    return reply({ ok: true, data });
  }
  const { data, error } = await rpc("school_whatsapp_meta_reconcile_v1", {
    p_school: id.data, p_queue: input.queue, p_id: input.id,
    p_resolution: input.resolution,
    p_provider_message_id: input.providerMessageId ?? null,
    p_reason: input.reason,
  });
  if (error || !data) return failure(error ?? {});
  return reply({ ok: true, data });
}
