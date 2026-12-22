import assert from "node:assert/strict";
import {test} from "node:test";
import {readFileSync} from "node:fs";
import {assignmentTurmaLabel,jointAssignmentGroups,jointRepairPlan,type JointAssignmentItem} from "../../src/lib/professores/joint-assignment";

const plan:JointAssignmentItem={item_id:"draft",slot_id:"slot",peer_item_id:"p",peer_turma_id:"peer",turma:"CCH-10-M-C",dia:2,inicio:"07:30:00",fim:"08:20:00",versao:"draft",sala_id:null};
test("clashes display readable turma labels; distinct peers use their own headings",()=>{
 const entries=[plan,{...plan,item_id:"official",versao:"publicada" as const},{...plan,inicio:"08:20",fim:"09:10"},{...plan,peer_turma_id:"other",turma:"CEJ-11-M-A"}];
 const groups=jointAssignmentGroups(entries,{other:"Ciências Económico-Jurídicas — 11.ª Classe — Turma A (Manhã)"});
 assert.equal(groups.length,2);
 assert.match(groups[0].label,/Ciências Humanas.*10.*Turma C.*Manhã/);
 assert.equal(groups[0].times,"Ter 07:30–08:20 · Ter 08:20–09:10");
 assert.match(groups[1].label,/Ciências Económico-Jurídicas/);
 assert.equal(plan.turma,"CCH-10-M-C");
 assert.equal(assignmentTurmaLabel("Turma Horizonte"),"Turma Horizonte");
 assert.equal(assignmentTurmaLabel("240bbb43-c1db-411a-91fd-30cd8210d10d"),"Nome não definido");
});

test("modal retains the selected teacher and plan labels are never sent back as confirmation data",()=>{
 const read=(path:string)=>readFileSync(new URL("../../src/"+path,import.meta.url),"utf8");
 const modal=read("components/secretaria/TurmaAtribuirProfessoresModal.tsx");
 const handler=read("lib/professores/atribuir-professor.server.ts");
 assert.match(modal,/value=\{singleSelection\?\.matrizId===disc.curso_matriz_id \? singleSelection.userId/);
 assert.match(modal,/handleAssign\(disc,p,singleRetry.joint,singleRetry.repair\?\.confirmation\)/);
 assert.doesNotMatch(modal,/Seleccione um professor para verificar o conflito/);
 assert.match(handler,/aula_conjunta:joint, aula_conjunta_rotulos:labels/);
 assert.match(handler,/\.eq\('escola_id',escolaId\)\.in\('id',peerIds\)/);
 assert.match(handler,/p_confirm:body\.aula_conjunta/);
});


test("repair confirmation accepts only a bounded plan and renders human-readable names",()=>{
 const row={turma:"CCH-10-M-C",disciplina:"História",dia_antes:2,dia_depois:5,inicio_antes:"07:30:00",inicio_depois:"08:20:00",fim_depois:"09:05:00"};
 const confirmation="a".repeat(32);
 assert.match(jointRepairPlan({confirmation,alteracoes:[row]})?.alteracoes[0].turma ?? "", /Ciências Humanas/);
 assert.deepEqual(jointRepairPlan({confirmation,alteracoes:[]}),{confirmation,alteracoes:[]});
 assert.equal(jointRepairPlan({confirmation,alteracoes:null}),null);
 assert.equal(jointRepairPlan({confirmation:"forged",alteracoes:[row]}),null);
 assert.equal(jointRepairPlan({confirmation,alteracoes:[{...row,dia_depois:9}]}),null);
 assert.equal(jointRepairPlan({confirmation,alteracoes:Array(13).fill(row)}),null);
});

test("the explicit publication plan shows every change while preserving the legacy bound",()=>{
 const turma="12.ª C",disciplina="História";
 const confirmation="a".repeat(32);
 const move={turma,disciplina,operacao:"mover",dia_antes:2,inicio_antes:"07:30:00",dia_depois:5,inicio_depois:"08:20:00",fim_depois:"09:05:00"};
 const add={turma,disciplina,operacao:"adicionar",dia_depois:5,inicio_depois:"08:20:00",fim_depois:"09:05:00"};
 const remove={turma,disciplina,operacao:"retirar",dia_antes:2,inicio_antes:"07:30:00"};
 const changes=[...Array(238).fill(move),add,remove];
 assert.equal(jointRepairPlan({confirmation,alteracoes:changes})?.alteracoes.length,240);
 assert.deepEqual(jointRepairPlan({confirmation,alteracoes:[add,remove]})?.alteracoes,[add,remove]);
 assert.equal(jointRepairPlan({confirmation,alteracoes:Array(501).fill(move)}),null);
 assert.equal(jointRepairPlan({confirmation,alteracoes:[...changes,{turma,disciplina,operacao:"retirar"}]}),null);
 assert.equal(jointRepairPlan({confirmation,alteracoes:[...changes,{...move,operacao:undefined}]}),null);
});
