import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {describe,it} from "node:test";
import {PDFDocument} from "pdf-lib";
import {renderPautaGeralPdf,renderPautaAnualPdf} from "../../src/lib/pedagogico/pauta-pdf";
import {validatePautaPdfResponse} from "../../src/lib/documentos/downloadPautaPdf";

const metadata={provincia:"Benguela",escola:"Escola Sintética",anoLectivo:"2026/2027",turma:"A",curso:"Geral",classe:"8.ª",turno:"Manhã",emissao:"27/12/2026",diretorTurma:"",subDirector:"",diretorGeral:"",local:"Benguela"};
const disciplinas=[{id:"d1",nome:"Matemática",componentes:["MAC","NPT"]}];
const aluno={aluno_id:"a1",numero:1,nome:"Aluno Sintético",idade:14,sexo:"M",obs:"",disciplinas:{d1:{mac:12,npt:"-" as const,mt:"-" as const}}};
describe("Conferência académica sem bloqueio artificial",()=>{
 it("gera PDF de conferência com nota em falta e modelo vazio",async()=>{
  for(const documentMode of ["conference","model"] as const){
   const pdf=await renderPautaGeralPdf({metadata:{...metadata,trimestre:"1",documentMode},disciplinas,alunos:documentMode==="model"?[]:[aluno]});
   assert.equal((await PDFDocument.load(pdf)).getPageCount(),1);
   const blob=await validatePautaPdfResponse(new Response(Buffer.from(pdf),{headers:{"Content-Type":"application/pdf"}}));
   assert.ok(blob.size>500);
  }
 });
 it("gera conferência anual incompleta sem inventar média final",async()=>{
  const pdf=await renderPautaAnualPdf({metadata:{...metadata,documentMode:"conference"},disciplinas,alunos:[{...aluno,disciplinas:{d1:{mt1:12,mt2:"-",mt3:"-",mfd:"-"}},resultado_final:"PENDENTE"}]});
  assert.equal((await PDFDocument.load(pdf)).getPageCount(),1);
 });
 it("não apresenta rascunho como documento oficial",()=>{
  const src=readFileSync(new URL("../../src/lib/pedagogico/pauta-pdf.ts",import.meta.url),"utf8");
  assert.match(src,/natureza: metadata\.documentMode \? "conferencia" : "oficial"/);
  assert.match(src,/rodape: \{ natureza: cfg\.natureza \?\? "oficial"/);
 });
 it("mostra resposta 403/409, não abre JSON numa janela",async()=>{
  for(const status of [403,409]){
   const response=new Response(JSON.stringify({error:"A pauta requer revisão."}),{status,headers:{"Content-Type":"application/json"}});
   await assert.rejects(validatePautaPdfResponse(response),/A pauta requer revisão/);
  }
 });
 it("recusa HTML de sessão expirada e PDF inválido",async()=>{
  await assert.rejects(validatePautaPdfResponse(new Response("<html>login</html>",{headers:{"Content-Type":"text/html"}})),/não devolveu um PDF/);
  await assert.rejects(validatePautaPdfResponse(new Response("invalido",{headers:{"Content-Type":"application/pdf"}})),/ficheiro recebido é inválido/);
 });
});
