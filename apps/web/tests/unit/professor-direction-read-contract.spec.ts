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
 assert.match(ui, /navigation && item\.id && \(!directionSchool \|\| !attendance\)/);
 assert.match(ui, /directionSchool=\{directionSchool\}/);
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

test("horário e classificações reaproveitam leitores sem ampliar escritores", () => {
 const schedule = read("app/api/professor/turmas/[id]/horario/route.ts");
 assert.match(schedule, /rpc\("read_my_directed_classes"/);
 assert.match(schedule, /row\.id === turmaId/);
 assert.match(schedule, /\.eq\("status", "publicada"\)/);
 assert.match(read("app/professor/direccao-turma/page.tsx"), /<ProfessorTurmaHorario/);
 const roster = read("app/api/professor/turmas/[id]/alunos/route.ts");
 assert.match(roster, /grades && !direction/);
 assert.match(roster, /rpc\("read_directed_student_grades"/);
 const ui = read("components/professor/ProfessorStudentGrades.tsx");
 assert.match(ui, /props\.directionSchool \? <DirectedStudentGrades/);
 assert.match(ui, /Último resumo académico calculado/);
 assert.match(ui, /row\.has_missing \? "Em apuramento"/);
});

test("resumo da turma é uma leitura contextual, sem cálculo de notas no cliente", () => {
 const route = read("app/api/professor/turmas/[id]/alunos/route.ts");
 assert.match(route, /overview && !direction/);
 assert.match(route, /rpc\("read_directed_class_overview"/);
 assert.match(route, /resolveRegimeAcademico\(supabase, turmaId\)/);
 assert.match(read("app/professor/direccao-turma/page.tsx"), /<ProfessorClassOverview/);
 const ui = read("components/professor/ProfessorClassOverview.tsx");
 assert.match(ui, /<PortalStatCard/);
 assert.match(ui, /row\.media !== null/);
 assert.match(ui, /row\.sem_resumo > 0/);
 assert.match(ui, /row\.notas_pendentes > 0/);
});
