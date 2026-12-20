import { NextResponse } from "next/server";
import { requireSuperAdminRoute } from "@/lib/auth/requireSuperAdminRoute";
import { mapDeadResolutionError, parseDeadPageQuery } from "@/lib/fiscal/providers/dead-resolution";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store" };

// Super Admin queue of dead fiscal operations (sandbox). Runs with the caller's session;
// the database function re-checks Super Admin and bounds the page.
export async function GET(req: Request) {
  const auth = await requireSuperAdminRoute();
  if (!auth.ok) return auth.response;
  const page = parseDeadPageQuery(new URL(req.url).searchParams);
  if (!page.success) return NextResponse.json({ ok: false, error: "Paginação inválida." }, { status: 400, headers });
  const { data, error } = await (auth.supabase as any).rpc("fiscal_provider_dead_operations_sandbox", {
    p_limit: page.data.limit,
    p_after_dead_since: page.data.afterDeadSince ?? null,
    p_after_operation_id: page.data.afterOperationId ?? null,
  });
  if (error) {
    const mapped = mapDeadResolutionError(error);
    return NextResponse.json({ ok: false, error: mapped.error }, { status: mapped.status, headers });
  }
  const items = (data ?? []) as Array<{ operation_id: string; dead_since: string }>;
  const last = items.length === page.data.limit ? items[items.length - 1] : null;
  return NextResponse.json(
    { ok: true, items, nextCursor: last ? { afterDeadSince: last.dead_since, afterOperationId: last.operation_id } : null },
    { headers },
  );
}
