import { NextResponse } from "next/server";
import { z } from "zod";
import { requireSuperAdminRoute } from "@/lib/auth/requireSuperAdminRoute";
import { deadResolutionSchema, mapDeadResolutionError, toResolveRpcArgs } from "@/lib/fiscal/providers/dead-resolution";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store" };

// Records one Super Admin decision for a dead fiscal operation (sandbox). The actor comes
// from the session inside the database function; no service role is used here.
export async function POST(req: Request, context: { params: Promise<{ operationId: string }> }) {
  const auth = await requireSuperAdminRoute();
  if (!auth.ok) return auth.response;
  const { operationId } = await context.params;
  const id = z.string().uuid().safeParse(operationId);
  if (!id.success) return NextResponse.json({ ok: false, error: "Operação inválida." }, { status: 400, headers });
  const body = deadResolutionSchema.safeParse(await req.json().catch(() => null));
  if (!body.success) {
    return NextResponse.json(
      { ok: false, error: "Decisão inválida.", issues: body.error.issues.map(issue => ({ path: issue.path, message: issue.message })) },
      { status: 400, headers },
    );
  }
  const { data, error } = await (auth.supabase as any).rpc("fiscal_provider_resolve_dead_sandbox", toResolveRpcArgs(id.data, body.data));
  if (error || !data) {
    const mapped = mapDeadResolutionError(error ?? {});
    return NextResponse.json({ ok: false, error: mapped.error }, { status: mapped.status, headers });
  }
  return NextResponse.json({ ok: true, item: data }, { headers });
}
