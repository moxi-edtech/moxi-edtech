import type { GradeDeadlineAction } from "./grade-deadline-job";
import { academicDaysToDeadline } from "./academic-email-report";
import { professorDeadlineMarco } from "./professor-digest";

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


export type DeadlineReceipt = { key: string; createdAt?: string | null; effectiveDeadline?: string | null; status?: string | null; };

function receiptBlocks(action: GradeDeadlineAction, receipt: DeadlineReceipt): boolean {
  if (receipt.key === action.idempotencyKey) return true;
  if (action.kind !== "email" || !action.previousDeadline) {
    return receipt.key === action.legacyIdempotencyKey;
  }
  const previous = action.previousDeadline;
  if (!previous.keys.includes(receipt.key)) return false;
  // Um evento antigo ainda activo não é autorização para enfileirar
  // outro. O consumidor pode estar a tentar entregá-lo.
  if (receipt.status && !["sent", "dead"].includes(receipt.status)) return true;
  // A versão anterior não gravava o prazo na chave. Quando existe o
  // relatório estruturado, usar o prazo real (não o assunto legado).
  if (receipt.effectiveDeadline) {
    const old = Date.parse(receipt.effectiveDeadline);
    const next = Date.parse(previous.effectiveDeadline);
    if (Number.isFinite(old) && Number.isFinite(next) && old !== next) return false;
  }
  // Sem data fiável, preservar o bloqueio legado (fail closed).
  if (!receipt.createdAt || !Number.isFinite(Date.parse(receipt.createdAt))) return true;
  const day = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Africa/Luanda", year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(new Date(receipt.createdAt));
  const byType = Object.fromEntries(day.map(p => [p.type, p.value]));
  const localDay = `${byType.year}-${byType.month}-${byType.day}`;
  const days = academicDaysToDeadline(previous.effectiveDeadline, localDay);
  // Legado sem prazo: se o envio caiu na mesma janela do prazo actual,
  // não repetir por falta de prova. Uma janela antiga já ultrapassada
  // não pode impedir o aviso do prazo novo. "Hoje" é uma janela própria.
  return days === null || professorDeadlineMarco(days) === previous.marco;
}

/** Só lê chaves candidatas, incluindo legado. Erro em qualquer lote impede o envio. */
export async function excludeClaimedGradeDeadlineActions(
  actions: readonly GradeDeadlineAction[],
  fetchClaims: (keys: string[]) => Promise<readonly (string | DeadlineReceipt)[]>,
): Promise<GradeDeadlineAction[]> {
  const keys = [...new Set(actions.flatMap(a => [a.idempotencyKey, a.legacyIdempotencyKey,
    ...(a.kind === "email" ? a.previousDeadline?.keys ?? [] : [])]))];
  const claimed = new Map<string, DeadlineReceipt[]>();
  for (let offset = 0; offset < keys.length; offset += 40) {
    for (const value of await fetchClaims(keys.slice(offset, offset + 40))) {
      const receipt = typeof value === "string" ? {key: value} : value;
      const entries = claimed.get(receipt.key) ?? [];
      entries.push(receipt);
      claimed.set(receipt.key, entries);
    }
  }
  return actions.filter(a => {
    const aliases = [a.idempotencyKey, a.legacyIdempotencyKey,
      ...(a.kind === "email" ? a.previousDeadline?.keys ?? [] : [])];
    return !aliases.some(key => (claimed.get(key) ?? []).some(r => receiptBlocks(a,r)));
  });
}

export function filterCurrentlyOptedIn(
  actions: readonly GradeDeadlineAction[],
  optedInUserIds: ReadonlySet<string>,
): GradeDeadlineAction[] {
  return actions.filter(a => a.kind !== "email" ||
    (typeof a.recipientUserId === "string" && optedInUserIds.has(a.recipientUserId)));
}
