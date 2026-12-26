import assert from "node:assert/strict";
import { test } from "node:test";
import { joinTurmas, jointRoomChanged, resolveJointRoom } from "../../src/lib/horarios/shared-lesson-join";
import type { SharedLessonReceipt } from "../../src/lib/horarios/shared-lesson-write";

const pair = { primarySlotId: "s1", secondarySlotId: "s2", day: 1, start: "08:00", end: "08:45" };
const args = { schoolId: "escola", actorId: "actor", yearId: "ano", subjectId: "mat", turmaId: "a", revision: "r0",
  peers: [{ id: "b", revision: "rb", pairs: [pair] }, { id: "c", revision: "rc", pairs: [{ ...pair, secondaryFromSlotId: "s9" }] }] };
const server = (reject?: (body: any) => string | undefined) => {
  const calls: any[] = [], joined: string[] = [];
  return { calls, post: async (_school: string, body: any) => {
    calls.push(body);
    const error = reject?.(body); if (error) throw new Error(error);
    if (body.acao === "join") joined.push(body.turma_par_id);
    return { group_id: "g", primary_revision: "r" + calls.length, secondary_revision: "x",
      members: ["a", ...joined].map((turma_id) => ({ turma_id, revision: `${turma_id}${calls.length}`, anchor: turma_id === "a" })) } as unknown as SharedLessonReceipt;
  } };
};

test("junta várias turmas com a revisão devolvida e muda a sala uma vez, para todas", async () => {
  const { calls, post } = server();
  assert.deepEqual(await joinTurmas({ ...args, roomId: "sala", post }), { joined: ["b", "c"] });
  assert.deepEqual(calls.map((body) => body.acao), ["join", "join", "edit"]);
  assert.equal(calls[0].revisao_origem, "r0"); assert.equal(calls[1].revisao_origem, "a1");
  assert.equal(calls[1].tempos[0].secondary_from_slot_id, "s9");
  assert.equal(calls[2].sala_id, "sala"); assert.deepEqual(calls[2].revisoes, { a: "a2", b: "b2", c: "c2" });
});
test("sala igual não gera edição", async () => {
  const { calls, post } = server(); await joinTurmas({ ...args, post }); assert.equal(calls.length, 2);
});
test("pára na primeira recusa e diz o que ficou junto", async () => {
  const { calls, post } = server((body) => body.turma_par_id === "c" && body.acao === "join" ? "ocupado" : undefined);
  assert.deepEqual(await joinTurmas({ ...args, post }), { joined: ["b"], failed: { id: "c", error: "ocupado" } });
  assert.equal(calls.length, 2);
  const none = server(() => "recusado");
  assert.deepEqual(await joinTurmas({ ...args, roomId: "sala", post: none.post }), { joined: [], failed: { id: "b", error: "recusado" } });
  assert.equal(none.calls.length, 1, "sem grupo não há sala para mudar");
});
test("falha da sala não esconde que as turmas ficaram juntas", async () => {
  const { post } = server((body) => body.acao === "edit" ? "Sala ocupada" : undefined);
  assert.deepEqual(await joinTurmas({ ...args, roomId: "sala", post }), { joined: ["b", "c"], roomError: "Sala ocupada" });
});
test("sala: reutiliza pelo nome e só cria a que não existe", async (t) => {
  const bodies: any[] = [];
  t.mock.method(globalThis, "fetch", async (_url: unknown, init?: RequestInit) => { bodies.push(JSON.parse(String(init?.body))); return Response.json({ ok: true, item: { id: "nova" } }); });
  const base = { schoolId: "escola", rooms: [{ id: "aud", nome: "Auditório" }], current: "Sala 1", scope: { turmaId: "a", yearId: "ano" } };
  assert.equal(jointRoomChanged(" sala 1 ", "Sala 1"), false);
  assert.equal(await resolveJointRoom({ ...base, text: " sala 1" }), undefined);
  assert.equal(await resolveJointRoom({ ...base, text: "" }), undefined);
  assert.equal(await resolveJointRoom({ ...base, text: "auditório " }), "aud");
  assert.equal(bodies.length, 0);
  assert.equal(await resolveJointRoom({ ...base, text: "Pavilhão B" }), "nova");
  assert.deepEqual(bodies, [{ nome: "Pavilhão B", tipo: "sala", turma_id: "a", ano_letivo_id: "ano" }]);
  await assert.rejects(resolveJointRoom({ ...base, text: "X" }), /nome da sala/);
});
