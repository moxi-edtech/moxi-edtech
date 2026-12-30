import { createUuid } from "@/lib/browser-compat";
import { ATTENDANCE_TYPE, sameAttendanceScope, type AttendanceScope, type AttendanceStatus } from "./attendance";
import type { Json } from "~types/supabase";

const DB_NAME = "klasse-offline";
const DB_VERSION = 2;
const SNAPSHOT_STORE = "snapshots";
const QUEUE_STORE = "queue";

export type SnapshotRecord<T> = {
  key: string;
  payload: T;
  updatedAt: string;
};

export type QueueItemStatus = 'pending' | 'syncing' | 'synced' | 'failed' | 'conflict';

export type OfflineQueueItem = {
  id: string;
  url: string;
  method: string;
  headers: Record<string, string>;
  body: string | null;
  type: string;
  createdAt: string;
  attendanceScope?: AttendanceScope;
  syncAttemptId?: string;
  syncLeaseUntil?: number;

  // V2 Fields
  mutationId: string | null;
  baseVersion: number | null;
  payloadHash: string | null;
  status: QueueItemStatus;
  retryCount: number;
  lastAttemptAt: string | null;
  nextRetryAt: string | null;
  lastError: string | null;
  conflictData: Json | null;
};

function isBrowser() {
  return typeof window !== "undefined" && "indexedDB" in window;
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (!isBrowser()) {
      reject(new Error("IndexedDB unavailable"));
      return;
    }

    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onerror = () => reject(request.error ?? new Error("Failed to open IndexedDB"));
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(SNAPSHOT_STORE)) {
        db.createObjectStore(SNAPSHOT_STORE, { keyPath: "key" });
      }
      if (!db.objectStoreNames.contains(QUEUE_STORE)) {
        db.createObjectStore(QUEUE_STORE, { keyPath: "id" });
      }
    };
    request.onsuccess = () => resolve(request.result);
  });
}

async function withStore<T>(
  storeName: string,
  mode: IDBTransactionMode,
  handler: (store: IDBObjectStore) => IDBRequest<T>
): Promise<T> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(storeName, mode);
    const store = transaction.objectStore(storeName);
    const request = handler(store);

    transaction.oncomplete = () => { db.close(); resolve(request.result); };
    transaction.onabort = () => { db.close(); reject(transaction.error ?? new Error("IndexedDB transaction aborted")); };
    transaction.onerror = () => { reject(transaction.error ?? new Error("IndexedDB transaction failed")); };
    request.onerror = () => reject(request.error ?? new Error("IndexedDB error"));
  });
}

export async function saveSnapshot<T>(key: string, payload: T) {
  if (!isBrowser()) return;
  const record: SnapshotRecord<T> = {
    key,
    payload,
    updatedAt: new Date().toISOString(),
  };
  await withStore(SNAPSHOT_STORE, "readwrite", (store) => store.put(record));
}

export async function readSnapshot<T>(key: string): Promise<SnapshotRecord<T> | null> {
  if (!isBrowser()) return null;
  try {
    const result = await withStore<SnapshotRecord<T> | undefined>(
      SNAPSHOT_STORE,
      "readonly",
      (store) => store.get(key)
    );
    return result ?? null;
  } catch {
    return null;
  }
}

export async function enqueueAction(item: OfflineQueueItem) {
  if (!isBrowser()) throw new Error("Armazenamento offline indisponível.");
  await withStore(QUEUE_STORE, "readwrite", (store) => store.put(item));
}

