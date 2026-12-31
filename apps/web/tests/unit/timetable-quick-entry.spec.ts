import assert from "node:assert/strict";
import {test} from "node:test";
import {suggestSubjects} from "../../src/lib/horarios/quick-entry";

const subjects=[{id:"lp",disciplina:"Língua Portuguesa",sigla:"LÍN"},{id:"mat",disciplina:"Matemática",sigla:"MAT"},{id:"inf",disciplina:"Informática de Gestão",sigla:"INF"},
 {id:"ef",disciplina:"Educação Física",sigla:"EDU"},{id:"fis",disciplina:"Física",sigla:"FÍS"},{id:"em",disciplina:"Educação Moral",sigla:"EDU"}];

test("ao escrever, as abreviaturas usuais encontram a disciplina",()=>{
 for(const [text,id] of [["mat","mat"],["LING. PORT.","lp"],["LP","lp"],["Inf. Gestão","inf"],["Ed. Física","ef"],["fisica","fis"]])assert.equal(suggestSubjects(text!,subjects)[0]?.id,id,text);
 assert.equal(suggestSubjects("Química",subjects).length,0);assert.equal(suggestSubjects("",subjects).length,subjects.length);
});
test("na dúvida mostra todas as que servem, para a pessoa escolher",()=>{
 assert.deepEqual(suggestSubjects("EDU",subjects).map(s=>s.id).sort(),["ef","em"]);
});
