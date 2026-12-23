import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";

const src = path => readFileSync(new URL("../../src/"+path, import.meta.url), "utf8");

test("the Operations timetable shortcut is independent from the dashboard setup snapshot",()=>{
 const quick=src("components/layout/escola-admin/QuickActionsSection.tsx");
 const action=quick.match(/key: "horarios",([\s\S]*?)variant: "yellow"/)?.[1];
 assert.ok(action);
 assert.match(action,/opensModal: true/);
 assert.doesNotMatch(action,/disabled:|turmasOk|anoLetivoOk/);
 assert.match(quick, /activeAction\?\.key === "horarios" && portalBase === "operacoes" && <ScopedHorarioWorkspace/);
});

test("the timetable picker distinguishes a confirmed empty roster from failure or filters",()=>{
 const workspace=src("components/escola/horarios/HorariosWorkspace.tsx");
 const modal=src("components/institutional-access/DirectorTimetableModalWorkspace.tsx");
 assert.match(workspace,/error \? <div role="alert"[\s\S]*?Tentar novamente[\s\S]*?loading \? <div role="status"/);
 assert.match(workspace,/turmas.length===0&&!pageScoped\?"Não há turmas activas no ano lectivo\.":"Nenhuma turma corresponde aos filtros\."/);
 assert.match(modal,/horarios\/overview`.*cache:"no-store"/);
 assert.match(modal,/readOnly=\{snapshot\?\.permissions\.canEdit!==true\}/);
});

test("the timetable picker remains behind the authenticated school and permission boundary",()=>{
 const api=src("app/api/escolas/[id]/horarios/overview/route.ts");
 assert.match(api,/if \(!auth\?\.user\)[^\n]*401/);
 assert.match(api,/resolveEscolaIdForUser\(supabase, auth.user.id, id, id\)/);
 assert.match(api,/!legacy\?\.allowed && \(escolaId!==id \|\| !await hasPedagogicalCapability\(supabase, escolaId, "schedules.read", auth.user.id\)\)/);
 assert.match(api,/\.eq\("escola_id", escolaId\)\.eq\("ano_letivo_id", year.id\)\.eq\("session_id",year.id\)/);
 assert.match(api,/\.eq\("status_validacao", "ativo"\)\.eq\("status_fecho","ABERTO"\)/);
 assert.match(api,/if \(error \|\| count !== \(turmas \|\| \[\]\).length\)/);
});

 test("the timetable list carries course-aware labels and the same class identity at both breakpoints",()=>{
 const workspace=src("components/escola/horarios/HorariosWorkspace.tsx");
 assert.match(workspace,/const turmaLabel = jointTurmaLabel/);
 assert.match(workspace,/<article key=\{t.id\} data-timetable-class=\{t.id\}/);
 assert.match(workspace,/<tr key=\{t.id\} data-timetable-class=\{t.id\}/);
});
