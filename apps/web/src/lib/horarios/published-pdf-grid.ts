const WEEK = ["Segunda", "Terça", "Quarta", "Quinta", "Sexta", "Sábado", "Domingo"];
type Slot = { id: string; dia_semana: number | null; inicio: string | null; fim: string | null };
type Lesson = { slot_id: string; disciplina_id: string };

const hhmm = (time: string | null) => /^([01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/.test(time ?? "") ? time!.slice(0, 5) : "";

/** A printed lesson must follow the slot ID stored in that timetable version.
 * Template rows (retired or active) are irrelevant unless that version links them.
 */
export function buildPublishedPdfGrid(
  slots: readonly Slot[],
  lessons: readonly Lesson[],
  subjects: ReadonlyMap<string, string>,
) {
  const byId = new Map(slots.map(slot => [slot.id, slot]));
  const rowsByTime = new Map<string, string[]>();
  const slotsByTime = new Map<string, string[]>();
  let dayCount = 5;
  for (const lesson of lessons) {
    const slot = byId.get(lesson.slot_id);
    const day = Number(slot?.dia_semana);
    const start = hhmm(slot?.inicio ?? null);
    const end = hhmm(slot?.fim ?? null);
    if (!Number.isInteger(day) || day < 1 || day > 7 || !start || !end || start >= end)
      throw new Error("Não foi possível confirmar todos os tempos do horário publicado.");
    dayCount = Math.max(dayCount, day);
    const time = `${start} - ${end}`;
    const cells = rowsByTime.get(time) ?? Array.from({ length: WEEK.length }, () => "");
    if (cells[day - 1]) throw new Error("O horário publicado tem duas aulas no mesmo tempo.");
    cells[day - 1] = subjects.get(lesson.disciplina_id) || "DISC";
    rowsByTime.set(time, cells);
    const slotCells = slotsByTime.get(time) ?? Array.from({ length: WEEK.length }, () => "");
    slotCells[day - 1] = lesson.slot_id;
    slotsByTime.set(time, slotCells);
  }
  const rows = [...rowsByTime.entries()].sort(([a], [b]) => a.localeCompare(b));
  return { dias: WEEK.slice(0, dayCount), tempos: rows.map(([time]) => time), grid: rows.map(([, cells]) => cells.slice(0, dayCount)), slotGrid: rows.map(([time]) => (slotsByTime.get(time) ?? []).slice(0, dayCount)) };
}
