import {test} from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";

const read=(path:string)=>readFileSync(path,"utf8");
test("human publication entrypoints use one canonical reservation and completion",()=>{
 const helper=read("src/lib/pedagogico/balcao-pauta-publication.ts");
 for(const path of ["src/app/api/secretaria/turmas/[id]/pauta-geral/oficial/route.ts","src/app/api/secretaria/turmas/[id]/pauta-anual/oficial/route.ts","src/app/api/escola/[id]/admin/frequencias/fechar-periodo/route.ts"]){
  const route=read(path);
  assert.match(route,/await publishClassPauta\(/);
  assert.doesNotMatch(route,/\.from\(["']pautas_oficiais["']\)[\s\S]*?\.(?:insert|update|upsert)\(/);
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
 assert.doesNotMatch(worker,/\.from\(["']pautas_oficiais["']\)[\s\S]*?\.(?:insert|update|upsert)\(/);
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
