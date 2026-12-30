import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import qrCode from "qr.js";
import { test } from "node:test";
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFRawStream, decodePDFRawStream } from "pdf-lib";
import {isPublicPautaVerificationPage,isPublicPautaVerificationRequest} from "../../src/lib/pedagogico/pauta-verification-path";
import { buildPautaVerification, parsePautaVerification, parsePublicPautaSummary, pautaVerificationMetadata } from "../../src/lib/pedagogico/pauta-validation";
import { renderPautaGeralPdf, renderPautaAnualPdf } from "../../src/lib/pedagogico/pauta-pdf";
import type { PautaGeralPayload } from "../../src/lib/pedagogico/pauta-geral-types";
import type { PautaAnualPayload } from "../../src/lib/pedagogico/pauta-anual-types";

const escola="11111111-1111-4111-8111-111111111111";
const turma="22222222-2222-4222-8222-222222222222";
const periodo="33333333-3333-4333-8333-333333333333";
const item="44444444-4444-4444-8444-444444444444";
const token="55555555-5555-4555-8555-555555555555";
const publicationId="66666666-6666-4666-8666-666666666666";
const pdfPath=[escola,turma,periodo,"balcao",item,token+".pdf"].join("/");
const reference = (partial=false) => buildPautaVerification({publicationId,token,pdfPath,partial,baseUrl:"https://app.klasse.ao"})!;

test("prova pública independente do token de escrita e da edição", () => {
  const official=reference(), partial=reference(true);
  for (const [link,id,kind,prefix] of [[official,publicationId,"oficial","o"],[partial,item,"parcial","p"]] as const) {
    const url=new URL(link.url);
    assert.equal(url.pathname,"/documentos/pauta/"+prefix+"-"+id);
    assert.equal(url.origin,"https://app.klasse.ao");
    assert.ok(!url.href.includes(token) && !url.href.includes(escola) && !url.href.includes(turma));
    assert.equal(url.searchParams.get("v"),createHash("sha256").update("klasse:pauta-verificacao:v1:"+kind+":"+id+":"+token).digest("hex"));
    assert.deepEqual(parsePautaVerification(url.pathname.split("/").at(-1)!,url.searchParams.get("v")), {id,kind,proof:url.searchParams.get("v")});
  }
  assert.notEqual(official.url,partial.url);
  assert.equal(parsePautaVerification("o-"+publicationId,token),null);
  assert.equal(parsePautaVerification("q-"+publicationId,"a".repeat(64)),null);
  assert.throws(()=>buildPautaVerification({publicationId,token,pdfPath:pdfPath.replace(token,item),partial:false}));
  assert.equal(buildPautaVerification({publicationId,token,pdfPath,partial:false,baseUrl:"https://app.klasse.ao/other"}),null);
  assert.equal(buildPautaVerification({publicationId,token,pdfPath,partial:false,baseUrl:"http://app.klasse.ao"}),null);
  assert.equal(buildPautaVerification({publicationId,token,pdfPath,partial:false,baseUrl:""}),null);
  assert.equal(buildPautaVerification({publicationId,token,pdfPath,partial:false,baseUrl:"https://app.klasse.ao/documentos/"} )?.url,official.url);
});

test("contrato público estrito: nega payload, PII, notas, caminhos, estado impossível", () => {
  const summary={tipo:"trimestral",estado:"parcial",escola:"Escola fictícia",turma:"10 A",ano:"2026",trimestre:1,
    emitido_em:"2026-12-30T13:00:00+01:00",checksum_sha256:"a".repeat(64),publicado_para_alunos:false};
  assert.deepEqual(parsePublicPautaSummary(summary,"parcial"),summary);
  const directPartial={...summary,publicado_para_alunos:true};
  assert.deepEqual(parsePublicPautaSummary(directPartial,"parcial"),directPartial);
  const definitive={...summary,estado:"oficial",publicado_para_alunos:true};
  assert.deepEqual(parsePublicPautaSummary(definitive,"oficial"),definitive);
  assert.equal(parsePublicPautaSummary({...definitive,publicado_para_alunos:false},"oficial"),null);
  assert.equal(parsePublicPautaSummary({...definitive,tipo:"anual",trimestre:null},"oficial"),null);
  assert.equal(parsePublicPautaSummary({...summary,publicado_para_alunos:"false"},"parcial"),null);
  for(const extra of [{aluno:"X"},{notas:[18]},{payload:{}},{pdf_path:"x"},{url:"https://storage"}]) {
    assert.equal(parsePublicPautaSummary({...summary,...extra},"parcial"),null);
  }
  assert.equal(parsePublicPautaSummary(summary,"oficial"),null);
  assert.equal(parsePublicPautaSummary({...summary,tipo:"anual",trimestre:null},"parcial"),null);
  assert.equal(parsePublicPautaSummary({...summary,trimestre:4},"parcial"),null);
});

