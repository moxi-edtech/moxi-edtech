import type { GradeDeadlineAction } from "./grade-deadline-job";

export type DirectorDispatchResult =
  | { ok: true; notified: number }
  | { ok: false; reason: string };

export async function executeAndClaimGradeDeadlineAction(
  action: GradeDeadlineAction,
  deps: {
    enqueueEmail: (action: Extract<GradeDeadlineAction, { kind: "email" }>) => Promise<void>;
    dispatchDirector: (
      action: Exclude<GradeDeadlineAction, { kind: "email" }>,
    ) => Promise<DirectorDispatchResult>;
    claim: (action: GradeDeadlineAction) => Promise<void>;
  },
): Promise<void> {
  if (action.kind === "email") {
    await deps.enqueueEmail(action);
  } else {
    const result = await deps.dispatchDirector(action);
    // notified:0 (sem destinatários/dedupe) é sucesso explícito e reclama;
    // ok:false é falha transitória e NÃO pode gravar claim de sucesso.
    if (!result.ok) {
      throw new Error(`director_dispatch_failed:${result.reason}`);
    }
  }
  await deps.claim(action);
}


/** Só lê chaves candidatas, incluindo legado. Erro em qualquer lote impede o envio. */
export async function excludeClaimedGradeDeadlineActions(
  actions: readonly GradeDeadlineAction[],
  fetchClaims: (keys: string[]) => Promise<readonly string[]>,
): Promise<GradeDeadlineAction[]> {
  const keys = [...new Set(actions.flatMap(a => [a.idempotencyKey, a.legacyIdempotencyKey]))];
  const claimed = new Set<string>();
  for (let offset = 0; offset < keys.length; offset += 40) {
    for (const key of await fetchClaims(keys.slice(offset, offset + 40))) claimed.add(key);
  }
  return actions.filter(a => !claimed.has(a.idempotencyKey) && !claimed.has(a.legacyIdempotencyKey));
}

export function filterCurrentlyOptedIn(
  actions: readonly GradeDeadlineAction[],
  optedInUserIds: ReadonlySet<string>,
): GradeDeadlineAction[] {
  return actions.filter(a => a.kind !== "email" ||
    (typeof a.recipientUserId === "string" && optedInUserIds.has(a.recipientUserId)));
}
