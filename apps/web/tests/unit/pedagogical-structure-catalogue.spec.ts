import {test} from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {fetchAcademicCataloguePages,AcademicCatalogueReadError} from "../../src/lib/academico/curriculum-class-client";
const src=(path:string)=>readFileSync(new URL("../../src/"+path,import.meta.url),"utf8");
test("all catalogue pages are read, bounded and opaque cursors preserved",async()=>{
 const requests:string[]=[];
 const request=(async(input:RequestInfo|URL)=>{
  requests.push(String(input));
  return Response.json(requests.length===1?{ok:true,data:[{id:"a"}],next_cursor:"name,uuid"}:{ok:true,data:[{id:"b"}],next_cursor:null});
 }) as typeof fetch;
 assert.deepEqual(await fetchAcademicCataloguePages("/api/escolas/s/classes?curso_id=c",undefined,request),[{id:"a"},{id:"b"}]);
 assert.equal(new URL(requests[1],"https://example.invalid").searchParams.get("cursor"),"name,uuid");
 assert.equal(new URL(requests[1],"https://example.invalid").searchParams.get("curso_id"),"c");
});
test("catalogue never silently accepts a stalled cursor, duplicate row or expired session",async()=>{
 const repeated=(async()=>Response.json({ok:true,data:[],next_cursor:"same"})) as typeof fetch;
 await assert.rejects(fetchAcademicCataloguePages("/api/classes",undefined,repeated),AcademicCatalogueReadError);
 const duplicate=(async()=>Response.json({ok:true,data:[{id:"a"},{id:"a"}],next_cursor:null})) as typeof fetch;
 await assert.rejects(fetchAcademicCataloguePages("/api/classes",undefined,duplicate),AcademicCatalogueReadError);
 const unauthorized=(async()=>Response.json({ok:false},{status:401})) as typeof fetch;
 await assert.rejects(fetchAcademicCataloguePages("/api/classes",undefined,unauthorized),{status:401});
});
test("exact pedagogical catalogue branch precedes legacy read and structural writes remain restricted",()=>{
 for(const route of ["classes","cursos"]){
  const source=src("app/api/escolas/[id]/"+route+"/route.ts");
  assert.ok(source.indexOf('if(actor==="pedagogical")return readPedagogicalStructurePage')<source.indexOf("const allowed = await canManageEscolaResources"));
  assert.match(source.slice(source.indexOf("export async function POST")),/authorizeDisciplinaManage/);
 }
 assert.match(src("app/api/escolas/[id]/cursos/[cursoId]/route.ts"),/authorizeDisciplinaManage/);
 assert.match(src("app/api/escolas/[id]/cursos/stats/route.ts"),/resolveStructureCatalogueActor/);
 assert.match(src("lib/institutional-access/structure-catalogue.server.ts"),/klasse_pedagogical_structure_page_v1/);
 assert.match(src("components/escola/settings/CurriculumConfigurationWorkspace.tsx"),/fetchAcademicCataloguePages/);
});

test("a committed curriculum with missing MED offering is never represented as a successful install",()=>{
 const route=src("app/api/escola/[id]/admin/curriculo/install-preset/route.ts");
 const part=route.slice(route.indexOf("if (!orchestratedError) {"),route.indexOf("if (orchestratedError && isMissingOrchestratorFunction"));
 assert.equal((part.match(/if \(offering\.error \|\| !offering\.offeringId\)/g)??[]).length,2);
 assert.equal((part.match(/ok: false,\s*partial_failed: true,\s*installation_committed: true,\s*offering_pending: true/g)??[]).length,2);
 assert.match(part,/offering_id: offering.offeringId/);
 assert.match(src("lib/escola/disciplinas.ts"),/if \(operation === "install"\) return denied\(\)/);
});
