"use client";

import { useEffect, useMemo, useState } from "react";
import { ForeignLanguageConfig } from "./ForeignLanguageConfig";
import { isLinguaEstrangeira } from "@/lib/academico/lingua-estrangeira";
import {
  CalendarDays,
  Clock,
  Shield,
  Award,
  LayoutGrid,
  Scale,
  AlertCircle,
  Check,
  X,
  Trash2,
} from "lucide-react";
import {
  calculateTotalSlots,
  shouldAppearInScheduler,
  type SchedulerDisciplineRulesInput,
} from "@/lib/rules/scheduler-rules";

import { cohortGroupLabel, cohortGroupsFromDisciplines, newCohortGroupKey } from "@/lib/admission/curricular-cohort";

export type AvaliacaoMode = "inherit_school" | "custom" | "inherit_disciplina";

export type DisciplinaForm = {
  id?: string;
  nome: string;
  codigo: string;
  area?: string | null;
  periodos_ativos: number[];
  periodo_mode: "ano" | "custom";
  carga_horaria_semanal: number;
  classificacao: "core" | "complementar" | "optativa";
  grupo_opcao_turma?: string | null;
  entra_no_horario: boolean;
  is_avaliavel: boolean;
  conta_para_media_med: boolean;
  avaliacao: {
    mode: AvaliacaoMode;
    base_id?: string | null;
  };
  modelo_excecao_id?: string | null;
  programa_texto?: string | null;
  class_ids?: string[];
  apply_scope?: "all" | "selected";
};

type DisciplineOption = {
  id: string;
  nome: string;
  codigo?: string;
  catalogId?: string;
  grupo_opcao_turma?: string | null;
};

type ClassOption = {
  id: string;
  nome: string;
};

type Props = {
  escolaId?: string;
  open: boolean;
  embedded?: boolean;
  submitLabel?: string;
  groupManagedSeparately?: boolean;
  catalogIdentityLocked?: boolean;
  matrixOnly?: boolean;
  mode: "create" | "edit";
  initial?: DisciplinaForm | null;
  existingCodes: string[];
  existingNames: string[];
  existingDisciplines?: DisciplineOption[];
  pendingDisciplines?: DisciplineOption[];
  onSelectPending?: (id: string) => void;
  classOptions?: ClassOption[];
  disciplineSelector?: {
    label: string;
    value?: string;
    options: { id: string; nome: string; label: string }[];
    onChange: (id: string) => void;
  };
  avaliacaoModelos?: { id: string; nome: string }[];
  contextLabel?: string;
  standardInfo?: {
    baseHours: number | null;
    isOutOfStandard: boolean;
  };
  onClose: () => void;
  onSave: (payload: DisciplinaForm) => Promise<void> | void;
  onQuickSave?: (payload: DisciplinaForm) => Promise<void> | void;
  onDelete?: (id: string) => Promise<void> | void;
};

const EMPTY_CLASS_OPTIONS: ClassOption[] = [];

const emptyDisciplina: DisciplinaForm = {
  nome: "",
  codigo: "",
  area: null,
  periodos_ativos: [1, 2, 3],
  periodo_mode: "ano",
  carga_horaria_semanal: 4,
  classificacao: "core",
  entra_no_horario: true,
  is_avaliavel: true,
  conta_para_media_med: true,
  avaliacao: { mode: "inherit_school", base_id: null },
  modelo_excecao_id: null,
  programa_texto: null,
};

function inferCargaFromName(nome: string) {
  const value = normalizeName(nome).toLowerCase();
  if (value.includes("portugues") || value.includes("língua") || value.includes("lingua")) return 4;
  if (value.includes("matem")) return 4;
  if (value.includes("fisic") || value.includes("quim") || value.includes("biolog")) return 3;
  if (value.includes("hist") || value.includes("geograf") || value.includes("filos") || value.includes("sociol")) return 3;
  if (value.includes("educa") && value.includes("fisic")) return 2;
  if (value.includes("informat") || value.includes("tic") || value.includes("laborat")) return 2;
  return 3;
}

function applyDefaults(payload: DisciplinaForm): DisciplinaForm {
  return {
    ...payload,
    classificacao: payload.classificacao ?? "core",
    entra_no_horario: payload.entra_no_horario ?? true,
    is_avaliavel: payload.is_avaliavel ?? true,
    conta_para_media_med: payload.conta_para_media_med ?? true,
    avaliacao: payload.avaliacao?.mode
      ? payload.avaliacao
      : { mode: "inherit_school", base_id: null },
    modelo_excecao_id: payload.modelo_excecao_id ?? null,
    periodo_mode: payload.periodo_mode ?? "ano",
    periodos_ativos:
      payload.periodos_ativos && payload.periodos_ativos.length > 0
        ? payload.periodos_ativos
        : [1, 2, 3],
    carga_horaria_semanal:
      payload.carga_horaria_semanal && payload.carga_horaria_semanal > 0
        ? payload.carga_horaria_semanal
        : inferCargaFromName(payload.nome || ""),
  };
}

function normalizeCode(code: string) {
  return code
    .trim()
    .toUpperCase()
    .replace(/\s+/g, "-")
    .replace(/[^A-Z0-9\-_]/g, "");
}

function normalizeName(name: string) {
  return name.trim().replace(/\s+/g, " ");
}

function isValidCode(code: string) {
  return /^[A-Z0-9\-_]{2,12}$/.test(code);
}

