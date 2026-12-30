import {test} from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import ts from "typescript";
// Parse the actual TypeScript call chains. A SELECT on pautas_oficiais followed
// by an UPDATE on a different table is not a direct write.
function assertNoDirectPautaWrites(source:string) {
 const ast=ts.createSourceFile("publication.ts",source,ts.ScriptTarget.Latest,true);
 const violations:string[]=[];
 function unwrap(node:ts.Expression):ts.Expression {
  while(ts.isParenthesizedExpression(node)||ts.isAsExpression(node)||ts.isNonNullExpression(node)||ts.isTypeAssertionExpression(node)) node=node.expression;
  return node;
 }
 function tableOf(node:ts.Expression):string|undefined {
  node=unwrap(node);
  if(!ts.isCallExpression(node)||!ts.isPropertyAccessExpression(node.expression)) return;
  if(node.expression.name.text==="from") {
   const table=node.arguments[0];
   return table&&ts.isStringLiteralLike(table)?table.text:undefined;
  }
  return tableOf(node.expression.expression);
 }
 function visit(node:ts.Node) {
  if(ts.isCallExpression(node)&&ts.isPropertyAccessExpression(node.expression)&&
     ["insert","update","upsert","delete"].includes(node.expression.name.text)&&
     tableOf(node.expression.expression)==="pautas_oficiais") violations.push(node.getText(ast));
  ts.forEachChild(node,visit);
 }
 visit(ast);
 assert.deepEqual(violations,[],"Direct official publication writes are forbidden");
}
test("publication write guard distinguishes independent query chains",()=>{
 // A standalone await (...) is parsed as a call to an identifier in a script.
 // Model the async route/worker context rather than testing an ambiguous fragment.
 const check=(snippet:string)=>assertNoDirectPautaWrites("async function fixture(){\n"+snippet+"\n}");
 assert.doesNotThrow(()=>check('await db.from("pautas_oficiais").select("id"); await db.from("jobs").update({status:"ok"})'));
 for(const method of ["insert","update","upsert","delete"]) {
  assert.throws(()=>check('await db.from("pautas_oficiais").'+method+'({})'),/Direct official publication writes/);
  assert.throws(()=>check('await (db.from("pautas_oficiais")).'+method+'({}).eq("id",id)'),/Direct official publication writes/);
 }
});


