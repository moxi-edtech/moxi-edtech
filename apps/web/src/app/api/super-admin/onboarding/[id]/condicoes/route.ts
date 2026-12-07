import { NextResponse } from "next/server";
import { z } from "zod";
import { requireCrmRoute } from "@/lib/auth/requireCrmRoute";
import { commercialPlans, commercialTermsSchema } from "@/lib/crm/onboarding-commercial-terms";

export const dynamic = "force-dynamic";
const schema = z.object({ updated_at: z.string().datetime({ offset: true }).nullable(), condicoes: commercialTermsSchema.nullable() }).strict();
const json = (data: unknown, status = 200) => NextResponse.json(data, { status, headers: { "Cache-Control": "no-store" } });

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (req.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") return json({ error: "Pedido inválido." }, 415);
  const auth = await requireCrmRoute();
  if (!auth.ok) return auth.response;
  if (auth.area !== "admin") return json({ error: "Sem permissão." }, 403);

  const { id } = await params;
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!z.string().uuid().safeParse(id).success || !parsed.success) return json({ error: "Confere o plano e os valores." }, 400);
  const db = auth.supabase as any;
  const { data: row, error } = await db.from("onboarding_requests").select("financeiro,status,updated_at,crm_intake_only").eq("id", id).maybeSingle();
  if (error) return json({ error: "Não foi possível carregar o pedido." }, 500);
  if (!row) return json({ error: "Pedido não encontrado." }, 404);
  if (row.crm_intake_only) return json({ error: "Confirme a adesão comercial no CRM antes de publicar condições." }, 409);
  if (row.status === "cancelado" || row.updated_at !== parsed.data.updated_at) {
    return json({ error: "O pedido mudou. Actualiza a ficha antes de guardar." }, 409);
  }

  const terms = parsed.data.condicoes;
  const current = row.financeiro && typeof row.financeiro === "object" && !Array.isArray(row.financeiro) ? row.financeiro : {};
  const changes = terms ? {
    condicoes_publicadas: terms,
    financeiro: { ...current, plano_interesse: terms.plano, plano_interesse_label: commercialPlans[terms.plano], mensalidade_kz: terms.mensalidade_kz, taxa_ativacao: terms.taxa_ativacao_kz, trial_days: terms.dias_teste, calendario_contrato: terms.calendario_contrato ?? null },
  } : { condicoes_publicadas: null };

  let query = db.from("onboarding_requests").update(changes).eq("id", id).eq("crm_intake_only",false).neq("status", "cancelado");
  query = row.updated_at ? query.eq("updated_at", row.updated_at) : query.is("updated_at", null);
  const { data, error: saveError } = await query.select("financeiro,condicoes_publicadas,updated_at").maybeSingle();
  if (saveError) return json({ error: saveError.code==="23514" ? "As condições já não podem ser publicadas." : "Não foi possível guardar as condições." }, saveError.code==="23514"?409:500);
  if (!data) return json({ error: "O pedido mudou. Actualiza a ficha antes de guardar." }, 409);
  return json(data);
}
