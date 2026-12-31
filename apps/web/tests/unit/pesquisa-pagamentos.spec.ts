import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { limparPesquisa, PESQUISA_DEMASIADO_AMPLA, pesquisarPagamentos } from "../../src/lib/financeiro/pesquisa-pagamentos";

type Pagamento = { id: string; aluno_id: string | null; metodo: string; created_at: string };

function cenario(totalAlunos: number, pagamentos: Pagamento[]) {
  const consultas: string[] = [];
  const alunos: any = { data: Array.from({ length: totalAlunos }, (_, i) => ({ id: `a${String(i).padStart(4, "0")}` })), error: null };
  const filtros: unknown[][] = [];
  for (const metodo of ["select", "eq", "ilike", "order"]) alunos[metodo] = (...args: unknown[]) => { filtros.push([metodo, ...args]); return alunos; };
  alunos.limit = async (n: number) => ({ data: alunos.data.slice(0, n), error: null });
  const base = (linhas = pagamentos): any => ({
    or: (filtro: string) => { consultas.push("or"); return base(linhas.filter((p) => filtro.includes(`metodo.ilike.%${p.metodo}%`))); },
    in: (_: string, ids: string[]) => { consultas.push(`in:${ids.length}`); return base(linhas.filter((p) => p.aluno_id && ids.includes(p.aluno_id))); },
    eq: (_: string, id: string) => { consultas.push("eq"); return base(linhas.filter((p) => p.id === id)); },
    then: (ok: any) => ok({ data: [...linhas].sort((a, b) => (a.created_at < b.created_at ? 1 : -1)).slice(0, 50), error: null }),
  });
  return { s: { from: () => alunos } as any, base: () => base(), consultas, filtros };
}

test("pagamento de um aluno além dos primeiros 50 com o mesmo nome aparece", async () => {
  const { s, base, consultas, filtros } = cenario(230, [{ id: "p1", aluno_id: "a0229", metodo: "cash", created_at: "2026-12-30" }]);
  const { data, error } = await pesquisarPagamentos<Pagamento>(s, "escola", "Maria", 50, base);
  assert.equal(error, null);
  assert.deepEqual(data.map((p) => p.id), ["p1"]);
  assert.deepEqual(consultas, ["or", "in:100", "in:100", "in:30"]);
  assert.ok(filtros.some(([m, c, v]) => m === "eq" && c === "escola_id" && v === "escola"));
});

test("a união não repete pagamentos e devolve os mais recentes de todos os blocos", async () => {
  const pagamentos = Array.from({ length: 120 }, (_, i) => ({ id: `p${i}`, aluno_id: `a${String(i).padStart(4, "0")}`, metodo: "tpa", created_at: `2026-01-01T00:${String(Math.floor(i / 60)).padStart(2, "0")}:${String(i % 60).padStart(2, "0")}` }));
  const { s, base } = cenario(120, pagamentos);
  const { data } = await pesquisarPagamentos<Pagamento>(s, "escola", "tpa", 50, base);
  assert.equal(data.length, 50);
  assert.equal(new Set(data.map((p) => p.id)).size, 50);
  assert.equal(data[0].id, "p119");
  assert.equal(data[49].id, "p70");
});

test("pesquisa demasiado ampla é dita, nunca devolve uma lista incompleta", async () => {
  const { s, base, consultas } = cenario(600, []);
  const r = await pesquisarPagamentos<Pagamento>(s, "escola", "a", 50, base);
  assert.equal(r.error, PESQUISA_DEMASIADO_AMPLA);
  assert.equal(consultas.length, 0);
});

test("lista e exportação usam a mesma pesquisa e a escola pedida", () => {
  assert.equal(limparPesquisa(' Maria,(x)"%* '), "Maria  x");
  for (const path of ["src/app/api/financeiro/pagamentos/route.ts", "src/app/escola/[id]/(portal)/financeiro/pagamentos/export/route.ts"]) {
    const codigo = readFileSync(path, "utf8");
    assert.match(codigo, /pesquisarPagamentos<PagamentoRow>\(s, escolaId, q,/);
    assert.match(codigo, /\.eq\(['"]escola_id['"], escolaId\)/);
  }
  assert.match(readFileSync("src/app/escola/[id]/(portal)/financeiro/pagamentos/export/route.ts", "utf8"), /resolveEscolaIdForUser\(s, userRes\.user\.id, \(await params\)\.id\)/);
});
