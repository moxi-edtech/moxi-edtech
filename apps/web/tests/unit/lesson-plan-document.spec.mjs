import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
const src=p=>readFileSync(new URL("../../src/"+p,import.meta.url),"utf8");
test("teacher and reviewer share the canonical field names rather than interpreting database columns",()=>{
  const fields=src("lib/professor/lesson-plan-fields.ts");
  assert.match(fields,/\["objetivos", "Sumário"\]/);
  assert.match(fields,/\["competencias", "Objetivo"\]/);
  assert.match(fields,/\["avaliacao", "Motivação"\]/);
  assert.match(src("components/professor/ProfessorPlanosWorkspace.tsx"),/LESSON_PLAN_FIELDS as planFields/);
  assert.match(src("components/layout/operacoes/LessonPlanDocument.tsx"),/LESSON_PLAN_DOCUMENT_FIELDS.map/);
});
test("document preview and print use the same reviewed version, no automatic print or HTML injection",()=>{
  const doc=src("components/layout/operacoes/LessonPlanDocument.tsx");
  const panel=src("components/layout/operacoes/PlanosAulaReviewPanel.tsx");
  const css=src("components/layout/operacoes/print/lesson-plan-document.module.css");
  assert.match(panel,/LessonPlanDocument key=\{detail.id\+":"\+detail.updated_at\} plan=\{detail\}/);
  assert.match(panel,/expected_updated_at:detail.updated_at/);
  assert.match(doc,/<Paper plan=\{plan\}\/>/);
  assert.match(doc,/<Paper plan=\{plan\} printing\/>/);
  assert.match(doc,/onClick=\{print\}/);
  assert.match(doc,/window.print\(\)/);
  assert.doesNotMatch(doc,/dangerouslySetInnerHTML|window.open\(|fetch\(/);
  assert.match(doc,/\["http:","https:"\]/);
  assert.match(doc,/Documento de trabalho/);
  assert.match(css,/@page lessonPlan \{\s*size: A4/);
  assert.match(src("app/globals.css"),/data-lesson-plan-print-root\]\[data-print-active="true"\]/);
  assert.doesNotMatch(css,/:global\(body\.printing-lesson-plan\)\s*(?:\{|> :not)/);
  assert.match(css,/overflow-wrap: anywhere/);
  assert.match(css,/\.printRoot \.field \{ break-inside: auto/);
});

test("lesson plan displays discreet system attribution and repeats it in print page margins",()=>{
  const doc=src("components/layout/operacoes/LessonPlanDocument.tsx");
  const css=src("components/layout/operacoes/print/lesson-plan-document.module.css");
  assert.match(doc,/KLASSE · Plataforma de Gestão Escolar · www\.klasse\.ao/);
  assert.match(css,/@bottom-center\s*\{\s*content: "KLASSE · PLATAFORMA DE GESTÃO ESCOLAR · WWW\.KLASSE\.AO"/);
  assert.match(css,/\.printRoot \.attribution \{ display: none; \}/);
  assert.match(css,/\.footer \.attribution \{[^}]*text-align: right/);
});
