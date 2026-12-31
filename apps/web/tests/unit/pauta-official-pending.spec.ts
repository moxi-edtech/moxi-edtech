import assert from "node:assert/strict"
import test from "node:test"
import {pautaComponentState,alunoPautaPendente,officialQuarterlySnapshot} from "../../src/lib/pedagogico/pauta-pendencias"
import {reviewDocumentSelection} from "../../src/lib/academico/operational-preflight"
import {renderPautaGeralPdf} from "../../src/lib/pedagogico/pauta-pdf"
import {PDFDocument} from "pdf-lib"
import type {PautaGeralAlunoRow,PautaGeralPayload} from "../../src/lib/pedagogico/pauta-geral-types"
const disciplinas=[{id:"tecnico",nome:"Técnico",componentes:["MAC","NPP","NPT"]},{id:"futura",nome:"Outro trimestre",avaliadaNoTrimestre:false,componentes:["MAC","NPT"]}]
const student=(notas:PautaGeralAlunoRow["disciplinas"]):PautaGeralAlunoRow=>({aluno_id:"a",numero:1,nome:"Aluno Sintético",idade:17,sexo:"M",disciplinas:notas,obs:""})
test("pending respects technical NPP, zero, exemptions, NF and inactive term",()=>{
 const completo=student({tecnico:{mac:0,npp:10,npt:12,mt:7.33}})
 const parcial=student({tecnico:{mac:12,npp:6,npt:"-",mt:"-"}})
 const isento=student({tecnico:{mac:0,npp:10,npt:"-",mt:"-",isentoComponents:["NPT"]}})
 const nf=student({tecnico:{mac:"NF",npp:"NF",npt:"NF",mt:"NF"}})
 assert.equal(pautaComponentState(completo.disciplinas.tecnico,"MAC"),"value")
 assert.equal(pautaComponentState(parcial.disciplinas.tecnico,"NPT"),"pending")
 assert.equal(pautaComponentState(isento.disciplinas.tecnico,"NPT"),"exempt")
 assert.equal(pautaComponentState(nf.disciplinas.tecnico,"NPT"),"nf")
 assert.equal(alunoPautaPendente(completo,disciplinas),false)
 assert.equal(alunoPautaPendente(isento,disciplinas),false)
 assert.equal(alunoPautaPendente(nf,disciplinas),false)
 assert.equal(alunoPautaPendente(parcial,disciplinas),true)
})
test("only quarterly opt-in can select pending classes, not invalid counts",()=>{
 const rows=[{id:"a",nome:"A",pendencias:2},{id:"b",nome:"B",pendencias:-1}]
 assert.equal(reviewDocumentSelection(new Set(["a"]),rows,{historicalCertificate:false,unavailable:false}).ok,false)
 assert.equal(reviewDocumentSelection(new Set(["a"]),rows,{historicalCertificate:false,unavailable:false,allowPendingQuarterly:true}).ok,true)
 assert.equal(reviewDocumentSelection(new Set(["b"]),rows,{historicalCertificate:false,unavailable:false,allowPendingQuarterly:true}).ok,false)
})
test("official snapshot counts students, not cells; renders real multipage PDF",async()=>{
 const p:PautaGeralPayload={metadata:{escola:"QA",provincia:"Benguela",anoLectivo:"2026",turma:"A",curso:"Técnico",classe:"10ª",turno:"Manhã",trimestre:"1",emissao:"28/12/2026",diretorTurma:"",subDirector:"",diretorGeral:"",local:"Benguela"},disciplinas,alunos:Array.from({length:65},(_,i)=>({...student({tecnico:{mac:12,npp:i===0?"-":6,npt:i===0?"-":18,mt:i===0?"-":12}}),numero:i+1,aluno_id:String(i)}))}
 const snapshot=officialQuarterlySnapshot(p)
 assert.equal(snapshot.metadata.pendingStudents,1)
 assert.equal(p.metadata.pendingStudents,undefined)
 assert.equal(snapshot.alunos[0].disciplinas.tecnico.mt,"-")
 assert.equal((await PDFDocument.load(await renderPautaGeralPdf(snapshot))).getPageCount(),2)
 assert.throws(()=>officialQuarterlySnapshot({...p,alunos:[]}),/EMPTY_CLASS/)
})
