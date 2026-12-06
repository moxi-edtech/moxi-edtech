import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { ensureEditableCurriculoForClass } from "../../src/lib/curriculo/ensureEditableCurriculoForClass";

type Reply = { data: any; error?: { message: string; code?: string } | null };
type Call = { table: string; method: string; args: any[] };

function mockSupabase(replies: Reply[]) {
  const calls: Call[] = [];
  const queue = [...replies];
  const supabase = {
    from(table: string) {
      const query: any = {};
      for (const method of ["select", "eq", "order", "limit", "insert"]) {
        query[method] = (...args: any[]) => {
          calls.push({ table, method, args });
          return query;
        };
      }
      function resolve() {
        const reply = queue.shift();
        assert.ok(reply, "unexpected query: " + table);
        return Promise.resolve({ error: null, ...reply });
      }
      query.maybeSingle = resolve;
      query.single = resolve;
      query.then = (accept: any, reject: any) => resolve().then(accept, reject);
      return query;
    },
  };
  return { supabase, calls, queue };
}

const scope = { escolaId: "school", cursoId: "course", classeId: "class", anoLetivoId: "year" };

test("unknown class is rejected before any curriculum mutation", async () => {
  const { supabase, calls } = mockSupabase([{ data: null }]);
  await assert.rejects(ensureEditableCurriculoForClass({ ...scope, supabase }), /Classe não encontrada/);
  assert.equal(calls.some(c => c.method === "insert"), false);
});

test("another school's year is rejected before any curriculum mutation", async () => {
  const { supabase, calls } = mockSupabase([
    { data: { id: "class", ano_letivo_id: null } },
    { data: null },
  ]);
  await assert.rejects(ensureEditableCurriculoForClass({ ...scope, supabase }), /Ano letivo não encontrado/);
  assert.equal(calls.some(c => c.method === "insert"), false);
  assert.ok(calls.some(c => c.table === "anos_letivos" && c.method === "eq" && c.args[0] === "escola_id" && c.args[1] === "school"));
});

test("year-bound class cannot be edited for a different year", async () => {
  const { supabase, calls } = mockSupabase([
    { data: { id: "class", ano_letivo_id: "other-year" } },
    { data: { id: "year" } },
  ]);
  await assert.rejects(ensureEditableCurriculoForClass({ ...scope, supabase }), /não pertence ao ano/);
  assert.equal(calls.some(c => c.method === "insert"), false);
});

test("editing a published school matrix keeps its template origin and academic metadata", async () => {
  const source = {
    disciplina_id: "subject", classe_id: "class", curso_id: "course",
    preset_subject_id: "preset-subject", obrigatoria: false, classificacao: "optativa",
    carga_horaria_semanal: 3, modelo_excecao_id: "exception",
    conta_para_media_med: false, status_horario: "completo", status_avaliacao: "completo",
  };
  const { supabase, calls, queue } = mockSupabase([
    { data: { id: "class", ano_letivo_id: "year" } },
    { data: { id: "year" } },
    { data: null },
    { data: { id: "published", version: 1, status: "published" } },
    { data: { id: "draft" } },
    { data: [source] },
    { data: null },
  ]);
  const result = await ensureEditableCurriculoForClass({ ...scope, supabase });
  assert.deepEqual(result, { draftCurriculoId: "draft", anoLetivoId: "year", createdDraft: true });
  const read = calls.find(c => c.table === "curso_matriz" && c.method === "select");
  for (const key of Object.keys(source)) assert.ok(read?.args[0].split(", ").includes(key), key);
  const write = calls.find(c => c.table === "curso_matriz" && c.method === "insert");
  assert.deepEqual(write?.args[0], [{ ...source, escola_id: "school", curso_curriculo_id: "draft" }]);
  assert.equal(queue.length, 0);
});

test("an existing school draft is reused without reinstalling the template", async () => {
  const { supabase, calls } = mockSupabase([
    { data: { id: "class", ano_letivo_id: "year" } },
    { data: { id: "year" } },
    { data: { id: "draft", version: 2 } },
  ]);
  assert.deepEqual(await ensureEditableCurriculoForClass({ ...scope, supabase }),
    { draftCurriculoId: "draft", anoLetivoId: "year", createdDraft: false });
  assert.equal(calls.some(c => c.method === "insert"), false);
});

test("legacy template installer filters inactive subjects and copies template provenance", () => {
  const source = readFileSync("src/lib/academico/curriculum-apply.ts", "utf8");
  const loader = source.slice(source.indexOf("async function loadPresetSubjects"), source.indexOf("function buildDefaultAdvancedConfig"));
  assert.match(loader, /\.eq\("is_active", true\)/);
  const clone = source.slice(source.indexOf("async function createCurriculoDraft"), source.indexOf("function buildCargaByClassFromPreset"));
  for (const field of ["preset_subject_id", "modelo_excecao_id", "conta_para_media_med"]) assert.ok(clone.includes(field), field);
});
