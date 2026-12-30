type AssignmentRpcError = { code?: string | null; message?: string | null }
type AssignmentRpcResult = { data: any; error: AssignmentRpcError | null }

const BACKOFF_MS = [100, 250] as const
const pause = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms))

export function isTeacherAssignmentBusy(error: AssignmentRpcError | null | undefined) {
  return error?.code === 'PT409' && error.message === 'TEACHER_ASSIGNMENT_BUSY'
}

/** Repeat only an explicit SQL lock miss before any write. A stale plan, timeout,
 * network error or ambiguous result might not be safe to replay. */
export async function retryContendedTeacherAssignment<R extends AssignmentRpcResult>(
  run: () => PromiseLike<R>,
  options: { enabled: boolean; signal?: AbortSignal; sleep?: typeof pause },
): Promise<R> {
  let result = await run()
  if (!options.enabled) return result
  for (const wait of BACKOFF_MS) {
    if (!isTeacherAssignmentBusy(result.error) || options.signal?.aborted) break
    await (options.sleep ?? pause)(wait)
    if (options.signal?.aborted) break
    result = await run()
  }
  return result
}