// One immutable pending submission per attendance context. IndexedDB add is
// atomic across tabs; a second click cannot overwrite an in-flight operation.
export type AttendanceDraft = { revision: string; baseVersion?: string; marks: Record<string, AttendanceStatus> };
const attendanceDraftKey = (id: string) => "draft:" + id;
export async function readAttendanceDraft(id: string): Promise<AttendanceDraft | null> {
  const record = await withStore<SnapshotRecord<AttendanceDraft> | undefined>(SNAPSHOT_STORE, "readonly", store => store.get(attendanceDraftKey(id)));
  return record?.payload ?? null;
}
// Compare-and-set keeps two tabs from silently overwriting each other's draft.
export async function writeAttendanceDraft(id: string, expectedRevision: string | null, marks: Record<string, AttendanceStatus>, baseVersion?: string, preservePrevious = false): Promise<AttendanceDraft> {
  const db = await openDb();
  const draft = { revision: createUuid(), marks, baseVersion };
  return new Promise((resolve, reject) => {
    const tx = db.transaction([SNAPSHOT_STORE, QUEUE_STORE], "readwrite");
    const snapshots = tx.objectStore(SNAPSHOT_STORE);
    const queueRequest = tx.objectStore(QUEUE_STORE).get(id);
    let conflict = false;
    queueRequest.onsuccess = () => {
      if (queueRequest.result) { conflict = true; tx.abort(); return; }
      const current = snapshots.get(attendanceDraftKey(id));
      current.onsuccess = () => {
        if ((current.result?.payload?.revision ?? null) !== expectedRevision) { conflict = true; tx.abort(); return; }
        if (preservePrevious && current.result?.payload) snapshots.put({ key: "archive:"+id+":"+current.result.payload.revision, payload: current.result.payload, updatedAt: new Date().toISOString() });
        snapshots.put({ key: attendanceDraftKey(id), payload: draft, updatedAt: new Date().toISOString() });
      };
    };
    tx.oncomplete = () => { db.close(); resolve(draft); };
    tx.onabort = () => { db.close(); reject(new Error(conflict ? "A chamada mudou noutro separador. Reveja o rascunho guardado." : "Não foi possível guardar o rascunho neste dispositivo.")); };
  });
}
// Queue and draft transition commit together. Never overwrite a pending item.
export async function addAttendanceAction(item: OfflineQueueItem, expectedRevision?: string | null) {
  const db = await openDb();
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction([SNAPSHOT_STORE, QUEUE_STORE], "readwrite");
    const store = tx.objectStore(QUEUE_STORE);
    const snapshots = tx.objectStore(SNAPSHOT_STORE);
    const current = snapshots.get(attendanceDraftKey(item.id));
    current.onsuccess = () => {
      if (expectedRevision !== undefined && (current.result?.payload?.revision ?? null) !== expectedRevision) { tx.abort(); return; }
      store.add(item);
      snapshots.delete(attendanceDraftKey(item.id));
    };
    tx.oncomplete = () => { db.close(); resolve(); };
    tx.onabort = () => { db.close(); reject(new Error("A chamada já foi guardada ou mudou noutro separador. Consulte o estado local.")); };
  });
}
export async function readAttendanceAction(id: string): Promise<OfflineQueueItem | null> {
  return (await withStore<OfflineQueueItem | undefined>(QUEUE_STORE, "readonly", store => store.get(id))) ?? null;
}
// Lease acquisition and completion are fenced by a unique attempt token.
// A suspended tab can never overwrite a receipt from a newer attempt.
export async function claimAttendanceAttempt(id: string, scope: AttendanceScope, mutation: string): Promise<OfflineQueueItem | null> {
  const db = await openDb();
  return new Promise((resolve,reject) => {
    const tx = db.transaction(QUEUE_STORE,"readwrite"), store = tx.objectStore(QUEUE_STORE);
    let claimed: OfflineQueueItem | null = null;
    const req = store.get(id);
    req.onsuccess = () => {
      const item = req.result as OfflineQueueItem | undefined;
      const now = Date.now();
      if (!item || item.type !== ATTENDANCE_TYPE || !sameAttendanceScope(item.attendanceScope,scope) || item.headers["idempotency-key"] !== mutation ||
          !["pending","syncing"].includes(item.status) || (item.nextRetryAt && Date.parse(item.nextRetryAt)>now) ||
          (item.status === "syncing" && (item.syncLeaseUntil ?? 0)>now)) return;
      claimed = {...item,status:"syncing",lastAttemptAt:new Date(now).toISOString(),syncAttemptId:createUuid(),syncLeaseUntil:now+120000};
      store.put(claimed);
    };
    tx.oncomplete=()=>{db.close();resolve(claimed);};
    tx.onabort=()=>{db.close();reject(tx.error??new Error("Não foi possível reservar a sincronização."));};
  });
}
export async function finishAttendanceAttempt(item: OfflineQueueItem): Promise<void> {
  const db=await openDb();
  return new Promise((resolve,reject)=>{
    const tx=db.transaction(QUEUE_STORE,"readwrite"),store=tx.objectStore(QUEUE_STORE),req=store.get(item.id);
    req.onsuccess=()=>{
      const current=req.result as OfflineQueueItem|undefined;
      if(current?.status==="syncing" && item.syncAttemptId && current.syncAttemptId===item.syncAttemptId && current.headers["idempotency-key"]===item.headers["idempotency-key"]) {
        store.put({...item,syncAttemptId:undefined,syncLeaseUntil:undefined});
      }
    };
    tx.oncomplete=()=>{db.close();resolve();};
    tx.onabort=()=>{db.close();reject(tx.error??new Error("Falha ao confirmar sincronização."));};
  });
}
export async function retryAttendanceAction(id: string) {
  const db = await openDb();
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction(QUEUE_STORE, "readwrite");
    const store = tx.objectStore(QUEUE_STORE);
    const request = store.get(id);
    request.onsuccess = () => {
      const item = request.result as OfflineQueueItem | undefined;
      if (item?.type === ATTENDANCE_TYPE && item.status === "failed") {
        store.put({ ...item, status: "pending", retryCount: 0, nextRetryAt: null, lastError: null });
      }
    };
    tx.oncomplete = () => { db.close(); resolve(); };
    tx.onabort = () => { db.close(); reject(tx.error ?? new Error("Não foi possível retomar a sincronização.")); };
  });
}
export async function reviewAttendanceConflict(id: string, expectedMutation: string, baseVersion: string, marks: Record<string, AttendanceStatus>): Promise<AttendanceDraft> {
  const db = await openDb();
  const draft = { revision: createUuid(), baseVersion, marks };
  return new Promise((resolve, reject) => {
    const tx = db.transaction([QUEUE_STORE,SNAPSHOT_STORE], "readwrite");
    const queue = tx.objectStore(QUEUE_STORE);
    const snapshots = tx.objectStore(SNAPSHOT_STORE);
    const request = queue.get(id);
    request.onsuccess = () => {
      const item = request.result as OfflineQueueItem | undefined;
      if (!item || item.status !== "conflict" || item.headers["idempotency-key"] !== expectedMutation) { tx.abort(); return; }
      snapshots.put({key:"archive:"+id+":"+expectedMutation,payload:item,updatedAt:new Date().toISOString()});
      snapshots.put({key:attendanceDraftKey(id),payload:draft,updatedAt:new Date().toISOString()});
      queue.delete(id);
    };
    tx.oncomplete = () => { db.close(); resolve(draft); };
    tx.onabort = () => { db.close(); reject(new Error("A operação local mudou. Volte a consultar a chamada.")); };
  });
}
export async function acknowledgeAttendanceReceipt(id: string) {
  const db = await openDb();
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction(QUEUE_STORE, "readwrite");
    const store = tx.objectStore(QUEUE_STORE);
    const request = store.get(id);
    request.onsuccess = () => { if (request.result?.status === "synced") store.delete(id); };
    tx.oncomplete = () => { db.close(); resolve(); };
    tx.onabort = () => { db.close(); reject(tx.error ?? new Error("Falha ao confirmar recibo local.")); };
  });
}
export async function listActions(): Promise<OfflineQueueItem[]> {
  if (!isBrowser()) return [];
  try {
    const items = await withStore<OfflineQueueItem[]>(QUEUE_STORE, "readonly", (store) => {
      return store.getAll();
    });
    const rawItems = items ?? [];
    return rawItems.map((item) => ({
      ...item,
      mutationId: item.mutationId ?? null,
      baseVersion: item.baseVersion ?? null,
      payloadHash: item.payloadHash ?? null,
      status: item.status ?? "pending",
      retryCount: item.retryCount ?? 0,
      lastAttemptAt: item.lastAttemptAt ?? null,
      nextRetryAt: item.nextRetryAt ?? null,
      lastError: item.lastError ?? null,
      conflictData: item.conflictData ?? null,
    }));
  } catch {
    return [];
  }
}

