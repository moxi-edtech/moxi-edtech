import assert from "node:assert/strict";
import test from "node:test";
import { reconciliarItensComSaldo } from "../../src/lib/balcao/reconciliar-selecao";

type Item = { id: string; tipo: "mensalidade" | "servico"; preco: number };
const mensalidade = (id: string, preco: number) => ({ id, preco, tipo: "mensalidade" as const });
const servico: Item = { id: "s", tipo: "servico", preco: 500 };

test("mantém a mesma selecção quando o saldo não mudou", () => {
  const itens: Item[] = [mensalidade("a", 100), servico];
  assert.equal(reconciliarItensComSaldo<Item>(itens, [mensalidade("a", 100), mensalidade("b", 100)]), itens);
});

test("retira o que foi liquidado, corrige o saldo parcial e conserva serviços", () => {
  const itens: Item[] = [mensalidade("a", 100), servico, mensalidade("b", 100)];
  assert.deepEqual(reconciliarItensComSaldo<Item>(itens, [mensalidade("b", 40)]), [servico, mensalidade("b", 40)]);
});

test("não conserva mensalidades com saldo zero nem acrescenta novas", () => {
  assert.deepEqual(reconciliarItensComSaldo<Item>([mensalidade("a", 100)], [mensalidade("a", 0), mensalidade("b", 100)]), []);
});
