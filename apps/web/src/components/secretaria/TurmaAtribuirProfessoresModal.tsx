"use client";

import {JointRepairChanges} from "@/components/professores/JointRepairChanges";
import {jointRepairPlan,type JointRepairPlan,assignmentTurmaLabel,jointAssignmentItems,jointAssignmentGroups,type JointAssignmentLabels,type JointAssignmentItem} from "@/lib/professores/joint-assignment";
import { useState, useEffect, useCallback, useMemo, useRef, useId } from "react";
import { X, UserCheck, UserX, BookOpen, AlertCircle, Loader2, Check, Plus, ChevronDown } from "lucide-react";
import OperationConfirmDialog from "@/components/shared/OperationConfirmDialog";
import { useToast } from "@/components/feedback/FeedbackSystem";
import { planTurmaModalBatch, selectedProfessorForLegacyId } from "@/lib/professores/turma-modal-assignment";
import {formatTurmaNomeHumano} from "@/utils/formatters";
import {selectQuickAssignmentProposals,teacherConflictLabel,type QuickAssignmentCandidate} from "@/lib/professores/quick-assignment";
import type { AssignmentCandidate } from "@/lib/professores/assignment-candidates";

interface TurmaAtribuirProfessoresModalProps {
  turma: { id: string; nome?: string | null; turno?: string | null; ano_letivo?: number | string | null; curso_nome?: string | null; classe_nome?: string | null; turma_codigo?: string | null };
  initialDisciplinaId?: string | null;
  embedded?:boolean;
  permissions?: {assign:boolean;replace:boolean;remove:boolean;regime:boolean};
  escolaId: string;
  yearId?: string;
  isOpen: boolean;
  onClose?: () => void;
  onBusyChange?: (busy: boolean) => void;
  onUpdated?: () => void;
}

interface DisciplinaItem {
  id: string;
  curso_matriz_id: string;
  disciplina: { id: string; nome: string };
  curriculo_status?: string | null;
  meta?: { carga_horaria_semanal?: number | null };
  professor?: { id: string | null; nome: string | null; email: string | null } | null;
}

interface ProfessorOption {
  user_id: string;
  professor_id: string | null;
  nome: string;
  email?: string | null;
}

const inputClass = "w-full rounded-xl border border-border bg-card px-3 py-2.5 text-sm text-foreground outline-none focus:border-klasse-gold focus:ring-4 focus:ring-klasse-gold/20 disabled:opacity-50";

async function fetchProfessores(escolaId: string): Promise<ProfessorOption[]> {
  // The Secretaria endpoint caps each page at 50. Never silently omit teachers after page 1.
  const byUserId = new Map<string, ProfessorOption>();
  for (let page = 1; page <= 20; page += 1) {
    const res = await fetch(`/api/secretaria/professores?escola_id=${escolaId}&cargo=professor&days=0&pageSize=50&page=${page}`, { cache: "no-store" });
    const json = await res.json().catch(() => null);
    if (!res.ok || !json?.ok || !Array.isArray(json.items)) {
      throw new Error(json?.error || "Não foi possível carregar professores.");
    }
    for (const item of json.items) {
      if (typeof item.user_id !== "string") continue;
      byUserId.set(item.user_id, {
        user_id: item.user_id,
        professor_id: typeof item.professor_id === "string" ? item.professor_id : null,
        nome: item.nome || item.email || "Professor",
        email: item.email ?? null,
      });
    }
    if (json.items.length < 50) return [...byUserId.values()];
  }
  throw new Error("A lista de professores excede o limite de carregamento. Refine a gestão de docentes.");
}

