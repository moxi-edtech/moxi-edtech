import test from "node:test";
import assert from "node:assert/strict";
import { parseIntakeWorkbook, reviewIntakeRows, scholarshipValue, suggestIntakeMapping } from "../../src/lib/crm/student-intake";
test("unknown scholarship never becomes full exemption",()=>{
 assert.deepEqual(scholarshipValue("Sim","","bolseiros"),{kind:"unknown"});
 assert.deepEqual(scholarshipValue("","","alunos"),{kind:"unknown"});
 assert.deepEqual(scholarshipValue("Não","50","alunos"),{kind:"invalid"});
 assert.deepEqual(scholarshipValue("Sim","25,5%","bolseiros"),{kind:"grant",percent:25.5});
 assert.deepEqual(scholarshipValue("Integral","","bolseiros"),{kind:"grant",percent:100});
});
test("arbitrary CSV preserves process leading zeros and marks duplicate identifiers",()=>{
 const f=parseIntakeWorkbook(Buffer.from('Nome;Nº de processo;Classe;Turma;Bolseiro;Percentagem\nAna;00001;7;A;Sim;50\nBeto;00001;7;B;Não;0'),"list.csv");
 const mapping={...suggestIntakeMapping(f.headers),processo:1};
 const rows=reviewIntakeRows(f.rows,mapping,"alunos");
 assert.equal(rows[0].values.processo,"00001");
 assert.equal(rows[0].bolsa.percent,50);
 assert.ok(rows.every(r=>r.issues.includes("Identificador repetido no ficheiro")));
});
test("ambiguous headers do not pick an arbitrary column",()=>assert.equal(suggestIntakeMapping(["Nome","Nome completo"]).nome,undefined));
import { reconcileIntakeRows } from "../../src/lib/crm/student-intake";
test("reconciliation flags conflicting identities and never clears an existing benefit",()=>{
 const rows=reviewIntakeRows([{line:2,cells:["Ana","0001","Não"]},{line:3,cells:["Outra pessoa","0002","Sim"]}],{nome:0,processo:1,bolsa:2},"alunos");
 const students=[{id:"a",nome:"Ana",nome_completo:null,numero_processo:"0001",numero_processo_legado:null,bi_numero:null,deleted_at:null},{id:"b",nome:"Beto",nome_completo:null,numero_processo:"0002",numero_processo_legado:null,bi_numero:null,deleted_at:null}];
 const result=reconcileIntakeRows(rows,students,[{id:"m",aluno_id:"a",ano_letivo:2026,turma_id:"t",ativo:true,status:"ativo",bolsa_integral:true,bolsa_parcial_percentagem:0,percentagem_desconto:100}],"alunos");
 assert.equal(result[0].existingScholarship,100);assert.ok(result[0].issues.some(x=>x.includes("Bolsa existente diverge")));assert.equal(result[1].match,"conflict");
});
import { registrationRows } from "../../src/lib/crm/student-intake";
test("registration keeps scholarship intent, process and class without authorizing a benefit",()=>{
 const rows=reviewIntakeRows([{line:2,cells:["Ana","0001","12/05/2012","F","7","ESG-7-M-A","Sim","50"]}],{nome:0,processo:1,nascimento:2,genero:3,classe:4,turma:5,bolsa:6,percentagem:7},"alunos");
 const staged=registrationRows(rows)[0];assert.equal(staged.numero_processo,"0001");assert.equal(staged.data_nascimento,"2012-05-12");assert.equal(staged.turma_codigo,"ESG-7-M-A");assert.equal(staged.raw_data.bolsa_percentagem,50);assert.equal("bolsa_integral" in staged,false);
});
test("cadastro review permits a known pupil without enrollment, but scholarship list requires enrollment",()=>{
 const cells=["Ana","0001","7","A","Sim","50"];
 const mapping={nome:0,processo:1,classe:2,turma:3,bolsa:4,percentagem:5};
 const students=[{id:"a",nome:"Ana",nome_completo:null,numero_processo:"0001",numero_processo_legado:null,bi_numero:null,deleted_at:null}];
 assert.deepEqual(reconcileIntakeRows(reviewIntakeRows([{line:2,cells}],mapping,"alunos"),students,[],"alunos")[0].issues,[]);
 assert.ok(reconcileIntakeRows(reviewIntakeRows([{line:2,cells}],mapping,"bolseiros"),students,[],"bolseiros")[0].issues.length>0);
});
import { intakeBatchRows, scholarshipStart } from "../../src/lib/crm/student-intake";
test("scholarship batch never guesses an effective date or treats absent benefits as grants",()=>{
 assert.equal(scholarshipStart("2026-09"),"2026-09-01");
 assert.equal(scholarshipStart("01/09/2026"),"2026-09-01");
 assert.throws(()=>scholarshipStart("15/09/2026"));
 const mapping={nome:0,processo:1,bolsa:2,percentagem:3};
 const rows=reviewIntakeRows([{line:2,cells:["Ana","0001","Sim","50"]}],mapping,"bolseiros");
 assert.throws(()=>intakeBatchRows(rows,"bolseiros","bolsa"));
 assert.deepEqual(intakeBatchRows(rows,"bolseiros","bolsa","2026-09"),[{line:2,nome:"Ana",processo:"0001",bi:null,nascimento:null,percentagem:50,vigencia:"2026-09-01"}]);
});
test("enrollment batch keeps unresolved scholarship distinct from confirmed no benefit",()=>{
 const mapping={nome:0,processo:1,nascimento:2,genero:3,classe:4,turma:5,bolsa:6,percentagem:7};
 const rows=reviewIntakeRows([{line:2,cells:["Ana","0001","2012-05-01","F","7","ESG-7-M-A","Sim",""]},{line:3,cells:["Beto","0002","2012-05-01","M","7","ESG-7-M-A","Não",""]}],mapping,"alunos");
 const batch=intakeBatchRows(rows,"alunos","matricula");
 assert.equal(batch[0].percentagem,null);assert.equal(batch[1].percentagem,0);
});

