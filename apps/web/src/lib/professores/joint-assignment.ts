export type JointAssignmentItem = { item_id: string; slot_id: string; peer_item_id: string; peer_turma_id: string; turma: string;
  dia: number; inicio: string; fim: string; versao: "draft" | "publicada"; sala_id: string | null };

export function jointAssignmentItems(value: unknown): JointAssignmentItem[] | null {
  if (!Array.isArray(value) || !value.length || value.length > 30) return null;
  return value.every(item => item && typeof item === "object" &&
    ["item_id", "slot_id", "peer_item_id", "peer_turma_id", "turma", "inicio", "fim"].every(key => typeof item[key] === "string") &&
    (item.sala_id === null || typeof item.sala_id === "string") && Number.isInteger(item.dia) && (item.versao === "draft" || item.versao === "publicada")) ? value : null;
}

export function jointAssignmentSchedule(items: JointAssignmentItem[]): string {
  const days = ["", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb", "Dom"];
  const seen = new Set<string>();
  for (const i of items) seen.add(`${i.turma}: ${days[i.dia] ?? ""} ${i.inicio.slice(0,5)}–${i.fim.slice(0,5)}`);
  return [...seen].join(" · ");
}
