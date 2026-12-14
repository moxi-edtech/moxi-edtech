import "server-only";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { createRouteClient } from "@/lib/supabase/route-client";
import { resolveSchoolStaffAccess } from "@/lib/auth/resolve-school-staff-access";
import { PayloadLimitError, readJsonWithLimit } from "@/lib/http/readJsonWithLimit";

const schema = z.object({ userId: z.string().uuid() }).strict();
const reply = (body: Record<string, unknown>, status = 200) => NextResponse.json(body, {
  status, headers: { "Cache-Control": "private, no-store" },
});

export async function POST(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  try {
    if (req.headers.get("origin") !== new URL(req.url).origin) return reply({ ok: false, error: "Pedido não autorizado." }, 403);
    const parsed = schema.safeParse(await readJsonWithLimit(req, { maxBytes: 4096 }));
    if (!parsed.success) return reply({ ok: false, error: "Seleccione novamente o utilizador." }, 400);
    const { id } = await context.params;
    const client = await createRouteClient();
    const { data, error: authError } = await client.auth.getUser();
    if (authError || !data.user) return reply({ ok: false, error: "Entre novamente." }, 401);
    const access = await resolveSchoolStaffAccess(client, data.user.id, id);
    if (!access || access.globalActor || access.tenantType !== "k12" || data.user.id === parsed.data.userId)
      return reply({ ok: false, error: "Não pode efectuar esta alteração." }, 403);
    const { data: result, error } = await (client as any).rpc("school_require_password_change_v1", {
      p_school: access.escolaId, p_user: parsed.data.userId,
    });
    if (error) return reply({ ok: false, error: error.code === "42501" ?
      "Não pode alterar esta conta. O utilizador pode alterar a senha no próprio perfil." :
      "Não foi possível confirmar a alteração. Tente novamente mais tarde." }, error.code === "42501" ? 403 : error.code === "PT409" ? 409 : 503);
    if (result?.ok !== true || result?.required !== true) return reply({ ok: false, error: "Não foi possível confirmar a alteração." }, 503);
    return reply({ ok: true });
  } catch (error) {
    if (error instanceof PayloadLimitError) return reply({ ok: false, error: "Pedido inválido." }, error.status);
    return reply({ ok: false, error: "Não foi possível concluir a alteração." }, 503);
  }
}
