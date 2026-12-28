import { NextResponse } from "next/server";
import { z } from "zod";
import { requireCrmRoute } from "@/lib/auth/requireCrmRoute";
import { manualStepCodes } from "@/lib/crm/activation-steps";

export const dynamic = "force-dynamic";
const schema = z.object({ step_code: z.enum(manualStepCodes), done: z.boolean() }).strict();
const json = (data: unknown, status = 200) => NextResponse.json(data, { status, headers: { "Cache-Control": "no-store" } });
const failures: Record<string, [string, number]> = {
  "42501": ["Sem permissão.", 403],
  P0002: ["Etapa não encontrada.", 404],
  "40001": ["O pedido mudou ou já foi encerrado. Actualize a ficha.", 409],
  "23514": ["Siga a ordem das etapas.", 409],
};

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (req.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") return json({ error: "Pedido inválido." }, 415);
  const auth = await requireCrmRoute();
  if (!auth.ok) return auth.response;
  if (auth.area !== "admin") return json({ error: "Sem permissão." }, 403);
  const { id } = await params;
  const body = schema.safeParse(await req.json().catch(() => null));
  if (!z.string().uuid().safeParse(id).success || !body.success) return json({ error: "Pedido inválido." }, 400);
  const { data, error } = await (auth.supabase as any).rpc("crm_set_onboarding_step", {
    p_onboarding_id: id, p_step_code: body.data.step_code, p_done: body.data.done,
  });
  if (error) {
    const [message, status] = failures[error.code] ?? ["Não foi possível guardar a etapa. Tente novamente.", 500];
    return json({ error: message }, status);
  }
  return json(data);
}
