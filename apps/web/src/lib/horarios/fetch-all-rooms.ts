import { timeoutSignal } from "../browser-compat";
export type TimetableRoom = { id: string; nome: string; tipo: string | null; capacidade: number | null };

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Load bounded pages without publishing a partial list. One deadline covers the whole read. */
export async function fetchAllRooms(schoolId: string, signal?: AbortSignal, request: typeof fetch = fetch): Promise<TimetableRoom[]> {
  const activeSignal = timeoutSignal(15000, signal);
  const base = `/api/escolas/${encodeURIComponent(schoolId)}/salas`;
  const items: TimetableRoom[] = [];
  const seen = new Set<string>();
  let cursor: string | null = null;
  do {
    if (activeSignal.aborted) throw new Error("AbortError");
    const res = await request(cursor ? base + "?cursor=" + encodeURIComponent(cursor) : base, { cache: "no-store", signal: activeSignal });
    const page = await res.json();
    if (!res.ok || page?.ok !== true || !Array.isArray(page.items) || page.items.length > 50 ||
        !(page.next_cursor === null || typeof page.next_cursor === "string")) {
      throw new Error("Não foi possível consultar todas as salas.");
    }
    for (const room of page.items) {
      if (!room || typeof room.id !== "string" || !uuid.test(room.id) || typeof room.nome !== "string" || seen.has(room.id) ||
          (cursor !== null && room.id.toLowerCase() <= cursor.toLowerCase())) {
        throw new Error("A lista de salas mudou. Actualize antes de continuar.");
      }
      seen.add(room.id);
      items.push(room);
    }
    const next: string | null = page.next_cursor;
    if (next !== null && (page.items.length !== 50 || next !== page.items[page.items.length - 1]?.id ||
        (cursor !== null && next.toLowerCase() <= cursor.toLowerCase()))) {
      throw new Error("Não foi possível consultar todas as salas.");
    }
    cursor = next;
  } while (cursor !== null);
  if (activeSignal.aborted) throw new Error("AbortError");
  return items.sort((a, b) => a.nome.localeCompare(b.nome, "pt") || a.id.localeCompare(b.id));
}
