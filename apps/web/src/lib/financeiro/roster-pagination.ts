const ACTIVE = new Set(["ativa", "ativo"]);
const HISTORICAL = new Set([
  ...ACTIVE, "concluida", "concluido", "encerrada", "encerrado",
  "finalizada", "finalizado", "transferida", "transferido",
]);

type Enrollment = {
  id: string;
  session_id: string | null;
  ano_letivo: string | number | null;
  status: string | null;
};

const statusOf = (row: Enrollment) => (row.status ?? "").toLowerCase();

/** A labelled year may only stand in for a missing session, never a different one. */
export function chooseFinanceEnrollment<T extends Enrollment>(
  rows: readonly T[], sessionId: string, year: number,
): T | undefined {
  return rows.filter(row => HISTORICAL.has(statusOf(row)) &&
    (row.session_id === sessionId || (row.session_id === null && Number(row.ano_letivo) === year)))
    .sort((a, b) => Number(b.session_id === sessionId) - Number(a.session_id === sessionId) ||
      Number(ACTIVE.has(statusOf(b))) - Number(ACTIVE.has(statusOf(a))) ||
      (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))[0];
}

/** Keep reading after short pages: PostgREST may cap below the requested page size. */
export async function* financeRosterPages<T extends { id: string }>(
  read: (after?: string) => PromiseLike<{ data: T[] | null; error: unknown }>,
  signal: AbortSignal,
): AsyncGenerator<T[]> {
  let cursor: string | undefined;
  for (;;) {
    signal.throwIfAborted();
    const { data, error } = await read(cursor);
    signal.throwIfAborted();
    if (error) throw error;
    if (!data?.length) return;
    for (const row of data) {
      if (!row.id || (cursor !== undefined && row.id <= cursor)) {
        throw new Error("A listagem financeira devolveu uma página fora de ordem.");
      }
      cursor = row.id;
    }
    yield data;
  }
}