const metadata = { provincia:"", escola:"Escola fictícia", turma:"10 A", classe:"10.ª", curso:"Ciências", anoLectivo:"2026", turno:"Manhã", local:"Benguela",
  emissao:"30/12/2026", diretorTurma:"", subDirector:"", diretorGeral:"" };
const geral:PautaGeralPayload={metadata:{...metadata,trimestre:"1"},disciplinas:[{id:"d1",nome:"Matemática"}],
  alunos:[{aluno_id:"aluno-fixture",numero:1,nome:"Aluno fictício",idade:16,sexo:"M",disciplinas:{d1:{mac:12,npt:14,mt:13}},obs:"-"}]};
const anual:PautaAnualPayload={metadata,disciplinas:geral.disciplinas,
  alunos:[{aluno_id:"aluno-fixture",numero:1,nome:"Aluno fictício",idade:16,sexo:"M",disciplinas:{d1:{mt1:13,mt2:13,mt3:13,mfd:13}},resultado_final:"Transita"}]};

async function pageContent(pdf:Uint8Array, index=0) {
  const doc=await PDFDocument.load(pdf);
  const contents=doc.getPage(index).node.Contents();
  const streams = contents instanceof PDFArray ? Array.from({length:contents.size()},(_,i)=>contents.lookup(i)) : [contents];
  return streams.map(stream => stream instanceof PDFRawStream ? Buffer.from(decodePDFRawStream(stream).decode()).toString("utf8") : "").join("\n");
}
const qrLabel=Buffer.from("Validar pauta").toString("hex").toUpperCase();

test("PDF trimestral/anual e parcial renderizam QR vectorial; conferência e modelos nunca", async () => {
  const plain=await pageContent(await renderPautaGeralPdf(geral));
  assert.ok(!plain.includes(qrLabel));
  const official=await renderPautaGeralPdf(geral,reference());
  const rendered=await pageContent(official);
  assert.ok(rendered.includes(qrLabel));
  assert.ok(rendered.length > plain.length + 10000,"matriz QR contém centenas de módulos vectoriais");
  assert.deepEqual(pautaVerificationMetadata(reference(),official),{metadata:{klasse_pauta_verificacao:"v1",klasse_pauta_sha256:createHash("sha256").update(official).digest("hex"),klasse_pauta_kind:"oficial"}});
  const annual=await pageContent(await renderPautaAnualPdf(anual,reference()));
  assert.ok(annual.includes(qrLabel));
  const partialPayload={...geral,metadata:{...geral.metadata,pendingStudents:1},alunos:[{...geral.alunos[0],disciplinas:{d1:{mac:12,npt:"-" as const,mt:"-" as const}}}]};
  const partial=await pageContent(await renderPautaGeralPdf(partialPayload,reference(true)));
  assert.ok(partial.includes(qrLabel));
  assert.ok(!(await pageContent(await renderPautaGeralPdf(partialPayload,reference()))).includes(qrLabel));
  assert.ok(!(await pageContent(await renderPautaAnualPdf(anual,reference(true)))).includes(qrLabel));
  for(const mode of ["conference","model"] as const) {
    assert.ok(!(await pageContent(await renderPautaGeralPdf({...geral,metadata:{...geral.metadata,documentMode:mode}},reference()))).includes(qrLabel));
    assert.ok(!(await pageContent(await renderPautaAnualPdf({...anual,metadata:{...metadata,documentMode:mode}},reference()))).includes(qrLabel));
  }
});

