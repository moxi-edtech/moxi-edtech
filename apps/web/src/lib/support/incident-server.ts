import "server-only";
import { AsyncLocalStorage } from "node:async_hooks";
import { after } from "next/server";
import { createServiceRoleClient } from "@moxi/tenant-sdk";
import type { SupabaseClient } from "@supabase/supabase-js";
import { responseContext, type SupportOperation } from "./report-contract";

type Scope = { school: string; user: string };
const scope = new AsyncLocalStorage<{ actor?: Scope }>();
// Call only after the actual operation has authorized this school and actor.
export function authorizeSupportIncident(school: string, user: string) {
  const context = scope.getStore();
  if (context) context.actor = { school, user };
}
export function withSupportIncident<A extends unknown[], R extends Response>(operation: SupportOperation, run: (...args: A) => Promise<R>) {
  return (...args: A): Promise<Response> => scope.run({}, async () => {
    const state = scope.getStore()!;
    const start = performance.now();
    const fallback = crypto.randomUUID();
    let response: Response;
    try { response = await run(...args); }
    catch { response = Response.json({ ok: false, error: "Não foi possível concluir a operação." }, { status: 500 }); }
    if (response.status < 500 && ![409, 422].includes(response.status)) return response;
    const correlationId = responseContext(operation, response).correlationId ?? fallback;
    const headers = new Headers(response.headers);
    headers.set("X-Correlation-ID", correlationId);
    headers.set("Cache-Control", "private, no-store");
    const event = { operation, correlation_id: correlationId, http_status: response.status, duration_ms: Math.round(performance.now() - start) };
    console.warn("[support-incident]", event);
    const actor = state.actor;
    if (actor) {
      try {
        after(async () => {
          try {
            const db = createServiceRoleClient() as unknown as SupabaseClient;
            const result = await db.from("support_incidents").upsert({ ...event, escola_id: actor.school, actor_id: actor.user }, { onConflict: "escola_id,actor_id,correlation_id", ignoreDuplicates: true });
            if (result.error) console.warn("SUPPORT_INCIDENT_PERSIST_FAILED", { correlationId });
          } catch { console.warn("SUPPORT_INCIDENT_PERSIST_FAILED", { correlationId }); }
        });
      } catch { console.warn("SUPPORT_INCIDENT_SCHEDULE_FAILED", { correlationId }); }
    }
    return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
  });
}
