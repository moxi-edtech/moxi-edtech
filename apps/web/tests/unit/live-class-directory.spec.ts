import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { classDirectoryCursor, readLiveClassDirectory } from "../../src/lib/academico/live-class-directory";

const schoolId = "4089c237-b2f8-4317-b2d5-8a9db07284af";
const yearId = "610d003e-3a7e-444e-a7b5-245fc8a8edad";
const id = "08600000-0000-4000-8000-000000001012";
const next = "08600000-0000-4000-8000-000000001022";
const row = (name: string, rowId = id, count = 0) => ({
  id: rowId, nome: name, turma_codigo: "QA", escola_id: schoolId, session_id: yearId,
  status_validacao: "ativo", curso: { nome: "Ciências" }, classe: { nome: "11ª Classe" },
  turno: "M", ativas: [{count}], ultima: [], curso_search: [], classe_search: []
});
function fake(rows: unknown, error: unknown = null) {
  const calls: [string,...unknown[]][] = [];
  const q: any = { then: (resolve: (value: unknown)=>unknown) => Promise.resolve(resolve({data: rows, error})) };
  for (const name of ["select","eq","in","order","range","limit","or","ilike"])
    q[name] = (...args: unknown[]) => { calls.push([name,...args]); return q; };
  return { client: { from: (table: string) => { calls.push(["from",table]); return q; } }, calls };
}

test("one live page includes new rows, real counts, scope and a bounded look-ahead", async () => {
  const {client,calls} = fake([row("Turma A", id, 8),row("Turma B", next, 2)]);
  const result = await readLiveClassDirectory(client,{schoolId,yearId,limit:1,search:"Ciências",turno:"M",cursoId:id,classeId:next,status:"ativo"});
  assert.deepEqual(result.items.map((r:any)=>[r.id,r.curso_nome,r.classe_nome,r.ocupacao_atual]), [[id,"Ciências","11ª Classe",8]]);
  assert.equal(result.stats.totalAlunos,8);
  assert.equal(result.next_cursor,"Turma A,"+id);
  assert.equal(Object.hasOwn(result.items[0],"ativas"),false);
  assert.deepEqual(calls.filter(c=>c[0]==="from"),[["from","turmas"]]);
  for(const scope of [["eq","escola_id",schoolId],["eq","session_id",yearId],["eq","ano_letivo_id",yearId],
    ["eq","ativas.escola_id",schoolId],["eq","ativas.session_id",yearId],["eq","ultima.session_id",yearId],
    ["eq","curso.escola_id",schoolId],["eq","classe.escola_id",schoolId],
    ["eq","status_validacao","ativo"],["eq","turno","M"],["eq","curso_id",id],["eq","classe_id",next],
    ["in","ativas.status",["ativo","ativa"]],["range",0,1],["limit",1,{referencedTable:"ultima"}]]) {
    assert.ok(calls.some(c=>JSON.stringify(c)===JSON.stringify(scope)),JSON.stringify(scope));
  }
  const search = calls.find(c=>c[0]==="or")?.[1];
  assert.match(String(search),/nome\.ilike\.%Ciências%.*curso_search\.not\.is\.null,classe_search\.not\.is\.null/);
});

test("safe cursor preserves punctuation and rejects malformed filters", async () => {
  const name='Turma A, "Especial"';
  assert.deepEqual(classDirectoryCursor(name+","+id),{name,id});
  assert.throws(()=>classDirectoryCursor("x),escola_id.eq.foreign"));
  const {client,calls} = fake([row("Turma B",next)]);
  const result=await readLiveClassDirectory(client,{schoolId,yearId,limit:100,cursor:name+","+id});
  assert.equal(result.next_cursor,null);
  assert.equal(result.items[0].ocupacao_atual,0);
  assert.ok(calls.some(c=>c[0]==="or"&&String(c[1]).includes('nome.gt."Turma A, \\"Especial\\""')));
  assert.ok(calls.some(c=>c[0]==="range"&&c[1]===0&&c[2]===100));
});

test("errors and missing aggregates never become a successful empty directory", async () => {
  const broken=fake([{...row("Turma A"),ativas:null}]);
  await assert.rejects(readLiveClassDirectory(broken.client,{schoolId,yearId,limit:20}),/confirmar as matrículas/);
  const failed=fake(null,new Error("read failed"));
  await assert.rejects(readLiveClassDirectory(failed.client,{schoolId,yearId,limit:20}),/read failed/);
  const empty=fake([]);
  assert.equal((await readLiveClassDirectory(empty.client,{schoolId,yearId,limit:20})).items.length,0);
});

test("SSR and GET share the fresh reader, prior authorization, cursors and visible heading",()=>{
  const read=(path:string)=>readFileSync(new URL("../../src/"+path, import.meta.url),"utf8");
  const api=read("app/api/escolas/[id]/turmas/route.ts");
  const ssr=read("app/escola/[id]/(portal)/admin/turmas/page.tsx");
  const component=read("components/secretaria/TurmasListClient.tsx");
  for(const source of [api,ssr]) {
    assert.match(source,/authorizeClassDirectoryRead\(/);
    assert.match(source,/readLiveClassDirectory\(supabase,/);
    assert.doesNotMatch(source,/vw_turmas_para_matricula/);
  }
  assert.match(api,/Cache-Control": "private, no-store"/);
  assert.match(ssr,/\.catch\(\(\) => null\)/);
  assert.match(component,/<h1[^>]*>Turmas<\/h1>/);
});
