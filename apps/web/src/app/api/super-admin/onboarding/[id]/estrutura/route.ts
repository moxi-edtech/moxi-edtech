import { NextResponse } from "next/server";
import { z } from "zod";
import { requireCrmRoute } from "@/lib/auth/requireCrmRoute";

export const dynamic = "force-dynamic";
const schema = z.object({ updated_at: z.string().datetime({ offset: true }).nullable() }).strict();
const json = (data: unknown, status = 200) => NextResponse.json(data, { status, headers: { "Cache-Control": "no-store" } });

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (req.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") return json({ error: "Pedido inválido." }, 415);
  const auth = await requireCrmRoute();
  if (!auth.ok) return auth.response;
  if (auth.area !== "admin") return json({ error: "Sem permissão." }, 403);
  const { id } = await params;
  const body = schema.safeParse(await req.json().catch(() => null));
  if (!z.string().uuid().safeParse(id).success || !body.success) return json({ error: "Pedido inválido." }, 400);

  let query = (auth.supabase as any).from("onboarding_requests")
    .update({ estrutura_conferida_em: new Date().toISOString() }).eq("id", id)
    .eq("estrutura_revisao_obrigatoria", true).in("status", ["pendente", "em_configuracao"]);
  query = body.data.updated_at ? query.eq("updated_at", body.data.updated_at) : query.is("updated_at", null);
  const { data, error } = await query.select("estrutura_conferida_em, updated_at").maybeSingle();
  if (error) return json({ error: "Não foi possível confirmar a estrutura." }, 500);
  if (!data?.estrutura_conferida_em) return json({ error: "O pedido mudou. Actualiza e confere a estrutura novamente." }, 409);
  return json(data);
}
