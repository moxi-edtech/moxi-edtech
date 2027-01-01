import postgres from "postgres";

import { inngest } from "@/inngest/client";
import { createFiscalPlugRegistry } from "@/lib/fiscal/providers/plugs";
import { createPostgresFiscalWorkStore } from "@/lib/fiscal/providers/postgres-work-store";
import { processFiscalSandboxBatch } from "@/lib/fiscal/providers/worker";

export const FISCAL_PROVIDER_SANDBOX_EVENT = "fiscal/provider-sandbox.requested";
export const fiscalProviderSandboxEnabled = () => process.env.FISCAL_PROVIDER_WORKER_SANDBOX === "1";

/**
 * One bounded batch, only when a Super Admin asks for it. There is deliberately no cron, and it
 * serves whatever plugs are installed, in sandbox only.
 */
export const fiscalProviderSandbox = inngest.createFunction(
  {
    id: "fiscal-provider-sandbox",
    triggers: [{ event: FISCAL_PROVIDER_SANDBOX_EVENT }],
    concurrency: { limit: 1 },
    // A failed run leaves its leases to expire into reconciliation; repeating it is a human decision.
    retries: 0,
  },
  async ({ step, runId }) => {
    if (!fiscalProviderSandboxEnabled()) return { ok: false, skipped: "FISCAL_PROVIDER_WORKER_SANDBOX" };
    return step.run("process-batch", async () => {
      const url = (process.env.DB_URL || process.env.DATABASE_URL || process.env.SUPABASE_DB_URL || "").trim();
      if (!url) throw new Error("FISCAL_WORKER_DB_URL_MISSING");
      const sql = postgres(url, { max: 1, connection: { role: "service_role" } });
      try {
        // Least privilege, proven rather than assumed: some poolers drop startup parameters.
        const [session] = await sql<{ role: string }[]>`select current_user::text as role`;
        if (session.role !== "service_role") throw new Error("FISCAL_WORKER_ROLE_INVALID");
        const summary = await processFiscalSandboxBatch({
          store: createPostgresFiscalWorkStore(sql, { creditNotes: true }),
          registry: createFiscalPlugRegistry(),
          workerId: `inngest:${runId}`,
        });
        return { ok: true, ...summary };
      } finally {
        await sql.end();
      }
    });
  },
);
