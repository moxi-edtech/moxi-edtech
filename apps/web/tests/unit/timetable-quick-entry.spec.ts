import assert from "node:assert/strict";
import {test} from "node:test";
import {parseClipboardTable,planTimetablePaste,resolveSubject,suggestSubjects} from "../../src/lib/horarios/quick-entry";

const subjects=[{id:"lp",disciplina:"Língua Portuguesa",sigla:"LÍN"},{id:"mat",disciplina:"Matemática",sigla:"MAT"},{id:"inf",disciplina:"Informática de Gestão",sigla:"INF"},
 {id:"ef",disciplina:"Educação Física",sigla:"EDU"},{id:"fis",disciplina:"Física",sigla:"FÍS"},{id:"em",disciplina:"Educação Moral",sigla:"EDU"}];
const days=["Segunda","Terça"],starts=["07:30","08:15","09:15"];
const slotRows=starts.map((_,i)=>days.map(d=>`${d}-${i+1}`));
const base={anchor:null as string|null,grid:{} as Record<string,string|null>,days,slotRows,subjects,startTime:(k:string)=>starts[Number(k.split("-")[1])-1]??null,canUse:()=>true,locked:()=>false};
const paste=(text:string,over={})=>planTimetablePaste({...base,rows:parseClipboardTable(text),...over});

test("abreviaturas usuais encontram a disciplina e a dúvida nunca é adivinhada",()=>{
 for(const [text,id] of [["mat","mat"],["LING. PORT.","lp"],["LP","lp"],["Inf. Gestão","inf"],["Ed. Física","ef"],["fisica","fis"],["Matemática\nProf. Ana","mat"],["Matemática (Ana)","mat"]])assert.equal(resolveSubject(text!,subjects)?.id,id,text);
 assert.equal(resolveSubject("Educação",subjects),null);assert.equal(resolveSubject("EDU",subjects),null);assert.equal(resolveSubject("Química",subjects),null);
 assert.equal(suggestSubjects("fis",subjects)[0]!.id,"fis");assert.equal(suggestSubjects("",subjects).length,subjects.length);
});
test("tabela completa: segue dias trocados, horas e ignora o intervalo",()=>{
 const plan=paste("HORÁRIO DA 10.ª A\t\t\nHoras\tTerça-feira\t2ª feira\n07:30-08:15\tMat\tL. Port\n09:00-09:15\tINTERVALO\t\n9h15 - 10h00\tFísica\tEd. Física\n");
 assert.deepEqual(plan.grid,{"Terça-1":"mat","Segunda-1":"lp","Terça-3":"fis","Segunda-3":"ef"});assert.equal(plan.placed,4);assert.deepEqual(plan.unknown,[]);
});
test("hora inexistente não é encaixada noutro tempo",()=>{
 const plan=paste("Hora\tSegunda\tTerça\n13:00\tMat\tMat");assert.equal(plan.placed,0);assert.equal(plan.outside,2);
});
test("bloco sem cabeçalho começa na célula e vazios não apagam",()=>{
 const plan=paste("Mat\t\nFísica\tMat",{anchor:"Segunda-2",grid:{"Terça-2":"lp"}});
 assert.deepEqual(plan.grid,{"Terça-2":"lp","Segunda-2":"mat","Segunda-3":"fis","Terça-3":"mat"});
});
test("aula conjunta e janela são preservadas; nomes desconhecidos ficam agrupados",()=>{
 const plan=paste("Segunda\tTerça\nMat\tQuím.\nQuím.\tFísica",{locked:(k:string)=>k==="Segunda-1",canUse:(_:string,id:string)=>id!=="fis",grid:{"Segunda-1":"lp"}});
 assert.equal(plan.grid["Segunda-1"],"lp");assert.equal(plan.kept,2);assert.equal(plan.placed,0);
 assert.deepEqual(plan.unknown,[{text:"Quím.",keys:["Terça-1","Segunda-2"]}]);
});
test("células do Excel com quebra de linha e aspas",()=>assert.deepEqual(parseClipboardTable('"Mat\nAna"\t"a ""b"""\r\nx\ty\r\n'),[["Mat\nAna",'a "b"'],["x","y"]]));
test("sem coluna de horas, a linha vazia é um tempo livre e não puxa as aulas",()=>{
 const plan=paste("Segunda\tTerça\nMat\tMat\n\t\nFísica\tFísica");
 assert.deepEqual(plan.grid,{"Segunda-1":"mat","Terça-1":"mat","Segunda-3":"fis","Terça-3":"fis"});
});
test("uma nota no fim da tabela não anula as horas",()=>{
 const plan=paste("Hora\tSegunda\tTerça\n09:15\tMat\tMat\nObservações:\t\t");
 assert.deepEqual(plan.grid,{"Segunda-3":"mat","Terça-3":"mat"});assert.equal(plan.outside,0);
 const semHora=paste("Hora\tSegunda\tTerça\n09:15\tMat\tMat\n\tFísica\t");
 assert.deepEqual(semHora.grid,plan.grid);assert.equal(semHora.outside,1,"aula sem hora é avisada, não adivinhada");
});
