import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { fetchAllRooms } from "../../src/lib/horarios/fetch-all-rooms";

const rows = Array.from({ length: 501 }, (_, i) => ({
 id: "00000000-0000-4000-8000-" + String(i + 1).padStart(12, "0"),
 nome: "Sala " + String(501 - i).padStart(3, "0"), tipo: null, capacidade: null,
}));
const reply = (items: typeof rows, next_cursor: string | null) => Response.json({ ok: true, items, next_cursor });

test("salas: 501 registos, páginas de 50, ordenação final e nenhum truncamento", async () => {
 let calls = 0;
 const mock: typeof fetch = async input => {
  const url = new URL(String(input), "https://fixture.invalid");
  const cursor = url.searchParams.get("cursor");
  const start = cursor === null ? 0 : rows.findIndex(r => r.id === cursor) + 1;
  const page = rows.slice(start, start + 50);
  calls++;
  return reply(page, page.length === 50 ? page[49]!.id : null);
 };
 const actual = await fetchAllRooms("school", undefined, mock);
 assert.equal(calls, 11);
 assert.equal(actual.length, 501);
 assert.equal(actual[0]!.nome, "Sala 001");
 assert.equal(new Set(actual.map(r => r.id)).size, 501);
});
test("salas: página incompleta ou cursor repetido nunca devolve sucesso parcial", async () => {
 let calls = 0;
 const mock: typeof fetch = async () => {
  calls++;
  return calls === 1 ? reply(rows.slice(0, 50), rows[49]!.id) : reply(rows.slice(0, 50), rows[49]!.id);
 };
 await assert.rejects(fetchAllRooms("school", undefined, mock), /lista de salas mudou/);
 assert.equal(calls, 2);
 let failureCalls = 0;
 const fail: typeof fetch = async () => ++failureCalls === 1 ? reply(rows.slice(0, 50), rows[49]!.id) : new Response("{}", { status: 403 });
 await assert.rejects(fetchAllRooms("school", undefined, fail), /consultar todas/);
 const aborted = new AbortController(); aborted.abort();
 await assert.rejects(fetchAllRooms("school", aborted.signal, mock));
});
test("salas: API limita 50 e consumidores usam o leitor paginado", () => {
 const route = readFileSync("src/app/api/escolas/[id]/salas/route.ts", "utf8");
 assert.match(route, /\.eq\('escola_id', escolaIdResolved\)/);
 assert.match(route, /\.limit\(50\)/);
 assert.match(route, /query\.gt\('id', cursor\)/);
 for (const path of ["src/hooks/useHorarioData.ts", "src/components/escola/horarios/wizard/StepSalas.tsx"]) {
  assert.match(readFileSync(path, "utf8"), /await fetchAllRooms\(|fetchAllRooms\(escolaId,/);
 }
});
