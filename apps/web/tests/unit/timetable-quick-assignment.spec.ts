import assert from "node:assert/strict";
import {test} from "node:test";
import {readFileSync} from "node:fs";
import {jointAssignmentItems} from "../../src/lib/professores/joint-assignment";
import {selectQuickAssignmentProposals,quickAssignmentRequest,teacherConflictLabel} from "../../src/lib/professores/quick-assignment";
import {canAssignInPublishedTimetable,canFirstAssignWithSavedDraft,canReplaceInFirstDraft,canReplaceWithSyncedDraft} from "../../src/lib/horarios/timetable-editor-contract";

const scope={schoolId:"school",yearId:"year",turmaId:"class",canAssign:true,canReplace:false};
const candidate={professorId:"p",profileId:"u",name:"Professor"};
const unassigned={matrixId:"math",subject:"Matemática",weeklyPeriods:4,candidates:[candidate]};
const assigned={matrixId:"bio",subject:"Biologia",weeklyPeriods:3,currentProfessorId:"old",candidates:[candidate]};
const data={ok:true,turmaId:"class",yearId:"year",items:[unassigned],assignedItems:[assigned]};

test("quick picker isolates the requested subject and existing capability",()=>{
 assert.deepEqual(selectQuickAssignmentProposals(data,{...scope,matrixId:"math"}),[unassigned]);
 assert.deepEqual(selectQuickAssignmentProposals(data,{...scope,matrixId:"bio"}),[]);
 assert.deepEqual(selectQuickAssignmentProposals(data,{...scope,canAssign:false,canReplace:true}),[assigned]);
 assert.deepEqual(selectQuickAssignmentProposals(data,{...scope,canAssign:false}),[]);
 assert.throws(()=>selectQuickAssignmentProposals({...data,turmaId:"other"},scope),/consultar/);
 assert.throws(()=>selectQuickAssignmentProposals({...data,yearId:"other"},scope),/consultar/);
 assert.throws(()=>selectQuickAssignmentProposals({...data,items:[unassigned,unassigned]},scope),/confirmar a disciplina/);
});
test("quick assignment uses existing initial proposal and guarded replacement contracts",()=>{
 assert.deepEqual(quickAssignmentRequest(scope,unassigned,"u"),{url:"/api/escolas/school/turmas/class/atribuir-professor",body:{curso_matriz_id:"math",professor_user_id:"u",replace_existing:false,proposal_year_id:"year"}});
 assert.throws(()=>quickAssignmentRequest(scope,assigned,"u"),/já não está disponível/);
 assert.throws(()=>quickAssignmentRequest({...scope,matrixId:"other"},unassigned,"u"),/já não está disponível/);
 assert.throws(()=>quickAssignmentRequest(scope,unassigned,"not-eligible"),/já não está disponível/);
 assert.deepEqual(quickAssignmentRequest({...scope,canReplace:true},assigned,"u"),{url:"/api/escolas/school/professores/trocar-atribuicao",body:{turma_id:"class",curso_matriz_id:"bio",professor_anterior_id:"old",professor_novo_user_id:"u"}});
});
test("both timetable editors mount the compact picker; full class assignment remains outside schedules",()=>{
 const source=(p:string)=>readFileSync(new URL("../../src/"+p,import.meta.url),"utf8");
 for(const editor of [source("components/escola/horarios/HorarioEditor.tsx"),source("components/institutional-access/DirectorTimetableEditor.tsx")]){
  assert.match(editor,/<TeacherAssignmentQuickPicker/);
  assert.match(editor,/onRequestProfessor=\{!?canResolveTeachers/);
  assert.doesNotMatch(editor,/onTeachers=\{/);
  assert.match(editor,/teacherPicker=canResolveTeachers&&teacherResolution/);
  assert.doesNotMatch(editor,/<TurmaAtribuirProfessoresModal/);
 }
 const host=source("components/institutional-access/DirectorTeacherAssignmentWorkspace.tsx");
 assert.match(host,/area!=="professores"&&area!=="horarios"&&canAssign&&assignmentTurma&&<TurmaAtribuirProfessoresModal/);
 assert.match(host,/canAssignTeachers=\{assignmentPermissions\?\.assign===true\}/);
 assert.match(host,/canReplaceTeachers=\{assignmentPermissions\?\.replace===true\}/);
});

test("manual selection accepts a fourth teacher even without matching subject or preferred shift",()=>{
 const fourth={professorId:"fourth",profileId:"u4",name:"Professor EVP",recommended:false,preferredShift:false};
 const item={...unassigned,candidates:[candidate,{...candidate,profileId:"u2"},{...candidate,profileId:"u3"},fourth]};
 const [selected]=selectQuickAssignmentProposals({...data,items:[item]},scope);
 assert.equal(selected.candidates.length,4);
 assert.equal(quickAssignmentRequest(scope,selected,"u4").body.professor_user_id,"u4");
});

test("busy first assignment can only preview or explicitly confirm; replacement stays protected",()=>{
 const busy={...candidate,timetableConflict:true};
 const free={professorId:"free",profileId:"free-user",name:"Livre",timetableConflict:false};
 const [row]=selectQuickAssignmentProposals({...data,items:[{...unassigned,candidates:[busy,free]}]},scope);
 assert.equal(row.candidates.length,2);
 const hint=quickAssignmentRequest(scope,row,"u").body;
 assert.equal("apenas_verificar_conflito" in hint && hint.apenas_verificar_conflito,true);
 const joint=[{item_id:"i",slot_id:"s",peer_item_id:"p",peer_turma_id:"peer",turma:"9.ª B",dia:1,inicio:"08:00",fim:"08:45",versao:"draft" as const,sala_id:null}];
 const confirmed=quickAssignmentRequest(scope,row,"u",joint).body;
 assert.deepEqual("aula_conjunta" in confirmed&&confirmed.aula_conjunta,joint);
 assert.equal("apenas_verificar_conflito" in confirmed,false);
 assert.equal(quickAssignmentRequest(scope,row,"free-user").body.professor_user_id,"free-user");
 assert.throws(()=>quickAssignmentRequest({...scope,canReplace:true},{...assigned,candidates:[busy]},"u"),/ocupado neste horário/);
});

test("quick assignment is available only on the saved published timetable",()=>{
 const published={revision:"r",draft_id:null,official_id:"official",source_id:"official",items:[]};
 assert.equal(canAssignInPublishedTimetable(published,false),true);
 assert.equal(canAssignInPublishedTimetable(published,true),false);
 assert.equal(canAssignInPublishedTimetable({...published,official_id:null,draft_id:"draft",source_id:"draft"},false),false);
 assert.equal(canAssignInPublishedTimetable({...published,draft_id:"draft",source_id:"draft"},false),false);
 assert.equal(canAssignInPublishedTimetable({...published,draft_id:"draft",source_id:undefined},false),false);
 assert.equal(canAssignInPublishedTimetable({...published,draft_id:"draft"},false),true);
 assert.equal(canAssignInPublishedTimetable({...published,source_id:null},false),false);
 assert.equal(canAssignInPublishedTimetable(null,false),false);
});

test("the Pedagógico board allows first assignment on a saved draft, including before first publication, not replacement",()=>{
 const both={revision:"r",draft_id:"draft",official_id:"official",source_id:"draft",items:[]};
 assert.equal(canFirstAssignWithSavedDraft(both,false),true);
 assert.equal(canFirstAssignWithSavedDraft(both,true),false);
 assert.equal(canFirstAssignWithSavedDraft({...both,official_id:null},false),true);
 assert.equal(canFirstAssignWithSavedDraft({...both,source_id:"official"},false),false);
 assert.equal(canAssignInPublishedTimetable(both,false),false);
});

 test("Pedagógico resolves a first assignment from the cell without a manual draft step and publishes directly",()=>{
 const editor=readFileSync(new URL("../../src/components/institutional-access/DirectorTimetableEditor.tsx",import.meta.url),"utf8");
 assert.match(editor,/if\(dirty&&!await save\(false,true\)\)return;/);
 assert.match(editor,/onPublish=\{\(\)=>void save\(true\)\}/);
 assert.match(editor,/jointActions\[key\]=\[\{label:"Juntar com outra turma",mode:"join"\}\]/);
 assert.match(editor,/onJointAction=\{openSharedLesson\}/);
 assert.match(editor,/canReplaceProfessor=\{canReplaceHere\}/);
 });

test("conflict message uses the scoped peer and time, otherwise stays generic",()=>{
 assert.equal(teacherConflictLabel({...candidate,timetableConflict:true,timetableConflictDetail:{turma:"11.ª B",inicio:"10:00:00",dia:1}}),"Professor ocupado — já tem aula na turma 11.ª B às 10:00.");
 assert.equal(teacherConflictLabel({...candidate,timetableConflict:true}),"Professor ocupado noutra turma.");
 assert.equal(teacherConflictLabel({...candidate,timetableConflict:true,timetableConflictDetail:{turma:"ESG-8-M-A",inicio:"08:15:00",dia:2,disciplina:"Matemática"}}),"Já lecciona Matemática à 8ª Classe — Turma A (Manhã), terça-feira, às 08:15.");
});

 test("replacement on first draft follows installed writer scope; coexistence is not bypassed",()=>{
 const first={revision:"r",official_id:null,draft_id:"draft",source_id:"draft",items:[]};
 assert.equal(canReplaceInFirstDraft(first,false),true);
 assert.equal(canReplaceInFirstDraft(first,true),true);
 assert.equal(canReplaceInFirstDraft({...first,draft_id:null,source_id:null},true),true);
 assert.equal(canReplaceInFirstDraft({...first,draft_id:null,source_id:null},false),false);
 assert.equal(canReplaceInFirstDraft({...first,official_id:"official"},true),false);
 assert.equal(canReplaceInFirstDraft({...first,official_id:"official"},false),false);
 assert.equal(canReplaceInFirstDraft(null,true),false);
 });


test("replacement preserves the working draft only with scoped sync",()=>{
 const official={revision:"a",official_id:"official",draft_id:null,source_id:"official",items:[]};
 const both={...official,draft_id:"draft",source_id:"draft"};
 assert.equal(canReplaceWithSyncedDraft(both,false,true),true);
 assert.equal(canReplaceWithSyncedDraft(both,true,true),true);
 assert.equal(canReplaceWithSyncedDraft(both,false,false),false);
 assert.equal(canReplaceWithSyncedDraft(official,true,true),true);
 assert.equal(canReplaceWithSyncedDraft(official,false,true),false);
 assert.equal(canReplaceWithSyncedDraft({...both,source_id:"archived"},true,true),false);
 assert.equal(canReplaceWithSyncedDraft(null,true,true),false);
});


test("joint working timetable keeps the exact revision for explicit publication",()=>{
 const revision="1".repeat(32);
 const item={item_id:"i",slot_id:"s",peer_item_id:"pi",peer_turma_id:"other",turma:"12.ª A",dia:4,inicio:"10:20",fim:"11:10",versao:"draft",sala_id:null,publish_revision:revision};
 const joint=jointAssignmentItems([item]);
 assert.ok(joint);
 const result=quickAssignmentRequest({...scope,matrixId:"math"},unassigned,candidate.profileId,joint);
 assert.ok("aula_conjunta" in result.body);
 assert.deepEqual(result.body.aula_conjunta,[item]);
 assert.equal(jointAssignmentItems([{...item,publish_revision:"invalid"}]),null);
});

test("a joint confirmation rejected after an unflagged selection can refresh the preview read-only",()=>{
 const picker=readFileSync(new URL("../../src/components/professores/TeacherAssignmentQuickPicker.tsx",import.meta.url),"utf8");
 assert.match(picker,/!selected\.timetableConflict&&previewRetry===0/);
 assert.match(picker,/JSON\.stringify\(\{\.\.\.body,apenas_verificar_conflito:true\}\)/);
 assert.match(picker,/previewError&&selected&&!row\?\.currentProfessorId/);
 assert.match(picker,/Actualizar proposta/);
 assert.match(picker,/Não há um ajuste automático disponível\. Volte ao quadro/);
});
