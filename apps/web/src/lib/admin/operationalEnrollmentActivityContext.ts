import type { ActivityFeedItem } from "./activityFeed";

const transferTypes = new Set([
  "MATRICULA_TRANSFERIDA",
  "MATRICULA_TURMA_CORRIGIDA_MANUALMENTE",
  "MATRICULA_FINANCEIRO_SINCRONIZADO",
]);
const directions = [
  { name: "turma_origem_nome", names: ["turma_origem_nome", "origem_turma_nome", "turma_antiga_nome"], ids: ["turma_origem_id", "origem_turma_id", "turma_antiga_id"] },
  { name: "turma_destino_nome", names: ["turma_destino_nome", "destino_turma_nome", "turma_nova_nome"], ids: ["turma_destino_id", "destino_turma_id", "turma_nova_id"] },
] as const;

function label(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function missingClasses(item: ActivityFeedItem) {
  if (item.event_family !== "secretaria" || !transferTypes.has(item.event_type)) return [];
  const { payload } = item;
  return directions.flatMap(({ name, names, ids }) => {
    if (names.some((key) => label(payload[key]))) return [];
    const id = ids.map((key) => label(payload[key])).find((value) =>
      value !== null && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value));
    return id ? [{ name, id }] : [];
  });
}

export function getOperationalEnrollmentClassIds(items: readonly ActivityFeedItem[]): string[] {
  return [...new Set(items.flatMap((item) => missingClasses(item).map(({ id }) => id)))];
}

export function withOperationalEnrollmentClassNames(
  items: ActivityFeedItem[],
  classes: readonly { id: string; nome: string | null }[],
): ActivityFeedItem[] {
  if (!classes.length) return items;
  const classNames = new Map(classes.map(({ id, nome }) => [id, label(nome)]));
  return items.map((item) => {
    const fields = missingClasses(item).flatMap(({ name, id }) => {
      const className = classNames.get(id);
      return className ? [[name, className] as const] : [];
    });
    return fields.length ? { ...item, payload: { ...item.payload, ...Object.fromEntries(fields) } } : item;
  });
}