export default function TurmaAtribuirProfessoresModal({
  turma, escolaId, yearId, isOpen, onClose, onUpdated, onBusyChange, initialDisciplinaId, embedded=false, permissions={assign:true,replace:true,remove:true,regime:true},
}: TurmaAtribuirProfessoresModalProps) {
  const { success, error: toastError } = useToast();
  const toastErrorRef = useRef(toastError);
  const focusedRowRef = useRef<HTMLElement | null>(null);
  useEffect(() => { toastErrorRef.current = toastError; }, [toastError]);

  const [removal,setRemoval]=useState<DisciplinaItem|null>(null);
  const removeLock=useRef(false);
  const [removeError,setRemoveError]=useState("");
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [savingId, setSavingId] = useState<string | null>(null);
  const [jointPreviewId, setJointPreviewId] = useState<string | null>(null);
  const [singleSelection,setSingleSelection]=useState<{matrizId:string;userId:string}|null>(null);
  const [singleRetry, setSingleRetry] = useState<{ matrizId: string; userId: string; error: string; joint?: JointAssignmentItem[] | null; repair?: JointRepairPlan | null; labels?: JointAssignmentLabels; conflict?: boolean } | null>(null);
  const [replaceDisciplinaId, setReplaceDisciplinaId] = useState<string | null>(null);
  const [replaceProfessorUserId, setReplaceProfessorUserId] = useState("");
  const [replaceError, setReplaceError] = useState<string | null>(null);
  const [disciplinas, setDisciplinas] = useState<DisciplinaItem[]>([]);
  const [professores, setProfessores] = useState<ProfessorOption[]>([]);
  const [busyTeachers,setBusyTeachers]=useState<Record<string,QuickAssignmentCandidate[]>>({});
  useEffect(()=>{
    setBusyTeachers({});
    if(!isOpen||!yearId||(!permissions.assign&&!permissions.replace)||!disciplinas.length)return;
    const controller=new AbortController();
    const query=new URLSearchParams({year:yearId,turma:turma.id});
    void fetch(`/api/escola/${encodeURIComponent(escolaId)}/admin/setup/teacher-proposals?${query}`,{cache:"no-store",signal:controller.signal}).then(async res=>{
      if(!res.ok)return;
      const rows=selectQuickAssignmentProposals(await res.json(),{schoolId:escolaId,yearId,turmaId:turma.id,canAssign:permissions.assign,canReplace:permissions.replace});
      if(!controller.signal.aborted)setBusyTeachers(Object.fromEntries(rows.map(row=>[row.matrixId,row.candidates.filter(c=>c.timetableConflict)])));
    }).catch(()=>{/* The scoped transactional writer remains authoritative if the preview is unavailable. */});
    return ()=>controller.abort();
  },[isOpen,yearId,escolaId,turma.id,permissions.assign,permissions.replace,disciplinas]);
  const busyCandidate=(matrix:string,user:string)=>busyTeachers[matrix]?.find(candidate=>candidate.profileId===user);
  const isTeacherBusy=(matrix:string,user:string)=>Boolean(busyCandidate(matrix,user));
  const [search, setSearch] = useState("");
  const [bulkDisciplinaId, setBulkDisciplinaId] = useState<string | null>(null);
  const [bulkProfessorUserId, setBulkProfessorUserId] = useState("");
  const [bulkCandidates, setBulkCandidates] = useState<AssignmentCandidate[]>([]);
  const [bulkSelected, setBulkSelected] = useState<string[]>([]);
  const [bulkSearch, setBulkSearch] = useState("");
  const [bulkLoading, setBulkLoading] = useState(false);
  const [bulkSaving, setBulkSaving] = useState(false);
  const [bulkError, setBulkError] = useState<string | null>(null);
  const [classOpen, setClassOpen] = useState(false);
  const [classProfessor, setClassProfessor] = useState("");
  const [classScope, setClassScope] = useState<"all" | "some">("all");
  const [classSelected, setClassSelected] = useState<string[]>([]);
  const [classError, setClassError] = useState<string | null>(null);
  const classTeacher = professores.find((p) => p.user_id === classProfessor);
  const published = disciplinas.filter((d) => d.curriculo_status === "published");
  const classTargets = classScope === "all" ? published : published.filter((d) => classSelected.includes(d.curso_matriz_id));
  const classConflicts = classTargets.filter((d) => d.professor?.id && d.professor.id !== classTeacher?.professor_id).length;
  const classBusy = savingId === "class";
  const titleId = useId();
  const busy = Boolean(savingId) || bulkSaving;
  useEffect(() => { onBusyChange?.(busy); }, [onBusyChange, busy]);
  useEffect(() => () => onBusyChange?.(false), [onBusyChange]);

  const refreshDisciplinas = useCallback(async () => {
    const res = await fetch(`/api/secretaria/turmas/${turma.id}/disciplinas?escola_id=${escolaId}&view=atribuicoes`, { cache: "no-store" }).catch(() => {
      const message = "Não foi possível confirmar as atribuições. Actualize a turma.";
      setLoadError(message);
      throw new Error(message);
    });
    const json = await res.json().catch(() => null);
    if (!res.ok || !json?.ok || !Array.isArray(json.items)) {
      const message = json?.error || "Não foi possível carregar as disciplinas da turma.";
      setLoadError(message);
      throw new Error(message);
    }
    setLoadError(null);
    setDisciplinas(json.items);
    return json.items as DisciplinaItem[];
  }, [escolaId, turma.id]);

  // After a server-confirmed write the modal already knows the new owner of
  // each touched subject, so it patches its own list locally instead of
  // refetching disciplinas; onUpdated then reloads only the parent view.
  // A refetch still runs on the error paths to reconcile stale state.
  const patchProfessor = useCallback((matrizIds: string[], professor: ProfessorOption | null) => {
    const touched = new Set(matrizIds);
    setDisciplinas((prev) => prev.map((d) => touched.has(d.curso_matriz_id)
      ? { ...d, professor: professor
          ? { id: professor.professor_id, nome: professor.nome, email: professor.email ?? null }
          : null }
      : d));
  }, []);

  const loadData = useCallback(async () => {
    if (!isOpen || !turma.id || !escolaId) return;
    setLoading(true);
    setLoadError(null);
    try {
      const [items, options] = await Promise.all([refreshDisciplinas(), fetchProfessores(escolaId)]);
      setDisciplinas(items);
      setProfessores(options);
      const focused = items.find((d) => d.curso_matriz_id === initialDisciplinaId && d.professor?.id && d.curriculo_status === "published");
      if (focused) setReplaceDisciplinaId(focused.curso_matriz_id);
    } catch (err) {
      const message = err instanceof Error ? err.message : "Erro ao carregar professores e disciplinas.";
      setLoadError(message);
      toastErrorRef.current("Erro", message);
    } finally {
      setLoading(false);
    }
  }, [isOpen, turma.id, escolaId, refreshDisciplinas, initialDisciplinaId]);

  useEffect(() => { void loadData(); }, [loadData]);
  useEffect(() => {
    if (isOpen && !loading && initialDisciplinaId) focusedRowRef.current?.scrollIntoView({ block: "nearest" });
  }, [isOpen, loading, initialDisciplinaId]);
  useEffect(() => {
    if (!isOpen) {
      setSingleSelection(null);
      setSingleRetry(null);
      setJointPreviewId(null);
      setBulkDisciplinaId(null);
      setBulkCandidates([]);
      setBulkSelected([]);
      setBulkError(null);
      setReplaceDisciplinaId(null);
      setReplaceProfessorUserId("");
      setReplaceError(null);
      setClassOpen(false);
      setClassProfessor("");
      setClassScope("all");
      setClassSelected([]);
      setClassError(null);
    }
  }, [isOpen, turma.id, escolaId]);

  const activeDisciplina = useMemo(
    () => disciplinas.find((disc) => disc.curso_matriz_id === bulkDisciplinaId) ?? null,
    [disciplinas, bulkDisciplinaId],
  );

  useEffect(() => {
    if (!isOpen || !bulkDisciplinaId || !activeDisciplina?.disciplina?.id) return;
    const controller = new AbortController();
    setBulkLoading(true);
    setBulkError(null);
    setBulkCandidates([]);
    setBulkSelected([]);
    fetch(`/api/escolas/${escolaId}/professores/atribuicoes-em-massa?disciplina_id=${activeDisciplina.disciplina.id}`, {
      cache: "no-store", signal: controller.signal,
    }).then(async (res) => {
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.ok || !Array.isArray(json.items)) {
        throw new Error(json?.error || "Não foi possível consultar as turmas elegíveis.");
      }
      if (controller.signal.aborted) return;
      const options = json.items as AssignmentCandidate[];
      const current = options.find((item) => item.turma_id === turma.id);
      if (!current || current.curso_matriz_id !== bulkDisciplinaId) {
        throw new Error("Esta turma não tem a disciplina na matriz publicada do ano letivo ativo.");
      }
      setBulkCandidates(options);
      setBulkSelected(current.professor_id ? [] : [turma.id]);
    }).catch((err) => {
      if (controller.signal.aborted) return;
      setBulkError(err instanceof Error ? err.message : "Falha ao carregar turmas.");
    }).finally(() => { if (!controller.signal.aborted) setBulkLoading(false); });
    return () => controller.abort();
  }, [isOpen, escolaId, turma.id, bulkDisciplinaId, activeDisciplina?.disciplina?.id]);

  const filteredDisciplinas = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return disciplinas;
    return disciplinas.filter((d) =>
      d.disciplina?.nome?.toLowerCase().includes(q) || d.professor?.nome?.toLowerCase().includes(q)
    );
  }, [disciplinas, search]);

  const handleClassAssign = async () => {
    if (!permissions.regime || (classConflicts > 0 && !permissions.replace) || !classTeacher?.professor_id || savingId || bulkSaving || loading) return;
    const selected = classTargets;
    if (classScope === "all" && (published.length !== disciplinas.length || published.length === 0)) return;
    if (classScope === "some" && (selected.length === 0 || selected.length !== classSelected.length)) return;
    setSavingId("class");
    setClassError(null);
    try {
      const response = await fetch(`/api/escolas/${escolaId}/professores/docencia-turma`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          turma_id: turma.id,
          ...(classConflicts > 0 ? {
            regime: "trocar_disciplinas",
            professor_id: classTeacher.professor_id,
            scope: classScope,
            expected: selected.map((d) => ({ matriz_id: d.curso_matriz_id, professor_id: d.professor?.id ?? null })),
          } : {
            regime: classScope === "all" ? "monodocencia" : "misto",
            professor_id: classTeacher.professor_id,
            ...(classScope === "some" ? { matriz_ids: selected.map((d) => d.curso_matriz_id) } : {}),
          }),
        }),
      });
      const result = await response.json().catch(() => null);
      if (!response.ok || !result?.ok) throw new Error(result?.error || "Não foi possível atribuir o professor.");
      setClassOpen(false);
      setClassProfessor("");
      setClassSelected([]);
      success(classConflicts > 0 ? "Professor substituído" : "Professor atribuído", "As disciplinas seleccionadas foram guardadas.");
      patchProfessor(selected.map((d) => d.curso_matriz_id), classTeacher ?? null);
      onUpdated?.();
    } catch (err) {
      setClassError(err instanceof Error ? err.message : "Não foi possível atribuir o professor.");
      await refreshDisciplinas().catch(() => null);
    } finally {
      setSavingId(null);
    }
  };

  const toggleBulk = (disc: DisciplinaItem) => {
    if (savingId || bulkSaving) return;
    setClassOpen(false);
    if (bulkDisciplinaId === disc.curso_matriz_id) {
      setBulkDisciplinaId(null);
      return;
    }
    setReplaceDisciplinaId(null);
    setReplaceError(null);
    setBulkDisciplinaId(disc.curso_matriz_id);
    setBulkError(null);
    setBulkSearch("");
    const current = selectedProfessorForLegacyId(disc.professor?.id, professores);
    setBulkProfessorUserId(current?.user_id ?? "");
  };

  const toggleReplace = (disc: DisciplinaItem) => {
    if (savingId || bulkSaving) return;
    setClassOpen(false);
    if (replaceDisciplinaId === disc.curso_matriz_id) {
      setReplaceDisciplinaId(null);
    } else {
      setBulkDisciplinaId(null);
      setReplaceDisciplinaId(disc.curso_matriz_id);
    }
    setReplaceProfessorUserId("");
    setReplaceError(null);
  };

  const handleReplace = async (disc: DisciplinaItem) => {
    if (!permissions.replace) return;
    const previousId = disc.professor?.id;
    const next = professores.find((p) => p.user_id === replaceProfessorUserId);
    if (!previousId || !next?.professor_id || isTeacherBusy(disc.curso_matriz_id,next.user_id) || previousId === next.professor_id
        || savingId || bulkSaving) return;
    setSavingId(disc.curso_matriz_id);
    setReplaceError(null);
    try {
      const res = await fetch(`/api/escolas/${escolaId}/professores/trocar-atribuicao`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          turma_id: turma.id,
          curso_matriz_id: disc.curso_matriz_id,
          professor_anterior_id: previousId,
          professor_novo_user_id: next.user_id,
        }),
      });
      const result = await res.json().catch(() => null);
      if (!res.ok || !result?.ok) throw new Error(result?.error || "Não foi possível trocar o professor.");
      patchProfessor([disc.curso_matriz_id], next);
      setReplaceDisciplinaId(null);
      setReplaceProfessorUserId("");
      success("Professor substituído", "A atribuição foi actualizada.");
      onUpdated?.();
    } catch (error) {
      setReplaceError(error instanceof Error ? error.message : "Falha ao trocar professor.");
      await refreshDisciplinas().catch(() => null);
    } finally {
      setSavingId(null);
    }
  };

  const handleAssign = async (disc: DisciplinaItem, professor: ProfessorOption, joint?: JointAssignmentItem[], confirmation?: string, previewOnly = false) => {
    if (!permissions.assign) return;
    // Single assignment keeps the original immediate-save behavior, but cannot replace.
    if (!professor.user_id || disc.professor?.id || savingId || bulkSaving) return;
    setSingleSelection({matrizId:disc.curso_matriz_id,userId:professor.user_id});
    setSingleRetry(null);
    setSavingId(disc.curso_matriz_id);
    try {
      const res = await fetch(`/api/escolas/${escolaId}/turmas/${turma.id}/atribuir-professor`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          curso_matriz_id: disc.curso_matriz_id,
          professor_user_id: professor.user_id,
          replace_existing: false,
          ...(confirmation ? {confirmacao_ajuste_conjunto:confirmation} : joint ? { aula_conjunta: joint } : previewOnly || isTeacherBusy(disc.curso_matriz_id,professor.user_id) ? { apenas_verificar_conflito: true } : {}),
        }),
      });
      const json = await res.json().catch(() => null);
      if (res.status === 409 && json?.code === "TIMETABLE_CONFLICT") {
        setSingleRetry({ matrizId: disc.curso_matriz_id, userId: professor.user_id,
          error: previewOnly ? 'Não foi encontrada uma proposta de aula conjunta com os horários actuais.' : busyCandidate(disc.curso_matriz_id,professor.user_id)?.timetableConflictDetail
            ? teacherConflictLabel(busyCandidate(disc.curso_matriz_id,professor.user_id)) : json.error, conflict: true, joint: jointAssignmentItems(json.aula_conjunta), repair: jointRepairPlan(json.ajuste_conjunto), labels: json.aula_conjunta_rotulos });
        return;
      }
      if (!res.ok || !json?.ok) throw new Error(json?.error || "Falha ao atribuir professor.");
      patchProfessor([disc.curso_matriz_id], professor);
      if (previewOnly) throw new Error('A prévia devolveu um estado inesperado. Actualize a turma antes de continuar.');
      setSingleSelection(null);
      setSingleRetry(null);
      setJointPreviewId(null);
      success("Atribuição guardada", "O professor foi associado à turma.");
      onUpdated?.();
    } catch (err) {
      const message = err instanceof Error ? err.message : "Falha ao atribuir professor.";
      setSingleRetry({ matrizId: disc.curso_matriz_id, userId: professor.user_id, error: message });
      toastError("Erro", message);
      // Refresh after a stale write, rather than displaying a professor who was not saved.
      await refreshDisciplinas().catch(() => null);
    } finally {
      setSavingId(null);
    }
  };

  const handleBulkAssign = async () => {
    if (!permissions.assign) return;
    if (!activeDisciplina || bulkSaving || bulkLoading) return;
    const selectedProfessor = professores.find((p) => p.user_id === bulkProfessorUserId);
    let itens: { turma_id: string; curso_matriz_id: string }[];
    try {
      itens = planTurmaModalBatch({
        turmaId: turma.id,
        cursoMatrizId: activeDisciplina.curso_matriz_id,
        assignedProfessorId: activeDisciplina.professor?.id ?? null,
        selectedProfessor,
        candidates: bulkCandidates,
        selectedTurmaIds: bulkSelected,
      });
    } catch (err) {
      setBulkError(err instanceof Error ? err.message : "Seleção inválida.");
      return;
    }
    setBulkSaving(true);
    setBulkError(null);
    try {
      const res = await fetch(`/api/escolas/${escolaId}/professores/atribuicoes-em-massa`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          professor_user_id: selectedProfessor!.user_id,
          disciplina_id: activeDisciplina.disciplina.id,
          itens,
        }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.ok) throw new Error(json?.error || "Falha ao atribuir turmas.");
      if (itens.some((item) => item.turma_id === turma.id)) {
        patchProfessor([activeDisciplina.curso_matriz_id], selectedProfessor!);
      }
      success("Atribuições guardadas", `${json.atribuicoes_criadas} turma(s) atribuída(s) numa única operação.`);
      setBulkDisciplinaId(null);
      setBulkCandidates([]);
      setBulkSelected([]);
      onUpdated?.();
    } catch (err) {
      setBulkError(err instanceof Error ? err.message : "Falha ao atribuir turmas.");
      await refreshDisciplinas().catch(() => null);
    } finally {
      setBulkSaving(false);
    }
  };

  const handleRemove = async () => {
    if(!permissions.remove||!removal?.professor?.id||removeLock.current||savingId||bulkSaving)return;
    removeLock.current=true;setSavingId("remove");setRemoveError("");
    try{const res=await fetch(`/api/escolas/${encodeURIComponent(escolaId)}/turmas/${encodeURIComponent(turma.id)}/disciplinas/${encodeURIComponent(removal.disciplina.id)}`,{method:"DELETE",headers:{"Content-Type":"application/json"},body:JSON.stringify({professor_anterior_id:removal.professor.id,scope:"subject"})});
      const json=await res.json().catch(()=>null);if(!res.ok||!json?.ok)throw Error(json?.error||"Não foi possível remover o vínculo docente.");
      setRemoval(null);patchProfessor([removal.curso_matriz_id],null);onUpdated?.();success("Vínculo docente removido.");
    }catch(error){setRemoveError(error instanceof Error?error.message:"Remoção não confirmada.");}finally{removeLock.current=false;setSavingId(null);}
  };

  if (!isOpen) return null;
  const atribuidas = disciplinas.filter((d) => Boolean(d.professor?.id)).length;
  const pending = disciplinas.length - atribuidas;
  const selectedBulkTeacher = professores.find((p) => p.user_id === bulkProfessorUserId) ?? null;

  return (<>
    <OperationConfirmDialog open={Boolean(removal)} error={removeError} message="Remover apenas o vínculo docente? A disciplina e os registos académicos são preservados." loading={savingId==="remove"} confirmLabel="Remover vínculo" confirmLoadingLabel="A remover…" onConfirm={()=>void handleRemove()} onCancel={()=>{if(!removeLock.current)setRemoval(null);}}/>
    <div className={embedded?"min-w-0":"fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-0 sm:p-4"}>
      <div role={embedded?"region":"dialog"} aria-modal={embedded?undefined:true} aria-labelledby={titleId}
        className={embedded?"flex min-w-0 flex-col overflow-hidden rounded-xl border border-border bg-card":"flex h-full w-full flex-col overflow-hidden bg-card sm:h-auto sm:max-h-[90vh] sm:max-w-2xl sm:rounded-xl sm:border sm:border-border sm:shadow-xl"}>
        <header className="flex shrink-0 items-start justify-between gap-3 border-b border-border bg-muted px-4 py-4 sm:px-6">
          <div className="min-w-0">
            <h2 id={titleId} className="mt-1 text-base font-bold text-klasse-green">
              Atribuir professores · {formatTurmaNomeHumano(turma)}
            </h2>
            <p className="mt-1 text-xs text-muted-foreground">
              {turma.ano_letivo ? `Ano lectivo ${turma.ano_letivo}` : ""}
            </p>
          </div>
          {onClose&&<button type="button" aria-label="Fechar" onClick={onClose} disabled={bulkSaving || Boolean(savingId)}
            className="rounded-xl p-2 text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-50">
            <X size={18} />
          </button>}
        </header>

        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border bg-muted px-4 py-3 text-xs sm:px-6">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            {loading || loadError ? <span className="text-muted-foreground">{loading ? "A carregar disciplinas…" : "Disciplinas indisponíveis"}</span> : <>
            <span className="text-foreground"><strong>{disciplinas.length}</strong> disciplinas</span>
            <span className="flex items-center gap-1 font-medium text-klasse-green"><UserCheck size={13}/>{atribuidas} atribuídas</span>
            {pending > 0 && <span className="flex items-center gap-1 font-medium text-amber-700"><UserX size={13}/>{pending} sem professor</span>}
            </>}
          </div>
          {!loading && !loadError && disciplinas.length > 5 && <input value={search} onChange={(e) => setSearch(e.target.value)}
            placeholder="Filtrar disciplina…" aria-label="Filtrar disciplina"
            className="w-full rounded-xl border border-border bg-card px-3 py-2 text-xs outline-none focus:border-klasse-gold sm:w-44" />}
        </div>

        <div className={embedded&&!onClose?"min-w-0 space-y-3 p-4 sm:p-6":"min-h-0 flex-1 space-y-3 overflow-y-auto p-4 sm:p-6"}>
          {permissions.regime && !loading && !loadError && published.length > 0 && (
            <section className="rounded-xl border border-border bg-card p-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <UserCheck size={20} className="shrink-0 text-klasse-green"/>
                  <div>
                    <h3 className="text-sm font-semibold text-foreground">Um professor para a turma</h3>
                    <p className="text-xs text-muted-foreground">Atribua ou troque o professor de várias disciplinas de uma só vez.</p>
                  </div>
                </div>
                <button type="button" aria-expanded={classOpen} disabled={Boolean(savingId) || bulkSaving}
                  onClick={() => {
                    setClassOpen(!classOpen);
                    setBulkDisciplinaId(null);
                    setReplaceDisciplinaId(null);
                    setClassError(null);
                  }}
                  className="inline-flex items-center gap-2 rounded-xl border border-border px-3 py-2 text-sm font-semibold text-klasse-green disabled:opacity-50">
                  {classOpen ? "Cancelar" : <><Plus size={16}/> Gerir professor</>}
                </button>
              </div>
              {classOpen && (
                <div className="mt-4 space-y-3 border-t border-border pt-3">
                  <label className="block space-y-1">
                    <span className="text-sm font-medium">Professor</span>
                    <select className={inputClass} value={classProfessor} disabled={Boolean(savingId) || bulkSaving}
                      onChange={(e) => { setClassProfessor(e.target.value); setClassSelected([]); setClassError(null); }}>
                      <option value="">Seleccionar professor</option>
                      {professores.filter((p) => p.professor_id).map((p) => <option key={p.user_id} value={p.user_id}>{p.nome}</option>)}
                    </select>
                  </label>
                  <fieldset disabled={Boolean(savingId) || bulkSaving} className="space-y-2">
                    <legend className="mb-1 text-sm font-medium">Disciplinas a atribuir</legend>
                    <label className="flex items-center gap-2 text-sm">
                      <input type="radio" name={`class-scope-${turma.id}`} checked={classScope === "all"}
                        onChange={() => { setClassScope("all"); setClassError(null); }} className="accent-klasse-gold"/>
                      Todas as disciplinas
                    </label>
                    <label className="flex items-center gap-2 text-sm">
                      <input type="radio" name={`class-scope-${turma.id}`} checked={classScope === "some"}
                        onChange={() => { setClassScope("some"); setClassError(null); }} className="accent-klasse-gold"/>
                      Escolher disciplinas
                    </label>
                    {classScope === "some" && classTeacher && (
                      <div className="max-h-52 divide-y divide-border overflow-y-auto rounded-xl border border-border">
                        {published.map((d) => {
                          const occupied = Boolean(d.professor?.id && d.professor.id !== classTeacher.professor_id);
                          return <label key={d.curso_matriz_id} className="flex items-center gap-2 px-3 py-2 text-sm">
                            <input type="checkbox" className="accent-klasse-gold"
                              checked={classSelected.includes(d.curso_matriz_id)}
                              onChange={(e) => { setClassSelected((prev) => e.target.checked
                                ? [...prev.filter((id) => id !== d.curso_matriz_id), d.curso_matriz_id]
                                : prev.filter((id) => id !== d.curso_matriz_id)); }}/>
                            <span>{d.disciplina.nome}</span>
                            {occupied && <span className="ml-auto text-xs text-muted-foreground">{d.professor?.nome || "Já atribuída"}</span>}
                          </label>;
                        })}
                      </div>
                    )}
                  </fieldset>
                  {classTeacher && classScope === "all" && published.length !== disciplinas.length && (
                    <p role="status" className="text-xs text-amber-700">Existem disciplinas ainda não publicadas. Escolha as disciplinas disponíveis.</p>
                  )}
                  {classTeacher && classConflicts > 0 && (
                    <p role="status" className="rounded-xl border border-border bg-muted p-3 text-sm">
                      Esta operação substituirá o professor de {classConflicts} disciplina(s) por <strong>{classTeacher.nome}</strong>.
                    </p>
                  )}
                  {classError && <p role="alert" className="text-sm text-red-600">{classError}</p>}
                  <button type="button" onClick={() => void handleClassAssign()} aria-disabled={classConflicts > 0 && !permissions.replace}
                    disabled={!classTeacher?.professor_id || Boolean(savingId) || bulkSaving ||
                      (classScope === "all" ? published.length !== disciplinas.length : classSelected.length === 0)}
                    className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-klasse-gold px-4 py-2.5 text-sm font-semibold text-klasse-gold-900 disabled:opacity-50">
                    {classBusy ? <Loader2 size={16} className="animate-spin"/> : <Check size={16}/>}
                    {classConflicts > 0 ? "Trocar professor" : classScope === "all" ? "Atribuir turma completa" : "Atribuir disciplinas"}
                  </button>
                </div>
              )}
            </section>
          )}
          {loading ? (
            <div className="flex items-center justify-center gap-2 py-12 text-sm text-muted-foreground">
              <Loader2 size={18} className="animate-spin text-klasse-gold"/> A carregar disciplinas e professores…
            </div>
          ) : loadError ? (
            <div role="alert" className="rounded-xl border border-red-200 p-4 text-sm text-red-700">
              <AlertCircle size={16} className="mb-2"/> {loadError}
              <button type="button" onClick={() => void loadData()} className="mt-3 block text-sm font-semibold underline">Tentar novamente</button>
            </div>
          ) : disciplinas.length === 0 ? (
            <div className="py-12 text-center">
              <BookOpen size={30} className="mx-auto mb-2 text-muted-foreground"/>
              <p className="text-sm font-medium">Nenhuma disciplina na matriz desta turma.</p>
            </div>
          ) : filteredDisciplinas.length === 0 ? (
            <p className="py-8 text-center text-sm text-muted-foreground">Nenhuma disciplina corresponde à pesquisa.</p>
          ) : filteredDisciplinas.map((disc) => {
            const hasProf = Boolean(disc.professor?.id);
            const expanded = bulkDisciplinaId === disc.curso_matriz_id;
            const isSaving = savingId === disc.curso_matriz_id;
            const previewOnly = jointPreviewId === disc.curso_matriz_id;
            const isPublished = !disc.curriculo_status || disc.curriculo_status === "published";
            const currentTeacher = selectedProfessorForLegacyId(disc.professor?.id, professores);
            const source = expanded ? bulkCandidates.find((item) => item.turma_id === turma.id) : null;
            const sourceAlreadyAssigned = Boolean(source?.professor_id);
            const selectedCandidates = expanded
              ? bulkCandidates.filter((item) => bulkSelected.includes(item.turma_id))
              : [];
            return (
              <section key={disc.curso_matriz_id} ref={disc.curso_matriz_id === initialDisciplinaId ? focusedRowRef : undefined} className="rounded-xl border border-border bg-card p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <h3 className="truncate text-sm font-semibold text-foreground">{disc.disciplina?.nome || "Disciplina"}</h3>
                      {disc.meta?.carga_horaria_semanal != null && <span className="text-xs text-muted-foreground">{disc.meta.carga_horaria_semanal} tempos/sem</span>}
                    </div>
                    <p className={`mt-1 flex items-center gap-1 text-xs ${hasProf ? "text-klasse-green" : "text-amber-700"}`}>
                      {hasProf ? <UserCheck size={13}/> : <UserX size={13}/>}
                      {hasProf ? disc.professor?.nome || currentTeacher?.nome || "Professor atribuído" : "Sem professor"}
                    </p>
                  </div>
                  {permissions.assign && !expanded && !hasProf && isPublished && (
                    <select aria-label={`Selecionar professor para ${disc.disciplina?.nome || "disciplina"}`}
                      value={singleSelection?.matrizId===disc.curso_matriz_id ? singleSelection.userId : ""} disabled={Boolean(savingId) || bulkSaving}
                      onChange={(e) => {
                        const prof = professores.find((item) => item.user_id === e.target.value);
                        if (prof) void handleAssign(disc, prof, undefined, undefined, previewOnly);
                        else {setSingleSelection(null);setSingleRetry(null);}
                      }}
                      className="min-w-[180px] max-w-full rounded-xl border border-border bg-card px-3 py-2 text-xs focus:border-klasse-gold focus:outline-none focus:ring-4 focus:ring-klasse-gold/20">
                      <option value="">Selecionar professor…</option>
                      {professores.map((prof) => <option key={prof.user_id} value={prof.user_id}>{prof.nome}{isTeacherBusy(disc.curso_matriz_id,prof.user_id)?" — ocupado neste horário":""}</option>)}
                    </select>
                  )}
                  {isSaving && <Loader2 aria-label="A guardar" size={17} className="animate-spin text-klasse-gold"/>}
                </div>
                {permissions.assign && !expanded && !hasProf && isPublished && (
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    <button type="button" aria-pressed={previewOnly} disabled={Boolean(savingId)||bulkSaving}
                      className="text-sm font-medium text-klasse-green disabled:opacity-50"
                      onClick={() => {
                        setSingleSelection(null);
                        setSingleRetry(null);
                        setJointPreviewId(previewOnly ? null : disc.curso_matriz_id);
                      }}>{previewOnly ? "Voltar à atribuição directa" : "Preparar aula conjunta"}</button>
                    {previewOnly && <p role="status" className="text-xs text-muted-foreground">
                      Seleccione um professor para ver a proposta sem guardar.
                    </p>}
                  </div>
                )}
                {!hasProf && isPublished && singleRetry?.matrizId === disc.curso_matriz_id && (
                  <div className="mt-3 space-y-2 rounded-xl border border-border bg-muted p-3">
                    {singleRetry.joint ? (
                      <ul className="space-y-1 text-sm text-muted-foreground" aria-label="Turmas e horários da aula conjunta">
                        {jointAssignmentGroups(singleRetry.joint,singleRetry.labels).map(group=><li key={group.id}><strong className="font-medium text-foreground">{group.label}</strong> · {group.times}</li>)}
                      </ul>
                    ) : <p role="alert" className="text-sm text-destructive">{singleRetry.error}{singleRetry.conflict&&!previewOnly?" Escolha outro professor na lista.":""}</p>}
                    {singleRetry.repair&&<JointRepairChanges plan={singleRetry.repair}/>}
                    <div className="flex flex-wrap gap-2">
                      {singleRetry.joint&&<button type="button" disabled={Boolean(savingId)||bulkSaving} className="rounded-xl bg-klasse-gold px-3 py-2 text-sm font-semibold text-klasse-gold-900"
                        onClick={()=>{const p=professores.find(x=>x.user_id===singleRetry.userId);if(p&&singleRetry.joint)void handleAssign(disc,p,singleRetry.joint,singleRetry.repair?.confirmation);}}>{singleRetry.repair?.alteracoes.length?"Juntar e ajustar":"Confirmar aula conjunta"}</button>}
                      {!singleRetry.conflict&&<button type="button" disabled={Boolean(savingId) || bulkSaving}
                        onClick={() => { const p = professores.find(item => item.user_id === singleRetry.userId); if (!p) return; if (previewOnly) void handleAssign(disc, p, undefined, undefined, true); else void handleAssign(disc, p); }}
                        className="rounded-xl bg-klasse-gold px-3 py-2 text-sm font-semibold text-klasse-gold-900 disabled:opacity-50">Tentar atribuir novamente</button>}
                    </div>
                  </div>
                )}
                {!isPublished && <p className="mt-2 text-xs text-amber-700">Atribuição indisponível: a matriz desta disciplina ainda não está publicada.</p>}
                {permissions.remove && hasProf && isPublished && <button type="button" disabled={Boolean(savingId)||bulkSaving} className="mt-3 mr-4 inline-flex min-h-11 items-center text-sm font-semibold text-destructive disabled:opacity-50" onClick={()=>{setRemoveError("");setRemoval(disc);}}>Remover vínculo docente</button>}
                {permissions.replace && hasProf && isPublished && (
                  <button type="button" disabled={Boolean(savingId) || bulkSaving}
                    aria-expanded={replaceDisciplinaId === disc.curso_matriz_id}
                    onClick={() => toggleReplace(disc)}
                    className="mt-3 mr-4 inline-flex items-center gap-1.5 text-sm font-semibold text-klasse-green hover:underline disabled:opacity-50">
                    {replaceDisciplinaId === disc.curso_matriz_id ? "Cancelar troca" : "Trocar professor"}
                  </button>
                )}
                {replaceDisciplinaId === disc.curso_matriz_id && permissions.replace && hasProf && isPublished && (
                  <div className="mt-3 space-y-3 rounded-xl border border-border bg-muted p-3">
                    <p className="text-sm font-semibold text-foreground">Substituir professor · {disc.disciplina?.nome}</p>
                    <p className="text-xs text-muted-foreground">
                      Atual: <strong>{disc.professor?.nome || currentTeacher?.nome || "Professor atribuído"}</strong>
                    </p>
                    <label className="block space-y-1">
                      <span className="text-xs font-semibold text-foreground">Novo professor</span>
                      <select aria-label="Novo professor" value={replaceProfessorUserId}
                        disabled={Boolean(savingId)}
                        onChange={(e) => {
                          setReplaceProfessorUserId(e.target.value);
                          setReplaceError(null);
                        }}
                        className={inputClass}>
                        <option value="">Selecione o professor</option>
                        {professores.filter((prof) => prof.professor_id && prof.professor_id !== disc.professor?.id)
                          .map((prof) => <option key={prof.user_id} value={prof.user_id} disabled={isTeacherBusy(disc.curso_matriz_id,prof.user_id)}>{prof.nome}{isTeacherBusy(disc.curso_matriz_id,prof.user_id)?" — ocupado neste horário":""}</option>)}
                      </select>
                    </label>
                    {replaceError && <p role="alert" className="text-xs text-red-600">{replaceError}</p>}
                    {replaceProfessorUserId && (
                      <p role="status" className="rounded-xl border border-border bg-card p-3 text-xs text-foreground">
                        Trocar <strong>{disc.professor?.nome || "professor atual"}</strong> por{" "}
                        <strong>{professores.find((prof) => prof.user_id === replaceProfessorUserId)?.nome || "novo professor"}</strong>
                        {" "}nesta disciplina.
                      </p>
                    )}
                    <div className="flex justify-end gap-2">
                      <button type="button" onClick={() => toggleReplace(disc)} disabled={Boolean(savingId)}
                        className="rounded-xl border border-border bg-card px-3 py-2 text-sm text-foreground">Cancelar</button>
                      <button type="button"
                        disabled={!replaceProfessorUserId || isTeacherBusy(disc.curso_matriz_id,replaceProfessorUserId) || Boolean(savingId)}
                        onClick={() => void handleReplace(disc)}
                        className="rounded-xl bg-klasse-gold px-4 py-2 text-sm font-semibold text-klasse-gold-900 disabled:opacity-50">
                        {savingId ? "A guardar…" : "Trocar professor"}
                      </button>
                    </div>
                  </div>
                )}

                {permissions.assign && isPublished && (
                  <button type="button" disabled={Boolean(savingId) || bulkSaving || loading}
                    aria-expanded={expanded} onClick={() => toggleBulk(disc)}
                    className="mt-3 inline-flex items-center gap-1.5 text-sm font-semibold text-klasse-green hover:underline disabled:opacity-50">
                    {expanded ? <ChevronDown size={15} className="rotate-180"/> : <Plus size={15}/>}
                    {expanded ? "Ocultar outras turmas" : "Atribuir também a outras turmas"}
                  </button>
                )}

                {expanded && (
                  <div className="mt-3 space-y-3 border-t border-border pt-3">
                    <label className="block space-y-1">
                      <span className="text-xs font-semibold text-foreground">Professor</span>
                      <select value={bulkProfessorUserId} onChange={(e) => { setBulkProfessorUserId(e.target.value); setBulkError(null); }}
                        disabled={sourceAlreadyAssigned || bulkSaving || bulkLoading}
                        aria-label="Professor para atribuição múltipla"
                        className={inputClass}>
                        <option value="">Selecione o professor</option>
                        {professores.map((prof) => <option key={prof.user_id} value={prof.user_id}>{prof.nome}</option>)}
                      </select>
                    </label>
                    {sourceAlreadyAssigned && !currentTeacher && (
                      <p role="alert" className="text-xs text-amber-700">Não foi possível identificar o professor atual. Recarregue os dados antes de distribuir a disciplina.</p>
                    )}
                    {bulkLoading ? (
                      <div className="flex items-center gap-2 py-3 text-xs text-muted-foreground"><Loader2 size={15} className="animate-spin"/> A verificar turmas elegíveis…</div>
                    ) : bulkError && bulkCandidates.length === 0 ? (
                      <p role="alert" className="text-xs text-red-600">{bulkError}</p>
                    ) : (
                      <>
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <p className="text-xs font-semibold text-foreground">Turmas que oferecem esta disciplina</p>
                          <span className="text-xs text-muted-foreground">{bulkSelected.length} selecionada(s) · limite 30</span>
                        </div>
                        <input value={bulkSearch} onChange={(e) => setBulkSearch(e.target.value)}
                          placeholder="Pesquisar turma…" aria-label="Pesquisar outras turmas"
                          className={inputClass}/>
                        <div className="max-h-60 divide-y divide-border overflow-y-auto rounded-xl border border-border">
                          {bulkCandidates.filter((item) => assignmentTurmaLabel(item.nome).toLowerCase().includes(bulkSearch.toLowerCase())).map((item) => {
                            const isSource = item.turma_id === turma.id;
                            const occupied = Boolean(item.professor_id);
                            const checked = isSource ? !occupied : bulkSelected.includes(item.turma_id);
                            return (
                              <label key={item.turma_id} className="flex items-center justify-between gap-2 px-3 py-2.5 text-xs hover:bg-muted">
                                <span className="flex min-w-0 items-center gap-2">
                                  <input type="checkbox" className="accent-klasse-gold"
                                    checked={checked} disabled={isSource || occupied || bulkSaving}
                                    onChange={(e) => setBulkSelected((prev) => {
                                      if (e.target.checked && prev.length >= 30) return prev;
                                      return e.target.checked
                                        ? [...prev.filter((id) => id !== item.turma_id), item.turma_id]
                                        : prev.filter((id) => id !== item.turma_id);
                                    })}/>
                                  <span className="truncate font-medium text-foreground">{assignmentTurmaLabel(item.nome)}</span>
                                </span>
                                <span className="shrink-0 text-muted-foreground">
                                  {isSource ? (occupied ? "Atual · atribuída" : "Turma atual")
                                    : occupied ? "Já atribuída" : item.turno || "Disponível"}
                                </span>
                              </label>
                            );
                          })}
                          {bulkCandidates.length === 0 && <p className="p-3 text-xs text-muted-foreground">Nenhuma turma elegível.</p>}
                        </div>
                        <p className="text-xs text-muted-foreground">
                          {sourceAlreadyAssigned
                            ? "A turma atual mantém o professor; apenas as novas turmas selecionadas serão gravadas."
                            : "A turma atual está incluída. Todas as atribuições serão guardadas numa só transação."}
                        </p>
                      </>
                    )}
                    {bulkError && bulkCandidates.length > 0 && <p role="alert" className="text-xs text-red-600">{bulkError}</p>}
                    <div className="flex items-center justify-end gap-2">
                      <button type="button" disabled={bulkSaving} onClick={() => setBulkDisciplinaId(null)}
                        className="rounded-xl border border-border px-3 py-2 text-sm text-foreground">Cancelar</button>
                      <button type="button" disabled={!selectedBulkTeacher || bulkLoading || bulkSaving || bulkSelected.length === 0 || Boolean(bulkError && bulkCandidates.length === 0)}
                        onClick={() => void handleBulkAssign()}
                        className="inline-flex items-center gap-2 rounded-xl bg-klasse-gold px-4 py-2 text-sm font-semibold text-klasse-gold-900 hover:brightness-95 disabled:opacity-50">
                        {bulkSaving ? <Loader2 size={15} className="animate-spin"/> : <Check size={15}/>}
                        Atribuir a {selectedCandidates.length} turma(s)
                      </button>
                    </div>
                  </div>
                )}
              </section>
            );
          })}
        </div>

        <footer className="flex shrink-0 items-center justify-between gap-3 border-t border-border bg-muted px-4 py-3 sm:px-6">
          <p className="text-xs text-muted-foreground">Uma turma: guarda ao selecionar. Várias turmas: confirmar seleção.</p>
          {onClose&&<button type="button" onClick={onClose} disabled={Boolean(savingId) || bulkSaving}
            className="rounded-xl border border-border bg-card px-4 py-2 text-sm font-semibold text-foreground hover:bg-muted disabled:opacity-50">
            Concluir
          </button>}
        </footer>
      </div>
    </div>
  </>);
}
