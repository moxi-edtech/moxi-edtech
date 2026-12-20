// Exercise the actual route handler with a synthetic PostgREST result cap.
// This adapter is not a proof of database RLS or a production session.
import assert from "node:assert/strict";
import { register } from "node:module";
import { test } from "node:test";

type Row = Record<string, unknown> & { id: string };
const roster = Array.from({ length: 1450 }, (_, n) => {
  const id = String(n).padStart(6, "0");
  return {
    id,
    nome: n < 2 ? "Álvaro" : `Nome ${id}`,
    escola_id: "school",
    matriculas: [
      { id: `foreign${id}`, session_id: "another-year", ano_letivo: 2026, status: "ativa", turma_id: "foreign" },
      { id: `legacy${id}`, session_id: null, ano_letivo: 2026, status: "ativa", turma_id: "legacy" },
      { id: `m${id}`, session_id: "current-year", ano_letivo: 2026, status: "ativa", turma_id: "t1", turma: { nome: "Turma A" } },
    ],
  };
});
const fees = roster.flatMap(row => Array.from({ length: 18 }, (_, n) => ({
  id: `${row.id}-${String(n).padStart(2, "0")}`, aluno_id: row.id, escola_id: "school",
  matricula_id: `m${row.id}`, ano_letivo: "2026", status: n === 0 ? "pago" : "pendente", valor: 10,
  data_vencimento: "2000-01-01",
})));
let activeUser = true, failPage = false;
let rosterReads = 0;
class Query {
  private cursor = "";
  private rows: Row[];
  private table: string;
  constructor(table: string) { this.table = table; this.rows = table === "alunos" ? roster : fees; }
  select() { return this; }
  eq(field: string, value: unknown) { this.rows = this.rows.filter(row => row[field] === value); return this; }
  in(field: string, values: unknown[]) { this.rows = this.rows.filter(row => values.includes(row[field])); return this; }
  or(filter: string, opts: { referencedTable: string }) {
    assert.equal(opts.referencedTable, "matriculas");
    assert.equal(filter, "session_id.eq.current-year,and(session_id.is.null,ano_letivo.eq.2026)");
    // Keep foreign year in fixture deliberately: the JS selector must still reject it.
    return this;
  }
  order(field: string) { assert.equal(field, "id"); return this; }
  limit() { return this; }
  abortSignal(signal: AbortSignal) { assert.ok(signal instanceof AbortSignal); return this; }
  gt(field: string, value: string) { assert.equal(field, "id"); this.cursor = value; return this; }
  then(resolve: (r: { data: Row[] | null; error: Error | null }) => unknown) {
    if (this.table === "alunos") rosterReads++;
    if (this.table === "alunos" && this.cursor && failPage) return resolve({ data: null, error: new Error("page failed") });
    return resolve({ data: this.rows.filter(row => row.id > this.cursor).slice(0, 700), error: null });
  }
}
const state = Symbol.for("klasse.finance-roster-test");
const globals = globalThis as typeof globalThis & Record<symbol, unknown>;
globals[state] = {
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user: activeUser ? { id: "finance-test-user" } : null } }) },
    from: (table: string) => new Query(table) }),
  resolveEscolaIdForUser: async (_: unknown, id: string, school: string) => id === "finance-test-user" && school === "school" ? school : null,
  resolveAcademicYearContext: async (_: unknown, context: { operation: string }) => {
    assert.equal(context.operation, "READ");
    return { anoLetivoId: "current-year", anoLetivoLabel: "2026/2027" };
  },
};
const adapters: Record<string, string> = {
  "next/server": "export const NextResponse = { json: Response.json.bind(Response) };",
  "@/lib/supabase/server": "export const { createClient } = globalThis[Symbol.for('klasse.finance-roster-test')];",
  "@/lib/tenant/resolveEscolaIdForUser": "export const { resolveEscolaIdForUser } = globalThis[Symbol.for('klasse.finance-roster-test')];",
  "@/lib/academic-year/context": "export const { resolveAcademicYearContext } = globalThis[Symbol.for('klasse.finance-roster-test')];",
};
const paginationUrl = new URL("../../src/lib/financeiro/roster-pagination.ts", import.meta.url).href;
register("data:text/javascript," + encodeURIComponent(`
export async function resolve(specifier, context, next) {
  if (!context.parentURL?.endsWith("/src/app/api/financeiro/alunos/route.ts")) return next(specifier, context);
  if (specifier === "@/lib/financeiro/roster-pagination") return { shortCircuit: true, url: ${JSON.stringify(paginationUrl)} };
  const adapters = ${JSON.stringify(adapters)};
  if (adapters[specifier]) return { shortCircuit: true, url: "data:text/javascript," + encodeURIComponent(adapters[specifier]) };
  return next(specifier, context);
}
`), import.meta.url);
const { GET } = await import("../../src/app/api/financeiro/alunos/route.ts");

test("finance GET returns a complete filtered roster and charges beyond the REST cap", async () => {
  const response = await GET(new Request("http://test.local/api/financeiro/alunos?escola_id=school&turmaId=t1"));
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "private, no-store");
  const body = await response.json();
  assert.equal(body.length, 1450);
  assert.equal(new Set(body.map((row: Row) => row.id)).size, 1450);
  assert.equal(rosterReads, 4);
  const equalNames = body.filter((row: Row) => row.nome === "Álvaro");
  assert.deepEqual(equalNames.map((row: Row) => row.id), ["000001", "000000"]);
  for (const row of body) {
    assert.equal(row.turmaId, "t1");
    assert.equal(row.matriculaId, `m${row.id}`);
    assert.equal(row.valorEmDivida, 170);
    assert.equal(row.qtdMensalidadesAtrasadas, 17);
  }
});
test("finance GET returns no partial roster or fallback tenant on failure", async () => {
  const req = (school: string) => new Request(`http://test.local/api/financeiro/alunos?escola_id=${school}`);
  const readsBefore = rosterReads;
  assert.equal((await GET(req("other"))).status, 403);
  activeUser = false;
  try { assert.equal((await GET(req("school"))).status, 401); }
  finally { activeUser = true; }
  assert.equal(rosterReads, readsBefore);
  failPage = true;
  try {
    const response = await GET(req("school"));
    assert.equal(response.status, 500);
    assert.deepEqual(await response.json(), { error: "page failed" });
  } finally { failPage = false; }
});
