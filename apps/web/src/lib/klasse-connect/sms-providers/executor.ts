import type { SmsConnection, SmsProvider } from "./contract";
import { openSmsSecret } from "./secret";

type Connection = { school: string; provider: string; account: string; sender: string; sealed: string | null };
type Job = { id: string; lease: string };
type Call = (args: { p_action: string; p_gateway?: string; p_job?: string; p_lease?: string; p_value?: object }) => Promise<any>;
export type SmsRunSummary = { schools: number; accepted: number; not_sent: number; uncertain: number; reconciled: number; deliveries: number; errors: number };

/** The stored connection with its own provider, or nothing when either is missing or unreadable. */
function opener(key: Buffer, providers: SmsProvider[]) {
  return (c: Connection | null): { provider: SmsProvider; connection: SmsConnection } | null => {
    const provider = c?.sealed ? providers.find((item) => item.code === c.provider) : undefined;
    if (!c?.sealed || !provider) return null;
    try { return { provider, connection: { account: c.account, sender: c.sender, secret: openSmsSecret(key, c, c.sealed) } }; } catch { return null; }
  };
}

/**
 * Is there anything to do? Reuses the same claim: it also discovers automations, and a job it reserves
 * is handed back to the executor of the same route. Submits nothing and stops at the first answer.
 */
export async function hasSmsProviderWork({ call, key, providers, budgetMs = 8_000, now = Date.now }: {
  call: Call; key: Buffer; providers: SmsProvider[]; budgetMs?: number; now?: () => number;
}): Promise<boolean> {
  const deadline = now() + budgetMs, open = opener(key, providers);
  const due = await call({ p_action: "due" });
  for (const item of (due?.gateways ?? []) as { gateway: string; connection: Connection }[]) {
    if (now() >= deadline) return true;
    if (!open(item.connection)) continue;
    const claim = await call({ p_action: "claim", p_gateway: item.gateway });
    if (claim?.job || claim?.reconcile) return true;
  }
  return ((await call({ p_action: "deliveries" }))?.items ?? []).length > 0;
}

/**
 * One bounded pass over the existing queue. The database decides what may be sent and when;
 * this code asks, submits once and reports. A lost answer is looked up later, never sent again.
 */
export async function runSmsProviderPass({ call, key, providers, budgetMs = 40_000, now = Date.now }: {
  call: Call; key: Buffer; providers: SmsProvider[]; budgetMs?: number; now?: () => number;
}): Promise<SmsRunSummary> {
  const deadline = now() + budgetMs;
  const summary: SmsRunSummary = { schools: 0, accepted: 0, not_sent: 0, uncertain: 0, reconciled: 0, deliveries: 0, errors: 0 };
  const open = opener(key, providers);
  const ack = async (gateway: string, job: Job, value: object) => {
    const answer = await call({ p_action: "ack", p_gateway: gateway, p_job: job.id, p_lease: job.lease, p_value: value });
    return answer?.ok === true;
  };

  async function school(gateway: string) {
    while (now() < deadline) {
      const claim = await call({ p_action: "claim", p_gateway: gateway });
      if (claim?.reconcile) {
        const job = claim.reconcile as Job;
        const inspected = await call({ p_action: "inspect", p_gateway: gateway, p_job: job.id, p_lease: job.lease });
        if (!inspected?.ok) return;
        const ready = open(inspected.connection);
        const message = ready ? await ready.provider.find(ready.connection, {
          destination: inspected.job.destination, body: inspected.job.body, startedAt: inspected.job.started_at,
        }).catch(() => null) : null;
        if (!message || !(await ack(gateway, job, { result: "accepted", message }))) await ack(gateway, job, { result: "uncertain" });
        summary.reconciled += 1;
        continue;
      }
      if (!claim?.job) return;
      const job = claim.job as Job;
      const started = await call({ p_action: "start", p_gateway: gateway, p_job: job.id, p_lease: job.lease });
      // Consent, limits or the route changed between reservation and START: that message is closed by the database.
      if (!started?.ok) { summary.not_sent += 1; continue; }
      const ready = open(started.connection);
      if (!ready) { await ack(gateway, job, { result: "not_sent", refused: true }); summary.not_sent += 1; return; }
      const result = await ready.provider.send(ready.connection, started.job);
      if (result.kind === "uncertain") {
        // Left "sending": the next passes look it up with the provider before closing it.
        summary.uncertain += 1;
        return;
      }
      await ack(gateway, job, result.kind === "accepted" ? { result: "accepted", message: result.message } : { result: "not_sent", refused: result.refused === true });
      summary[result.kind] += 1;
    }
  }

  const due = await call({ p_action: "due" });
  // Without a readable key or an installed provider nothing is reserved: messages wait, they are not lost.
  const gateways: string[] = (due?.gateways ?? []).flatMap((item: { gateway: string; connection: Connection }) => {
    if (open(item.connection)) return [item.gateway];
    summary.errors += 1;
    return [];
  });
  summary.schools = gateways.length;
  // A slow or failing school does not hold back the others.
  const next = gateways.values();
  await Promise.all(Array.from({ length: 4 }, async () => {
    for (const gateway of next) {
      if (now() >= deadline) return;
      try { await school(gateway); } catch { summary.errors += 1; }
    }
  }));

  const pending = now() < deadline ? await call({ p_action: "deliveries" }) : null;
  for (const item of pending?.items ?? []) {
    if (now() >= deadline) break;
    try {
      const ready = open(item);
      const delivery = ready ? await ready.provider.delivery(ready.connection, item.message) : null;
      await call({ p_action: "delivery", p_job: item.job, p_value: delivery ?? { state: "pending" } });
      summary.deliveries += 1;
    } catch { summary.errors += 1; }
  }
  return summary;
}
