import { test } from "node:test";
import assert from "node:assert/strict";
import { angolaDate, competenceLabel, paymentPriority, sortPayments } from "../../src/lib/financeiro/payment-priority";

const item = (id: string, competencia: string, status: string, vencimento: string | null, valor = 3000) => ({id, competencia, status, vencimento, valor});
test("Angola day crosses UTC midnight", () => {
  assert.equal(angolaDate(new Date("2026-12-02T23:30:00Z")), "2026-12-03");
});
test("priority respects overdue, partial, verification, future, and historical payments", () => {
  const rows = [item("future","2027-01","pendente","2027-01-10"), item("paid","2026-09","pago","2026-09-10",0), item("verify","2026-11","em_verificacao","2026-11-10"), item("current","2026-12","pendente","2026-12-10"), item("partial","2026-10","pago_parcial","2026-10-10",500), item("late","2026-11","atrasado","2026-11-10")];
  assert.deepEqual(sortPayments(rows,"2026-12-03").map(r=>r.id),["partial","late","current","verify","future","paid"]);
});
test("null due date is not overdue; zero and exemptions do not become payable", () => {
  assert.equal(paymentPriority(item("a","2026-09","pendente",null),"2026-12-03"),1);
  assert.equal(paymentPriority(item("b","2026-09","isento","2026-09-10",0),"2026-12-03"),4);
  assert.equal(competenceLabel("2027-01"),"Janeiro de 2027");
});
