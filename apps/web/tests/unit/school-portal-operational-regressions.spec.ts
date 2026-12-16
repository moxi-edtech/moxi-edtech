import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const read=(path:string)=>readFileSync(new URL("../../src/"+path,import.meta.url),"utf8");

test("both institutional teacher routes render the same directory without redirecting to a different portal",()=>{
  const root="app/escola/[id]/(portal)/";
  for(const path of ["operacoes/professores/page.tsx","secretaria/(portal-secretaria)/professores/page.tsx"]){
    const source=read(root+path);
    assert.match(source,/export \{ default \} from .*\/professores\/page/);
    assert.doesNotMatch(source,/redirect\(/);
  }
  const legacy=read("components/secretaria/ProfessoresListClient.tsx");
  assert.doesNotMatch(legacy,/setDays\("30"\)/);
});
test("Secretaria student profile uses existing Balcao modal under authenticated scope",()=>{
  const source=read("components/escola-admin/AlunosListClient.tsx");
  assert.match(source,/isSecretariaContext && staffUserScope && staffStudent && <BalcaoWorkspace/);
  assert.match(source,/aluno=\{staffStudent\} actionId="profile"/);
  assert.match(source,/event\.preventDefault\(\);setStaffStudent/);
  assert.match(read("app/escola/[id]/(portal)/secretaria/(portal-secretaria)/alunos/page.tsx"),/staffUserScope=\{user\.id\}/);
});
test("grade editor never displays rows loaded for a previous class, discipline or period",()=>{
  const source=read("components/secretaria/PautaRapidaModal.tsx");
  assert.match(source,/loadedPautaScope !== pautaScope/);
  assert.match(source,/key=\{pautaScope\}/);
  const api=read("app/api/secretaria/turmas/[id]/pauta-grid/route.ts");
  assert.match(api,/Boolean\(parsed\.data\.alunoId && parsed\.data\.anoLetivoId\)/);
  assert.match(api,/\.eq\('session_id', academicContext\.anoLetivoId\)/);
});
