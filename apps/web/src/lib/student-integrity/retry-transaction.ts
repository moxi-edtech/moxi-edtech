// Retry only a database-confirmed rollback. Never retry unknown HTTP/network outcomes,
// financial commands, or an optimistic-lock rejection raised by application code.
type RpcResult = { data: unknown; error: { code?: string; message?: string } | null };
export function isRetryableDatabaseRollback(error: RpcResult["error"]) {
  return error?.code === "40P01" ||
    (error?.code === "40001" && /^could not serialize access\b/i.test(error.message ?? ""));
}
export async function retryRolledBackTransaction<T extends RpcResult>(
  execute: () => PromiseLike<T>,
  wait: (ms: number) => Promise<void> = ms => new Promise(resolve => setTimeout(resolve, ms)),
): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    const result = await execute();
    if (attempt >= 2 || !isRetryableDatabaseRollback(result.error)) return result;
    await wait(40 * (attempt + 1) + Math.floor(Math.random() * 40));
  }
}
