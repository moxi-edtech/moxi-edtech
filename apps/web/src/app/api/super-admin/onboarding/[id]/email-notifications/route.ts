import { NextResponse } from "next/server";
import { z } from "zod";
import { requireCrmRoute } from "@/lib/auth/requireCrmRoute";
export const dynamic = "force-dynamic";
const json = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireCrmRoute();
  if (!auth.ok) return auth.response;
  if (auth.area !== "admin") return json({ error: "Sem permissão." }, 403);
  const { id } = await params;
  if (!z.string().uuid().safeParse(id).success) return json({ error: "Pedido inválido." }, 400);
  const { data, error } = await (auth.supabase as any).rpc("crm_email_notification_history", { p_id: id });
  if (error) return json({ error: "Não foi possível carregar os envios." }, error.code === "42501" ? 403 : error.code === "P0002" ? 404 : 500);
  return json({ notifications: data ?? [] });
}
