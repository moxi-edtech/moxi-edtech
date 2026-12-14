import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { attendanceBatch, attendanceContextKey, sameAttendanceScope } from "../../src/lib/offline/attendance";
const scope = { actorId:"actor", escolaId:"school", professorId:"professor", anoLetivoId:"year" };
test("unmarked is not present; explicit batch requires every unique student", () => {
  assert.throws(()=>attendanceBatch(["a","b"],{a:"presente"}), /todos os alunos/);
  assert.throws(()=>attendanceBatch(["a","a"],{a:"presente"}), /Lista/);
  assert.throws(()=>attendanceBatch([],{}), /Lista/);
  assert.deepEqual(attendanceBatch(["a","b","c"],{a:"presente",b:"falta",c:"atraso"}), [{aluno_id:"a",status:"presente"},{aluno_id:"b",status:"falta"},{aluno_id:"c",status:"atraso"}]);
});
test("scope isolation includes actor, school, professor and academic year", () => {
  assert.ok(sameAttendanceScope(scope,{...scope}));
  for (const field of Object.keys(scope)) assert.equal(sameAttendanceScope(scope,{...scope,[field]:"other"}),false);
  assert.equal(sameAttendanceScope(undefined,scope),false);
  assert.equal(sameAttendanceScope(undefined,undefined),false);
  assert.equal(sameAttendanceScope({} as typeof scope,{} as typeof scope),false);
});
test("durable context key distinguishes day and discipline and every identity", () => {
  const context={...scope,turmaId:"class",disciplinaId:"subject",data:"2026-12-14"};
  for(const field of Object.keys(context)) assert.notEqual(attendanceContextKey(context),attendanceContextKey({...context,[field]:"other"}));
  assert.equal(attendanceContextKey(context),attendanceContextKey({...context}));
});
const read = (name:string)=>readFileSync(new URL("../../src/"+name,import.meta.url),"utf8");
test("UI and server use explicit durable submission and scoped atomic receipt", () => {
  const ui=read("components/professor/ProfessorFrequenciasWorkspace.tsx");
  assert.doesNotMatch(ui,/statusMap\[a\.id\]\s*\|\|\s*'presente'/);
  assert.match(ui,/stats\.pendentes > 0/);
  assert.match(ui,/await enqueueOfflineAction\(request\)/);
  assert.match(ui,/attendanceBatch\(/);
  const api=read("app/api/professor/presencas/route.ts");
  assert.match(api,/body\.actor_id !== user\.id/);
  assert.match(api,/mutation_id: idempotencyKey/);
  assert.match(api,/if \(result\.replayed\)/);
  assert.doesNotMatch(api,/\.from\('idempotency_keys'\)/);
  const store=read("lib/offline/store.ts");
  assert.match(store,/store\.add\(item\)/);
  assert.match(store,/transaction\.oncomplete = \(\) => \{[\s\S]*?resolve\(request\.result\)/);
  assert.match(store,/request\.onsuccess = \(\) => resolve\(request\.result\)/);
  const queue=read("lib/offline/queue.ts");
  assert.match(queue,/sameAttendanceScope\(item\.attendanceScope, attendanceScope\)/);
  assert.match(queue,/navigator\.locks\.request/);
});

test("official version is retained in drafts and stale submissions require review", () => {
  const ui=read("components/professor/ProfessorFrequenciasWorkspace.tsx");
  const api=read("app/api/professor/presencas/route.ts");
  assert.match(ui,/base_version:baseVersion.current/);
  assert.match(ui,/Comparar com registo da escola/);
  assert.match(ui,/reviewAttendanceConflict/);
  assert.match(api,/mode:'receipt'/);
  assert.ok(api.indexOf("mode:'receipt'")<api.indexOf("operation: 'WRITE'",api.indexOf("export async function POST")));
  assert.match(api,/mode:'snapshot'/);
  assert.match(read("lib/offline/store.ts"),/current.syncAttemptId===item.syncAttemptId/);
  assert.match(read("lib/offline/queue.ts"),/else await syncQueue\(true\)/);
});

test("attendance GET keeps assignment guards and separates read failures from denied access", () => {
  const api=read("app/api/professor/presencas/route.ts");
  const get=api.slice(api.indexOf("export async function GET"),api.indexOf("export async function POST"));
  assert.match(get,/if \(!assignment \|\| assignment\.professorId !== professor\.id\)/);
  assert.match(get,/if \(!professor\?\.id\).*status: 403/);
  assert.match(get,/if \(error\) \{[\s\S]*?teacher identity lookup unavailable[\s\S]*?status: 503/);
  assert.match(get,/cause instanceof CanonicalPeriodReadError \|\| cause instanceof AcademicYearContextError/);
  assert.match(get,/cause instanceof TeacherAssignmentReadError/);
  assert.match(get,/unexpected read failure[\s\S]*?status: 503/);
  assert.doesNotMatch(get,/cause\.status : 403/);
});

test("snapshot forwards explicit academic year while the read-only queue probe never guesses write authority", () => {
  const api=read("app/api/professor/presencas/route.ts");
  const get=api.slice(api.indexOf("export async function GET"),api.indexOf("export async function POST"));
  assert.match(get,/const requestedAcademicYearId = params\.get\('ano_letivo_id'\)/);
  assert.match(get,/resolveAcademicYearContext\(supabase, \{ userId: auth\.user\.id, requestedAcademicYearId, operation: isSnapshot \|\| requestedAcademicYearId !== null \? 'WRITE' : 'READ' \}\)/);
  assert.match(get,/context\.status !== 'ACTIVE' \|\| context\.warnings\?\.includes\('MULTIPLE_ACTIVE_ACADEMIC_YEARS'\)/);
  assert.match(get,/parsed\.data\.year !== context\.anoLetivoId/);
  assert.match(get,/requireActiveYear:true/);
  assert.doesNotMatch(get,/resolveAcademicYearContext\(supabase, \{ userId: auth\.user\.id, operation: 'WRITE' \}\)/);
  const post=api.slice(api.indexOf("export async function POST"));
  assert.match(post,/requestedAcademicYearId: body\.ano_letivo_id/);
  assert.match(post,/operation: 'WRITE'/);
});
