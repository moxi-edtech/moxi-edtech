import { NextResponse } from "next/server";
import { z } from "zod";
import { requireSuperAdminRoute } from "@/lib/auth/requireSuperAdminRoute";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store" };
const uuid = z.string().uuid();
const date = z.string().date();
const command = { escolaId: uuid, key: uuid, reason: z.string().trim().min(10).max(500) };
const text = z.string().trim().min(1).max(500);

/** One command per decision. The database validates it again and records actor, reason and result. */
const schema = z.discriminatedUnion("action", [
  z.object({
    ...command, action: z.literal("entitlement_set"),
    payload: z.object({
      status: z.enum(["active", "suspended"]), contract_reference: text,
      valid_from: date, valid_until: date.nullable(), expected_revision: z.number().int().min(0),
    }).strict(),
  }).strict(),
  z.object({
    ...command, action: z.literal("tax_rule_publish"),
    payload: z.object({
      service_key: z.string().regex(/^(propina|servico:\S(.{0,98}\S)?|artigo:[0-9a-f-]{36})$/),
      tax_rate: z.string().regex(/^\d{1,3}(\.\d{1,2})?$/),
      exemption_code: z.string().regex(/^M\d{2}$/).nullable(),
      legal_basis: text, evidence_reference: text, effective_from: date,
    }).strict(),
  }).strict(),
  z.object({
    ...command, action: z.literal("held_release"),
    payload: z.object({ payment_id: uuid }).strict(),
  }).strict(),
]);

const messages: Record<string, string> = {
  FISCAL_MODULE_FORBIDDEN: "Sem autorização.",
  FISCAL_MODULE_INVALID: "Pedido inválido.",
  FISCAL_MODULE_REPLAY_CONFLICT: "Esta chave pertence a outra decisão.",
  FISCAL_MODULE_NO_BINDING: "Configure primeiro o vínculo fiscal da escola.",
  FISCAL_MODULE_STALE: "Subscrição alterada entretanto. Actualize e reveja a decisão.",
  FISCAL_MODULE_SHARED_COMPANY: "Empresa fiscal partilhada por várias escolas; operação bloqueada.",
  FISCAL_MODULE_RULE_RETROACTIVE: "Já existe uma regra igual ou posterior. Publique a nova versão com data futura.",
  FISCAL_MODULE_SERVICE_UNKNOWN: "Este serviço ou artigo não existe no catálogo da escola.",
  FISCAL_MODULE_PAYMENT_SCOPE: "Pagamento fora da escola.",
  FISCAL_MODULE_NOT_HELD: "Este pagamento já não está retido.",
  FISCAL_MODULE_STILL_HELD: "Ainda falta identificar o serviço ou publicar a regra de imposto deste pagamento.",
};
const unavailable = () => NextResponse.json({ ok: false, error: "Módulo fiscal sandbox indisponível." }, { status: 503, headers });
function failure(error: { code?: string; message?: string }) {
  // A CHECK or NOT NULL violation is an incoherent rule, not an outage.
  const message = messages[error.message ?? ""]
    ?? (error.code === "23514" || error.code === "23502" ? "Dados incoerentes. Taxa 0% exige código de isenção; taxa positiva não o admite." : null);
  return NextResponse.json(
    { ok: false, error: message ?? "Não foi possível concluir a operação fiscal." },
    { status: error.code === "42501" ? 403 : message ? 409 : 503, headers },
  );
}

export async function GET(req: Request) {
  const auth = await requireSuperAdminRoute();
  if (!auth.ok) return auth.response;
  if (process.env.FISCAL_ADMIN_SANDBOX !== "1") return unavailable();
  const params = new URL(req.url).searchParams;
  const query = z.object({ escolaId: uuid, from: date, to: date }).safeParse(Object.fromEntries(params));
  if (!query.success) return NextResponse.json({ ok: false, error: "Escola ou período inválido." }, { status: 400, headers });
  const { data, error } = await (auth.supabase as any).rpc("fiscal_module_read_sandbox", {
    p_escola: query.data.escolaId, p_from: query.data.from, p_to: query.data.to,
  });
  if (error) return failure(error);
  return NextResponse.json({ ok: true, data: { ...data, worker_enabled: process.env.FISCAL_PROVIDER_WORKER_SANDBOX === "1" } }, { headers });
}

export async function POST(req: Request) {
  const auth = await requireSuperAdminRoute();
  if (!auth.ok) return auth.response;
  if (process.env.FISCAL_ADMIN_SANDBOX !== "1") return unavailable();
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ ok: false, error: "Pedido inválido." }, { status: 400, headers });
  const { escolaId, key, action, payload, reason } = parsed.data;
  const { data, error } = await (auth.supabase as any).rpc("fiscal_module_command_sandbox", {
    p_escola: escolaId, p_key: key, p_action: action, p_payload: payload, p_reason: reason,
  });
  return error ? failure(error) : NextResponse.json({ ok: true, data }, { headers });
}
