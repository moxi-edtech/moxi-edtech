import type { SetupPriceTarget, SetupResolutionSnapshot } from "../setupStateContract";
import { decimal, rawPriceValue, type PriceRuleField, type PriceRuleValues } from "./price-rule-form";

export function pendingPriceGroups(snapshot: SetupResolutionSnapshot, reason: SetupPriceTarget["reason"]) {
  const groups = new Map<string, SetupPriceTarget[]>();
  for (const target of snapshot.prices) {
    if (target.reason !== reason) continue;
    const key = target.rule ? "rule:" + target.rule.id : "offer:" + (target.curso_id ?? "") + ":" + (target.classe_id ?? "");
    groups.set(key, [...(groups.get(key) ?? []), target]);
  }
  return [...groups].map(([key, targets])=>({ key, targets, target: targets[0] }));
}
export function pendingPriceFields(target: SetupPriceTarget): PriceRuleField[] {
  if (!target.rule) return ["propina", "matricula", "confirmacao", "dia", "multa"];
  return [...(target.missing_amount || target.reason === "gratuidade" ? ["propina" as const] : []),
    ...(target.missing_due ? ["dia" as const] : [])];
}
export function pendingPriceValues(target: SetupPriceTarget): PriceRuleValues {
  return {
    propina: target.missing_amount ? "" : rawPriceValue(target.rule?.valor_mensalidade),
    matricula: rawPriceValue(target.rule?.valor_matricula),
    confirmacao: rawPriceValue(target.rule?.valor_confirmacao),
    dia: target.missing_due ? "" : rawPriceValue(target.rule?.dia_vencimento),
    multa: rawPriceValue(target.rule?.multa_atraso_percentual),
  };
}

export function pendingPriceMutation(target: SetupPriceTarget, snapshot: SetupResolutionSnapshot, year: number, values: PriceRuleValues, confirmFree = false): { method: "PATCH" | "POST"; payload: Record<string, unknown> } {
  if (!snapshot.active || !snapshot.session_id || !Number.isInteger(year)) throw new Error("Ano lectivo indisponível.");
  const rule = target.rule;
  if (confirmFree) {
    if (!rule || target.reason !== "gratuidade" || rule.valor_mensalidade !== 0 || rule.propina_zero_confirmada) throw new Error("A gratuidade não está pendente.");
    return { method: "PATCH", payload: { id: rule.id, expected_updated_at: rule.updated_at, confirmar_propina_zero: true } };
  }
  const fields = pendingPriceFields(target);
  const amount = decimal(values.propina, 0.01);
  const due = Number(values.dia);
  if (fields.includes("propina") && amount === null) throw new Error("Indique a propina mensal.");
  if (fields.includes("dia") && (!Number.isInteger(due) || due < 1 || due > 31)) throw new Error("Indique o dia de vencimento.");
  if (rule) {
    const payload: Record<string, unknown> = { id: rule.id, expected_updated_at: rule.updated_at };
    if (fields.includes("propina")) payload.valor_mensalidade = amount;
    if (fields.includes("dia")) payload.dia_vencimento = due;
    if (!fields.length) throw new Error("Não há valores por resolver.");
    return { method: "PATCH", payload };
  }
  if (!target.classe_id) throw new Error("Associe primeiro a classe da turma.");
  const matricula = decimal(values.matricula, 0);
  const confirmacao = values.confirmacao === "" ? null : decimal(values.confirmacao, 0);
  const multa = values.multa === "" ? 0 : decimal(values.multa, 0, 100);
  if (matricula === null || (values.confirmacao !== "" && confirmacao === null) || multa === null)
    throw new Error("Verifique os valores de matrícula, rematrícula e multa.");
  return { method: "POST", payload: {
    create_only: true, session_id: snapshot.session_id, ano_letivo: year, curso_id: target.curso_id, classe_id: target.classe_id,
    valor_mensalidade: amount, valor_matricula: matricula, valor_confirmacao: confirmacao, dia_vencimento: due, multa_atraso_percentual: multa,
  }};
}
