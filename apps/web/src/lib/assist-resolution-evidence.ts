/**
 * Factual evidence, impact scope and before/after proof for every resolver,
 * derived only from the authorized readiness snapshot the host already
 * revalidates. Nothing here diagnoses, estimates or invents population
 * impact: when the snapshot carries no entities for a kind, the adapter
 * says only what the finding itself guarantees.
 */
import type { AssistEvidenceItem, AssistImpact } from "./assist-experience";
import { classCourseLabel, type OperationalReadiness, type SetupResolutionSnapshot } from "./setupStateContract";
import type { ResolutionKind } from "./setupContextualResolution";

export type AssistResolutionFacts = {
  evidence: AssistEvidenceItem[];
  impact: AssistImpact | null;
  /** Stable entity labels still pending, for before/after comparison. */
  pendingLabels: string[];
  pendingCount: number | null;
};

const uniq = (labels: string[]) => [...new Set(labels.filter(Boolean))];
const count = (n: number, singular: string, plural: string) => `${n} ${n === 1 ? singular : plural}`;

function facts(evidence: AssistEvidenceItem[], scope: string | null, pendingLabels: string[], note?: string): AssistResolutionFacts {
  const labels = uniq(pendingLabels);
  return {
    evidence: evidence.filter((item, index, all) => all.findIndex(other => other.label === item.label) === index),
    impact: scope ? { scope, changes: [], pendingLabels: labels, ...(note ? { note } : {}) } : null,
    pendingLabels: labels,
    pendingCount: labels.length || null,
  };
}

