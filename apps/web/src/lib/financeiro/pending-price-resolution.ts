import { classCourseLabel, type OperationalReadiness, type SetupPriceTarget, type SetupResolutionSnapshot } from "../setupStateContract";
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


/** Exact proposed write; the pending snapshot does not contain all beneficiaries. */
export function pendingPricePreview(target: SetupPriceTarget, snapshot: SetupResolutionSnapshot, year: number, values: PriceRuleValues, confirmFree = false) {
  const mutation = pendingPriceMutation(target, snapshot, year, values, confirmFree);
  const rule = target.rule;
  // The synthetic target for a class override has rule=null, but the
  // canonical snapshot still contains its inherited price. POST scope is
  // identified by the exact course/class pair, not by absence of a rule.
  const pendingTargets = snapshot.prices.filter(t => rule
    ? t.rule?.id === rule.id
    : t.curso_id === target.curso_id && t.classe_id === target.classe_id);
  if (!rule && pendingTargets.length !== 1) throw new Error("Não foi possível confirmar a classe seleccionada.");
  const beforeRule = rule ?? pendingTargets[0]?.rule ?? null;
  const labels = [
    ["valor_mensalidade", "Propina mensal"], ["valor_matricula", "Matrícula"],
    ["valor_confirmacao", "Rematrícula"], ["dia_vencimento", "Vencimento"],
    ["multa_atraso_percentual", "Multa de atraso"],
  ] as const;
  const changes: {label:string;before:string;after:string}[] = labels.flatMap(([field,label]) => {
    if (!(field in mutation.payload)) return [];
    const before = beforeRule?.[field] ?? null;
    const after = mutation.payload[field] as number | null;
    if (rule && before === after) return [];
    const format = (value: number | null) => value === null
      ? (field === "valor_confirmacao" ? "Sem taxa própria" : "Não definido")
      : field === "dia_vencimento" ? "Dia " + value
      : field === "multa_atraso_percentual" ? value + "%"
      : new Intl.NumberFormat("pt-AO",{maximumFractionDigits:2}).format(value) + " Kz";
    return [{label,before:format(before),after:format(after)}];
  });
  if (confirmFree) changes.push({label:"Gratuitidade",before:"Por confirmar",after:"Confirmada"});
  const scope = rule
    ? !rule.curso_id && !rule.classe_id ? "Regra geral da escola"
      : !rule.classe_id ? "Regra do curso"
      : !rule.curso_id ? "Regra da classe, nos cursos abrangidos"
      : classCourseLabel(target)
    : classCourseLabel(target);
  return {scope, shared: !!rule && (!rule.curso_id || !rule.classe_id), changes,
    pendingLabels:[...new Set(pendingTargets.map(classCourseLabel))]};
}

/** Do not treat disappearance from a partial or inconsistent list as proof. */
function verifiedPriceMap(readiness: OperationalReadiness | null | undefined) {
  const snapshot = readiness?.resolution;
  if (readiness?.ok !== true || !snapshot?.active || !snapshot.session_id || !Array.isArray(snapshot.prices)) return null;
  const missing = readiness.metrics?.ofertas_sem_preco;
  const free = readiness.metrics?.ofertas_preco_zero_revisao;
  if (typeof missing !== "number" || !Number.isSafeInteger(missing) || missing < 0 ||
      typeof free !== "number" || !Number.isSafeInteger(free) || free < 0 ||
      snapshot.prices.length !== missing + free ||
      snapshot.prices.filter(t=>t.reason==="preco").length !== missing ||
      snapshot.prices.filter(t=>t.reason==="gratuidade").length !== free) return null;
  const entries = new Map<string, SetupPriceTarget>();
  for (const target of snapshot.prices) {
    if (!target.classe_id) return null;
    const key = JSON.stringify([target.curso_id,target.classe_id]);
    if (entries.has(key)) return null;
    entries.set(key,target);
  }
  return {session:snapshot.session_id,entries};
}

export function priceResolutionEvidence(before: OperationalReadiness | null | undefined, after: OperationalReadiness | null | undefined) {
  const previous = verifiedPriceMap(before);
  const current = verifiedPriceMap(after);
  if (!previous || !current || previous.session !== current.session || before?.ano_letivo !== after?.ano_letivo) return null;
  const cleared = [...previous.entries].filter(([key])=>!current.entries.has(key)).map(([,t])=>classCourseLabel(t));
  return {cleared, remaining:current.entries.size};
}

export function priceDiagnosticConfirmed(readiness: OperationalReadiness | null | undefined, codes: readonly string[]) {
  const priceCodes = codes.filter(code=>code==="FINANCE_PRICING_MISSING" || code==="FINANCE_ZERO_PRICE_REVIEW");
  if (!priceCodes.length) return true;
  if (!verifiedPriceMap(readiness)) return false;
  return priceCodes.every(code=>readiness?.metrics?.[code==="FINANCE_PRICING_MISSING"?"ofertas_sem_preco":"ofertas_preco_zero_revisao"]===0);
}

/** A class-specific edit never PATCHes its inherited school/course rule.
 * The caller pre-fills the fields from the original target and the server's
 * prospective impact validates the exact new scope before creation. */
export function pendingClassPriceTarget(target:SetupPriceTarget):SetupPriceTarget {
  if(!target.classe_id)throw new Error("Seleccione uma classe.");
  if(target.rule?.classe_id===target.classe_id&&target.rule.curso_id===target.curso_id)return target;
  return {...target,rule:null};
}
