import * as React from "react";
import assert from "node:assert/strict";
import {test} from "node:test";
import {renderToStaticMarkup} from "react-dom/server";
import {SchedulerBoard,sameTimetableGrid} from "../../src/components/escola/horarios/SchedulerBoard";

test("o aviso de desfazer só vale para exactamente a mesma grelha",()=>{
  assert.equal(sameTimetableGrid({a:"x",b:null},{a:"x"}),true);
  assert.equal(sameTimetableGrid({a:"x"},{a:"y"}),false);
  assert.equal(sameTimetableGrid({a:"x"},{a:"x",b:"y"}),false);
});

test("cada aula da semana tem um único botão de acções e mostra a turma da aula conjunta",()=>{
  const markup=renderToStaticMarkup(<SchedulerBoard externalActions diasSemana={["Segunda"]}
    tempos={[{id:"t1",labelDefault:"07:30 - 08:15",tipo:"aula"}]} slotLookup={{"Segunda-t1":"slot"}} grid={{"Segunda-t1":"mat"}}
    jointLinks={{"Segunda-t1":["12.ª B"]}} canReplaceProfessor onRequestProfessor={()=>{}} onEditTime={()=>{}}
    aulas={[{id:"mat",disciplina:"Matemática",sigla:"MAT",professor:"Docente",professorId:"p",cor:"",temposTotal:1,temposAlocados:1}]}/>);
  assert.equal(markup.match(/aria-label="Acções da aula/g)?.length,1);
  assert.match(markup,/Aula conjunta<\/p><ul><li>12\.ª B<\/li>/);
  assert.doesNotMatch(markup,/>(Mover aula|Editar|Trocar professor)</);
});
