import test from "node:test";
import assert from "node:assert/strict";
import { findImportIdentityBlocks, type StudentIdentity, type StagedIdentity } from "../../src/lib/migracao/student-identity-preflight";

const existing: StudentIdentity = { nome: "Ana Maria", nome_completo: "Ana Maria", data_nascimento: "2012-04-01", bi_numero: "ABC123", numero_documento: "ABC123" };
const incoming: StagedIdentity = { nome: "Ana Maria", data_nascimento: "2012-04-01", bi_numero: "ABC123", row_number: 7 };

test("a unique exact document with compatible name and birth can be reused", () => {
  assert.deepEqual(findImportIdentityBlocks([incoming], [existing]), []);
});
test("a different document must not overwrite a matching name/date", () => {
  assert.deepEqual(findImportIdentityBlocks([{...incoming, bi_numero:"XYZ789"}], [existing]), [{linha:7,codigo:"IDENTIDADE_DIVERGENTE"}]);
});
test("two candidates, even with an exact BI on one, must be reviewed", () => {
  assert.deepEqual(findImportIdentityBlocks([incoming], [existing,{...existing, bi_numero:"XYZ789",numero_documento:"XYZ789"}]), [{linha:7,codigo:"IDENTIDADE_AMBIGUA"}]);
});
test("normalised match with no safe legacy RPC target must not create another student", () => {
  assert.deepEqual(findImportIdentityBlocks([{...incoming, nome:"Ána  Maria",bi_numero:"ABC-123"}], [existing]), [{linha:7,codigo:"RESOLUCAO_INSEGURA"}]);
});
test("a name/date without a supporting document is not enough for automatic reuse", () => {
  assert.deepEqual(findImportIdentityBlocks([{...incoming, bi_numero:null}], [existing]), [{linha:7,codigo:"RESOLUCAO_INSEGURA"}]);
});
test("document collision with another identity must not update that student", () => {
  assert.deepEqual(findImportIdentityBlocks([{...incoming,nome:"Outra Pessoa",data_nascimento:"2011-04-01"}], [existing]), [{linha:7,codigo:"IDENTIDADE_DIVERGENTE"}]);
});
test("a duplicate inside one batch is blocked on both lines", () => {
  assert.deepEqual(findImportIdentityBlocks([incoming,{...incoming,row_number:8}], []), [{linha:7,codigo:"DUPLICADO_LOTE"},{linha:8,codigo:"DUPLICADO_LOTE"}]);
});
test("archived matches cannot be reused implicitly", () => {
  assert.deepEqual(findImportIdentityBlocks([incoming],[{...existing,deleted_at:"2026-11-01"}]), [{linha:7,codigo:"PROCESSO_ARQUIVADO"}]);
});
test("same name but different birth and document does not block legitimate homonyms", () => {
  assert.deepEqual(findImportIdentityBlocks([{...incoming,data_nascimento:"2013-04-01",bi_numero:"XYZ789"}], [existing]), []);
});
test("raw staging identity fallbacks are examined even when mapped values are missing", () => {
  assert.deepEqual(findImportIdentityBlocks([{row_number:8,raw_data:{NOME_COMPLETO:"Ana Maria",DATA_NASCIMENTO:"2012-04-01",BI_NUMERO:"ABC123"}}], [existing]), [{linha:8,codigo:"RESOLUCAO_INSEGURA"}]);
});
test("missing identity is rejected before writes", () => {
  assert.deepEqual(findImportIdentityBlocks([{nome:"Ana",row_number:10}],[]), [{linha:10,codigo:"IDENTIDADE_INSUFICIENTE"}]);
});
test("legacy process collision is reviewed rather than silently reusing another identity", () => {
  assert.deepEqual(findImportIdentityBlocks([{...incoming,nome:"Outra Pessoa",bi_numero:"XYZ789",numero_processo:"0042"}], [{...existing,numero_processo_legado:"0042"}]), [{linha:7,codigo:"IDENTIDADE_DIVERGENTE"}]);
});
