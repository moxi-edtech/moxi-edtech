/** Request-wide budget for explicitly scoped, read-only Supabase routes.
 * No retries, authorization changes, caching or timeout changes for writers.
 */
export const ASSIGNMENT_READ_DEADLINE_MS = 15_000;

export class SupabaseReadInterrupted extends Error {
  constructor(readonly code: "SUPABASE_READ_TIMEOUT" | "SUPABASE_READ_CANCELLED") {
    super(code);
    this.name = "SupabaseReadInterrupted";
  }
}

export async function withSupabaseReadDeadline<T>(
  parent: AbortSignal,
  work: (signal: AbortSignal) => Promise<T>,
  budgetMs = ASSIGNMENT_READ_DEADLINE_MS,
): Promise<T> {
  const controller = new AbortController();
  let rejectStop!: (reason: SupabaseReadInterrupted) => void;
  const stop = new Promise<never>((_, reject) => { rejectStop = reject; });
  const interrupt = (code: SupabaseReadInterrupted["code"]) => {
    if (controller.signal.aborted) return;
    const reason = new SupabaseReadInterrupted(code);
    // Reject the route *before* aborting the SDK; it may convert abort into
    // an ordinary error, which existing authorization helpers can swallow.
    rejectStop(reason);
    controller.abort(reason);
  };
  const onParentAbort = () => interrupt("SUPABASE_READ_CANCELLED");
  parent.addEventListener("abort", onParentAbort, { once: true });
  const timer = setTimeout(() => interrupt("SUPABASE_READ_TIMEOUT"), budgetMs);
  try {
    if (parent.aborted) onParentAbort();
    const operation = Promise.resolve().then(() => {
      if (controller.signal.aborted) throw controller.signal.reason;
      return work(controller.signal);
    });
    return await Promise.race([stop, operation]);
  } finally {
    clearTimeout(timer);
    parent.removeEventListener("abort", onParentAbort);
    // Also prevent any late, unawaited reads once the route has returned.
    if (!controller.signal.aborted) controller.abort();
  }
}