export async function removeAction(id: string) {
  if (!isBrowser()) return;
  await withStore(QUEUE_STORE, "readwrite", (store) => store.delete(id));
}

export async function clearOfflineData(): Promise<void> {
  if (!isBrowser()) return;
  return new Promise<void>((resolve, reject) => {
    const request = indexedDB.deleteDatabase(DB_NAME);
    request.onsuccess = () => {
      console.log("[IndexedDB] Offline database deleted successfully.");
      resolve();
    };
    request.onerror = () => {
      console.error("[IndexedDB] Error deleting offline database:", request.error);
      reject(request.error ?? new Error("Failed to delete offline database"));
    };
  });
}

/** Compare and swap within a single IndexedDB transaction. A second tab must
 * never replace the first tab's unacknowledged checkpoint. */
export async function compareAndSwapSnapshot<T extends {token:string}>(key:string,expected:string|null,payload:T|null):Promise<boolean>{
 const db=await openDb();
 return new Promise((resolve,reject)=>{
  const tx=db.transaction(SNAPSHOT_STORE,"readwrite");
  const store=tx.objectStore(SNAPSHOT_STORE);
  let matched=false;
  tx.oncomplete=()=>{db.close();resolve(matched);};
  tx.onabort=()=>{db.close();reject(tx.error??new Error("IndexedDB transaction aborted"));};
  const read=store.get(key);
  read.onsuccess=()=>{
   const current=read.result as SnapshotRecord<T>|undefined;
   if((current?.payload.token??null)!==expected)return;
   matched=true;
   if(payload)store.put({key,payload,updatedAt:new Date().toISOString()});else store.delete(key);
  };
 });
}
export async function hasPendingTimetableDrafts():Promise<boolean>{
 if(!isBrowser())return false;
 const keys=await withStore<IDBValidKey[]>(SNAPSHOT_STORE,"readonly",store=>store.getAllKeys());
 return keys.some(key=>typeof key==="string"&&key.startsWith("timetable-draft:v1:"));
}

/** Critical draft recovery must distinguish absence from an unreadable store. */
export async function readSnapshotStrict<T>(key:string):Promise<SnapshotRecord<T>|null>{
 const result=await withStore<SnapshotRecord<T>|undefined>(SNAPSHOT_STORE,"readonly",store=>store.get(key));
 return result??null;
}

/** Actor-scoped journal scan, including older single-record drafts. */
export async function listTimetableSnapshots<T>(prefix:string):Promise<SnapshotRecord<T>[]>{
 const bounds=IDBKeyRange.bound(prefix,prefix+"\uffff");
 return withStore<SnapshotRecord<T>[]>(SNAPSHOT_STORE,"readonly",store=>store.getAll(bounds));
}

/** Explicit logout must warn about any unsynchronised local academic work. */
export async function hasPendingAttendanceWork():Promise<boolean>{
 if(!isBrowser())return false;
 const [keys,actions]=await Promise.all([withStore<IDBValidKey[]>(SNAPSHOT_STORE,"readonly",store=>store.getAllKeys()),listActions()]);
 return keys.some(key=>typeof key==="string"&&key.startsWith("draft:attendance:"))||actions.some(item=>item.type===ATTENDANCE_TYPE&&item.status!=="synced");
}
