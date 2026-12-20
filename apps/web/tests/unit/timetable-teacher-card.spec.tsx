import * as React from "react";
import assert from "node:assert/strict";
import {test} from "node:test";
import {renderToStaticMarkup} from "react-dom/server";
import {SchedulerBoard} from "../../src/components/escola/horarios/SchedulerBoard";
import {pedagogicalSchedulerAdapter} from "../../src/lib/horarios/pedagogical-scheduler-adapter";

test("week cards show assigned teachers and keep the assign action without a placeholder",()=>{
 const board=pedagogicalSchedulerAdapter([
   {id:"8h",dia_semana:1,inicio:"08:00",fim:"08:45"},
   {id:"9h",dia_semana:1,inicio:"09:00",fim:"09:45"},
 ],[
   {slot_id:"8h",disciplina_id:"bio",professor_id:"teacher",sala_id:null},
   {slot_id:"9h",disciplina_id:"math",professor_id:null,sala_id:null},
 ]);
 const aulas=[
   {id:"bio",disciplina:"Biologia",sigla:"BIO",professor:"Docente atribuído",professorId:"teacher",cor:"bg-klasse-green/10",temposTotal:1,temposAlocados:1},
   {id:"math",disciplina:"Matemática",sigla:"MAT",professor:"Nome sem vínculo",professorId:null,cor:"bg-klasse-green/10",temposTotal:1,temposAlocados:1},
 ];
 const markup=renderToStaticMarkup(<SchedulerBoard externalActions {...board} aulas={aulas} onRequestProfessor={()=>{}}/>);
 assert.match(markup,/>Docente atribuído</);
 assert.match(markup,/>Atribuir professor</);
 assert.doesNotMatch(markup,/Professor não indicado|Nome sem vínculo/);
});
