import assert from "node:assert/strict";
import test from "node:test";
import { formatDocumentoIdentificacao } from "../../src/lib/aluno/documento-identificacao";

test("documento oficial tem precedência e nunca expõe o número integral", () => {
  assert.equal(formatDocumentoIdentificacao({tipo_documento: "Passaporte", numero_documento: "P12345678", bi_numero: "BI99999"}), "Passaporte: ••••5678");
  assert.equal(formatDocumentoIdentificacao({bi_numero: "000123456LA042"}), "BI: ••••A042");
  assert.equal(formatDocumentoIdentificacao({numero_documento: "1234"}), "Documento: ••••");
});

test("identificação vazia ou nula é uma pendência, e BI legado é reaproveitado", () => {
  assert.equal(formatDocumentoIdentificacao({}), null);
  assert.equal(formatDocumentoIdentificacao({numero_documento: "  ", bi_numero: "  "}), null);
  assert.equal(formatDocumentoIdentificacao({numero_documento: " ", bi_numero: " 123456 "}), "BI: ••••3456");
});