const read=(path:string)=>readFileSync(path,"utf8");
test("human publication entrypoints use one canonical reservation and completion",()=>{
 const helper=read("src/lib/pedagogico/balcao-pauta-publication.ts");
 for(const path of ["src/app/api/secretaria/turmas/[id]/pauta-geral/oficial/route.ts","src/app/api/secretaria/turmas/[id]/pauta-anual/oficial/route.ts","src/app/api/escola/[id]/admin/frequencias/fechar-periodo/route.ts"]){
  const route=read(path);
  assert.match(route,/await publishClassPauta\(/);
  assertNoDirectPautaWrites(route);
  assert.doesNotMatch(route,/\.upload\(/);
 }
 assert.match(helper,/balcao_resolver_academico/);
 assert.match(helper,/balcao_concluir_publicacao/);
 assert.match(helper,/completion\?\.status !== "SUCCESS"/);
 assert.match(helper,/upsert: false/);
 assert.match(helper,/claim\.pdf_path !== \[escolaId,source\.turma_id,periodId,"balcao",key,claim\.token\+"\.pdf"\]\.join\("\/"\)/);
 assert.match(helper,/supabaseServerRole\(\)\.storage/);
});
test("publication candidate fences source changes, direct DML and client PDF injection",()=>{
 const sql=read("../../supabase/migration_candidates/pauta_publication_source_fence_v1.sql");
 assert.match(sql,/publication_version=publication_version\+1/);
 assert.match(sql,/FOR UPDATE/);
 assert.match(sql,/PAUTA_SOURCE_CHANGED/);
 assert.match(sql,/PAUTA_BOLETIM_NOT_FRESH/);
 assert.match(sql,/REVOKE INSERT,UPDATE,DELETE,TRUNCATE ON public\.pautas_oficiais FROM PUBLIC,anon,authenticated,service_role/);
 assert.match(sql,/AS RESTRICTIVE FOR INSERT TO authenticated/);
 assert.match(sql,/AS RESTRICTIVE FOR UPDATE TO authenticated/);
 assert.match(sql,/AS RESTRICTIVE FOR DELETE TO authenticated/);
 const worker=read("src/inngest/functions/pautas-lote.ts");
 assert.match(worker,/await publishBatchPauta\(/);
 assertNoDirectPautaWrites(worker);
 const batch=read("src/lib/pedagogico/pauta-lote-publication.ts");
 assert.match(batch,/pauta_lote_publicacao_v1/);
 assert.match(batch,/pauta_lote_curricular_v1/);
 assert.match(batch,/upsert:false/);
 assert.match(batch,/publication\("confirm",token\)/);
 assert.doesNotMatch(batch,/signInWithPassword|setSession/);
});

test("official batch ZIP only uses canonical tenant-scoped paths and verified bytes",()=>{
 const worker=read("src/inngest/functions/pautas-lote.ts");
 assert.match(worker,/officialPaths\.get\(item\.turmaId\)!==item\.pdfPath/);
 assert.match(worker,/\.eq\("escola_id",escola_id\)\.eq\("tipo",tipo\)/);
 assert.match(worker,/DOCUMENT_BATCH_ARTIFACT_CHECKSUM/);
 assert.match(worker,/DOCUMENT_BATCH_ITEM_IN_PROGRESS/);
});

test("closed curricular gate keeps installed-schema publication paths; no error fallback",()=>{
 const legacy=read("src/lib/pedagogico/legacy-pauta-publication.ts");
 assert.match(legacy,/if \(curricularSelectionEnabled\(\)\) throw new Error\("LEGACY_PAUTA_PUBLICATION_DISABLED"\)/);
 for(const name of ["publishLegacyPautaGeral","publishLegacyPautaAnual","publishLegacyPautaOnAttendanceClose","publishLegacyBatchPauta"]){
  assert.match(legacy,new RegExp("export async function "+name+"\\([\\s\\S]*?\\n  requireLegacyPublication\\(\\);"));
 }
 for(const path of ["src/app/api/secretaria/turmas/[id]/pauta-geral/oficial/route.ts","src/app/api/secretaria/turmas/[id]/pauta-anual/oficial/route.ts","src/app/api/escola/[id]/admin/frequencias/fechar-periodo/route.ts"]){
  const route=read(path);
  assert.match(route,/if \(!curricularSelectionEnabled\(\)\) \{\s+const \{ publishLegacyPauta/);
  assert.ok(route.indexOf("if (!curricularSelectionEnabled())")<route.indexOf("await publishClassPauta("));
 }
 const worker=read("src/inngest/functions/pautas-lote.ts");
 assert.match(worker,/const officialBatch = curricularSelectionEnabled\(\) && \(tipo === "trimestral" \|\| tipo === "anual"\)/);
 assert.match(worker,/if \(\(tipo === "trimestral" \|\| tipo === "anual"\) && !officialBatch\) \{\s+const \{ publishLegacyBatchPauta \}/);
 assert.ok(worker.indexOf("await publishLegacyBatchPauta(")<worker.indexOf("await publishBatchPauta("));
 assert.doesNotMatch(legacy,/pauta_lote_publicacao_v1|pauta_lote_curricular_v1|signInWithPassword|setSession/);
});


test("marked quarterly batch uses the original verified actor for its exact RAA read, not privileged storage",()=>{
 const worker=read("src/inngest/functions/pautas-lote.ts");
 const batch=read("src/lib/pedagogico/pauta-lote-publication.ts");
 const builder=read("src/lib/pedagogico/pauta-geral.ts");
 const reader=read("src/lib/pedagogico/raa-document-contract.ts");
 const sql=read("../../supabase/ops/candidates/pedagogical_pauta_lote_raa_rows_v1.sql");
 assert.match(worker,/authorityClient:actorClient/);
 assert.match(batch,/buildPautaGeralPayload\(\{[^}]*markedDocumentClient:authorityClient\?\?markedDocumentClient\?\?null,markedDocumentBatchScope:authorityClient\?\{jobId,periodId,actorId,token\}:undefined\}/);
 assert.match(builder,/loadMarkedDocumentRows\(markedDocumentClient === undefined \? supabase : markedDocumentClient, escolaId, turmaId, \[\.\.\.marked\], matriculaIds, markedDocumentBatchScope\)/);
 assert.match(reader,/batchScope\s*\? await supabase\.rpc\("pauta_lote_raa_rows_v1",[\s\S]*?p_job: batchScope\.jobId,[\s\S]*?p_actor: batchScope\.actorId, p_token: batchScope\.token,[\s\S]*?: await supabase\.rpc\("raa_document_period_rows_v1"/);
 assert.match(sql,/auth\.role\(\) IS DISTINCT FROM 'authenticated'/);
 assert.match(sql,/auth\.uid\(\) IS DISTINCT FROM p_actor/);
 assert.match(sql,/internal\.pauta_lote_scope_v1\(p_job,p_school,p_turma,p_period,'trimestral',p_actor,false\)/);
 assert.match(sql,/b\.resultado->>'token'=p_token::text/);
 assert.match(sql,/RETURN QUERY SELECT \* FROM public\.raa_document_period_rows_v1\(p_school,p_turma,p_offerings,p_matriculas\)/);
 assert.match(sql,/FROM PUBLIC,anon,authenticated,service_role/);
 assert.match(sql,/GRANT EXECUTE ON FUNCTION public\.pauta_lote_raa_rows_v1\([^;]+\) TO authenticated;/);
 assert.match(batch,/supabase\.storage\.from\("pautas_oficiais_fechadas"\)\.upload/);
});


test("regular quarterly batch dispatch and retry bind marked reads to the original actor",()=>{
 const worker=read("src/inngest/functions/pautas-lote.ts");
 const legacy=read("src/lib/pedagogico/legacy-pauta-publication.ts");
 assert.match(worker,/markedActorClient\.auth\.getUser\(token\)/);
 assert.match(worker,/data\.user\.id!==currentJob\.created_by/);
 assert.match(worker,/authorizeTurmasManage\(markedActorClient,escola_id,data\.user\.id\)/);
 assert.match(worker,/markedDocumentClient:actorClient\?\?markedActorClient/);
 assert.match(legacy,/markedDocumentClient: markedDocumentClient \?\? null/);
 for(const path of ["src/app/api/secretaria/documentos-oficiais/lote/route.ts","src/app/api/secretaria/documentos-oficiais/lote/reprocess/route.ts"]){
  const route=read(path);
  assert.match(route,/needsMarkedQuarterlyActor\(/);
  assert.match(route,/session\.user\.id !== user\.id/);
  assert.match(route,/executor_access_token:executorAccessToken/);
 }
});
