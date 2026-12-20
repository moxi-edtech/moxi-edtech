export type PaymentPriorityItem = {
  id: string;
  competencia: string;
  valor: number;
  status: string;
  vencimento?: string | null;
};

export function angolaDate(now = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Africa/Luanda", year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(now);
  const get = (type: string) => parts.find(part => part.type === type)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

export function isPayable(item: PaymentPriorityItem): boolean {
  return item.valor > 0 && ["pendente", "atrasado", "pago_parcial"].includes(item.status);
}

export function paymentPriority(item: PaymentPriorityItem, today: string): number {
  if (isPayable(item)) {
    if (item.status === "atrasado" || (item.vencimento && item.vencimento < today)) return 0;
    if (!item.vencimento || item.vencimento.slice(0, 7) <= today.slice(0, 7)) return 1;
    return 3;
  }
  return item.status === "em_verificacao" ? 2 : 4;
}

export function sortPayments<T extends PaymentPriorityItem>(items: readonly T[], today: string): T[] {
  return [...items].sort((a, b) => {
    const rank = paymentPriority(a, today);
    const diff = rank - paymentPriority(b, today);
    if (diff) return diff;
    const dateA = a.vencimento || a.competencia;
    const dateB = b.vencimento || b.competencia;
    return (rank === 4 ? dateB.localeCompare(dateA) : dateA.localeCompare(dateB))
      || a.competencia.localeCompare(b.competencia) || a.id.localeCompare(b.id);
  });
}

export function competenceLabel(value: string): string {
  const [year, month] = value.split("-");
  const names = ["Janeiro", "Fevereiro", "Março", "Abril", "Maio", "Junho", "Julho", "Agosto", "Setembro", "Outubro", "Novembro", "Dezembro"];
  return names[Number(month) - 1] && year ? `${names[Number(month) - 1]} de ${year}` : value;
}
