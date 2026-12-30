import assert from "node:assert/strict";
import test from "node:test";
import { totalPagoNoLivro } from "../../src/lib/aluno/total-pago-livro";

const m = (tipo: string, referencia_tabela: string, tipo_evento: string, valor: number | string) => ({ tipo, referencia_tabela, tipo_evento, valor });

test("um pagamento estornado deixa de contar como pago", () => {
  const pago = [m("debito", "mensalidades", "criado", 57), m("credito", "pagamentos", "liquidado", "57.00")];
  assert.equal(totalPagoNoLivro(pago), 57);
  assert.equal(totalPagoNoLivro([...pago, m("debito", "pagamentos", "voided", "57.00")]), 0);
});

test("isenções e cancelamentos de propina não são dinheiro recebido", () => {
  assert.equal(totalPagoNoLivro([m("credito", "mensalidades", "cancelado", 57), m("credito", "mensalidades", "ajuste_valor", 10)]), 0);
});
