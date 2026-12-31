import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { NextResponse } from "next/server";
import { correctionApply, correctionBlockers, correctionRead } from "../../src/lib/institutional-access/class-correction";

const [school, student, year, matricula, source, target] = Array.from({ length: 6 }, (_, i) => `00000000-0000-4000-8000-${String(i + 1).padStart(12, "0")}`);
const revision = "a".repeat(32);
const reply = (body: unknown, status = 200) => NextResponse.json(body, { status });
const failure = (error: { code?: string }) => reply({ ok: false, code: error.code }, error.code === "42501" ? 403 : 409);
const db = (data: unknown, code?: string) => {
  const calls: unknown[] = [];
  return { calls, rpc: async (name: string, args: Record<string, unknown>) => { calls.push([name, args]); return { data, error: code ? { code } : null }; } };
};
const write = { year, student, source, target, revision, reason: "Matriculado na classe errada", confirm: true };
const preview = { ok: true, allow: false, blockers: ["preco_destino_em_falta"], summary: { notes_count: 2, disciplines: ["História"], reports_source: 1, reports_target: 0 },
  vagas_restantes: 3, mudanca_turno: false, revision, matricula_id: matricula, turma_destino_id: target, turma_atual_id: source, ano_letivo_id: year, ano_letivo: 2026, private_value: 1 };

test("every blocker the database can return has a message for the operator", () => {
  const sql = readFileSync(new URL("../../../../supabase/ops/candidates/class_correction_archive_v1.sql", import.meta.url), "utf8");
  const codes = [...sql.matchAll(/array_append\(b,'([a-z_]+)'\)/g)].map((match) => match[1]);
  assert.ok(codes.length >= 14);
  assert.deepEqual([...new Set(codes)].sort(), Object.keys(correctionBlockers).sort());
});

test("preview translates blockers, hides unknown fields and accepts a view without finances", async () => {
  const body = await (await correctionRead(db(preview), school, { year, student, source: null, target }, reply, failure)).json();
  assert.equal(body.allow, false);
  assert.deepEqual(body.blockers, [correctionBlockers.preco_destino_em_falta]);
  assert.equal(body.private_value, undefined);
  assert.equal(body.summary.fee_new, undefined);
});

test("a preview for another class is refused", async () => {
  assert.equal((await correctionRead(db({ ...preview, turma_destino_id: source }), school, { year, student, source: null, target }, reply, failure)).status, 503);
});

test("nothing is written without a student or an explicit confirmation", async () => {
  const client = db({});
  assert.equal((await correctionApply(client, school, { ...write, confirm: false }, reply, failure)).status, 409);
  assert.equal((await correctionApply(client, school, { ...write, student: null }, reply, failure)).status, 400);
  assert.deepEqual(client.calls, []);
});

test("apply sends the reviewed revision and only confirms a matching result", async () => {
  const result = { ok: true, matricula_id: matricula, target_turma_id: target, transferred: 1, notes_archived: 2, reports_reopened: 0, fees_updated: 9, fees_review: 0, replayed: false };
  const client = db(result);
  assert.equal((await correctionApply(client, school, write, reply, failure)).status, 200);
  assert.deepEqual(client.calls, [["klasse_class_correction_apply_v1", { p_school: school, p_year: year, p_student: student, p_source: source, p_target: target, p_revision: revision, p_reason: write.reason, p_confirm: true }]]);
  assert.equal((await correctionApply(db({ ...result, target_turma_id: source }), school, write, reply, failure)).status, 502);
});

test("a missing database function is reported as unavailable; refusals keep their status", async () => {
  assert.equal((await correctionApply(db(null, "PGRST202"), school, write, reply, failure)).status, 503);
  assert.equal((await correctionApply(db(null, "42501"), school, write, reply, failure)).status, 403);
});