test("cabeçalho completo, logótipo, rodapé numerado e o mesmo QR em todas as folhas oficiais", async (t) => {
  const origin="https://storage.example.test", logoUrl=origin+"/storage/v1/object/public/school-branding/escolas/"+escola+"/logo/brand.png";
  const logo=Buffer.from("iVBORw0KGgoAAAANSUhEUgAAACAAAAAYCAIAAAAUMWhjAAAAJklEQVR4nGOUz7ZmoCVgoqnpoxaMWjBqwagFoxaMWjBqwagFVAMA4ZMA9cqAG1EAAAAASUVORK5CYII=","base64");
  const previousPublic=process.env.NEXT_PUBLIC_SUPABASE_URL, previousServer=process.env.SUPABASE_URL;
  process.env.NEXT_PUBLIC_SUPABASE_URL=origin; process.env.SUPABASE_URL=origin;
  let requests=0;
  t.mock.method(globalThis,"fetch",async (input: URL | RequestInfo, options?: RequestInit) => {
    requests++; assert.equal(String(input),logoUrl); assert.equal(options?.credentials,"omit");
    return new Response(logo,{headers:{"content-type":"image/png"}});
  });
  const names=Array.from({length:60},(_,i)=>"Aluno Fictício "+String(i+1).padStart(2,"0"));
  const subjects=["Língua Portuguesa","Matemática","Inglês","História","Geografia","Biologia","Química","Física","Educação Física","Filosofia","Economia","Contabilidade","Informática","Empreendedorismo"].map((nome,i)=>({id:"d"+(i+1),nome}));
  const common={...metadata,escola:"ESCOLA DE DEMONSTRAÇÃO - QA",escolaId:escola,logoUrl,provinciaCodigo:"AOBLA16",municipioCodigo:"AOBLA1601",provincia:"Benguela",municipio:"Benguela",curso:"Ciências Económicas e Jurídicas - Curso de Demonstração"};
  const quarterly:PautaGeralPayload={metadata:{...common,trimestre:"1"},disciplinas:subjects,alunos:names.map((nome,i)=>({...geral.alunos[0],nome,numero:i+1,aluno_id:"s"+i,disciplinas:Object.fromEntries(subjects.map(d=>[d.id,{mac:12,npt:14,mt:13}]))}))};
  const partial:PautaGeralPayload={...quarterly,metadata:{...quarterly.metadata,pendingStudents:60},alunos:quarterly.alunos.map(a=>({...a,disciplinas:{...a.disciplinas,d1:{mac:12,npt:"-",mt:"-"}}}))};
  const yearly:PautaAnualPayload={metadata:common,disciplinas:subjects,alunos:names.map((nome,i)=>({...anual.alunos[0],nome,numero:i+1,aluno_id:"s"+i,disciplinas:Object.fromEntries(subjects.map(d=>[d.id,{mt1:13,mt2:13,mt3:13,mfd:13}]))}))};
  const proof=(partial=false)=>buildPautaVerification({publicationId,token,pdfPath,partial,baseUrl:"https://example.test"})!;
  try {
    const hex=(value:string)=>Buffer.from(value,"latin1").toString("hex").toUpperCase();
    for (const [name,pdf] of [
      ["trimestral",await renderPautaGeralPdf(quarterly,proof())],
      ["parcial",await renderPautaGeralPdf(partial,proof(true))],
      ["anual",await renderPautaAnualPdf(yearly,proof())],
    ] as const) {
      const doc=await PDFDocument.load(pdf);
      const pages=doc.getPageCount();
      assert.ok(pages>=4&&pages<=6, name+": "+pages+" folhas");
      const content: string[]=[];
      for(let i=0;i<pages;i++) {
        const page=doc.getPage(i);
        const stream=await pageContent(pdf,i);
        content.push(stream);
        assert.ok(stream.includes(qrLabel),"QR em cada folha");
        assert.ok(stream.includes(hex("REPÚBLICA DE ANGOLA")));
        assert.ok(stream.includes(hex("MINISTÉRIO DA EDUCAÇÃO")));
        assert.ok(stream.includes(hex("ESCOLA DE DEMONSTRAÇÃO - QA")));
        assert.ok(stream.includes(hex("Página "+(i+1)+" de "+pages)));
        assert.ok(page.node.Resources()?.lookupMaybe(PDFName.of("XObject"),PDFDict)?.keys().length,"logótipo em cada folha");
      }
      for (const pupil of names) assert.equal(content.filter(c=>c.includes(hex(pupil))).length,1,"aluno não duplicado ou perdido: "+pupil);
      const directory=process.env.PAUTA_QR_PREVIEW_DIR;
      if(directory){mkdirSync(directory,{recursive:true});writeFileSync(join(directory,name+".pdf"),pdf);
        writeFileSync(join(directory,name+".qr.json"),JSON.stringify(qrCode(proof(name==="parcial").url).modules));
        writeFileSync(join(directory,name+".url.txt"),proof(name==="parcial").url);}
    }
    // The same one raster is loaded once, not on each repeated header.
    assert.equal(requests,3);
  } finally {
    if(previousPublic===undefined)delete process.env.NEXT_PUBLIC_SUPABASE_URL;else process.env.NEXT_PUBLIC_SUPABASE_URL=previousPublic;
    if(previousServer===undefined)delete process.env.SUPABASE_URL;else process.env.SUPABASE_URL=previousServer;
  }
});