export function DisciplinaModal({
  escolaId,
  open,
  embedded = false,
  submitLabel = "Guardar alterações",
  groupManagedSeparately = false,
  catalogIdentityLocked = false,
  matrixOnly = false,
  mode,
  initial,
  existingCodes,
  existingNames,
  existingDisciplines = [],
  pendingDisciplines = [],
  onSelectPending,
  classOptions = EMPTY_CLASS_OPTIONS,
  disciplineSelector,
  avaliacaoModelos = [],
  standardInfo,
  contextLabel,
  onClose,
  onSave,
  onQuickSave,
  onDelete,
}: Props) {
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [autoFillFeedback, setAutoFillFeedback] = useState<string | null>(null);
  const allClassIds = useMemo(() => classOptions.map((item) => item.id), [classOptions]);
  const [form, setForm] = useState<DisciplinaForm>(() => ({
    ...emptyDisciplina,
    ...initial,
    avaliacao: initial?.avaliacao ?? emptyDisciplina.avaliacao,
    periodos_ativos: initial?.periodos_ativos?.length
      ? initial.periodos_ativos
      : emptyDisciplina.periodos_ativos,
    periodo_mode: initial?.periodo_mode ?? emptyDisciplina.periodo_mode,
  }));
  const [groupTouched, setGroupTouched] = useState(false);
  const [newGroupName, setNewGroupName] = useState("");
  const [creatingGroup, setCreatingGroup] = useState(false);
  const groups = useMemo(() => cohortGroupsFromDisciplines(existingDisciplines), [existingDisciplines]);
  const [applyScope, setApplyScope] = useState<"all" | "selected">("all");
  const [classIds, setClassIds] = useState<string[]>([]);

  useEffect(() => {
    if (!open) return;
    setSaving(false);
    setGroupTouched(false);
    setNewGroupName("");
    setCreatingGroup(false);
    setDeleting(false);
    setAutoFillFeedback(null);
    setForm(
      applyDefaults({
        ...emptyDisciplina,
        ...initial,
        avaliacao: initial?.avaliacao ?? emptyDisciplina.avaliacao,
        periodos_ativos: initial?.periodos_ativos?.length
          ? initial.periodos_ativos
          : emptyDisciplina.periodos_ativos,
        periodo_mode: initial?.periodo_mode ?? emptyDisciplina.periodo_mode,
      })
    );
    const nextClassIds = initial?.class_ids?.length ? initial.class_ids : allClassIds;
    const nextScope =
      allClassIds.length > 0 && nextClassIds.length !== allClassIds.length ? "selected" : "all";
    setApplyScope(nextScope);
    setClassIds(nextClassIds);
  }, [allClassIds, initial, open]);

  const errors = useMemo(() => {
    const nextErrors: Record<string, string> = {};
    const nomeNorm = normalizeName(form.nome);
    const codeNorm = normalizeCode(form.codigo);

    if (nomeNorm.length < 3) nextErrors.nome = "Nome muito curto.";
    if (!isValidCode(codeNorm)) nextErrors.codigo = "Código inválido (2–12, A-Z/0-9/-/_).";

    const siblingDisciplines = existingDisciplines.filter((disc) => disc.id !== initial?.id);
    const codesUpper = siblingDisciplines.length > 0
      ? siblingDisciplines.map((disc) => normalizeCode(disc.codigo ?? ""))
      : existingCodes.map((code) => normalizeCode(code));
    const namesLower = siblingDisciplines.length > 0
      ? siblingDisciplines.map((disc) => normalizeName(disc.nome).toLowerCase())
      : existingNames.map((name) => normalizeName(name).toLowerCase());
    const currentCode = initial?.codigo ? normalizeCode(initial.codigo) : null;
    const currentName = initial?.nome ? normalizeName(initial.nome).toLowerCase() : null;
    const isSameCodeAsInitial = mode === "edit" && currentCode !== null && codeNorm === currentCode;
    const isSameNameAsInitial =
      mode === "edit" && currentName !== null && nomeNorm.toLowerCase() === currentName;

    const codeCollides =
      !isSameCodeAsInitial && codesUpper.includes(codeNorm);
    const nameCollides =
      !isSameNameAsInitial && namesLower.includes(nomeNorm.toLowerCase());

    if (codeCollides) nextErrors.codigo = "Este código já existe no curso.";
    if (nameCollides) nextErrors.nome = "Esta disciplina já existe no curso.";

    if (groupTouched && form.grupo_opcao_turma != null) {
      if (creatingGroup) {
        const key = newCohortGroupKey(newGroupName);
        if (!key) nextErrors.grupo_opcao_turma = "Dê um nome à escolha.";
        else if (groups.some(group => group.key === key)) nextErrors.grupo_opcao_turma = "Esta escolha já existe. Seleccione-a na lista.";
      } else if (!form.grupo_opcao_turma) nextErrors.grupo_opcao_turma = "Seleccione uma escolha.";
    }
    if (form.periodo_mode === "custom" && form.periodos_ativos.length === 0) {
      nextErrors.periodos_ativos = "Selecione ao menos um período.";
    }

    if (!Number.isFinite(form.carga_horaria_semanal) || form.carga_horaria_semanal <= 0) {
      nextErrors.carga_horaria_semanal = "Carga semanal deve ser > 0.";
    }

    if (form.avaliacao.mode === "inherit_disciplina" && !form.avaliacao.base_id) {
      nextErrors.avaliacao = "Selecione a disciplina base.";
    }

    if (form.avaliacao.mode === "custom" && !form.modelo_excecao_id) {
      nextErrors.modelo_excecao_id = "Selecione um modelo de avaliação.";
    }

    if (classOptions.length > 0 && applyScope === "selected" && classIds.length === 0) {
      nextErrors.class_ids = "Selecione ao menos uma classe.";
    }

    return nextErrors;
  }, [applyScope, classIds, classOptions.length, existingCodes, existingDisciplines, existingNames, form, groupTouched, creatingGroup, newGroupName, groups, initial?.codigo, initial?.id, initial?.nome, mode]);

  const canSave = Object.keys(errors).length === 0;
  const blockingMessages = useMemo(() => Array.from(new Set(Object.values(errors))), [errors]);
  const quickSaveErrors = useMemo(() => {
    const nextErrors: string[] = [];
    if (!Number.isFinite(form.carga_horaria_semanal) || form.carga_horaria_semanal <= 0) {
      nextErrors.push("Carga semanal deve ser > 0.");
    }
    if (form.periodo_mode === "custom" && form.periodos_ativos.length === 0) {
      nextErrors.push("Selecione ao menos um período.");
    }
    return nextErrors;
  }, [form.carga_horaria_semanal, form.periodo_mode, form.periodos_ativos]);
  const baseline = applyDefaults({ ...emptyDisciplina, ...initial, avaliacao: initial?.avaliacao ?? emptyDisciplina.avaliacao });
  const fullFieldsChanged = groupTouched || form.nome !== baseline.nome || form.codigo !== baseline.codigo ||
    (form.area ?? null) !== (baseline.area ?? null) || (form.programa_texto ?? null) !== (baseline.programa_texto ?? null) ||
    form.classificacao !== baseline.classificacao || form.is_avaliavel !== baseline.is_avaliavel ||
    form.avaliacao.mode !== baseline.avaliacao.mode || (form.avaliacao.base_id ?? null) !== (baseline.avaliacao.base_id ?? null) ||
    (form.modelo_excecao_id ?? null) !== (baseline.modelo_excecao_id ?? null);
  const useQuickWriter = mode === "edit" && Boolean(onQuickSave) && !fullFieldsChanged;
  const canQuickSave = useQuickWriter && quickSaveErrors.length === 0 && !errors.class_ids;
  const canSubmit = useQuickWriter ? canQuickSave : canSave;
  const schedulerRulesInput = useMemo<SchedulerDisciplineRulesInput>(
    () => ({
      entra_no_horario: form.entra_no_horario,
      carga_horaria_semanal: form.carga_horaria_semanal,
    }),
    [form.entra_no_horario, form.carga_horaria_semanal]
  );
  const appearsInScheduler = shouldAppearInScheduler(schedulerRulesInput);
  const totalSlots = calculateTotalSlots(schedulerRulesInput);

  const updateScope = (scope: "all" | "selected") => {
    setApplyScope(scope);
    if (scope === "all") {
      setClassIds(allClassIds);
    }
  };

  const toggleClasse = (classId: string) => {
    setClassIds((prev) => {
      if (prev.includes(classId)) {
        return prev.filter((item) => item !== classId);
      }
      return [...prev, classId];
    });
  };

  const togglePeriodo = (periodo: number) => {
    setForm((prev) => {
      if (prev.periodos_ativos.includes(periodo)) {
        if (prev.periodos_ativos.length === 1) return prev;
        return {
          ...prev,
          periodos_ativos: prev.periodos_ativos.filter((item) => item !== periodo),
        };
      }
      return {
        ...prev,
        periodos_ativos: [...prev.periodos_ativos, periodo].sort(),
      };
    });
  };

  const handleSave = async () => {
    if (!canSave || saving || deleting) return;
    const scopedClassIds = applyScope === "all" ? allClassIds : classIds;
    const payload: DisciplinaForm = {
      ...form,
      grupo_opcao_turma: groupTouched ? (form.grupo_opcao_turma == null ? null : creatingGroup ? newCohortGroupKey(newGroupName) : form.grupo_opcao_turma) : undefined,
      nome: normalizeName(form.nome),
      codigo: normalizeCode(form.codigo),
      area: form.area?.trim() ? form.area.trim() : null,
      programa_texto: form.programa_texto?.trim() ? form.programa_texto.trim() : null,
      class_ids: classOptions.length > 0 ? scopedClassIds : undefined,
      apply_scope: classOptions.length > 0 ? applyScope : undefined,
      is_avaliavel: form.is_avaliavel,
      conta_para_media_med: form.conta_para_media_med,
    };

    setSaving(true);
    try {
      await onSave(payload);
      onClose();
    } catch {
      // The caller displays the error; keep edits open for correction.
    } finally {
      setSaving(false);
    }
  };

  const handleQuickSave = async () => {
    if (!canQuickSave || !onQuickSave || saving || deleting) return;
    const scopedClassIds = applyScope === "all" ? allClassIds : classIds;
    const payload: DisciplinaForm = {
      ...form,
      grupo_opcao_turma: undefined,
      nome: normalizeName(initial?.nome ?? form.nome),
      codigo: normalizeCode(initial?.codigo ?? form.codigo),
      area: initial?.area ?? form.area ?? null,
      programa_texto: initial?.programa_texto ?? form.programa_texto ?? null,
      class_ids: classOptions.length > 0 ? scopedClassIds : undefined,
      apply_scope: classOptions.length > 0 ? applyScope : undefined,
      classificacao: initial?.classificacao ?? form.classificacao,
      avaliacao: initial?.avaliacao ?? form.avaliacao,
      modelo_excecao_id: initial?.modelo_excecao_id ?? form.modelo_excecao_id ?? null,
    };

    setSaving(true);
    try {
      await onQuickSave(payload);
      onClose();
    } catch {
      // The caller reports the error; preserve the unsaved form.
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!onDelete || !initial?.id || saving || deleting) return;
    setDeleting(true);
    try {
      await onDelete(initial.id);
      onClose();
    } catch {
      // The caller reports the error; keep the editor open.
    } finally {
      setDeleting(false);
    }
  };

  if (!open) return null;

  const handleAutoFill = () => {
    setForm((prev) => {
      const nextCarga =
        standardInfo?.baseHours && standardInfo.baseHours > 0
          ? standardInfo.baseHours
          : inferCargaFromName(prev.nome || "");
      const next = applyDefaults({
        ...prev,
        carga_horaria_semanal: nextCarga,
        periodo_mode: "ano",
        periodos_ativos: [1, 2, 3],
        entra_no_horario: true,
        is_avaliavel: catalogIdentityLocked ? prev.is_avaliavel : true,
        conta_para_media_med: true,
        avaliacao: { mode: "inherit_school", base_id: null },
      });
      const changed =
        next.carga_horaria_semanal !== prev.carga_horaria_semanal ||
        next.periodo_mode !== prev.periodo_mode ||
        next.periodos_ativos.join(",") !== prev.periodos_ativos.join(",") ||
        next.entra_no_horario !== prev.entra_no_horario ||
        next.is_avaliavel !== prev.is_avaliavel ||
        next.conta_para_media_med !== prev.conta_para_media_med ||
        next.avaliacao.mode !== prev.avaliacao.mode ||
        (next.avaliacao.base_id ?? null) !== (prev.avaliacao.base_id ?? null);

      setAutoFillFeedback(
        changed
          ? `Padrão aplicado${standardInfo?.baseHours ? ` (${standardInfo.baseHours}h/semana)` : ""}.`
          : "Nenhum ajuste sugerido para esta disciplina."
      );
      return next;
    });
  };

  return (
    <div className={embedded ? "w-full min-w-0" : "fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-2 sm:p-6"}>
      <div className={embedded ? "flex min-w-0 w-full flex-col rounded-xl bg-card" : "flex min-h-0 w-full max-w-3xl max-h-[calc(100dvh-1rem)] flex-col overflow-hidden rounded-xl border border-border bg-card shadow-xl sm:max-h-[calc(100dvh-3rem)]"}>
        <div className="flex shrink-0 items-start justify-between gap-3 border-b border-border bg-card px-4 py-3 sm:px-6">
          <div className="min-w-0 flex-1 space-y-1">
            <div className="text-base font-semibold text-foreground">
              {mode === "create" ? "Nova disciplina" : "Editar disciplina"}
            </div>
            {mode === "create" ? (
              <div className="space-y-2">
                <input
                  value={form.nome}
                  onChange={(event) =>
                    setForm((prev) => ({ ...prev, nome: event.target.value }))
                  }
                  placeholder="Nome da disciplina"
                  className="w-full rounded-xl border border-border bg-card px-3 py-2 text-lg font-semibold text-foreground placeholder:text-muted-foreground outline-none focus:ring-2 focus:ring-klasse-gold/30"
                />
                <div className="flex flex-col gap-2 sm:flex-row">
                  <input
                    value={form.codigo}
                    onChange={(event) =>
                      setForm((prev) => ({ ...prev, codigo: event.target.value }))
                    }
                    placeholder="Sigla"
                    className="w-full sm:w-32 rounded-xl border border-border bg-card px-3 py-2 text-sm font-mono text-foreground placeholder:text-muted-foreground outline-none focus:ring-2 focus:ring-klasse-gold/30"
                  />
                  <input
                    value={form.area ?? ""}
                    onChange={(event) =>
                      setForm((prev) => ({ ...prev, area: event.target.value }))
                    }
                    placeholder="Área/Departamento"
                    className="flex-1 rounded-xl border border-border bg-card px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground outline-none focus:ring-2 focus:ring-klasse-gold/30"
                  />
                </div>
                {(errors.nome || errors.codigo) && (
                  <p className="text-sm text-red-600">
                    {errors.nome ?? errors.codigo}
                  </p>
                )}
              </div>
            ) : (
              <>
                <h2 className="break-words text-sm font-medium text-foreground">{form.nome || "Disciplina"}</h2>
                {contextLabel && <p className="text-sm text-muted-foreground">{contextLabel}</p>}
                {!contextLabel && form.area && <p className="text-sm text-muted-foreground">{form.area}</p>}
              </>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={saving || deleting}
            className="min-h-10 shrink-0 rounded-xl border border-border px-3 py-2 text-sm font-medium text-muted-foreground hover:bg-muted disabled:opacity-50"
            aria-label="Fechar"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* The host owns scrolling in embedded mode; nested scroll containers swallow wheel/touch gestures. */}
        <div className={embedded ? "min-w-0 px-4 py-4 space-y-4 sm:px-6" : "min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-4 space-y-4 sm:px-6"}>
          {!matrixOnly && escolaId && mode === "edit" && initial?.nome && isLinguaEstrangeira(initial.nome) && (
            <ForeignLanguageConfig key={escolaId} escolaId={escolaId} />
          )}
          {disciplineSelector && (
            <section className="bg-klasse-green/5 p-5 rounded-xl border border-klasse-green/20 shadow-sm">
              <h3 className="text-xs font-bold uppercase text-klasse-green dark:text-klasse-green-300 mb-3">{disciplineSelector.label}</h3>
              <select
                value={disciplineSelector.value ?? ""}
                onChange={(event) => disciplineSelector.onChange(event.target.value)}
                className="w-full rounded-xl border border-klasse-green/20 px-3 py-2 text-sm bg-card focus:ring-2 focus:ring-klasse-green/30 outline-none transition-all"
              >
                {disciplineSelector.options.map((opt) => (
                  <option key={opt.id} value={opt.id}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </section>
          )}
          {pendingDisciplines.length > 0 && (
            <section className="bg-card p-5 rounded-xl border border-amber-200 shadow-sm">
              <h3 className="text-xs font-bold uppercase text-amber-700 mb-3">Resolver pendências</h3>
              <select
                value={pendingDisciplines.some((d) => d.id === initial?.id) ? initial?.id ?? "" : ""}
                onChange={(event) => onSelectPending?.(event.target.value)}
                className="w-full rounded-xl border border-amber-200 px-3 py-2 text-sm bg-amber-50"
              >
                <option value="">Selecione uma disciplina pendente</option>
                {pendingDisciplines.map((disc) => (
                  <option key={disc.id} value={disc.id}>
                    {disc.nome}
                  </option>
                ))}
              </select>
            </section>
          )}
          <section className="bg-card py-3 border-b border-border flex items-center justify-between gap-4">
            <div>
              <p className="text-sm font-bold text-foreground">Auto-preencher disciplina</p>
              <p className="text-xs text-muted-foreground">Aplica padrões de carga, períodos e avaliação.</p>
              {autoFillFeedback && (
                <p className="mt-2 text-xs font-medium text-emerald">{autoFillFeedback}</p>
              )}
            </div>
            <button
              type="button"
              onClick={handleAutoFill}
              className="shrink-0 rounded-xl border border-border px-3 py-2 text-sm font-medium text-foreground hover:bg-muted"
            >
              Auto-preencher
            </button>
          </section>
          {!appearsInScheduler && (
            <section className="bg-amber-50 p-4 rounded-xl border border-amber-200 text-amber-800 text-sm">
              Esta disciplina não aparecerá no quadro porque não entra no horário ou a carga semanal está zerada.
            </section>
          )}
          {appearsInScheduler && (
            <p className="text-sm text-muted-foreground">
              Esta disciplina irá gerar <span className="font-semibold text-foreground">{totalSlots}</span> tempo(s) semanais no quadro.
            </p>
          )}
          {classOptions.length > 1 && (
            <section className="bg-card py-3 border-b border-border">
              <h3 className="text-sm font-semibold text-foreground flex items-center gap-2 mb-4">
                <LayoutGrid className="w-4 h-4 text-klasse-green dark:text-klasse-green-300" /> Aplicar em quais classes?
              </h3>

              <div className="flex gap-3">
                <button
                  type="button"
                  onClick={() => updateScope("all")}
                  className={`flex-1 py-3 px-4 rounded-xl border text-sm font-medium transition-all ${
                    applyScope === "all"
                      ? "bg-klasse-gold/10 text-foreground border-klasse-gold"
                      : "bg-card text-muted-foreground border-border hover:border-border"
                  }`}
                >
                  Todas as classes
                </button>
                <button
                  type="button"
                  onClick={() => updateScope("selected")}
                  className={`flex-1 py-3 px-4 rounded-xl border text-sm font-medium transition-all ${
                    applyScope === "selected"
                      ? "bg-klasse-gold/10 text-foreground border-klasse-gold"
                      : "bg-card text-muted-foreground border-border hover:border-border"
                  }`}
                >
                  Classes específicas
                </button>
              </div>

              {applyScope === "selected" && (
                <div className="mt-4 grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {classOptions.map((classe) => {
                    const active = classIds.includes(classe.id);
                    return (
                      <button
                        key={classe.id}
                        type="button"
                        onClick={() => toggleClasse(classe.id)}
                        className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-2 text-sm transition-all ${
                          active
                            ? "border-klasse-green bg-klasse-green/10 text-klasse-green dark:text-klasse-green-300"
                            : "border-border text-muted-foreground hover:border-border"
                        }`}
                      >
                        <span className="font-semibold">{classe.nome}</span>
                        {active && <Check className="w-4 h-4" />}
                      </button>
                    );
                  })}
                </div>
              )}

              {errors.class_ids && (
                <p className="mt-2 text-xs text-red-600">{errors.class_ids}</p>
              )}
            </section>
          )}
          <section className="bg-card py-3 border-b border-border">
            <h3 className="text-sm font-semibold text-foreground flex items-center gap-2 mb-4">
              <CalendarDays className="w-4 h-4 text-klasse-green dark:text-klasse-green-300" /> Quando acontece?
            </h3>

            <div className="flex gap-4 mb-4">
              <button
                type="button"
                onClick={() =>
                  setForm((prev) => ({
                    ...prev,
                    periodo_mode: "ano",
                    periodos_ativos: [1, 2, 3],
                  }))
                }
                className={`flex-1 py-3 px-4 rounded-xl border text-sm font-medium transition-all ${
                  form.periodo_mode === "ano"
                    ? "bg-klasse-gold/10 text-foreground border-klasse-gold"
                    : "bg-card text-muted-foreground border-border hover:border-border"
                }`}
              >
                Ano Completo
              </button>
              <button
                type="button"
                onClick={() => setForm((prev) => ({ ...prev, periodo_mode: "custom" }))}
                className={`flex-1 py-3 px-4 rounded-xl border text-sm font-medium transition-all ${
                  form.periodo_mode === "custom"
                    ? "bg-klasse-gold/10 text-foreground border-klasse-gold"
                    : "bg-card text-muted-foreground border-border hover:border-border"
                }`}
              >
                Períodos Específicos
              </button>
            </div>

            {form.periodo_mode === "custom" && (
              <div className="flex gap-2 animate-in slide-in-from-top-2">
                {[1, 2, 3].map((periodo) => (
                  <button
                    key={periodo}
                    type="button"
                    onClick={() => togglePeriodo(periodo)}
                    className={`flex-1 py-2 rounded-xl border text-sm font-bold transition-all flex items-center justify-center gap-2 ${
                      form.periodos_ativos.includes(periodo)
                        ? "bg-klasse-green/10 text-klasse-green dark:text-klasse-green-300 border-klasse-green/30 ring-1 ring-klasse-green/20"
                        : "bg-muted text-muted-foreground border-border"
                    }`}
                  >
                    {form.periodos_ativos.includes(periodo) && <Check className="w-3 h-3" />}
                    {periodo}º Trimestre
                  </button>
                ))}
              </div>
            )}
            {errors.periodos_ativos && (
              <p className="mt-2 text-xs text-red-600">{errors.periodos_ativos}</p>
            )}
          </section>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <section className="bg-card py-3 border-b border-border">
              <h3 className="text-sm font-semibold text-foreground flex items-center gap-2 mb-4">
                <Clock className="w-4 h-4 text-klasse-green dark:text-klasse-green-300" /> Carga Semanal
              </h3>
              <div className="flex items-center gap-4">
                <button
                  type="button"
                  onClick={() =>
                    setForm((prev) => ({
                      ...prev,
                      carga_horaria_semanal: Math.max(1, prev.carga_horaria_semanal - 1),
                    }))
                  }
                  className="w-10 h-10 rounded-xl bg-muted text-muted-foreground hover:bg-muted-foreground/15 flex items-center justify-center font-bold text-lg"
                >
                  -
                </button>
                <div className="flex-1 text-center">
                  <span className="text-3xl font-bold text-foreground">
                    {form.carga_horaria_semanal}
                  </span>
                  <span className="text-xs text-muted-foreground block uppercase font-bold">Aulas</span>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    setForm((prev) => ({
                      ...prev,
                      carga_horaria_semanal: Math.min(10, prev.carga_horaria_semanal + 1),
                    }))
                  }
                  className="w-10 h-10 rounded-xl bg-muted text-muted-foreground hover:bg-muted-foreground/15 flex items-center justify-center font-bold text-lg"
                >
                  +
                </button>
              </div>
              {errors.carga_horaria_semanal && (
                <p className="mt-2 text-xs text-red-600">{errors.carga_horaria_semanal}</p>
              )}
              {standardInfo && standardInfo.baseHours !== null && (
                <div className={`mt-4 p-3 rounded-xl border text-[10px] font-bold uppercase tracking-wider flex items-center gap-2 ${
                  standardInfo.isOutOfStandard ? 'bg-amber-50 border-amber-200 text-amber-700' : 'bg-emerald-50 border-emerald-200 text-emerald-700'
                }`}>
                  <AlertCircle size={14} />
                  Padrão MED para esta classe: {standardInfo.baseHours}h semanais
                </div>
              )}
            </section>

            <section className="bg-card py-3 border-b border-border space-y-4">
              <h3 className="text-sm font-semibold text-foreground flex items-center gap-2">
                <LayoutGrid className="w-4 h-4 text-klasse-green dark:text-klasse-green-300" /> Horário e Avaliação
              </h3>
              
              <div className="space-y-2">
                <div className="flex items-center justify-between bg-muted p-3 rounded-xl border border-border">
                  <span className="text-sm font-medium text-foreground">Entra na grade?</span>
                  <button
                    type="button"
                    onClick={() =>
                      setForm((prev) => ({ ...prev, entra_no_horario: !prev.entra_no_horario }))
                    }
                    className={`w-12 h-6 rounded-full p-1 transition-colors ${
                      form.entra_no_horario ? "bg-klasse-green" : "bg-muted-foreground/25"
                    }`}
                  >
                    <div
                      className={`w-4 h-4 bg-card rounded-full shadow-sm transition-transform ${
                        form.entra_no_horario ? "translate-x-6" : "translate-x-0"
                      }`}
                    />
                  </button>
                </div>

                {!matrixOnly && !catalogIdentityLocked && <div className="flex items-center justify-between bg-muted p-3 rounded-xl border border-border">
                  <span className="text-sm font-medium text-foreground">É avaliável?</span>
                  <button
                    type="button"
                    onClick={() =>
                      setForm((prev) => ({ ...prev, is_avaliavel: !prev.is_avaliavel }))
                    }
                    className={`w-12 h-6 rounded-full p-1 transition-colors ${
                      form.is_avaliavel ? "bg-klasse-green" : "bg-muted-foreground/25"
                    }`}
                  >
                    <div
                      className={`w-4 h-4 bg-card rounded-full shadow-sm transition-transform ${
                        form.is_avaliavel ? "translate-x-6" : "translate-x-0"
                      }`}
                    />
                  </button>
                </div>}

                <div className="flex items-center justify-between bg-muted p-3 rounded-xl border border-border">
                  <span className="text-sm font-medium text-foreground">Conta para média MED?</span>
                  <button
                    type="button"
                    onClick={() =>
                      setForm((prev) => ({ ...prev, conta_para_media_med: !prev.conta_para_media_med }))
                    }
                    className={`w-12 h-6 rounded-full p-1 transition-colors ${
                      form.conta_para_media_med ? "bg-klasse-green" : "bg-muted-foreground/25"
                    }`}
                  >
                    <div
                      className={`w-4 h-4 bg-card rounded-full shadow-sm transition-transform ${
                        form.conta_para_media_med ? "translate-x-6" : "translate-x-0"
                      }`}
                    />
                  </button>
                </div>
              </div>
            </section>
          </div>

          <section className="bg-card py-3 border-b border-border">
            <h3 className="text-sm font-semibold text-foreground flex items-center gap-2 mb-4">
              <Shield className="w-4 h-4 text-klasse-green dark:text-klasse-green-300" /> Como os alunos frequentam esta disciplina
            </h3>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              {[
                { id: "core", label: "Obrigatória", icon: Shield, desc: "Todos os alunos" },
                { id: "complementar", label: "Complementar", icon: Award, desc: "Complementa o ensino" },
                { id: "optativa", label: "À escolha", icon: LayoutGrid, desc: "Por aluno ou por turma" },
              ].map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  disabled={groupManagedSeparately && Boolean(form.grupo_opcao_turma) && opt.id !== "optativa"}
                  onClick={() => {
                    if (opt.id !== "optativa" && form.grupo_opcao_turma != null) { setGroupTouched(true); setCreatingGroup(false); }
                    setForm((prev) => ({
                      ...prev,
                      classificacao: opt.id as DisciplinaForm["classificacao"],
                      ...(opt.id !== "optativa" ? { grupo_opcao_turma: null } : {}),
                    }));
                  }}
                  className={`p-3 rounded-xl border text-left transition-all hover:shadow-md ${
                    form.classificacao === opt.id
                      ? "bg-klasse-gold/10 border-klasse-gold ring-1 ring-klasse-gold/40"
                      : "bg-card border-border hover:border-klasse-green/40"
                  }`}
                >
                  <div
                    className={`w-8 h-8 rounded-full flex items-center justify-center mb-2 ${
                      form.classificacao === opt.id
                        ? "bg-klasse-gold/20 text-klasse-gold-700 dark:text-klasse-gold-300"
                        : "bg-muted text-muted-foreground"
                    }`}
                  >
                    <opt.icon className="w-4 h-4" />
                  </div>
                  <div
                    className={`font-bold text-sm ${
                      form.classificacao === opt.id ? "text-klasse-gold-900 dark:text-klasse-gold-300" : "text-foreground"
                    }`}
                  >
                    {opt.label}
                  </div>
                  <div className="text-[10px] text-muted-foreground">{opt.desc}</div>
                </button>
              ))}
            </div>
            {groupManagedSeparately && form.classificacao === "optativa" && <p className="mt-3 text-sm text-muted-foreground">{form.grupo_opcao_turma ? "Escolha da turma: "+cohortGroupLabel(form.grupo_opcao_turma) : "Disciplina facultativa individual. Para alternativas por turma, utilize Escolhas da turma."}</p>}
            {!groupManagedSeparately && form.classificacao === "optativa" && (
              <div className="mt-4 space-y-3">
                <label className="block text-sm font-medium text-foreground">Quem escolhe?</label>
                <div className="grid gap-2 sm:grid-cols-2">
                  {[
                    { value: "individual", label: "Cada aluno", detail: "Disciplina facultativa" },
                    { value: "turma", label: "A escola, por turma", detail: "Cada turma frequenta uma alternativa" },
                  ].map(option => {
                    const active = option.value === "turma" ? form.grupo_opcao_turma != null : form.grupo_opcao_turma == null;
                    return <button key={option.value} type="button" aria-pressed={active}
                      onClick={() => { setGroupTouched(true); setCreatingGroup(false); setForm(prev => ({ ...prev, grupo_opcao_turma: option.value === "turma" ? prev.grupo_opcao_turma ?? "" : null })); }}
                      className={`rounded-xl border p-3 text-left text-sm ${active ? "border-klasse-gold bg-klasse-gold/10" : "border-border bg-card"}`}>
                      <span className="block font-semibold">{option.label}</span><span className="text-xs text-muted-foreground">{option.detail}</span>
                    </button>;
                  })}
                </div>
                {form.grupo_opcao_turma != null && (
                  <div className="space-y-2">
                    <label className="block text-sm font-medium">Escolha da turma</label>
                    <select value={creatingGroup ? "__new" : form.grupo_opcao_turma}
                      onChange={event => { const value = event.target.value; setGroupTouched(true); setCreatingGroup(value === "__new"); setNewGroupName(""); setForm(prev => ({ ...prev, grupo_opcao_turma: value === "__new" ? "" : value })); }}
                      className="w-full rounded-xl border border-border bg-card px-3 py-2 text-sm focus:border-klasse-gold focus:ring-4 focus:ring-klasse-gold/20">
                      <option value="">Seleccionar escolha</option>
                      {form.grupo_opcao_turma && !groups.some(group => group.key === form.grupo_opcao_turma) && <option value={form.grupo_opcao_turma}>{cohortGroupLabel(form.grupo_opcao_turma)}</option>}
                      {groups.map(group => <option key={group.key} value={group.key}>{group.label} · {group.names.join(" / ")}</option>)}
                      <option value="__new">Criar nova escolha</option>
                    </select>
                    {creatingGroup && <label className="block text-sm">Nome da escolha
                      <input value={newGroupName} onChange={event => setNewGroupName(event.target.value)}
                        placeholder="Ex.: Língua estrangeira" maxLength={64}
                        className="mt-1 w-full rounded-xl border border-border bg-card px-3 py-2 text-sm focus:border-klasse-gold focus:ring-4 focus:ring-klasse-gold/20" />
                    </label>}
                    {!creatingGroup && form.grupo_opcao_turma && groups.some(group => group.key === form.grupo_opcao_turma) && <div className="flex flex-wrap gap-2">
                      {groups.find(group => group.key === form.grupo_opcao_turma)?.names.map(name => <span key={name} className="rounded-full bg-muted px-3 py-1 text-xs">{name}</span>)}
                    </div>}
                    {errors.grupo_opcao_turma && <p className="text-xs text-red-600">{errors.grupo_opcao_turma}</p>}
                  </div>
                )}
              </div>
            )}
          </section>

          <details className="bg-card py-3 border-b border-border" open={form.avaliacao.mode !== "inherit_school"}>
            <summary className="cursor-pointer text-sm font-semibold text-foreground">
              <Scale className="inline w-4 h-4 mr-2 text-klasse-green dark:text-klasse-green-300" /> Sistema de avaliação · {form.avaliacao.mode === "inherit_school" ? "Padrão da escola" : "Configuração específica"}
            </summary>
            <div className="mt-4 space-y-3">
              {[
                {
                  id: "inherit_school",
                  label: "Padrão da Escola",
                  desc: "Usa as regras de avaliação configuradas pela escola",
                },
                {
                  id: "custom",
                  label: "Personalizado",
                  desc: "Definir pesos específicos para esta disciplina",
                },
                {
                  id: "inherit_disciplina",
                  label: "Herdar de...",
                  desc: "Copiar regras de outra disciplina",
                },
              ].map((opt) => (
                <label
                  key={opt.id}
                  className={`flex items-start gap-3 p-3 rounded-xl border cursor-pointer transition-all ${
                    form.avaliacao.mode === opt.id
                      ? "bg-muted border-foreground"
                      : "bg-card border-border hover:bg-muted"
                  }`}
                >
                  <input
                    type="radio"
                    name="avaliacao"
                    className="mt-1 text-klasse-green dark:text-klasse-green-300 focus:ring-klasse-green"
                    checked={form.avaliacao.mode === opt.id}
                    onChange={() =>
                      setForm((prev) => ({
                        ...prev,
                        avaliacao: {
                          ...prev.avaliacao,
                          mode: opt.id as AvaliacaoMode,
                          base_id: opt.id === "inherit_disciplina" ? prev.avaliacao.base_id : null,
                        },
                      }))
                    }
                  />
                  <div>
                    <div className="text-sm font-bold text-foreground">{opt.label}</div>
                    <div className="text-xs text-muted-foreground">{opt.desc}</div>
                  </div>
                </label>
              ))}
            </div>

            {form.avaliacao.mode === "inherit_disciplina" && (
              <div className="mt-4">
                <select
                  value={form.avaliacao.base_id ?? ""}
                  onChange={(event) =>
                    setForm((prev) => ({
                      ...prev,
                      avaliacao: {
                        ...prev.avaliacao,
                        base_id: event.target.value || null,
                      },
                    }))
                  }
                  className="w-full rounded-xl border border-border px-3 py-2 text-sm"
                >
                  <option value="">Selecione uma disciplina</option>
                  {existingDisciplines.map((disc) => (
                    <option key={disc.id} value={disc.catalogId ?? disc.id}>
                      {disc.nome}
                    </option>
                  ))}
                </select>
                {errors.avaliacao && (
                  <p className="mt-1 text-xs text-red-600">{errors.avaliacao}</p>
                )}
              </div>
            )}

            {form.avaliacao.mode === "custom" && (
              <div className="mt-4">
                <select
                  value={form.modelo_excecao_id ?? ""}
                  onChange={(event) =>
                    setForm((prev) => ({
                      ...prev,
                      modelo_excecao_id: event.target.value || null,
                    }))
                  }
                  className="w-full rounded-xl border border-border px-3 py-2 text-sm"
                >
                  <option value="">Selecione um modelo</option>
                  {avaliacaoModelos.map((modelo) => (
                    <option key={modelo.id} value={modelo.id}>
                      {modelo.nome}
                    </option>
                  ))}
                </select>
                {errors.modelo_excecao_id && (
                  <p className="mt-1 text-xs text-red-600">{errors.modelo_excecao_id}</p>
                )}
              </div>
            )}
          </details>
        </div>

        <div className={embedded ? "border-t border-border bg-card px-4 py-3 space-y-2 sm:px-6" : "shrink-0 max-h-[38dvh] overflow-y-auto border-t border-border bg-card px-4 py-3 space-y-2 sm:px-6"}>
          <p className="text-sm text-muted-foreground">
            {form.periodos_ativos.length} trimestre(s) · {form.carga_horaria_semanal} tempos por semana
            {classOptions.length > 0 && " · " + (applyScope === "all" ? allClassIds.length : classIds.length) + " classe(s)"}
          </p>
          {useQuickWriter && submitLabel !== "Aplicar alterações" && <p className="text-xs text-muted-foreground">Guarda carga, períodos, horário e média. Os restantes dados permanecem inalterados.</p>}
          {!canSubmit && <div role="alert" className="rounded-xl border border-amber-200 px-3 py-2 text-sm text-foreground">
            {(useQuickWriter ? [...quickSaveErrors, ...(errors.class_ids ? [errors.class_ids] : [])] : blockingMessages).map(message=><p key={message}>{message}</p>)}
          </div>}
          <div className="flex flex-wrap justify-end gap-3">
            {mode === "edit" && initial?.id && onDelete && (
              <button
                type="button"
                onClick={handleDelete}
                disabled={deleting || saving}
                className="px-6 py-3 rounded-xl font-bold text-white bg-red-600 disabled:opacity-70 flex items-center gap-2"
              >
                <Trash2 className="w-4 h-4" />
                {deleting ? "Removendo..." : "Remover"}
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              disabled={saving || deleting}
              className="min-h-11 rounded-xl px-4 py-2 text-sm font-medium text-muted-foreground hover:bg-muted disabled:opacity-50"
            >
              Cancelar
            </button>
            <button
              type="button"
              onClick={useQuickWriter ? handleQuickSave : handleSave}
              disabled={!canSubmit || saving || deleting}
              className="min-h-11 rounded-xl bg-klasse-gold px-4 py-2 text-sm font-semibold text-klasse-gold-900 hover:brightness-95 flex items-center gap-2 disabled:opacity-50"
            >
              <Check className="w-5 h-5" />
              {saving ? "A guardar..." : submitLabel}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
