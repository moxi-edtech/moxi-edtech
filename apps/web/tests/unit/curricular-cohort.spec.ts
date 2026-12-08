import assert from "node:assert/strict";
import { test } from "node:test";
import { compatibleCohortTurmas, initialCohortChoices, validCohortChoices, parseCohortChoices, choicesMatch, validEffectiveCohort, newCohortGroupKey, cohortGroupsFromDisciplines, groupsByClass, resizeCohortChoices, validPresetCohortPlan } from "../../src/lib/admission/curricular-cohort";
const en = "00000000-0000-4000-8000-000000000001";
const fr = "00000000-0000-4000-8000-000000000002";
const extra = "00000000-0000-4000-8000-000000000003";
const groups = [{ key: "lingua_estrangeira", options: [{ id: en, nome: "Inglês" }, { id: fr, nome: "Francês" }] }];
const rows = [
  { id: "A", opcoes_curriculares_turma: { lingua_estrangeira: en } },
  { id: "B", opcoes_curriculares_turma: { lingua_estrangeira: fr } },
  { id: "bad", opcoes_curriculares_turma: {} },
];
test("requires explicit choice for multiple options and filters the actual turma", () => {
  assert.deepEqual(initialCohortChoices(groups), {});
  assert.deepEqual(compatibleCohortTurmas(rows, groups, {}), []);
  assert.deepEqual(compatibleCohortTurmas(rows, groups, { lingua_estrangeira: en }).map(row => row.id), ["A"]);
  assert.deepEqual(compatibleCohortTurmas(rows, groups, { lingua_estrangeira: fr }).map(row => row.id), ["B"]);
});
test("single choice defaults; restored preference must still exist", () => {
  assert.deepEqual(initialCohortChoices([{ ...groups[0], options: [groups[0].options[0]] }]), { lingua_estrangeira: en });
  assert.deepEqual(initialCohortChoices(groups, { lingua_estrangeira: extra }), {});
  assert.deepEqual(initialCohortChoices(groups, { lingua_estrangeira: fr }), { lingua_estrangeira: fr });
});
test("exact groups, no unrelated IDs, ungrouped legacy unchanged", () => {
  assert.equal(validCohortChoices(groups, { lingua_estrangeira: extra }), false);
  assert.equal(validCohortChoices(groups, { lingua_estrangeira: en, outro: extra }), false);
  assert.equal(parseCohortChoices({ lingua_estrangeira: [en, fr] }), null);
  assert.equal(choicesMatch({ lingua_estrangeira: en }, { lingua_estrangeira: fr }), false);
  assert.deepEqual(compatibleCohortTurmas([{ id: "legacy" }], [], {}), [{ id: "legacy" }]);
});
test("multiple exclusive groups must all match", () => {
  const combined = [...groups, { key: "opcao", options: [{ id: extra, nome: "Outra" }] }];
  const choices = initialCohortChoices(combined, { lingua_estrangeira: en });
  assert.deepEqual(choices, { lingua_estrangeira: en, opcao: extra });
  assert.deepEqual(compatibleCohortTurmas(rows, combined, choices), []);
  assert.equal(compatibleCohortTurmas([{ id: "C", opcoes_curriculares_turma: choices }], combined, choices).length, 1);
});

test("API excludes classes with missing, wrong or duplicate effective offers", () => {
  const choices = { lingua_estrangeira: en };
  assert.equal(validEffectiveCohort(groups, choices, []), false);
  assert.equal(validEffectiveCohort(groups, choices, [{ key: "lingua_estrangeira", id: fr }]), false);
  assert.equal(validEffectiveCohort(groups, choices, [
    { key: "lingua_estrangeira", id: en }, { key: "lingua_estrangeira", id: fr },
  ]), false);
  assert.equal(validEffectiveCohort(groups, choices, [{ key: "lingua_estrangeira", id: en }]), true);
  assert.equal(validEffectiveCohort([], {}, []), true);
});

test("school enters a normal label; existing group selection keeps identity",()=>{
  assert.equal(newCohortGroupKey("Língua estrangeira"),"lingua_estrangeira");
  assert.equal(newCohortGroupKey(""),null);
  assert.equal(newCohortGroupKey("1 grupo"),null);
  assert.deepEqual(cohortGroupsFromDisciplines([{nome:"Inglês",grupo_opcao_turma:"lingua_estrangeira"},{nome:"Francês",grupo_opcao_turma:"lingua_estrangeira"}]),[{key:"lingua_estrangeira",label:"Língua estrangeira",names:["Francês","Inglês"]}]);
});
test("class-specific choices never mix classes or individual facultatives",()=>{
  const data=groupsByClass([{classe_id:"10",disciplina_id:en,nome:"Inglês",grupo_opcao_turma:"lingua_estrangeira"},{classe_id:"10",disciplina_id:fr,nome:"Francês",grupo_opcao_turma:"lingua_estrangeira"},{classe_id:"11",disciplina_id:en,nome:"Inglês",grupo_opcao_turma:"lingua_estrangeira"},{classe_id:"12",disciplina_id:extra,nome:"Facultativa"}]);
  assert.equal(data["10"][0].options.length,2);
  assert.deepEqual(data["12"],[]);
  assert.deepEqual(resizeCohortChoices(data["10"],[{lingua_estrangeira:en}],2),[{lingua_estrangeira:en},{}]);
  assert.deepEqual(resizeCohortChoices(data["11"],[],2),[{lingua_estrangeira:en},{lingua_estrangeira:en}]);
  assert.deepEqual(resizeCohortChoices(data["12"],[],1),[{}]);
});

test("onboarding plan requires an explicit choice for every classroom and rejects invalid groups",()=>{
 const options={ [en]:{classification:"optativa" as const,group:"lingua"},[fr]:{classification:"optativa" as const,group:"lingua"} };
 assert.equal(validPresetCohortPlan(options,[{lingua:en},{lingua:fr}],2),true);
 assert.equal(validPresetCohortPlan(options,[{lingua:en}],2),false);
 assert.equal(validPresetCohortPlan(options,[{lingua:en,other:extra}],1),false);
 assert.equal(validPresetCohortPlan(options,[{lingua:extra}],1),false);
 assert.equal(validPresetCohortPlan({[en]:options[en]},[{lingua:en}],1),false);
 assert.equal(validPresetCohortPlan({},undefined,1),true);
 assert.equal(validPresetCohortPlan({},undefined,27),false);
 assert.equal(validPresetCohortPlan({[en]:{classification:"core",group:"lingua"}},undefined,0),false);
});
