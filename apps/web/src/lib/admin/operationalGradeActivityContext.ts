import type { ActivityFeedItem } from "./activityFeed";

const uuidPattern = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const validId = (value: unknown): value is string => typeof value === "string" && uuidPattern.test(value);
const hasName = (value: unknown) => typeof value === "string" && Boolean(value.trim());

type EventContext = { id: string; entity_id: string | null };
type SubjectContext = { id: string; nome: string | null };

export function getGradeActivityContextIds(items: readonly ActivityFeedItem[]) {
  const eventIds = new Set<string>();
  const subjectIds = new Set<string>();

  for (const item of items) {
    if (item.event_type !== "NOTA_LANCADA_BATCH") continue;
    const payload = item.payload;
    if (!validId(payload.avaliacao_id) && validId(item.id)) eventIds.add(item.id);
    if (!hasName(payload.disciplina_nome) && validId(payload.disciplina_id)) subjectIds.add(payload.disciplina_id);
  }

  return { eventIds: [...eventIds], subjectIds: [...subjectIds] };
}

/** The audit entity is the assessment for a grade batch, not a student's individual grade. */
export function withGradeActivityContext(
  items: ActivityFeedItem[],
  events: readonly EventContext[],
  subjects: readonly SubjectContext[],
): ActivityFeedItem[] {
  if (!events.length && !subjects.length) return items;

  const evaluationByEvent = new Map(events.map(({ id, entity_id }) => [id, entity_id]));
  const subjectById = new Map(subjects.map(({ id, nome }) => [id, nome]));

  return items.map((item) => {
    if (item.event_type !== "NOTA_LANCADA_BATCH") return item;
    const payload = item.payload;
    const assessment = validId(payload.avaliacao_id) ? null : evaluationByEvent.get(item.id);
    const subject = !hasName(payload.disciplina_nome) && validId(payload.disciplina_id)
      ? subjectById.get(payload.disciplina_id)
      : null;
    if (!validId(assessment) && !hasName(subject)) return item;

    return {
      ...item,
      payload: {
        ...payload,
        ...(validId(assessment) ? { avaliacao_id: assessment } : {}),
        ...(hasName(subject) ? { disciplina_nome: subject } : {}),
      },
    };
  });
}
