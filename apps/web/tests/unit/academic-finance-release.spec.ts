import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {academicFinanceReleaseReady,academicFinanceReleaseUnavailable} from "../../src/lib/server/academic-finance-release";

test("release gate requires the exact SQL version and fails closed without cached success",async()=>{
 const results=[{data:"assist-academic-finance-v1",error:null},{data:null,error:{code:"PGRST202"}},{data:"old",error:null},{data:"assist-academic-finance-v1",error:{code:"57014"}}];
 const db={rpc:async(name:string)=>{assert.equal(name,"klasse_academic_finance_release_v1");return results.shift();}};
 assert.equal(await academicFinanceReleaseReady(db),true);
 for(let i=0;i<3;i++)assert.equal(await academicFinanceReleaseReady(db),false);
 assert.equal(await academicFinanceReleaseReady({rpc:async()=>{throw Error("offline");}}),false);
 const response=academicFinanceReleaseUnavailable();
 assert.equal(response.status,503);
 assert.equal(response.headers.get("cache-control"),"no-store");
 assert.equal((await response.json()).ok,false);
});

test("every changed mutation checks readiness before the first affected write",()=>{
 const cases=[
["app/api/escola/[id]/admin/curriculo/install-preset/route.ts","const authority=await readInstitutionalAuthority(supabase as any,resolvedEscolaId,user.id);"],["app/api/escola/[id]/admin/curriculo/publish/route.ts","const actorAuthority = await readInstitutionalAuthority(supabase as any, resolvedEscolaId, user.id);"],["app/api/escola/[id]/admin/turmas/generate/route.ts","const body = await req.json().catch(() => ({}));"],["app/api/escolas/[id]/disciplinas/atomic-edit/route.ts","const {data:result,error}=await (db as any).rpc(\"curriculo_atomic_edit_v1\",{"],["app/api/escolas/[id]/disciplinas/self-service/route.ts","const payload:unknown=await req.json().catch(()=>null);"],["app/api/escolas/[id]/onboarding/core/finalize/route.ts","const { data: escolaInfo, error: escolaInfoError } = await sserver.from('escolas').select('slug')"],["app/api/escolas/[id]/turmas/[turmaId]/curriculo/classe/route.ts","if (!await academicFinanceReleaseReady(c.supabase)) return academicFinanceReleaseUnavailable();"],["app/api/jobs/escolas/[id]/seed/academico/route.ts","const { id: escolaId } = await context.params"],
 ["lib/academico/curriculum-apply.ts",'rpc("curriculo_install_orchestrated"'],
 ];
 for(const [path,anchor] of cases){
  const code=readFileSync(new URL("../../src/"+path,import.meta.url),"utf8");
  const gate=code.indexOf("if (!await academicFinanceReleaseReady(");
  assert.ok(gate>=0,path);
  const writer=code.indexOf(anchor,gate);
  assert.ok(writer>gate,path);
 }
 const route=readFileSync(new URL("../../src/app/api/escolas/[id]/turmas/[turmaId]/curriculo/classe/route.ts",import.meta.url),"utf8");
 assert.match(route,/export async function DELETE[\s\S]*?if \(!await academicFinanceReleaseReady\(c\.supabase\)\)/);
});