import * as XLSX from "xlsx";
import { detectIntakeHeader } from "../../src/lib/crm/student-intake";

test("legacy workbook with row-four headers preserves column positions and requires duplicate identity review",()=>{
 const headers=["Ordem","Nº Aluno","Nome Completo","Classe","Curso","Turno","Contacto do aluno","Género do aluno","Nº do Bilhete de Identidade","Língua\nEstrangeira","Nº Aluno"];
 const workbook=XLSX.utils.book_new();
 const sheet=XLSX.utils.aoa_to_sheet([["Registo escolar"],[],[],headers,[1,"00012","Aluno Exemplo","10ª DD","Curso A","Manhã","900000000","F","TESTE001","Inglês","00012"]]);
 XLSX.utils.book_append_sheet(workbook,sheet,"Alunos");
 const result=parseIntakeWorkbook(XLSX.write(workbook,{bookType:"xlsx",type:"buffer"}),"example.xlsx");
 assert.equal(result.headerIndex,3);
 assert.equal(result.rows[0].line,5);
 assert.equal(result.rows[0].cells[1],"00012");
 assert.equal(result.rows[0].cells[10],"00012");
 assert.equal(result.headers[9],"Língua\nEstrangeira");
 const mapping=suggestIntakeMapping(result.headers);
 assert.equal(mapping.nome,2);
 assert.equal(mapping.telefone,6);
 assert.equal(mapping.genero,7);
 assert.equal(mapping.bi,8);
 assert.equal(mapping.processo,undefined);
 assert.equal(mapping.turma,undefined);
 assert.equal(parseIntakeWorkbook(XLSX.write(workbook,{bookType:"xlsx",type:"buffer"}),"example.xlsx",0,0).headerIndex,0);
});
test("header autodetection preserves existing first-row mappings and rejects ambiguous candidates",()=>{
 const header=["Nome","BI","Classe","Turma"];
 assert.equal(detectIntakeHeader([header,[],header]),0);
 assert.equal(detectIntakeHeader([["Relatório"],header,[],header]),0);
 assert.equal(detectIntakeHeader([["Relatório"],[],header]),2);
 assert.equal(detectIntakeHeader([["Relatório"],["Nome","BI"]]),0);
});

test("Makuntima-style headers map civil data without guessing guardian or turma columns",()=>{
 const headers=["Nome Completo","Nº Aluno","Classe","Curso","Turno","Natural de","Província de","Data da  Emissão BI","Data da Caducidade BI","Disciplina da Opção","Encarregado de Educação","Encarregado"];
 const m=suggestIntakeMapping(headers);
 assert.equal(m.naturalidade,5);assert.equal(m.provincia,6);assert.equal(m.documento_data_emissao,7);assert.equal(m.documento_data_validade,8);assert.equal(m.disciplina_opcional,9);
 assert.equal(m.encarregado,undefined);assert.equal(m.turma,undefined);
 const r=reviewIntakeRows([{line:6,cells:["Aluno Sintético","001","10ª DD","Curso A","Manhã","Benguela","Benguela","01/02/2024","01/02/2034","Opção A","A","B"]}],m,"alunos");
 assert.ok(r[0].issues.includes("Confirmar classe e turma"));
 assert.throws(()=>registrationRows(r));
});
