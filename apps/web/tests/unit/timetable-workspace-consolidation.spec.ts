import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { buildTurnoTemplate } from "../../src/lib/horarios/turno-template";
import { TimetableLessonRow } from "../../src/components/shared/TimetableLessonRow";
const read = (path: string) => readFileSync(new URL("../../src/" + path, import.meta.url), "utf8");

test("standalone and contextual setup use one canonical configuration workspace", () => {
  const page = read("app/escola/[id]/(portal)/horarios/slots/page.tsx");
  const alias = read("app/escola/[id]/(portal)/operacoes/horarios/slots/page.tsx");
  const editor = read("components/institutional-access/DirectorTimetableModalWorkspace.tsx");
  assert.match(page, /<HorarioWizard/);
  assert.match(editor, /<HorarioWizard/);
  assert.match(alias, /horarios\/slots\/page/);
  assert.doesNotMatch(page, /enqueueOfflineAction|fetch\(|<SlotsConfig/);
  assert.match(page, /turmas\.find\(item => item\.id === turmaId\)/);
  assert.match(page, /encodeURIComponent\(turma\.id\)/);
  assert.match(page, /refreshBaseData\(\)/);
  assert.match(read("components/escola/horarios/HorarioWizard.tsx"), /<StepSlots[\s\S]*<StepSalas/);
  assert.match(read("components/escola/horarios/wizard/StepSlots.tsx"), /if\(!online\)\{setAdvancedError/);
});

test("read-only portals share presentation, not administrative capabilities", () => {
  for (const path of ["components/aluno/tabs/TabHorario.tsx", "components/professor/ProfessorTurmaHorario.tsx", "components/secretaria/command-center/ExplorerHorario.tsx"]) {
    const source = read(path);
    assert.match(source, /<TimetableLessonRow/);
    assert.doesNotMatch(source, /<DirectorTimetable|<TimetableWorkspace|<HorarioWizard|<SchedulerBoard|method:\s*["'](?:POST|PATCH|DELETE|PUT)/);
  }
  const html = renderToStaticMarkup(React.createElement(TimetableLessonRow, { start:"07:00:00",end:"07:45:00",title:"Matemática",detail:"Sala 1" }));
  assert.match(html, /07:00/);
  assert.match(html, /07:45/);
  assert.match(html, /Matemática/);
  assert.match(html, /Sala 1/);
  assert.doesNotMatch(html, /<button|<input|<select|07:00:00/);
  const interval=renderToStaticMarkup(React.createElement(TimetableLessonRow,{start:"09:00",end:"09:15",title:"Intervalo",interval:true}));
  assert.match(interval,/Intervalo/);
  assert.match(interval,/bg-muted\/30/);
});

test("advanced configuration reuses generation and refuses replacement or deletion of persisted slots", () => {
  const source = read("components/escola/horarios/SlotsConfig.tsx");
  const step = read("components/escola/horarios/wizard/StepSlots.tsx");
  assert.match(source, /buildTurnoTemplate\(/);
  assert.match(step, /<TurnoTemplateForm/); // N2: um só formulário partilhado chama buildTurnoTemplate
  assert.match(source, /!occupied\.has\(s\.turno_id \+ ":" \+ s\.dia_semana\)/);
  assert.match(source, /if \(persistedIds\?\.has\(id\)\) return;/);
  assert.match(step, /persistedIds=\{new Set\(slots\.map\(s=>s\.id\)\)\}/);
  assert.match(step, /slots\.some\(s=>!updatedIds\.has\(s\.id\)\)/);
  const config = { inicio:"07:30",aulas:3,minutos:45,pausaApos:1,pausaMinutos:15,intervaloEntre:0,dias:[6],turno:"matinal" };
  const saturday = buildTurnoTemplate(config);
  assert.equal(saturday.items.length,4);
  assert.ok(saturday.items.every(row=>row.dia_semana===6));
  assert.throws(()=>buildTurnoTemplate({...config,dias:[8]}),/Verifique/);
});
