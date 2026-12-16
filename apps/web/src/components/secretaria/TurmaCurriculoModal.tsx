"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { BookOpen, Check, Loader2, Plus, Search, Trash2, X } from "lucide-react";
import { useConfirm, useToast } from "@/components/feedback/FeedbackSystem";
import { confirmCurriculumImpact } from "@/lib/academico/curriculum-publication-client";
import { DisciplinaModal, type DisciplinaForm } from "@/components/escola/settings/_components/DisciplinaModal";
import { CurricularChoiceEditor } from "@/components/escola/settings/_components/CurricularChoiceEditor";
import GenericLanguageChoices from "@/components/escola/settings/_components/GenericLanguageChoices";
import { genericSubjectKind } from "@/lib/academico/curricular-language-choice";
import {
  choicesMatch,
  cohortGroupLabel,
  cohortGroupsForClass,
  initialCohortChoices,
  parseCohortChoices,
  validCohortChoices,
  type CohortChoices,
} from "@/lib/admission/curricular-cohort";
import type { TurmaItem } from "~/types/turmas";

type CurriculumItem = {
  id: string;
  curso_matriz_id: string;
  disciplina_id?: string | null;
  nome: string;
  carga_horaria?: number | null;
  carga_horaria_semanal?: number | null;
  obrigatoria?: boolean;
  classificacao?: string | null;
  grupo_opcao_turma?: string | null;
};

type CurriculumScope = {
  curso_id: string;
  classe_id: string;
  curriculo_id?: string | null;
  ano_letivo_id?: string | null;
};

type ClassTurma = {
  id: string;
  nome: string | null;
  turno: string | null;
  opcoes_curriculares_turma: Record<string, string>;
  group_offerings: Record<string, string[]>;
};

function resolveCargaHorariaSemanal(item: CurriculumItem) {
  const semanal = Number(item.carga_horaria_semanal ?? 0);
  if (Number.isFinite(semanal) && semanal > 0) return semanal;

  const legado = Number(item.carga_horaria ?? 0);
  return Number.isFinite(legado) && legado > 0 ? legado : null;
}

type Props = {
  turma: TurmaItem;
  escolaId: string;
  isOpen: boolean;
  onClose: () => void;
  onUpdated?: () => void;
  turmaChoicesOnly?: boolean;
};

