import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { PDFArray, PDFDocument, PDFRawStream, decodePDFRawStream } from "pdf-lib";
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
    emitido_em:"2026-12-30T13:00:00+01:00",checksum_sha256:"a".repeat(64)};
  assert.deepEqual(parsePublicPautaSummary(summary,"parcial"),summary);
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

test("uma única referência no rodapé do PDF multipágina", async () => {
  const multi={...geral,metadata:{...geral.metadata,escola:"Escola fictícia ".repeat(48)},alunos:Array.from({length:60},(_,i)=>({...geral.alunos[0],numero:i+1,aluno_id:"s"+i}))};
  const pdf=await renderPautaGeralPdf(multi,reference());
  const doc=await PDFDocument.load(pdf);
  assert.equal(doc.getPageCount(),4);
  assert.ok((await pageContent(pdf)).includes(qrLabel));
  for (let i=1;i<doc.getPageCount();i++) assert.ok(!(await pageContent(pdf,i)).includes(qrLabel));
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
  const page=read("app/documentos/pauta/[publicId]/page.tsx");
  assert.match(page,/href="\/login"/);
  assert.match(page,/index: false/);
  assert.doesNotMatch(page,/studentId|numero_processo|\/api\/aluno/);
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
