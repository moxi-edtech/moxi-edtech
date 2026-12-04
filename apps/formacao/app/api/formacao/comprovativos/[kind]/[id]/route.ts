import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { requireFormacaoRoles } from "@/lib/route-auth";
import { readPasswordRotationStatus, passwordRotationBlocked } from "@moxi/auth-middleware";
import { privateProofPath, proofBelongsToSchool, proofBelongsToPayment } from "@/lib/private-proof";

export const dynamic = "force-dynamic";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const headers = { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer", "X-Content-Type-Options": "nosniff" };
const fail = (status: number) => new NextResponse("Comprovativo indisponível.", { status, headers });
const adminRoles = ["formacao_admin", "super_admin", "global_admin"];

export async function GET(_request: Request, context: { params: Promise<{ kind: string; id: string }> }) {
  try {
    const { kind, id } = await context.params;
    if (!UUID.test(id) || (kind !== "staging" && kind !== "payment")) return fail(404);
    const auth = await requireFormacaoRoles([...adminRoles, kind === "staging" ? "formacao_secretaria" : "formacao_financeiro"]);
    if (!auth.ok) return auth.response;
    if (passwordRotationBlocked(await readPasswordRotationStatus(auth.supabase))) return fail(403);
    const url = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!url || !key) return fail(503);
    let path: string | null = null;
    if (kind === "staging") {
      const { data, error } = await auth.supabase.from("formacao_inscricoes_staging")
        .select("comprovativo_url").eq("escola_id", auth.escolaId).eq("id", id).maybeSingle();
      if (error || !data?.comprovativo_url) return fail(404);
      path = privateProofPath(data.comprovativo_url, url);
      if (!path || !proofBelongsToSchool(path, auth.escolaId)) return fail(404);
    } else {
      const { data, error } = await (auth.supabase as any).from("formacao_pagamentos_verificacao")
        .select("comprovativo_url,formando_user_id,fatura_item_id")
        .eq("escola_id", auth.escolaId).eq("id", id).maybeSingle();
      if (error || !data?.comprovativo_url || !data.formando_user_id || !data.fatura_item_id) return fail(404);
      path = privateProofPath(data.comprovativo_url, url);
      if (!path || !proofBelongsToPayment(path, auth.escolaId, data.formando_user_id, data.fatura_item_id)) return fail(404);
    }
    // No signed URL, no user-selected storage path. Authorize via the business
    // row and tenant before using service role for the private object read.
    const storage = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } }).storage;
    const { data: file, error } = await storage.from("formacao-comprovativos").download(path);
    if (error || !file) return fail(404);
    const bytes = new Uint8Array(await file.slice(0, 12).arrayBuffer());
    const starts = (values: number[], offset = 0) => values.every((value, index) => bytes[index + offset] === value);
    const safe = (file.type === "application/pdf" && starts([37,80,68,70,45])) ||
      (file.type === "image/jpeg" && starts([255,216,255])) ||
      (file.type === "image/png" && starts([137,80,78,71,13,10,26,10])) ||
      (file.type === "image/webp" && starts([82,73,70,70]) && starts([87,69,66,80], 8));
    return new NextResponse(file.stream(), { headers: {
      ...headers, "Content-Type": safe ? file.type : "application/octet-stream",
      "Content-Disposition": safe ? "inline" : "attachment",
      "Content-Security-Policy": safe ? "default-src 'none'; frame-ancestors 'self'" : "sandbox; default-src 'none'",
    } });
  } catch { return fail(503); }
}