export default function TurmaCurriculoModal({ turma, escolaId, isOpen, onClose, onUpdated, turmaChoicesOnly = false }: Props) {
  const { success, error: toastError } = useToast();
  const toastErrorRef = useRef(toastError);
  const confirm = useConfirm();
  const [items, setItems] = useState<CurriculumItem[]>([]);
  const [available, setAvailable] = useState<CurriculumItem[]>([]);
  const [curriculumScope, setCurriculumScope] = useState<CurriculumScope | null>(null);
  const [classTurmas, setClassTurmas] = useState<ClassTurma[]>([]);
  const [cohortSupported, setCohortSupported] = useState(false);
  const [choiceDrafts, setChoiceDrafts] = useState<Record<string, CohortChoices>>({});
  const [choiceReview, setChoiceReview] = useState<Record<string, boolean>>({});
  const [choiceSaving, setChoiceSaving] = useState<string | null>(null);
  const [choiceError, setChoiceError] = useState<string | null>(null);
  const [choiceEditorOpen, setChoiceEditorOpen] = useState(false);
  const [isDraft, setIsDraft] = useState(false);
  const [selected, setSelected] = useState("");
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [errorKind, setErrorKind] = useState<"load" | "action">("load");
  const [editingDiscipline, setEditingDiscipline] = useState<DisciplinaForm | null>(null);
  const [editingLoading, setEditingLoading] = useState(false);
  const confirmOpenRef = useRef(false);

  useEffect(() => {
    toastErrorRef.current = toastError;
  }, [toastError]);

  const curriculumUrl = `/api/escolas/${escolaId}/turmas/${turma.id}/curriculo/classe${turmaChoicesOnly ? "?scope=turma" : ""}`;
  const load = useCallback(async () => {
    if (!isOpen) return;
    setLoading(true);
    setLoadError(null);
    try {
      const response = await fetch(curriculumUrl, { cache: "no-store" });
      const json = await response.json().catch(() => null);
      if (!response.ok || !json?.ok) throw new Error(json?.error || "Não foi possível carregar o currículo.");
      const nextItems: CurriculumItem[] = json.items ?? [];
      const classeId = json?.turma?.classe_id ?? json?.classe_id ?? null;
      const nextGroups = classeId ? cohortGroupsForClass(nextItems, classeId) : [];
      const nextTurmas: ClassTurma[] = json.turmas ?? [];
      setItems(nextItems);
      setAvailable(json.available ?? []);
      setCurriculumScope(
        json?.turma?.curso_id && json?.turma?.classe_id
          ? {
              curso_id: json.turma.curso_id,
              classe_id: json.turma.classe_id,
              curriculo_id: json?.curriculum?.id ?? null,
              ano_letivo_id: json?.ano_letivo_id ?? null,
            }
          : null,
      );
      setIsDraft(Boolean(json.is_draft));
      setCohortSupported(Boolean(json.cohort_supported));
      setClassTurmas(nextTurmas);
      setChoiceDrafts(Object.fromEntries(
        nextTurmas.map((row) => [
          row.id,
          initialCohortChoices(nextGroups, parseCohortChoices(row.opcoes_curriculares_turma ?? {})),
        ]),
      ));
      setChoiceReview({});
      setChoiceError(null);
      setSelected("");
    } catch (err) {
      const message = err instanceof Error ? err.message : "Não foi possível carregar o currículo.";
      setErrorKind("load");
      setLoadError(message);
      toastErrorRef.current("Currículo", message);
    } finally {
      setLoading(false);
    }
  }, [curriculumUrl, isOpen]);

  useEffect(() => { void load(); }, [load]);

  const groups = useMemo(
    () => (curriculumScope ? cohortGroupsForClass(items, curriculumScope.classe_id) : []),
    [items, curriculumScope],
  );

  const openDisciplineEditor = async (item: CurriculumItem) => {
    const cursoId = curriculumScope?.curso_id ?? turma.curso_id;
    const classeId = curriculumScope?.classe_id ?? turma.classe_id;
    if (!cursoId || !classeId) {
      toastError("Currículo", "Esta turma não tem curso e classe suficientes para editar a disciplina.");
      return;
    }
    setEditingLoading(true);
    try {
      const response = await fetch(`/api/escolas/${escolaId}/disciplinas?curso_id=${cursoId}&classe_id=${classeId}&limit=200`, { cache: "no-store" });
      const json = await response.json().catch(() => null);
      const source = (json?.data ?? []).find((entry: any) => entry.id === item.curso_matriz_id);
      if (!response.ok || !source) throw new Error(json?.error || "Não foi possível carregar a configuração da disciplina.");
      setEditingDiscipline({
        id: source.id,
        nome: source.nome,
        codigo: source.sigla ?? source.codigo ?? source.nome.slice(0, 6).toUpperCase(),
        area: source.area ?? null,
        periodos_ativos: source.periodos_ativos?.length ? source.periodos_ativos : [1, 2, 3],
        periodo_mode: source.periodos_ativos?.length ? "custom" : "ano",
        carga_horaria_semanal: Number(source.carga_horaria_semanal ?? source.carga_horaria ?? 0),
        classificacao: source.classificacao ?? (source.tipo === "core" ? "core" : "complementar"),

        grupo_opcao_turma: source.grupo_opcao_turma ?? null,
        entra_no_horario: source.entra_no_horario ?? true,
        is_avaliavel: source.is_avaliavel ?? true,
        conta_para_media_med: source.conta_para_media_med ?? true,
        avaliacao: { mode: source.avaliacao_mode ?? "inherit_school", base_id: source.avaliacao_disciplina_id ?? null },
        modelo_excecao_id: source.modelo_excecao_id ?? null,
        class_ids: [classeId],
        apply_scope: "selected",
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : "Não foi possível carregar a configuração da disciplina.";
      setLoadError(message);
      setErrorKind("action");
      toastError("Currículo", message);
    } finally {
      setEditingLoading(false);
    }
  };

  const saveDisciplineDefinition = async (payload: DisciplinaForm) => {
    if (!payload.id) return;
    const response = await fetch(`/api/escolas/${escolaId}/disciplinas/${payload.id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        nome: payload.nome,
        sigla: payload.codigo,
        carga_horaria_semanal: payload.carga_horaria_semanal,
        carga_horaria: payload.carga_horaria_semanal,
        classificacao: payload.classificacao,
        grupo_opcao_turma: payload.grupo_opcao_turma,
        is_avaliavel: payload.is_avaliavel,
        conta_para_media_med: payload.conta_para_media_med,
        area: payload.area ?? null,
        periodos_ativos: payload.periodos_ativos,
        entra_no_horario: payload.entra_no_horario,
        avaliacao_mode: payload.avaliacao.mode,
        avaliacao_modelo_id: payload.avaliacao.mode === "custom" ? payload.modelo_excecao_id ?? null : null,
        avaliacao_disciplina_id: payload.avaliacao.mode === "inherit_disciplina" ? payload.avaliacao.base_id ?? null : null,
        modelo_excecao_id: payload.avaliacao.mode === "custom" ? payload.modelo_excecao_id ?? null : null,
      }),
    });
    const json = await response.json().catch(() => null);
    if (!response.ok || !json?.ok) throw new Error(json?.error || "Não foi possível atualizar a disciplina.");
    setEditingDiscipline(null);
    await load();
    onUpdated?.();
    success("Disciplina atualizada", "A configuração do currículo base foi atualizada.");
  };

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !saving && !confirmOpenRef.current) onClose();
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, onClose, saving]);

  const filteredAvailable = useMemo(() => {
    const query = search.trim().toLowerCase();
    if (!query) return available;
    return available.filter((item) => item.nome.toLowerCase().includes(query));
  }, [available, search]);

  const mutate = async (method: "POST" | "DELETE", body: Record<string, string>) => {
    setSaving(true);
    try {
      const response = await fetch(`/api/escolas/${escolaId}/turmas/${turma.id}/curriculo/classe`, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const json = await response.json().catch(() => null);
      if (!response.ok || !json?.ok) throw new Error(json?.error || "Não foi possível atualizar o currículo.");
      await load();
      setLoadError(null);
      onUpdated?.();
      success("Rascunho atualizado", method === "POST" ? "Disciplina adicionada ao currículo da classe." : "Disciplina removida do currículo da classe.");
    } catch (err) {
      const message = err instanceof Error ? err.message : "Não foi possível atualizar o currículo.";
      setErrorKind("action");
      setLoadError(message);
      toastError("Currículo", message);
    } finally {
      setSaving(false);
    }
  };

  const applyToAllTurmas = async () => {
    setSaving(true);
    try {
      const url=`/api/escolas/${escolaId}/turmas/${turma.id}/curriculo/classe`;
      const preview=await fetch(url,{method:"POST",headers:{"Content-Type":"application/json"},cache:"no-store",body:JSON.stringify({action:"apply",previewOnly:true})});
      const review=await preview.json().catch(()=>null);
      if(!preview.ok||!review?.ok)throw new Error(review?.error||"Não foi possível verificar o impacto.");
      confirmOpenRef.current=true;
      let digest:string|null;
      try{digest=await confirmCurriculumImpact(review.preview,confirm);}finally{confirmOpenRef.current=false;}
      if(!digest)return;
      const response = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "apply",expectedImpactDigest:digest }) });
      const json = await response.json().catch(() => null);
      if (!response.ok || !json?.ok) {
        if (json?.code === "CURRICULAR_COHORT_CHOICE_REQUIRED_OR_INVALID") throw new Error("Defina a escolha de todas as turmas antes de aplicar.");
        if (json?.code === "CURRICULAR_COHORT_OFFERING_REVIEW_REQUIRED") throw new Error("Esta classe já tem ofertas antigas de outra alternativa. É necessária uma revisão antes de aplicar.");
        throw new Error(json?.error || "O currículo não passou na validação.");
      }
      await load();
      onUpdated?.();
      success("Currículo aplicado", "A mesma matriz foi sincronizada em todas as turmas desta classe.");
    } catch (err) {
      const message = err instanceof Error ? err.message : "Não foi possível aplicar o currículo.";
      setLoadError(message);
      setErrorKind("action");
      toastError("Aplicação do currículo", message);
    } finally { setSaving(false); }
  };

  const saveTurmaChoice = async (row: ClassTurma) => {
    if (turmaChoicesOnly && row.id !== turma.id) return;
    const choices = choiceDrafts[row.id] ?? {};
    if (!validCohortChoices(groups, choices)) {
      setChoiceError("Escolha uma alternativa para cada grupo antes de guardar.");
      return;
    }
    if (!curriculumScope?.curriculo_id) {
      setChoiceError("Actualize o currículo e tente novamente.");
      return;
    }
    setChoiceSaving(row.id);
    setChoiceError(null);
    try {
      const response = await fetch(curriculumUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "set_turma_choice",
          turma_id: row.id,
          curriculum_id: curriculumScope.curriculo_id,
          choices,
        }),
      });
      const json = await response.json().catch(() => null);
      if (!response.ok || !json?.ok) {
        if (json?.code === "CURRICULAR_COHORT_SCHEMA_UNAVAILABLE") throw new Error("A configuração de escolhas por turma ainda não está disponível neste ambiente.");
        if (json?.code === "CURRICULO_CHANGED") throw new Error("O currículo mudou. Actualize e tente novamente.");
        if (json?.code === "CURRICULAR_COHORT_OFFERING_REVIEW_REQUIRED") {
          setChoiceReview((prev) => ({ ...prev, [row.id]: true }));
          throw new Error("A escolha não foi alterada. Reveja as disciplinas já existentes nesta turma.");
        }
        throw new Error(json?.error || "Não foi possível guardar a escolha.");
      }
      const requiresReview = Boolean(json.requires_review);
      if (requiresReview) throw new Error("A escolha exige revisão. Actualize as disciplinas antes de continuar.");
      setClassTurmas((prev) => prev.map((entry) => entry.id === row.id ? { ...entry, opcoes_curriculares_turma: choices } : entry));
      setChoiceReview((prev) => ({ ...prev, [row.id]: false }));
      onUpdated?.();
      success("Escolha guardada", "A alternativa desta turma foi actualizada.");
      if (!turmaChoicesOnly && !isDraft) await syncChoices();
    } catch (err) {
      const message = err instanceof Error ? err.message : "Não foi possível guardar a escolha.";
      setChoiceError(message);
      toastError("Escolha da turma", message);
    } finally {
      setChoiceSaving(null);
    }
  };

  const syncChoices = async () => {
    try {
      const response = await fetch(`/api/escolas/${escolaId}/turmas/${turma.id}/curriculo/classe`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "sync_choices" }),
      });
      const json = await response.json().catch(() => null);
      if (!response.ok || !json?.ok) {
        if (json?.code === "CURRICULAR_COHORT_OFFERING_REVIEW_REQUIRED") throw new Error("A turma já tem ofertas de outra alternativa. É necessária revisão.");
        throw new Error(json?.error || "Não foi possível sincronizar a escolha.");
      }
      await load();
      onUpdated?.();
      success("Escolha sincronizada", "As ofertas desta classe foram actualizadas.");
    } catch (err) {
      const message = err instanceof Error ? err.message : "Não foi possível sincronizar a escolha.";
      setChoiceError(message);
      toastError("Sincronização", message);
    }
  };

  const setChoiceDraft = (turmaId: string, group: string, disciplinaId: string) => {
    setChoiceDrafts((prev) => ({
      ...prev,
      [turmaId]: { ...(prev[turmaId] ?? {}), [group]: disciplinaId },
    }));
    setChoiceReview((prev) => ({ ...prev, [turmaId]: false }));
  };

  const saveGenericLanguages = async (choices: Record<string, "en" | "fr">) => {
    if (turmaChoicesOnly) throw new Error("Esta operação aplica-se à classe inteira.");
    if (!curriculumScope?.curriculo_id) throw new Error("Actualize o currículo e tente novamente.");
    setSaving(true);
    try {
      const response = await fetch(`/api/escolas/${escolaId}/turmas/${turma.id}/curriculo/classe`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "define_languages", curriculum_id: curriculumScope.curriculo_id, choices }),
      });
      const json = await response.json().catch(() => null);
      if (!response.ok || !json?.ok) throw new Error(json?.error || "Não foi possível guardar as escolhas.");
      await load();
      onUpdated?.();
      success("Escolhas guardadas", "Línguas estrangeiras actualizadas.");
    } finally { setSaving(false); }
  };

  const applyBlockedReason = useMemo(() => {
    if (groups.length === 0) return null;
    const pending = classTurmas.some((row) => {
      const stored = parseCohortChoices(row.opcoes_curriculares_turma ?? {});
      return stored === null || !validCohortChoices(groups, stored);
    });
    if (pending) return "Defina a escolha de todas as turmas antes de aplicar.";
    const dirty = classTurmas.some((row) => {
      const stored = parseCohortChoices(row.opcoes_curriculares_turma ?? {}) ?? {};
      return !choicesMatch(stored, choiceDrafts[row.id] ?? {});
    });
    if (dirty) return "Guarde as escolhas das turmas antes de aplicar.";
    if (classTurmas.some((row) => choiceReview[row.id])) return "Esta classe já tem ofertas antigas de outra alternativa. É necessária uma revisão antes de aplicar.";
    return null;
  }, [classTurmas, choiceDrafts, choiceReview, groups]);

  const renderCurriculumItem = (item: CurriculumItem) => {
    const cargaHorariaSemanal = resolveCargaHorariaSemanal(item);
    return (
      <div key={item.id} className="flex items-center justify-between rounded-xl border border-border px-4 py-3">
        <div className="flex min-w-0 items-center gap-3">
          <span className="rounded-lg bg-green-50 p-2 text-klasse-green dark:text-klasse-green-300"><BookOpen size={15} /></span>
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold text-foreground">{item.nome}</p>
            <p className="text-[11px] text-muted-foreground">
              {cargaHorariaSemanal ? `${cargaHorariaSemanal}h/semana` : "Carga horária não definida"} ·{" "}
              {item.grupo_opcao_turma ? `${cohortGroupLabel(item.grupo_opcao_turma)} · alternativa` : item.obrigatoria === false ? "Optativa" : "Obrigatória"}
            </p>
          </div>
        </div>
        <div className="ml-3 flex items-center gap-1">
          <button type="button" disabled={saving || editingLoading} onClick={() => void openDisciplineEditor(item)} className="rounded-lg px-2 py-1.5 text-xs font-semibold text-klasse-green dark:text-klasse-green-300 hover:bg-green-50 disabled:opacity-50">Configurar</button>
          <button type="button" disabled={saving || editingLoading} onClick={() => void handleRemove(item)} className="rounded-lg p-2 text-muted-foreground hover:bg-rose-50 hover:text-rose-600 disabled:opacity-50" title="Remover disciplina" aria-label={`Remover ${item.nome}`}><Trash2 size={15} /></button>
        </div>
      </div>
    );
  };

  const handleRemove = async (item: CurriculumItem) => {
    confirmOpenRef.current = true;
    try {
      const confirmed = await confirm({
        title: "Remover disciplina da classe?",
        message: `A disciplina “${item.nome}” será removida do currículo da classe. Ao aplicar as alterações, todas as turmas desta classe serão afectadas.`,
        confirmLabel: "Remover disciplina",
        cancelLabel: "Manter disciplina",
        variant: "danger",
      });
      if (confirmed) await mutate("DELETE", { curso_matriz_id: item.curso_matriz_id });
    } finally {
      confirmOpenRef.current = false;
    }
  };

  if (!isOpen) return null;

  const commonItems = items.filter((item) => !item.grupo_opcao_turma && item.classificacao !== "optativa");
  const individualOptionals = items.filter((item) => !item.grupo_opcao_turma && item.classificacao === "optativa");

  const choiceTurmas = turmaChoicesOnly ? classTurmas.filter((row) => row.id === turma.id) : classTurmas;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-klasse-dark/60 p-4 backdrop-blur-xs">
      <div className="flex max-h-[88vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-border bg-card shadow-2xl" role="dialog" aria-modal="true" aria-labelledby="curriculo-turma-title">
        <header className="flex items-start justify-between border-b border-border bg-muted/70 p-6">
          <div>
            <div className="mb-1 flex items-center gap-2 text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
              <BookOpen size={14} className="text-klasse-green dark:text-klasse-green-300" /> {turmaChoicesOnly ? "Currículo da turma" : "Currículo da classe"}
            </div>
            <h2 id="curriculo-turma-title" className="text-lg font-bold text-foreground">{turma.nome || turma.turma_codigo}</h2>
            <p className="mt-1 text-xs text-muted-foreground">{turma.curso_nome || "Ensino Geral"} {turma.classe_nome ? `· ${turma.classe_nome}` : ""}{!turmaChoicesOnly && " · usado por todas as turmas desta classe"}</p>
          </div>
          <button type="button" onClick={onClose} className="rounded-xl p-2 text-muted-foreground hover:bg-muted hover:text-foreground" aria-label="Fechar">
            <X size={18} />
          </button>
        </header>

        {!turmaChoicesOnly && <div className="grid grid-cols-2 border-b border-border bg-card text-center text-xs">
          <div className="border-r border-border p-3"><strong className="block text-lg text-foreground">{items.length}</strong><span className="text-muted-foreground">disciplinas activas</span></div>
          <div className="p-3"><strong className="block text-lg text-klasse-green dark:text-klasse-green-300">{available.length}</strong><span className="text-muted-foreground">opções no catálogo</span></div>
        </div>}

        <main className="min-h-0 flex-1 space-y-5 overflow-y-auto p-6">
          {loadError ? <div className="rounded-xl border border-rose-200 bg-rose-50 p-5 text-center"><p className="text-sm font-semibold text-rose-800">{errorKind === "load" ? "Não foi possível carregar o currículo." : "Não foi possível atualizar o currículo."}</p><p className="mt-1 text-xs text-rose-700">{loadError}</p><button type="button" onClick={() => void load()} disabled={loading} className="mt-4 inline-flex items-center gap-2 rounded-lg bg-rose-600 px-3 py-2 text-xs font-bold text-white hover:bg-rose-700 disabled:opacity-50"><Loader2 size={13} className={loading ? "animate-spin" : "hidden"} />Tentar novamente</button></div> : loading ? <div className="flex h-48 items-center justify-center text-muted-foreground"><Loader2 className="animate-spin text-klasse-gold-700 dark:text-klasse-gold-300" /></div> : (
            <>
              {!turmaChoicesOnly && <>
              {cohortSupported && !isDraft && !groups.length && curriculumScope?.curriculo_id
                && classTurmas.length > 0 && items.filter(item => genericSubjectKind(item.nome) === "language").length === 1
                && items.filter(item => genericSubjectKind(item.nome) === "language2").length <= 1 && (
                <GenericLanguageChoices key={curriculumScope.curriculo_id} turmas={classTurmas}
                  dual={items.some(item => genericSubjectKind(item.nome) === "language2")}
                  disabled={saving || Boolean(editingDiscipline)} onSave={saveGenericLanguages}/>
              )}
              <section>
                <div className="mb-2 flex items-center justify-between">
                  <div>
                    <h3 className="text-sm font-bold text-foreground">Disciplinas da classe</h3>
                    <p className="text-[11px] text-muted-foreground">A mesma composição será usada por todas as turmas desta classe.</p>
                  </div>
                  {isDraft && <span className="rounded-full bg-amber-50 px-2 py-1 text-[10px] font-bold text-amber-700">Rascunho</span>}
                </div>
                {items.length === 0 ? <p className="rounded-xl border border-dashed border-border p-5 text-center text-xs text-muted-foreground">Nenhuma disciplina configurada para esta turma.</p> : <div className="space-y-3">
                  {commonItems.length > 0 && <div><p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Disciplinas comuns</p><div className="space-y-2">{commonItems.map(renderCurriculumItem)}</div></div>}
                  {groups.map((group) => {
                    const groupItems = items.filter((item) => item.grupo_opcao_turma === group.key);
                    return <div key={group.key}><p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{cohortGroupLabel(group.key)} · Escolha da turma</p><div className="space-y-2">{groupItems.map(renderCurriculumItem)}</div></div>;
                  })}
                  {individualOptionals.length > 0 && <div><p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Optativas individuais</p><div className="space-y-2">{individualOptionals.map(renderCurriculumItem)}</div></div>}
                </div>}
                {cohortSupported && items.filter((item) => item.disciplina_id).length >= 2 && (
                  <div className="mt-3 flex items-center justify-between gap-3 rounded-xl border border-dashed border-border p-3">
                    <p className="text-[11px] text-muted-foreground">Para Inglês/Francês, crie uma escolha da turma com as duas alternativas.</p>
                    <button type="button" onClick={() => setChoiceEditorOpen(true)} className="shrink-0 rounded-lg border border-border bg-card px-3 py-2 text-xs font-semibold text-foreground hover:bg-muted">Criar escolha da turma</button>
                  </div>
                )}
                {!groups.length && <p className="mt-3 text-[11px] text-muted-foreground">Sem escolhas de turma: a composição é comum a todas as turmas.</p>}
              </section>

              {editingDiscipline && <section className="rounded-xl border border-klasse-green/20 bg-klasse-green/5 p-4"><div className="mb-3 flex items-center justify-between"><div><h3 className="text-sm font-bold text-foreground">Configurar disciplina</h3><p className="text-[11px] text-muted-foreground">Esta edição altera a definição no currículo base, não apenas a composição desta turma.</p></div><button type="button" onClick={() => setEditingDiscipline(null)} className="text-xs font-semibold text-muted-foreground hover:text-foreground">Voltar à lista</button></div><DisciplinaModal escolaId={escolaId ?? undefined} embedded open mode="edit" initial={editingDiscipline} existingCodes={[]} existingNames={[]} existingDisciplines={items.filter((item) => item.disciplina_id).map((item) => ({ id: item.id, catalogId: item.disciplina_id ?? undefined, nome: item.nome, grupo_opcao_turma: item.grupo_opcao_turma ?? null }))} classOptions={[]} onClose={() => setEditingDiscipline(null)} onSave={saveDisciplineDefinition} /></section>}

              {choiceEditorOpen && curriculumScope && (
                <CurricularChoiceEditor
                  subjects={items.filter((item) => item.disciplina_id).map((item) => ({ id: item.disciplina_id as string, nome: item.nome, grupo_opcao_turma: item.grupo_opcao_turma ?? null }))}
                  onClose={() => setChoiceEditorOpen(false)}
                  onSave={async (group, ids) => {
                    if (!curriculumScope.curriculo_id || !curriculumScope.ano_letivo_id) throw new Error("Actualize o currículo e tente novamente.");
                    const response = await fetch(`/api/escolas/${escolaId}/disciplinas`, {
                      method: "PATCH",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({
                        cursoId: curriculumScope.curso_id,
                        classeId: curriculumScope.classe_id,
                        anoLetivoId: curriculumScope.ano_letivo_id,
                        curriculoId: curriculumScope.curriculo_id,
                        group,
                        disciplinaIds: ids,
                      }),
                    });
                    const json = await response.json().catch(() => null);
                    if (!response.ok || !json?.ok) throw new Error(json?.error || "Não foi possível guardar a escolha.");
                    await load();
                    onUpdated?.();
                    success("Escolha criada", "Agora defina a alternativa de cada turma.");
                  }}
                />
              )}

              </>}
              {turmaChoicesOnly && (!cohortSupported || groups.length === 0) && <p className="text-sm text-muted-foreground">{cohortSupported ? "Ainda não há alternativas de língua ou disciplinas de opção definidas para esta classe." : "As escolhas da turma estão indisponíveis."}</p>}
              {cohortSupported && groups.length > 0 && (
                <section className="rounded-xl border border-border bg-muted/60 p-4">
                  <h3 className="text-sm font-bold text-foreground">Escolha da turma</h3>
                  <p className="mb-3 text-[11px] text-muted-foreground">{turmaChoicesOnly ? "Seleccione uma alternativa por grupo." : "Cada turma escolhe uma alternativa. As restantes disciplinas são comuns a toda a classe."}</p>
                  {choiceTurmas.length === 0 ? <p className="text-xs text-muted-foreground">{turmaChoicesOnly ? "Esta turma não está disponível para edição." : "Ainda não há turmas nesta classe."}</p> : <div className="space-y-3">
                    {choiceTurmas.map((row) => {
                      const draft = choiceDrafts[row.id] ?? {};
                      const stored = parseCohortChoices(row.opcoes_curriculares_turma ?? {}) ?? {};
                      const dirty = !choicesMatch(stored, draft);
                      const valid = validCohortChoices(groups, draft);
                      const review = Boolean(choiceReview[row.id]) || groups.some((group) => {
                        const offered = row.group_offerings[group.key] ?? [];
                        return offered.some((id) => id !== draft[group.key]);
                      });
                      return (
                        <div key={row.id} className="rounded-xl border border-border bg-card p-3">
                          <div className="mb-2 flex items-center justify-between gap-2">
                            <p className="text-sm font-semibold text-foreground">{row.nome ?? "Turma sem nome"}{row.turno ? ` · ${row.turno}` : ""}</p>
                            <button type="button" disabled={!valid || !dirty || choiceSaving === row.id} onClick={() => void saveTurmaChoice(row)} className="rounded-lg bg-klasse-green px-3 py-1.5 text-xs font-bold text-white hover:brightness-95 disabled:cursor-not-allowed disabled:opacity-50">{choiceSaving === row.id ? "A guardar…" : "Guardar escolha"}</button>
                          </div>
                          <div className="space-y-2">
                            {groups.map((group) => (
                              <fieldset key={group.key}>
                                <legend className="text-[11px] font-semibold text-muted-foreground">{cohortGroupLabel(group.key)}</legend>
                                <div className="flex flex-wrap gap-3">
                                  {group.options.map((option) => (
                                    <label key={option.id} className="inline-flex items-center gap-2 text-xs text-foreground">
                                      <input type="radio" name={`${row.id}:${group.key}`} checked={draft[group.key] === option.id} onChange={() => setChoiceDraft(row.id, group.key, option.id)} disabled={choiceSaving === row.id} className="accent-emerald-600" />
                                      {option.nome}
                                    </label>
                                  ))}
                                </div>
                                {!draft[group.key] && <p className="mt-1 text-[11px] text-amber-700">Escolha pendente.</p>}
                              </fieldset>
                            ))}
                          </div>
                          {review && <p className="mt-2 rounded-lg bg-amber-50 px-2 py-1 text-[11px] text-amber-800">Esta turma já tem ofertas de outra alternativa. A escolha não pode ser alterada antes da revisão dos vínculos existentes.</p>}
                        </div>
                      );
                    })}
                  </div>}
                  {choiceError && <p role="alert" className="mt-2 text-xs text-rose-700">{choiceError}</p>}
                </section>
              )}

              {!turmaChoicesOnly && <section className="rounded-xl border border-border bg-muted/60 p-4">
                <h3 className="mb-3 text-sm font-bold text-foreground">Adicionar ao currículo da classe</h3>
                <div className="mb-3 flex items-center gap-2 rounded-lg border border-border bg-card px-3"><Search size={14} className="text-muted-foreground" /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Pesquisar disciplina…" className="w-full bg-transparent py-2 text-xs outline-none" /></div>
                <div className="flex gap-2"><select value={selected} onChange={(event) => setSelected(event.target.value)} disabled={saving || !filteredAvailable.length} className="min-w-0 flex-1 rounded-lg border border-border bg-card px-3 py-2 text-sm outline-none focus:border-klasse-gold"><option value="">Selecione uma disciplina</option>{filteredAvailable.map((item) => <option key={item.id} value={item.id}>{item.nome}{item.obrigatoria === false ? " · Optativa" : ""}</option>)}</select><button type="button" disabled={saving || !selected} onClick={() => void mutate("POST", { action: "add", disciplina_id: selected })} className="inline-flex items-center gap-2 rounded-lg bg-klasse-green px-4 py-2 text-sm font-bold text-white hover:brightness-95 disabled:cursor-not-allowed disabled:opacity-50"><Plus size={15} /> Adicionar</button></div>
                {!available.length && <p className="mt-2 text-[11px] text-muted-foreground">{items.length === 0 ? "O catálogo da escola ainda não tem disciplinas para adicionar." : <><Check size={12} className="mr-1 inline text-klasse-green dark:text-klasse-green-300" />Todas as disciplinas do catálogo já estão nesta composição.</>}</p>}
              </section>}
            </>
          )}
        </main>

        <footer className="flex items-center justify-between border-t border-border bg-muted/50 p-4">
          <p className="max-w-md text-[11px] text-muted-foreground">{turmaChoicesOnly ? "Guardar não publica o currículo da classe." : applyBlockedReason ?? (isDraft ? "As alterações ainda não foram aplicadas às turmas." : "Currículo publicado e partilhado pelas turmas da classe.")}</p>
          <div className="flex gap-2"><button type="button" onClick={onClose} className="rounded-xl border border-border bg-card px-4 py-2 text-sm font-semibold text-muted-foreground hover:bg-muted">Fechar</button>{!turmaChoicesOnly && isDraft && <button type="button" onClick={() => void applyToAllTurmas()} disabled={saving || Boolean(applyBlockedReason)} title={applyBlockedReason ?? undefined} className="rounded-xl bg-klasse-green px-4 py-2 text-sm font-bold text-white hover:brightness-95 disabled:cursor-not-allowed disabled:opacity-50">Aplicar a todas as turmas</button>}</div>
        </footer>
      </div>
    </div>
  );
}
