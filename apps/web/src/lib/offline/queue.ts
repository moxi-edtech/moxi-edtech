import { ATTENDANCE_TYPE, sameAttendanceScope, type AttendanceScope } from "./attendance";
import { addAttendanceAction, claimAttendanceAttempt, finishAttendanceAttempt, enqueueAction, listActions, removeAction, type OfflineQueueItem } from "./store";

function createId() {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return crypto.randomUUID();
  }
  return `offline-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

export async function enqueueOfflineAction(
  item: Omit<
    OfflineQueueItem,
    | "id"
    | "createdAt"
    | "status"
    | "retryCount"
    | "lastAttemptAt"
    | "nextRetryAt"
    | "lastError"
    | "conflictData"
    | "mutationId"
    | "baseVersion"
    | "payloadHash"
  > & {
    mutationId?: string | null;
    baseVersion?: number | null;
    payloadHash?: string | null;
    attendanceContextId?: string;
    expectedDraftRevision?: string | null;
  }
): Promise<OfflineQueueItem> {
  const queued: OfflineQueueItem = {
    ...item,
    id: item.attendanceContextId ?? createId(),
    createdAt: new Date().toISOString(),
    mutationId: item.mutationId ?? null,
    baseVersion: item.baseVersion ?? null,
    payloadHash: item.payloadHash ?? null,
    status: "pending",
    retryCount: 0,
    lastAttemptAt: null,
    nextRetryAt: null,
    lastError: null,
    conflictData: null,
  };
  if (queued.type === ATTENDANCE_TYPE) {
    if (!queued.attendanceScope || !item.attendanceContextId) throw new Error("Contexto offline inválido.");
    await addAttendanceAction(queued, item.expectedDraftRevision);
  } else await enqueueAction(queued);
  return queued;
}

let activeSync: Promise<void> | null = null;
export function processOfflineQueue() {
  if (activeSync) return activeSync;
  activeSync = (async () => {
    // Prefer Web Locks; the transactional IndexedDB lease also fences old browsers.
    if (typeof navigator !== "undefined" && navigator.locks) {
      await navigator.locks.request("klasse-offline-sync", { ifAvailable: true }, async lock => { if (lock) await syncQueue(true); });
    } else await syncQueue(true);
  })().finally(() => { activeSync = null; });
  return activeSync;
}

async function syncQueue(attendanceAllowed: boolean) {
  if (typeof navigator !== "undefined" && !navigator.onLine) return;

  const queue = await listActions();
  let attendanceScope: AttendanceScope | undefined;
  if (attendanceAllowed && queue.some(item => item.type === ATTENDANCE_TYPE && item.attendanceScope && (item.status === "pending" || item.status === "syncing") && (!item.nextRetryAt || new Date(item.nextRetryAt) <= new Date()))) {
    try {
      const response = await fetch("/api/professor/presencas", { cache: "no-store" });
      if (response.ok) attendanceScope = (await response.json()).scope;
    } catch { /* no verified scope: leave attendance untouched */ }
  }

  // Filter items: only process items that are pending, and have reached their nextRetryAt time
  const eligible = queue.filter((item) => {
    if (item.type === ATTENDANCE_TYPE && !sameAttendanceScope(item.attendanceScope, attendanceScope)) return false;
    if (item.status === "conflict" || item.status === "synced" || item.status === "failed") {
      return false;
    }
    if (item.nextRetryAt && new Date(item.nextRetryAt) > new Date()) {
      return false;
    }
    return true;
  });

  const ordered = [...eligible].sort((a, b) => a.createdAt.localeCompare(b.createdAt));

  for (const candidate of ordered) {
    if(candidate.type==='horarios_quadro'){
      candidate.status='conflict';candidate.lastError='Horário antigo por recuperar no editor.';
      await enqueueAction(candidate);continue;
    }
    const isAttendance = candidate.type === ATTENDANCE_TYPE;
    const item = isAttendance
      ? attendanceScope ? await claimAttendanceAttempt(candidate.id,attendanceScope,candidate.headers["idempotency-key"]) : null
      : candidate;
    if (!item) continue;
    const persist = isAttendance ? finishAttendanceAttempt : enqueueAction;
    if (!isAttendance) {
      item.status = "syncing";
      item.lastAttemptAt = new Date().toISOString();
      await enqueueAction(item);
    }

    try {
      const res = await fetch(item.url, {
        method: item.method,
        headers: item.headers,
        body: item.body ?? undefined,
      });

      if (res.ok) {
        if (item.type === ATTENDANCE_TYPE) {
          const result = await res.json().catch(() => null);
          if (!result?.ok) throw new Error("Confirmação de sincronização inválida.");
          // Keep the verified context and marks locally until correction or logout.
          await persist({ ...item, status: "synced", lastError: null });
        } else await removeAction(item.id);
      } else if (item.type === ATTENDANCE_TYPE && (res.status === 401 || res.status === 403)) {
        // Account/school may have changed between scope verification and POST.
        item.status = res.status === 401 ? "pending" : "conflict";
        item.lastError = "A sessão ou a atribuição da chamada mudou.";
        await persist(item);
        continue;
      } else if (res.status === 409) {
        // 409 Conflict - Stop processing queue to prevent out-of-order execution and wait for resolution
        item.status = "conflict";
        item.lastError = "Conflito (409)";
        try {
          const data = await res.json();
          item.conflictData = data;
        } catch {
          item.conflictData = { message: "Erro 409: Conflito no servidor" };
        }
        await persist(item);
        if (item.type === ATTENDANCE_TYPE) continue;
        break;
      } else {
        // Server or other error (5xx, 400, etc.)
        await handleRetry(item, `Erro de requisição: Código ${res.status}`,persist);
        break;
      }
    } catch (err) {
      // Network failure or fetch exception
      const errorMessage = err instanceof Error ? err.message : "Falha na conexão de rede";
      await handleRetry(item, errorMessage,persist);
      break;
    }
  }
}

async function handleRetry(item: OfflineQueueItem, errorMessage: string, persist: (item:OfflineQueueItem)=>Promise<void>) {
  item.retryCount += 1;
  item.lastError = errorMessage;

  if (item.retryCount >= 5) {
    item.status = "failed";
    item.nextRetryAt = null;
  } else {
    item.status = "pending";
    // Exponential backoff: 30s, 60s, 120s, 240s...
    const backoffSeconds = Math.pow(2, item.retryCount) * 15;
    const nextRetry = new Date();
    nextRetry.setSeconds(nextRetry.getSeconds() + backoffSeconds);
    item.nextRetryAt = nextRetry.toISOString();
  }

  await persist(item);
}
