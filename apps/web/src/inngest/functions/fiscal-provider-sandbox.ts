import { createServiceRoleClient } from "@moxi/tenant-sdk";

import { inngest } from "@/inngest/client";
import { createFiscalPlugRegistry } from "@/lib/fiscal/providers/plugs";
import { createRpcFiscalWorkStore, type FiscalRpc } from "@/lib/fiscal/providers/rpc-work-store";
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
      const db = createServiceRoleClient();
      const rpc: FiscalRpc = (name, args) => (db as unknown as { rpc: FiscalRpc }).rpc(name, args);
      const summary = await processFiscalSandboxBatch({
        store: createRpcFiscalWorkStore(rpc, { creditNotes: true }),
        registry: createFiscalPlugRegistry(),
        workerId: `inngest:${runId}`,
      });
      return { ok: true, ...summary };
    });
  },
);