export function assistResolutionFacts(
  kind: ResolutionKind,
  code: string,
  readiness: OperationalReadiness | null | undefined,
): AssistResolutionFacts {
  const snapshot: SetupResolutionSnapshot | undefined = readiness?.resolution;
  const metrics = readiness?.metrics ?? {};
  const year = typeof readiness?.ano_letivo === "number" ? String(readiness.ano_letivo) : null;
  const yearItem: AssistEvidenceItem[] = year ? [{ label: "Ano lectivo", value: year }] : [];
  if (!snapshot) return facts(yearItem, null, []);

  switch (kind) {
    case "teachers": {
      const teachers = snapshot.teachers;
      if (!teachers) return facts(yearItem, null, []);
      const labels = teachers.classes.map(c => c.nome?.trim() || "Turma por identificar");
      const missing = teachers.classes.reduce((sum, c) => sum + Math.max(0, c.missing), 0);
      const conflicts = teachers.classes.reduce((sum, c) => sum + Math.max(0, c.conflicts), 0);
      return facts([
        ...yearItem,
        { label: "Professores registados", value: String(teachers.registered) },
        ...(missing ? [{ label: "Atribuições em falta", value: String(missing) }] : []),
        ...(conflicts ? [{ label: "Atribuições por rever", value: String(conflicts) }] : []),
        { label: "Turmas afectadas", value: count(teachers.classes.length, "turma", "turmas") },
      ], teachers.classes.length ? `Abrange ${count(teachers.classes.length, "turma", "turmas")} neste ano lectivo.` : null, labels);
    }
    case "timetables": {
      const rows = snapshot.timetables ?? [];
      const pending = rows.filter(r => r.status !== "publicado" || !r.slots_ok);
      const statusLabel: Record<string, string> = {
        sem_horario: "Sem horário", rascunho: "Rascunho por publicar",
        publicado: "Publicado", publicacao_por_rever: "Publicação por rever",
      };
      return facts([
        ...yearItem,
        { label: "Turmas com horário por concluir", value: count(pending.length, "turma", "turmas") },
        ...pending.slice(0, 6).map(r => ({
          label: r.nome?.trim() || "Turma por identificar",
          value: [r.turno, count(r.disciplinas, "disciplina", "disciplinas"), statusLabel[r.status] ?? r.status, r.slots_ok ? null : "tempos por definir"].filter(Boolean).join(" · "),
        })),
      ], pending.length ? `Abrange ${count(pending.length, "turma", "turmas")} neste ano lectivo.` : null,
        pending.map(r => r.nome?.trim() || "Turma por identificar"),
        "A simulação de horários não publica nada por si; a publicação continua a ser confirmada por si.");
    }
    case "curriculum": {
      const rows = snapshot.curricula ?? [];
      const turmas = rows.reduce((sum, r) => sum + Math.max(0, r.turmas_count), 0);
      return facts([
        ...yearItem,
        { label: "Classes e cursos por concluir", value: String(rows.length) },
        ...(turmas ? [{ label: "Turmas abrangidas", value: count(turmas, "turma", "turmas") }] : []),
        ...rows.slice(0, 6).map(r => ({
          label: classCourseLabel(r),
          value: r.draft_version !== null ? "Rascunho por publicar" : "Currículo em falta",
        })),
      ], rows.length ? `Abrange ${count(rows.length, "classe ou curso", "classes e cursos")}${turmas ? ` e ${count(turmas, "turma", "turmas")}` : ""}.` : null,
        rows.map(r => classCourseLabel(r)));
    }
    case "calendar": {
      const calendar = snapshot.calendar;
      if (!calendar) return facts(yearItem, null, []);
      const invalid = calendar.periods.filter(p => p.invalid_lock || p.overlap || p.scope_invalid);
      const profiles = (snapshot.official_profiles ?? []).filter(p => p.issue);
      const labels = [
        ...invalid.map(p => p.offering_name?.trim() ? `${p.numero}.º período · ${p.offering_name.trim()}` : `${p.numero}.º período`),
        ...profiles.map(p => p.curso_nome?.trim() || "Curso por identificar"),
      ];
      return facts([
        ...yearItem,
        { label: "Períodos registados", value: String(calendar.periods.length) },
        ...(invalid.length ? [{ label: "Períodos por rever", value: String(invalid.length) }] : []),
        ...(profiles.length ? [{ label: "Perfis oficiais por conciliar", value: String(profiles.length) }] : []),
        ...calendar.periods.slice(0, 4).map(p => ({
          label: `${p.numero}.º período`,
          value: typeof p.peso === "number" ? `Peso ${p.peso}%` : "Peso por definir",
        })),
      ], labels.length ? `Abrange ${count(labels.length, "item do calendário", "itens do calendário")} neste ano lectivo.` : null, labels);
    }
    case "financial-start": {
      const rows = snapshot.financial_start ?? [];
      const pending = rows.reduce((sum, r) => sum + Math.max(0, r.pending_count), 0);
      return facts([
        ...yearItem,
        { label: "Matrículas por iniciar cobrança", value: String(pending) },
        ...rows.slice(0, 6).map(r => ({
          label: classCourseLabel(r),
          value: count(r.pending_count, "matrícula", "matrículas"),
        })),
      ], pending ? `Abrange ${count(pending, "matrícula", "matrículas")} em ${count(rows.length, "classe ou curso", "classes e cursos")}.` : null,
        rows.map(r => classCourseLabel(r)),
        "Antes de confirmar, a pré-visualização mostra quantas matrículas iniciam e quantas continuam pendentes.");
    }
    case "assessment-realization": {
      const pending = snapshot.assessment_realization_pending;
      return facts([
        ...yearItem,
        ...(typeof pending === "number" ? [{ label: "Avaliações por confirmar", value: String(pending) }] : []),
      ], typeof pending === "number" && pending > 0 ? `Abrange ${count(pending, "avaliação prevista", "avaliações previstas")}.` : null, [],
        "Confirmar a realização não altera as notas lançadas.");
    }
    case "banking":
      // Privacy: never surface account identifiers as evidence. The finding
      // itself guarantees only that payment data is missing.
      return facts([...yearItem, { label: "Dados de pagamento", value: "IBAN em falta" }],
        "Os dados guardados passam a ser os dados de pagamento apresentados pela escola.", [],
        "Por segurança, os dados bancários completos não são mostrados nesta confirmação.");
    case "evaluation":
      return facts([...yearItem, { label: "Modelo de avaliação", value: "Por concluir" }],
        "A configuração guardada passa a organizar o lançamento de notas deste ano lectivo.", []);
    case "academic": {
      const turmas = metrics.turmas_count;
      const semDisciplinas = metrics.turmas_sem_disciplinas;
      return facts([
        ...yearItem,
        ...(typeof turmas === "number" ? [{ label: "Turmas registadas", value: String(turmas) }] : []),
        ...(typeof semDisciplinas === "number" && semDisciplinas > 0
          ? [{ label: "Turmas sem disciplinas", value: String(semDisciplinas) }] : []),
      ], typeof semDisciplinas === "number" && semDisciplinas > 0
        ? `Abrange ${count(semDisciplinas, "turma", "turmas")} sem disciplinas.` : null, []);
    }
    case "grades-launch": {
      const g = snapshot.grade_launch;
      if (!g) return facts(yearItem, null, []);
      const pending = g.por_concluir + g.notas_pendentes;
      return facts([
        ...yearItem,
        { label: "Trimestre", value: `${g.trimestre}.º` },
        { label: "Pautas por concluir", value: String(pending) },
        ...(g.professores_faltam != null ? [{ label: "Professores por terminar", value: String(g.professores_faltam) }] : []),
      ], pending ? `Abrange ${count(pending, "pauta", "pautas")} neste trimestre.` : null, []);
    }
    case "council-minutes":
      return facts(yearItem, null, []);
    case "prices": {
      const rows = snapshot.prices.filter(t => t.reason === (code === "FINANCE_ZERO_PRICE_REVIEW" ? "gratuidade" : "preco"));
      return facts([
        ...yearItem,
        { label: "Classes e cursos por concluir", value: String(rows.length) },
      ], rows.length ? `Abrange ${count(rows.length, "classe ou curso", "classes e cursos")}.` : null,
        rows.map(r => classCourseLabel(r)));
    }
  }
}

export type AssistProof = { cleared: string[]; remaining: number | null; before: number | null; after: number | null };

/**
 * Before/after proof from two authorized snapshots of the same session.
 * Cleared labels are entities pending before and absent after; counts are
 * only compared when both sides actually carry them.
 */
export function assistResolutionProof(
  kind: ResolutionKind,
  code: string,
  before: OperationalReadiness | null | undefined,
  after: OperationalReadiness | null | undefined,
): AssistProof {
  const empty: AssistProof = { cleared: [], remaining: null, before: null, after: null };
  if (!before?.resolution || !after?.resolution) return empty;
  if (before.resolution.session_id !== after.resolution.session_id) return empty;
  const b = assistResolutionFacts(kind, code, before);
  const a = assistResolutionFacts(kind, code, after);
  const afterLabels = new Set(a.pendingLabels);
  return {
    cleared: b.pendingLabels.filter(label => !afterLabels.has(label)),
    remaining: a.pendingCount,
    before: b.pendingCount,
    after: a.pendingCount,
  };
}
