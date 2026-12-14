import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync,readdirSync} from "node:fs";
import {fileURLToPath} from "node:url";
import {join,relative} from "node:path";
import {admissionDocumentPath,schoolDocumentUrl,validSchoolDocumentPath,REVOCABLE_SCHOOL_BUCKETS} from "../../src/lib/documentos/revocable-school-document";
const school="11111111-1111-4111-8111-111111111111",path=school+"/folder/document.pdf";
test("protected links are local locators and do not include bearer tokens",()=>{
 for(const bucket of REVOCABLE_SCHOOL_BUCKETS){
  const url=new URL(schoolDocumentUrl(bucket,path),"https://app.klasse.ao");
  assert.equal(url.origin,"https://app.klasse.ao");
  assert.equal(url.searchParams.get("path"),path);
  assert.equal(url.searchParams.get("bucket"),bucket);
  assert.equal(url.searchParams.has("token"),false);
 }
 for(const bad of ["", "/"+path,school+"/../a.pdf",school+"/%2f.pdf",school+"/folder//a.pdf",school+"/folder/a?b",school+"/folder/a\\b","https://evil.invalid/"+path])
  assert.equal(validSchoolDocumentPath(bad),false,bad);
 assert.equal(admissionDocumentPath("https://storage.example/storage/v1/object/sign/candidaturas/"+path+"?token=secret","https://storage.example"),path);
 assert.equal(admissionDocumentPath("https://other.example/storage/v1/object/sign/candidaturas/"+path,"https://storage.example"),null);
});
test("protected route authenticates live session, validates content, never redirects or uses privileged keys",()=>{
 const source=readFileSync(new URL("../../src/app/api/escola/documentos/download/route.ts",import.meta.url),"utf8");
 assert.match(source,/auth\.getUser\(\)/);assert.match(source,/klasse_auth_session_live/);
 assert.match(source,/storage\.from\(bucket\)\.download\(path\)/);
 assert.match(source,/private, no-store/);assert.match(source,/nosniff/);
 assert.doesNotMatch(source,/createSignedUrl|supabaseServerRole|redirect\(/);
});
test("all known school document consumers stay off signed URLs; public service route cannot mint",()=>{
 const src=new URL("../../src/",import.meta.url);
 const paths=[
 "app/api/public/admissoes/documentos/signed-url/route.ts","app/api/public/admissoes/documentos/upload/route.ts",
 "app/api/secretaria/admissoes/save_for_later/route.ts","app/api/secretaria/documentos-oficiais/lote/[id]/download/route.ts",
 "app/api/secretaria/operacoes-academicas/arquivo/pauta/[id]/route.ts","components/academico/OfficialTrimesterPauta.tsx",
 "components/secretaria/AdmissoesInboxClient.tsx","lib/pedagogico/balcao-pauta-publication.ts","lib/pedagogico/legacy-pauta-publication.ts"
 ];
 for(const file of paths)assert.doesNotMatch(readFileSync(new URL(file,src),"utf8"),/createSignedUrls?\s*\(/,file);
 assert.match(readFileSync(new URL(paths[0],src),"utf8"),/status:410/);
});

test("new application signing consumers require explicit domain review",()=>{
 const root=fileURLToPath(new URL("../../src/",import.meta.url));
 // Separate domains not part of this school-document cutover. Do not grant
 // these paths authority over protected buckets.
 const remaining=new Set([
 "app/api/fiscal/saft/export/[exportId]/download/route.ts",
 "app/api/influencers/[codigo]/crm/leads/[leadId]/proposal/route.ts",
 "app/api/super-admin/commissions/payouts/route.ts",
 "app/api/super-admin/crm/leads/[id]/proposal/route.ts",
 "app/api/super-admin/onboarding/uploads/[uploadId]/download/route.ts",
 "app/api/super-admin/onboarding/uploads/[uploadId]/preview/route.ts",
 "components/escola/configuracoes/SaasBillingWorkspace.tsx",
 "components/super-admin/cobrancas/CobrancasListClient.tsx",
 "lib/crm/school-intake-logo.ts"
 ]);
 function walk(dir:string){
  for(const e of readdirSync(dir,{withFileTypes:true})){
   const file=join(dir,e.name);
   if(e.isDirectory())walk(file);
   else if(/\.[cm]?[jt]sx?$/.test(e.name)){
    const code=readFileSync(file,"utf8");
    if(/\.createSignedUrls?\s*\(/.test(code)){
     assert(remaining.has(relative(root,file)),"Unreviewed signing consumer: "+relative(root,file));
     assert.doesNotMatch(code,/\.from\(\s*['"](pautas_oficiais_fechadas|pautas_zip|fichas-inscricao|candidaturas)['"]/,file);
    }
   }
  }
 }
 walk(root);
});