test("entrada pública separada e consulta individual continua autenticada", () => {
  const read=(path:string)=>readFileSync(new URL("../../src/"+path,import.meta.url),"utf8");
  const verifier=read("lib/pedagogico/public-pauta-validation.ts");
  assert.match(verifier,/NEXT_PUBLIC_SUPABASE_ANON_KEY/);
  assert.doesNotMatch(verifier,/SUPABASE_SERVICE_ROLE|public_get_documento_by_token|\.storage|\.from\(/);
  for (const route of ["boletim","minhas-notas"]) {
    const source=read("app/api/aluno/"+route+"/route.ts");
    assert.match(source,/getAlunoContext\(\)/);
    assert.match(source,/!authorizedIds\.includes\(selectedId\)/);
  }
  const route=read("app/documentos/pauta/[publicId]/page.tsx");
  const page=read("app/documentos/pauta/[publicId]/PautaValidationCard.tsx");
  assert.match(route,/index: false/);
  assert.match(route,/verifyPublicPauta\(publicId/);
  assert.match(route,/pauta\.publicado_para_alunos===true/);
  assert.match(page,/pauta\.publicado_para_alunos && pauta\.tipo === "trimestral"/);
  assert.match(page,/Pauta válida/);
  assert.match(page,/Pauta com pendências/);
  assert.doesNotMatch(page,/SHA-256|As notas dos alunos são privadas|cadastro actual|PautaDigestCheck|checksum_sha256|Escolher PDF/);
  assert.match(page,/text-klasse-green-500/);
  assert.match(page,/min-w-0 break-words/);
  assert.doesNotMatch(page,/href="\/aluno|href="\/login/);
  assert.doesNotMatch(page,/ano_letivo_id|studentId|numero_processo|\/api\/aluno/);
});

test("QR da pauta trimestral lê RAA com a reserva e o actor originais antes de assinar o PDF", () => {
  const source=readFileSync(new URL("../../src/lib/pedagogico/pauta-lote-publication.ts",import.meta.url),"utf8");
  assert.match(source,/markedDocumentClient:authorityClient\?\?markedDocumentClient\?\?null,markedDocumentBatchScope:authorityClient\?\{jobId,periodId,actorId,token\}:undefined/);
  const build=source.indexOf("officialQuarterlySnapshot(await buildPautaGeralPayload(");
  const qr=source.indexOf("const verification = buildPautaVerification(");
  const render=source.indexOf("await renderPautaGeralBuffer(snapshot,verification)");
  const upload=source.indexOf("...pautaVerificationMetadata(verification,pdf)");
  const confirm=source.indexOf('await publication("confirm_partial",token)');
  assert.ok(build>=0 && build<qr && qr<render && render<upload && upload<confirm);
  assert.match(source,/partial:Boolean\(snapshot\?\.metadata\.pendingStudents\)/);
  const builder=readFileSync(new URL("../../src/lib/pedagogico/pauta-geral.ts",import.meta.url),"utf8");
  assert.match(builder,/loadMarkedDocumentRows\(markedDocumentClient === undefined \? supabase : markedDocumentClient, escolaId, turmaId, \[\.\.\.marked\], matriculaIds, markedDocumentBatchScope\)/);
});

test("QR público não depende de sessão bloqueada/expirada; consulta privada continua protegida",()=>{
 const publicPath="/documentos/pauta/o-"+publicationId,apiPath="/api/public/documentos/pauta/o-"+publicationId;
 assert.equal(isPublicPautaVerificationPage(publicPath),true);
 for(const method of ["GET","HEAD"])for(const path of [publicPath,apiPath])assert.equal(isPublicPautaVerificationRequest(path,method),true);
 for(const path of [publicPath+"/notas",publicPath+"/print",publicPath+"/extra",apiPath+"/notas","/documentos/pauta/invalid","/documentos/pauta/z-"+publicationId]) {
   assert.equal(isPublicPautaVerificationPage(path),false);assert.equal(isPublicPautaVerificationRequest(path,"GET"),false);
 }
 for(const method of ["POST","PATCH","DELETE","OPTIONS"])assert.equal(isPublicPautaVerificationRequest(publicPath,method),false);
 const read=(path:string)=>readFileSync(new URL("../../src/"+path,import.meta.url),"utf8");
 const middleware=read("middleware.ts");
 const publicBranch=middleware.indexOf("if (isPublicPautaVerificationRequest(pathname, request.method))");
 const sessionGuard=middleware.indexOf("const hasCookie = hasLikelySupabaseSessionCookie(request)");
 assert.ok(publicBranch>=0&&publicBranch<sessionGuard);
 const branch=middleware.slice(publicBranch,sessionGuard);
 assert.match(branch,/isRateLimited\(ip, 'PUBLIC', scope\)/);
 assert.match(branch,/passThroughToHandler\(request, response, scope, null\)/);
 assert.doesNotMatch(branch,/resolveFreshAuthContext|checkPasswordRotationRequest\(/);
 const provider=read("components/providers/AppRouteProviders.tsx");
 assert.match(provider,/const pautaPublic = isPublicPautaVerificationPage/);
 assert.match(provider,/if \(pautaPublic\) return <ThemeProvider>\{children\}<\/ThemeProvider>/);
 assert.match(provider,/<SessionLockProvider>\{children\}<\/SessionLockProvider>/);
});

test("direct partial uses the official pending snapshot, never a definitive QR or canonical SUCCESS cache",()=> {
 const read=(path:string)=>readFileSync(new URL("../../src/"+path,import.meta.url),"utf8");
 const direct=read("lib/pedagogico/balcao-pauta-publication.ts");
 assert.match(direct,/officialQuarterlySnapshot\(await buildPautaGeralPayload/);
 assert.match(direct,/partial=Boolean\(payload.metadata.pendingStudents\)/);
 assert.match(direct,/\.\.\.\(!reuseExisting \? \{publicar_alunos:true\}:\{\}\)/);
 assert.match(direct,/pauta_direct_partial_read_v1/);
 assert.ok(direct.indexOf("if(finalized.partial===true)")<direct.indexOf("const { data: persisted, error }"));
 assert.doesNotMatch(direct,/verification = null/);
 const dl=read("app/api/escola/documentos/download/route.ts");
 assert.match(dl,/pauta_direct_partial_read_v1/);
 assert.match(dl,/storage\.from\(bucket\)\.download\(path\)/);
 assert.doesNotMatch(dl,/supabaseServerRole|createSignedUrl/);
});
