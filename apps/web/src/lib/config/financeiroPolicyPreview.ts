/**
 * Preview antes→depois da política financeira (classe B da passada de
 * configuração): a escola vê o que muda antes de guardar e confirma
 * explicitamente quando a mudança aumenta encargos ou restringe acesso.
 * Lógica pura; a gravação continua no escritor existente.
 */
export type FinanceiroPolicy = {
  multa_atraso_percent: number;
  juros_diarios_percent: number;
  bloquear_inadimplentes: boolean;
  aceita_pagamento_parcial?: boolean;
  desconto_familiar_2_filhos: number;
  desconto_familiar_3_filhos: number;
};

export type PolicyChange = {
  field: keyof FinanceiroPolicy;
  label: string;
  before: string;
  after: string;
  /** Aumenta encargos ou restringe acesso: exige confirmação explícita. */
  requiresConfirmation: boolean;
};

const percent = (value: number) => `${value}%`;

export function financeiroPolicyChanges(
  saved: FinanceiroPolicy,
  draft: FinanceiroPolicy,
): PolicyChange[] {
  const changes: PolicyChange[] = [];
  const numeric: Array<{
    field: "multa_atraso_percent" | "juros_diarios_percent" | "desconto_familiar_2_filhos" | "desconto_familiar_3_filhos";
    label: string;
    increaseIsCharge: boolean;
  }> = [
    { field: "multa_atraso_percent", label: "Multa por atraso", increaseIsCharge: true },
    { field: "juros_diarios_percent", label: "Juros diários", increaseIsCharge: true },
    { field: "desconto_familiar_2_filhos", label: "Benefício 2 filhos", increaseIsCharge: false },
    { field: "desconto_familiar_3_filhos", label: "Benefício 3 ou mais filhos", increaseIsCharge: false },
  ];
  for (const { field, label, increaseIsCharge } of numeric) {
    if (saved[field] === draft[field]) continue;
    const increased = draft[field] > saved[field];
    changes.push({
      field,
      label,
      before: percent(saved[field]),
      after: percent(draft[field]),
      // Subir multa/juros ou cortar benefício aumenta o encargo das famílias.
      requiresConfirmation: increaseIsCharge ? increased : !increased,
    });
  }
  if (saved.bloquear_inadimplentes !== draft.bloquear_inadimplentes) {
    changes.push({
      field: "bloquear_inadimplentes",
      label: "Restrição de acesso por atraso",
      before: saved.bloquear_inadimplentes ? "Activa" : "Inactiva",
      after: draft.bloquear_inadimplentes ? "Activa" : "Inactiva",
      requiresConfirmation: draft.bloquear_inadimplentes,
    });
  }
  const antes = saved.aceita_pagamento_parcial ?? false;
  const depois = draft.aceita_pagamento_parcial ?? false;
  if (antes !== depois) {
    changes.push({
      field: "aceita_pagamento_parcial",
      label: "Receber propinas em partes",
      before: antes ? "Sim" : "Não",
      after: depois ? "Sim" : "Não",
      requiresConfirmation: false,
    });
  }
  return changes;
}

export function policyNeedsConfirmation(changes: PolicyChange[]): boolean {
  return changes.some((change) => change.requiresConfirmation);
}
