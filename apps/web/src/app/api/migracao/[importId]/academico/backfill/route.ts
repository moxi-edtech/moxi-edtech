import { NextRequest, NextResponse } from "next/server";
import { supabaseServerTyped } from "@/lib/supabaseServer";
import { importBelongsToEscola, userHasAccessToEscola } from "../../../auth-helpers";

type Context = { params: Promise<{ importId: string }> };
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function runBackfill(req: NextRequest, ctx: Context, apply: boolean) {
  const { importId } = await ctx.params;
  const { searchParams } = new URL(req.url);
  const escolaId = searchParams.get("escola_id") ?? "";
  const revision = searchParams.get("staging_revision") ?? "";
  if (![importId, escolaId, revision].every(v => uuid.test(v))) {
    return NextResponse.json({ error: "Valide novamente o ficheiro antes de analisar a estrutura." }, { status: 400 });
  }
  const client = await supabaseServerTyped<any>();
  const { data } = await client.auth.getUser();
  if (!data.user) return NextResponse.json({ error: "Não autenticado." }, { status: 401 });
  if (!await userHasAccessToEscola(client, escolaId, data.user.id) || !await importBelongsToEscola(client, importId, escolaId)) {
    return NextResponse.json({ error: "Acesso negado." }, { status: 403 });
  }
  const { data: result, error } = await client.rpc("backfill_student_structure", {
    p_import_id: importId, p_escola_id: escolaId, p_revision: revision, p_apply: apply,
  });
  if (error) {
    const status = error.code === "42501" ? 403 : ["40001","40P01"].includes(error.code) ? 409 : ["22023","23514"].includes(error.code) ? 400 : 500;
    return NextResponse.json({ error: status === 409 ? "O lote foi alterado. Valide novamente." : "Não foi possível preparar a estrutura académica." }, { status });
  }
  return NextResponse.json(result);
}

export async function GET(req: NextRequest, ctx: Context) { return runBackfill(req, ctx, false); }
export async function POST(req: NextRequest, ctx: Context) { return runBackfill(req, ctx, true); }
