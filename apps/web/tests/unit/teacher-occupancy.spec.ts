import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { teacherBusyMap, type TeacherOccupancy, type TeacherOccupancyItem } from "../../src/lib/horarios/teacher-occupancy";

const turmas = [
  { id: "a", nome: "11.ª A", classe_id: "11" }, { id: "b", nome: "11.ª B", classe_id: "11" }, { id: "c", nome: "12.ª C", classe_id: "12" },
] as unknown as TeacherOccupancy["turmas"];
const row = (extra: Partial<TeacherOccupancyItem> = {}): TeacherOccupancyItem => ({ slot_id: "s1", turma_id: "b", disciplina_id: "mat", professor_id: "p1", sala_id: "r1", aula_conjunta_turma_id: null, dia_semana: 1, inicio: "08:00:00", fim: "08:45:00", ...extra });
const candidate = { slot_id: "s1", disciplina_id: "mat", professor_id: "p1", sala_id: "r1", turma_id: "b", turma_nome: "11.ª B", joint_with_current: false };
const run = (items: TeacherOccupancyItem[], candidates = [candidate]) => teacherBusyMap({
  occupancy: { items, turmas }, turmaId: "a", slotLookup: { "Segunda-1": "s1", "Segunda-2": "s2" },
  slots: new Map([["s1", { dia_semana: 1, inicio: "08:00", fim: "08:45" }], ["s2", { dia_semana: 1, inicio: "08:45", fim: "09:30" }]]),
  subjects: [{ id: "mat", professorId: "p1" }, { id: "fis", professorId: "p1" }, { id: "bio", professorId: "p2" }, { id: "ing", professorId: null }], candidates,
});

test("mesma disciplina, classe e tempo: pode juntar; outra disciplina: ocupado", () => {
  const map = run([row()]);
  assert.deepEqual(map["Segunda-1"].mat.join, { turmaId: "b", professorId: "p1", roomId: "r1" });
  assert.equal(map["Segunda-1"].fis.join, undefined);
  assert.match(map["Segunda-1"].fis.label, /11\.ª B/);
  assert.equal(map["Segunda-1"].bio, undefined);
  assert.equal(map["Segunda-1"].ing, undefined, "sem professor não há ocupação");
  assert.equal(map["Segunda-2"], undefined, "tempos encostados não chocam");
});
test("só junta o que o leitor canónico reconhece", () => {
  assert.equal(run([row()], [])["Segunda-1"].mat.join, undefined, "não é candidata");
  assert.equal(run([row({ sala_id: "r2" })])["Segunda-1"].mat.join, undefined, "sala diferente");
  assert.equal(run([row({ turma_id: "c" })], [{ ...candidate, turma_id: "c" }])["Segunda-1"].mat.join, undefined, "outra classe");
  assert.equal(run([row({ aula_conjunta_turma_id: "z" })])["Segunda-1"].mat.join, undefined, "já pertence a outro grupo");
  assert.equal(run([row(), row({ turma_id: "c", disciplina_id: "fis" })])["Segunda-1"].mat.join, undefined, "professor em duas turmas");
});
test("sobreposição parcial conta; ligação existente e própria turma não", () => {
  const partial = run([row({ slot_id: "x", inicio: "08:30", fim: "09:00" })]);
  assert.ok(partial["Segunda-1"].mat); assert.ok(partial["Segunda-2"].mat);
  assert.deepEqual(run([row({ aula_conjunta_turma_id: "a" })]), {});
  assert.deepEqual(run([row({ turma_id: "a" })]), {});
  assert.deepEqual(teacherBusyMap({ occupancy: null, turmaId: "a", slotLookup: { k: "s1" }, slots: new Map(), subjects: [] }), {});
});
test("a rota é só leitura, resolve a escola, autoriza e nunca devolve leitura parcial", () => {
  const route = readFileSync(new URL("../../src/app/api/escolas/[id]/horarios/ocupacao/route.ts", import.meta.url), "utf8");
  assert.doesNotMatch(route, /service_role|supabaseAdmin|export async function (POST|PUT|PATCH|DELETE)|\.(insert|update|upsert|delete)\(/i);
  assert.match(route, /resolveEscolaIdForUser\(supabase, user\.id, id, id\)/);
  assert.ok(route.indexOf("authorizeTimetableManage(") < route.indexOf('.from("turmas")'), "autoriza antes de ler");
  assert.equal(route.match(/\.from\("/g)?.length, route.match(/\.eq\("escola_id", escolaId\)/g)?.length);
  assert.match(route, /private, no-store/);
  assert.ok((route.match(/return incomplete\(\)/g)?.length ?? 0) >= 4);
});
