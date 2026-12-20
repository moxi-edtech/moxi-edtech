import test from "node:test";
import assert from "node:assert/strict";
import {correctionReason,markedCorrectionFields} from "../../src/lib/crm/intake-correction";
import {intakeReviewSchema} from "../../src/lib/crm/school-intake";
test("correction keeps selected fields and human-readable reason in legacy RPC format",()=>{
 const reason=correctionReason("instituicao",["escola_nif","escola_email","escola_nif","unknown"],"  Verifique os dados.  ");
 assert.equal(reason,"Campos a corrigir: NIF; E-mail institucional\nVerifique os dados.");
 assert.deepEqual(markedCorrectionFields("instituicao",reason),["escola_nif","escola_email"]);
 assert.deepEqual(markedCorrectionFields("contactos",reason),[]);
 assert.equal(intakeReviewSchema.safeParse({section:"instituicao",revision:1,decision:"corrigir",reason,updated_at:null}).success,true);
});
test("legacy reasons remain readable and only known fields can be marked",()=>{
 assert.equal(correctionReason("contactos",[],"Confirme o telefone"),"Confirme o telefone");
 assert.deepEqual(markedCorrectionFields("contactos","Confirme o telefone"),[]);
 assert.deepEqual(markedCorrectionFields("estrutura","Campos a corrigir: Ano lectivo; Campo inventado\nCorrija"),["ano_letivo"]);
 assert.deepEqual(markedCorrectionFields("instituicao",null),[]);
});
test("the existing RPC limit remains enforced",()=>{
 const reason=correctionReason("instituicao",["escola_nif"],"a".repeat(500));
 assert.equal(intakeReviewSchema.safeParse({section:"instituicao",revision:1,decision:"corrigir",reason,updated_at:null}).success,false);
});
