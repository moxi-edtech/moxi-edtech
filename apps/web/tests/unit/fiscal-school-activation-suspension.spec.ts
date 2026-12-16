import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const read=(path:string)=>readFileSync(new URL("../../src/"+path,import.meta.url),"utf8");
test("school activation excludes fiscal entirely and completes when actual steps complete",()=>{
 const source=read("components/layout/escola-admin/PostWizardChecklist.tsx");
 assert.doesNotMatch(source,/id:\s*"fiscal"|Configuração Fiscal|completed:\s*false/);
 assert.deepEqual([...source.matchAll(/id: "([^"]+)"/g)].map(m=>m[1]),["academico","financeiro","professores","alunos","recebimentos","academico","financeiro","professores","alunos"]);
 assert.match(source,/const totalSteps = steps.length/);
 assert.match(source,/const completedSteps = steps.filter\(s => s.completed\).length/);
 assert.match(source,/if \(completedSteps === totalSteps\) return null/);
});
test("suspended fiscal UI is absent from school navigation and finance shortcuts, including direct nested routes",()=>{
 const nav=read("lib/sidebarNav.ts");
 assert.doesNotMatch(nav,/\/financeiro\/fiscal/);
 assert.doesNotMatch(read("app/escola/[id]/(portal)/financeiro/page.tsx"),/\/financeiro\/fiscal/);
 const layout=read("app/escola/[id]/(portal)/financeiro/fiscal/layout.tsx");
 assert.match(layout,/redirect\(/);
 assert.match(layout,/encodeURIComponent\(id\)/);
 assert.doesNotMatch(layout,/children/);
});
