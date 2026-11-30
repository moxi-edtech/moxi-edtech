import { createHash } from "node:crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { supabaseServerRole } from "@/lib/supabaseServerRole";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const token = z.string().regex(/^[a-f0-9]{64}$/);
const payload = z.discriminatedUnion("action", [
  z.object({ action: z.literal("pair"), code: token }).strict(),
  z.object({ action: z.literal("heartbeat"), state: z.enum(["absent","unverified","not_ready","ready_for_test"]) }).strict(),
]);
const digest = (value: string) => createHash("sha256").update(value, "utf8").digest("hex");
const reply = (status: number, ok: boolean) =>
  NextResponse.json({ ok }, { status, headers: { "Cache-Control": "no-store" } });

async function boundedJson(request: Request): Promise<unknown> {
  const reader = request.body?.getReader();
  if (!reader) throw new Error("missing body");
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let size = 0;
  let body = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 1024) { await reader.cancel(); throw new Error("body too large"); }
      body += decoder.decode(value, { stream: true });
    }
    return JSON.parse(body + decoder.decode());
  } finally { reader.releaseLock(); }
}

export async function POST(request: Request) {
  if (process.env.KLASSE_CONNECT_ENABLED !== "true") return reply(404, false);
  const bearer = /^Bearer ([a-f0-9]{64})$/.exec(request.headers.get("authorization") ?? "");
  if (!bearer) return reply(401, false);
  if (request.headers.get("content-type")?.split(";")[0].trim() !== "application/json") return reply(415, false);
  let input: unknown;
  try { input = await boundedJson(request); } catch { return reply(400, false); }
  const parsed = payload.safeParse(input);
  if (!parsed.success) return reply(400, false);
  const hash = digest(bearer[1]);
  try {
    // The service key stays server-side; SQL resolves the gateway from its digest.
    // Temporary untyped RPC until the candidate migration is registered and types regenerated.
    const db = supabaseServerRole<any>();
    const result = parsed.data.action === "pair"
      ? await db.rpc("klasse_connect_pair", { p_pair_hash: digest(parsed.data.code), p_token_hash: hash })
      : await db.rpc("klasse_connect_heartbeat", { p_token_hash: hash, p_state: parsed.data.state });
    if (result.error) return reply(503, false);
    return result.data === true ? reply(200, true) : reply(401, false);
  } catch { return reply(503, false); }
}
