import { NextResponse } from "next/server";
import { supabaseRouteClient } from "@/lib/supabaseServer";
import { PayloadLimitError, readJsonWithLimit } from "@/lib/http/readJsonWithLimit";

export const dynamic = "force-dynamic";
const reply = (status: number, ok: boolean) => NextResponse.json({ ok }, {
  status, headers: { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" },
});

export async function POST(request: Request) {
  if (request.headers.get("origin") !== new URL(request.url).origin) return reply(403, false);
  if (!request.headers.get("content-type")?.startsWith("application/json")) return reply(415, false);
  try {
    const body = await readJsonWithLimit(request, { maxBytes: 2048 }) as { token_hash?: unknown } | null;
    const token_hash = body?.token_hash;
    if (typeof token_hash !== "string" || !/^[a-zA-Z0-9_-]{32,256}$/.test(token_hash)) return reply(400, false);
    const supabase = await supabaseRouteClient();
    const { data, error } = await supabase.auth.verifyOtp({ token_hash, type: "recovery" });
    if (error || !data.session || !data.user) return reply(400, false);
    return reply(200, true);
  } catch (error) {
    if (error instanceof PayloadLimitError) return reply(error.status, false);
    return reply(503, false);
  }
}
