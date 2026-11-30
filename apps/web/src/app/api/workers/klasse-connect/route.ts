import { createHash } from "node:crypto";
import { isIP } from "node:net";
import { NextResponse } from "next/server";
import { z } from "zod";
import { supabaseServerRole } from "@/lib/supabaseServerRole";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const token = z.string().regex(/^[a-f0-9]{64}$/);
const job = z.string().uuid();
const diagnosticReason = z.enum(["invalid_payload","authorization_expired","port_open_failed","setup_timeout","setup_rejected","setup_io_error","setup_protocol_error","prompt_timeout","prompt_rejected","prompt_io_error","prompt_protocol_error","submit_timeout","submit_rejected","submit_io_error","submit_protocol_error","submit_missing_reference"]);
const payload = z.discriminatedUnion("action", [
  z.object({ action: z.literal("pair"), code: token, fingerprint: token.optional() }).strict(),
  // Diagnostic only; accepted from new agents, never passed into queue/heartbeat SQL.
  z.object({ action: z.literal("heartbeat"), state: z.enum(["absent","unverified","not_ready","ready_for_test"]), fingerprint: token.nullable().optional(), network_route: z.enum(["route_ok","modem_default_route","modem_metric_lower","route_unknown"]).optional() }).strict(),
  z.object({ action: z.literal("claim") }).strict(),
  z.object({ action: z.literal("start"), id: job, lease: job }).strict(),
  z.object({ action: z.literal("ack"), id: job, lease: job, result: z.enum(["accepted","not_sent","uncertain"]), reference: z.number().int().min(0).max(255).nullable(), diagnostic_reason: diagnosticReason.optional(), modem_code: z.string().regex(/^(CMS|CME):[0-9]{1,4}$/).optional() }).strict(),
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
    const input = parsed.data;
    const queueAction = input.action === "claim" || input.action === "start" || input.action === "ack";
    if (queueAction && process.env.KLASSE_CONNECT_QUEUE_ENABLED !== "true") return reply(404, false);
    // Only trust the platform-owned IP header. No caller-supplied fallback.
    const ip = request.headers.get("x-vercel-forwarded-for")?.trim() ?? "";
    if (process.env.VERCEL === "1" && !isIP(ip)) return reply(503, false);
    const guard = await db.rpc("klasse_connect_request_limit",{
      p_ip_hash:digest(process.env.VERCEL === "1" ? ip : "local-connect"),
      p_token_hash:hash,p_action:input.action,p_pair_hash:input.action==="pair"?digest(input.code):null,
    });
    if (guard.error) return reply(503,false);
    if (guard.data==="limited") return NextResponse.json({ok:false},{status:429,headers:{"Cache-Control":"no-store","Retry-After":"60"}});
    if (guard.data==="unauthorized") return reply(401,false);
    if (guard.data!=="allowed") return reply(503,false);
    if (input.action === "claim" || input.action === "start" || input.action === "ack") {
      if(input.action === "ack" && input.modem_code && !input.diagnostic_reason) return reply(400,false);
      const result = input.action === "ack" && input.diagnostic_reason
        ? await db.rpc("klasse_sms_ack_diagnosed",{p_token_hash:hash,p_job:input.id,p_lease:input.lease,p_result:input.result,p_reference:input.reference,p_diagnostic_reason:input.diagnostic_reason,p_modem_code:input.modem_code??null})
        : await db.rpc("klasse_sms_worker", {
        p_token_hash: hash, p_action: input.action,
        p_job: input.action === "claim" ? null : input.id,
        p_lease: input.action === "claim" ? null : input.lease,
        p_result: input.action === "ack" ? input.result : null,
        p_reference: input.action === "ack" ? input.reference : null,
      });
      if (result.error || !result.data || typeof result.data.ok !== "boolean") return reply(503, false);
      const status = result.data.ok ? 200 : result.data.code === "unauthorized" ? 401 : 409;
      return NextResponse.json(result.data, { status, headers: { "Cache-Control": "no-store" } });
    }
    const result = input.action === "pair"
      ? input.fingerprint
        ? await db.rpc("klasse_connect_pair_setup", { p_pair_hash: digest(input.code), p_token_hash: hash, p_fingerprint: input.fingerprint })
        : await db.rpc("klasse_connect_pair", { p_pair_hash: digest(input.code), p_token_hash: hash })
      : input.action === "heartbeat"
        ? await db.rpc("klasse_connect_heartbeat", { p_token_hash: hash, p_state: input.state, p_fingerprint: input.fingerprint ?? null })
        : null;
    if (!result) return reply(400, false);
    if (result.error) return reply(503, false);
    return result.data === true ? reply(200, true) : reply(401, false);
  } catch { return reply(503, false); }
}
