import assert from "node:assert/strict";
import { test } from "node:test";
import { groupEffectiveOffers, describeEffectiveOffer, type EffectiveOffer } from "../../src/lib/academico/effective-assessment-models";

const weighted = [{code:"MAC",peso:50},{code:"NPT",peso:50}];
const snapshot = {version:1,estado:"resolvido",tipo:"trimestral",componentes:weighted,regras:{raa_profile:"transition"},formula:{raa_106_26_periods:{"1":weighted,"2":weighted,"3":weighted}}};
const offer = (id: string, overrides: Partial<EffectiveOffer> = {}): EffectiveOffer => ({
  id,turmaId:"t1",turma:"7 A",cursoId:"c",curso:"Geral",classeId:"7",classe:"7.ª",disciplina:"História",published:true,snapshot,periodos:[1,2,3],escalas:[20],...overrides,
});
test("groups frozen rules by course, class and actual component contract without double-counting a turma", () => {
  const groups = groupEffectiveOffers([offer("a"),offer("b",{disciplina:"Matemática"}),offer("c",{turmaId:"t2",turma:"7 B"}),offer("d",{cursoId:"tech",curso:"Técnico",snapshot:null}),offer("e",{classeId:"8",classe:"8.ª"})]);
  assert.equal(groups.length,3);
  const group=groups.find(g=>g.classe==="7.ª"&&g.curso==="Geral")!;
  assert.equal(group.ofertas,3);
  assert.equal(group.turmas.length,2);
  assert.equal(group.periods[0].componentes[1].code,"NPT");
  assert.deepEqual(group.escalas,[20]);
});
test("missing, unpublished or malformed snapshots never inherit a global model", () => {
  for (const candidate of [offer("a",{snapshot:null}),offer("b",{published:false}),offer("c",{snapshot:{...snapshot,formula:{raa_106_26_periods:{}}}}),offer("d",{snapshot:{...snapshot,formula:{},componentes:[null,...weighted]}})]) {
    assert.equal(describeEffectiveOffer(candidate).estado,"por_configurar");
    assert.deepEqual(describeEffectiveOffer(candidate).periods,[]);
  }
});
test("exam period MAC-only does not invent NPT; legacy remains distinguishable", () => {
  const exam={...snapshot,regras:{raa_profile:"exam_class"},formula:{raa_106_26_periods:{"1":weighted,"2":weighted,"3":[{code:"MAC",peso:100}]}}};
  assert.deepEqual(describeEffectiveOffer(offer("exam",{snapshot:exam})).periods[2].componentes,[{code:"MAC",peso:100}]);
  const legacy={...snapshot,estado:"configuracao_legada",formula:{},componentes:[{code:"MAC",peso:30},{code:"NPP",peso:30},{code:"NPT",peso:40}]};
  assert.equal(describeEffectiveOffer(offer("legacy",{snapshot:legacy})).estado,"regra_anterior");
  assert.equal(groupEffectiveOffers([offer("a"),offer("b",{snapshot:legacy})]).length,2);
});
test("duplicate offer IDs fail instead of inflating counts; differing scales stay separate", () => {
  assert.throws(()=>groupEffectiveOffers([offer("a"),offer("a")]),/duplicada/);
  assert.equal(groupEffectiveOffers([offer("a"),offer("b",{escalas:[10]})]).length,2);
});

test("existing legacy instruments are visible without treating them as a certified formula", () => {
  const group=groupEffectiveOffers([offer("old",{snapshot:null,instrumentos:["MAC","NPP","NPT","MAC"]})])[0];
  assert.deepEqual(group.instrumentos,["MAC","NPP","NPT"]);
  assert.equal(group.estado,"por_configurar");
  assert.deepEqual(group.periods,[]);
});
