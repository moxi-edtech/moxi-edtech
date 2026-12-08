import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
const read = (p: string) => readFileSync(new URL("../../src/" + p, import.meta.url), "utf8");
test("direcção reutiliza roster, não concede acesso a operações de disciplina", () => {
 const route = read("app/api/professor/turmas/[id]/alunos/route.ts");
 assert.match(route, /direction && \(disciplinaId \|\| academicContext\.status !== "ACTIVE"/);
 assert.ok(route.indexOf('rpc("read_my_directed_classes"') < route.indexOf('.from("matriculas")'));
 assert.match(route, /row\.id === turmaId/);
 assert.match(route, /direction \? null : await resolveProfessorAcademicContext/);
 assert.match(route, /\.eq\("session_id", academicContext\.anoLetivoId\)/);
 assert.match(route, /\.eq\("ativo", true\)/);
 const ui = read("components/professor/ProfessorTurmaRoster.tsx");
 assert.match(ui, /!directionSchool && navigation && item\.id/);
 assert.match(ui, /directionSchool \? undefined : navigation\?\.read/);
 assert.match(read("app/professor/direccao-turma/page.tsx"), /<ProfessorTurmaRoster/);
});
test("assiduidade reutiliza RPC e calendário, ausência de registos não vira zero", () => {
 const route = read("app/api/professor/turmas/[id]/alunos/route.ts");
 assert.match(route, /attendance && !direction/);
 assert.match(route, /requireVerifiedTrimester\(periods/);
 assert.match(route, /rpc\("frequencia_resumo_periodo"/);
 assert.match(route, /activeIds\.has\(row\.matricula_id\)/);
 assert.match(route, /row\.aulas_previstas > 0 \? row\.percentual_presenca : null/);
});
