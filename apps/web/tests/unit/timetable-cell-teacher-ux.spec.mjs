import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=(p)=>readFileSync(new URL('../../src/components/'+p,import.meta.url),'utf8');
test('Pedagogical class card opens the canonical editor locally and restores focus',()=>{
 const s=read('institutional-access/DirectorTeacherAssignmentWorkspace.tsx');
 assert.match(s,/canReadTimetables&&canEditTimetable\?classes\.find/);
 assert.match(s,/setTimetableTurmaId\(item.id\)/);
 assert.match(s,/<ModalShell open size="wide" mobileFullscreen title=\{"Quadro de horários/);
 assert.match(s,/if\(!closeGuardRef.current\?\.\(\)\)setTimetableTurmaId\(null\)/);
 assert.match(s,/timetableTriggerRef.current\?\.focus/);
 assert.match(s,/turmaId=\{timetableTurma.id\}/);
});
test('teacher selection is contextual and cannot enlarge the timetable row',()=>{
 const board=read('escola/horarios/SchedulerBoard.tsx');
 for(const p of ['escola/horarios/HorarioEditor.tsx','institutional-access/DirectorTimetableEditor.tsx']){
  const s=read(p);
  assert.match(s,/onRequestProfessor=\{[^\n]+\(aula,slotKey\)/);
  assert.doesNotMatch(s,/Atribuir docentes pendentes|onTeachers=|!teacherResolution\?\.slotKey&&teacherPicker/);
 }
 assert.match(board,/<\/fieldset>\s*\{teacherPicker && <CellTeacherPopover/);
 assert.match(board,/popover="manual"/);
 assert.match(board,/panel.showPopover\?\.\(\)/);
 assert.doesNotMatch(board,/teacherPicker\?\.slotKey===/);
 assert.match(board,/max-h-64 min-h-0 flex-col gap-2 overflow-y-auto/);
 assert.match(board,/min-h-11 min-w-0 shrink-0 cursor-pointer/);
 assert.match(board,/aula.professorId\?canReplaceTeacher:canAssignTeacher/);
 const picker=read('professores/TeacherAssignmentQuickPicker.tsx');
 assert.doesNotMatch(picker,/Pesquisar professor/);
 assert.match(picker,/<select className=\{field\} value=\{teacher\}/);
});

test("class assignment options use the bounded roster, not management metrics or page-size guesses",()=>{
 const modal=read('secretaria/TurmaAtribuirProfessoresModal.tsx');
 const route=readFileSync(new URL('../../src/app/api/secretaria/professores/route.ts',import.meta.url),'utf8');
 assert.match(modal,/view=atribuicao/);
 assert.match(modal,/if \(!json.page.hasMore\)/);
 assert.match(modal,/typeof item.professor_id !== "string"/);
 assert.match(route,/assignmentView\s*\? await readAcademicTeachers\(s, escolaId, \{ q, page, pageSize \}\)/);
});
