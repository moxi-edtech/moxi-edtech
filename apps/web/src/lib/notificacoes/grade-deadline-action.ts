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
