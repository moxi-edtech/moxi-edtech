import { readFileSync } from "node:fs";
import { test } from "node:test";
import assert from "node:assert/strict";
const page = readFileSync("src/app/escola/[id]/(portal)/admin/configuracoes/turmas/page.tsx", "utf8");
const editor = readFileSync("src/components/escola/settings/_components/DisciplinaModal.tsx", "utf8");
test("curriculum prioritizes courses and preserves contextual route and batch gate",()=>{
 assert.match(page,/Personalizar disciplinas/);
 assert.match(page,/Pesquisar cursos/);
 assert.match(page,/Pesquisar disciplinas/);
 assert.match(page,/SharedModalShell open/);
 assert.match(page,/buildContextualPortalHref/);
 assert.match(page,/NEXT_PUBLIC_KLASSE_CURRICULUM_SELF_SERVICE/);
 assert.ok(page.indexOf("filteredCourses.map") < page.indexOf("Estado da configuração académica e pendências"));
});
test("one submit chooses quick writer only when full fields have not changed",()=>{
 assert.match(editor,/Boolean\(onQuickSave\) && !fullFieldsChanged/);
 assert.match(editor,/groupTouched \|\| form.nome/);
 assert.match(editor,/form.is_avaliavel !== baseline.is_avaliavel/);
 assert.match(editor,/form.avaliacao.mode !== baseline.avaliacao.mode/);
 assert.match(editor,/onClick=\{useQuickWriter \? handleQuickSave : handleSave\}/);
 assert.match(editor,/!errors.class_ids/);
 assert.doesNotMatch(editor,/onClick=\{handleQuickSave\}/);
});

const shell = readFileSync("src/components/escola/settings/ConfigSystemShell.tsx", "utf8");
const navigation = readFileSync("src/lib/sidebarNav.ts", "utf8");
test("curriculum uses compact shell and both portals retain direct contextual access",()=>{
 assert.match(page,/embedded\s+compact/);
 assert.match(shell,/compact \? "w-full min-w-0 space-y-3"/);
 assert.match(shell,/Opções de configuração/);
 for(const portal of ["admin","operacoes"]) assert.ok(navigation.includes('/'+portal+'/configuracoes/turmas", label: "Turmas e currículo"'));
 assert.match(page,/ctx\?\.classesBase\?\.find/);
});
