"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type MutableRefObject } from "react";
import { formatHorarioTurmaNome } from "@/utils/formatters";
import { useParams, useSearchParams, usePathname, useRouter } from "next/navigation";
import { Save, Printer, FileDown, Wand2, ArrowLeft, Undo2, Redo2, CheckCircle2, Copy, FileSpreadsheet, History, UserCheck } from "lucide-react";
import { SchedulerBoard, TimetableEditorActions, type SchedulerAula, type JointCellMode } from "@/components/escola/horarios/SchedulerBoard";
import { readTimetableEditor, readTimetableVersionItems, saveTimetableRevision, timetableRevisionPayload, timetableSource, canAssignInPublishedTimetable, TimetableEditorError, copyTimetableDistribution, mapCopiedDistribution, type TimetableEditorSnapshot, type TimetableRevision } from "@/lib/horarios/timetable-editor-contract";
import { recoverTimetableEdits, projectRecoveredGrid } from "@/lib/horarios/recover-timetable-edits";
import { teacherBusyMap } from "@/lib/horarios/teacher-occupancy";
import { useTeacherOccupancy } from "@/hooks/useTeacherOccupancy";
import { SharedLessonPreviewPanel } from "@/components/escola/horarios/SharedLessonPreviewPanel";
import { jointPeerRoster, jointTurmaLabel } from "@/lib/horarios/shared-lesson-peers";
import type { SharedLessonCell } from "@/lib/horarios/shared-lesson-cell";
import { TimetablePendingActions } from "@/components/escola/horarios/TimetablePendingActions";
import {assignmentTurmaLabel} from "@/lib/professores/joint-assignment";
import {TeacherAssignmentQuickPicker} from "@/components/professores/TeacherAssignmentQuickPicker";
import {TeacherEligibilityQuickEditor} from "@/components/professores/TeacherEligibilityQuickEditor";
import {RoomQuickEditor} from "./RoomQuickEditor";
import {SubjectWindowQuickEditor} from "./SubjectWindowQuickEditor";
import { ExceptionalTimeQuickEditor } from "./ExceptionalTimeQuickEditor";
import { normalizarJanela, slotPermitidoParaDisciplina, TURNO_OPOSTO, type TurnoId } from "@/lib/horarios/janela-disciplina";
import {ShiftSlotsQuickEditor} from "./ShiftSlotsQuickEditor";
import {TeachingLoadQuickEditor} from "./TeachingLoadQuickEditor";
import { generateTimetableDraft, regenerateConfirmation, TimetableGenerationError, type TimetablePending } from "@/lib/horarios/generate-timetable-draft";
import { TimetableProposals } from "@/components/shared/TimetableProposals";
import { HorariosWorkspace } from "@/components/escola/horarios/HorariosWorkspace";
import { TimetableEditingTools, TimetableUndoRedo, firstTimetableConflict, TimetableCopyDialog, TimetableHistoryDialog, TimetableSummary, TimetableMoreOptions, TimetableActionBar } from "@/components/escola/horarios/TimetableEditingTools";
import { ImportHorarioDialog } from "@/components/escola/horarios/ImportHorarioDialog";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { DisciplinaModal, type DisciplinaForm } from "@/components/escola/settings/_components/DisciplinaModal";
import { useOfflineStatus } from "@/hooks/useOfflineStatus";
import { diffTimetablePublication, timetablePublicationImpactLines, timetablePublicationLine, type TimetablePublicationDiff, type TimetablePublicationState } from "@/lib/horarios/timetable-publication-state";
import { ProfessorTurmaHorario } from "@/components/professor/ProfessorTurmaHorario";
import {useTimetableActorBoundary} from "@/hooks/useTimetableActorBoundary";
import {useTimetableDraftPersistence} from "@/hooks/useTimetableDraftPersistence";
import { mapSlots, useHorarioTurmaData } from "@/hooks/useHorarioData";
import { useHorarioDataContext } from "@/components/escola/horarios/HorarioDataProvider";
import { Select } from "@/components/ui/Select";
import { useToast, useConfirm } from "@/components/feedback/FeedbackSystem";
import { HorarioWizard } from "@/components/escola/horarios/HorarioWizard";
import { Button } from "@/components/ui/Button";
import { useEscolaId } from "@/hooks/useEscolaId";
import { invalidateSetupStateCache } from "@/lib/setupStateClient";
import { downloadHorarioTurmaPdf } from "@/lib/horarios/downloadHorarioTurmaPdf";
import { reviewCurriculumPublication } from "@/lib/academico/curriculum-publication-client";
import { timetableProposalMessage } from "@/lib/academico/operational-preflight";

const DIAS_SEMANA = ["Segunda", "Terça", "Quarta", "Quinta", "Sexta"];
const exceptionalGrade = (label: string) => label.match(/\b(1[0-3]|[1-9])\b/)?.[1] ?? null;

type PublishWarning = {
  code?: "CARGA_HORARIA_MISSING" | "CARGA_HORARIA_MISMATCH" | string;
  message?: string;
  details?: Array<{ disciplina_id: string; disciplina_nome?: string | null }>;
};

type CurriculoDisciplinaItem = {
  id: string;
  nome: string;
  codigo: string;
  carga_horaria_semanal: number;
  base_weekly_hours?: number | null;
  classificacao?: "core" | "complementar" | "optativa" | null;
  grupo_opcao_turma?: string | null;
  periodos_ativos?: number[] | null;
  entra_no_horario?: boolean | null;
  is_avaliavel?: boolean | null;
  conta_para_media_med?: boolean | null;
  avaliacao_mode_key?: "inherit_school" | "custom" | "inherit_disciplina" | null;
  avaliacao_disciplina_id?: string | null;
  area?: string | null;
  is_core?: boolean | null;
  matrix_ids: string[];
  class_ids?: string[];
  matrix_by_class?: Record<string, string[]>;
};

type CurriculoStatusItem = {
  id: string;
  curso_id: string;
  classe_id: string | null;
  status: "draft" | "published" | "archived" | string;
  version: number;
  ano_letivo_id: string;
};

function formatSlotSaveError(json: any) {
  if (json?.error === "SLOT_TEMPORAL_CONFLICT") {
    const detail = json?.detail;
    const current = detail?.inicio && detail?.fim ? `${detail.inicio}-${detail.fim}` : "um dos tempos";
    const other = detail?.conflicting_with?.inicio && detail?.conflicting_with?.fim
      ? `${detail.conflicting_with.inicio}-${detail.conflicting_with.fim}`
      : "outro tempo";
    return `Conflito de horário: ${current} sobrepõe ${other}. Ajuste os tempos antes de salvar.`;
  }
  if (json?.error === "SLOT_TIME_RANGE_INVALID") {
    return "Horário inválido: a hora de início deve ser anterior à hora de fim.";
  }
  return json?.error || "Falha ao salvar slots.";
}

export function HorarioEditor({ escolaId: explicitEscolaId, initialTurmaId, onClose, onUpdated, dashboardModal = false, closeGuardRef, inlineContext=false, pendingIds, initialSetup=false }:  { escolaId?: string; initialTurmaId?: string; onClose?: () => void; onUpdated?: () => void; dashboardModal?: boolean; closeGuardRef?: MutableRefObject<(() => boolean) | null>; inlineContext?:boolean; pendingIds?:readonly string[]; initialSetup?:boolean } = {}) {
  const embedded = Boolean(onClose);
  const params = useParams();
  const searchParams = useSearchParams();
  const pathname = usePathname();
  const router = useRouter();
  const escolaId = explicitEscolaId ?? (params?.id as string);
  const { escolaSlug } = useEscolaId();
  const escolaParam = explicitEscolaId ?? (escolaSlug || escolaId);
  const { online } = useOfflineStatus();
  const { success, error, warning, toast: rawToast } = useToast();
  const confirm = useConfirm();
  const [isMounted, setIsMounted] = useState(false);

  const [showWizard, setShowWizard] = useState(initialSetup);
  const [timeSetupTarget,setTimeSetupTarget]=useState<{turno:TurnoId;day:number}|null>(null);
  const [setupBusy, setSetupBusy] = useState(false);
  const setupBusyRef = useRef(false);
  const modalClosingRef = useRef(false);
  const editorTriggerRef = useRef<HTMLElement | null>(null);
  const setupTriggerRef = useRef<HTMLElement | null>(null);
  const [version, setVersion] = useState<{ scope: string; id: string | null } | null>(null);
  const [hasSavedDraft, setHasSavedDraft] = useState(false);
  const [versionError, setVersionError] = useState<string | null>(null);
  const [revisionState,setRevisionState]=useState<{scope:string;snapshot:TimetableEditorSnapshot}|null>(null);
  const [revisionStale,setRevisionStale]=useState(false);
  const [recoveredGrid,setRecoveredGrid]=useState<{scope:string;revision:string;nonce:number;grid:Record<string,string|null>}|null>(null);
  const recoveryNonce=useRef(0);
  const [recovering,setRecovering]=useState(false);
  const recoveryLock=useRef(false);
  const [pending,setPending]=useState<TimetablePending[]>([]);
  const [generationIssue,setGenerationIssue]=useState<{code?:string;message:string}|null>(null);
  const [teacherResolution,setTeacherResolution]=useState<{id:string;slotKey?:string}|null>(null);
  const [roomResolution,setRoomResolution]=useState(false);
  const [shiftResolution,setShiftResolution]=useState(false);
  const [loadResolution,setLoadResolution]=useState<string|null>(null);
  const [windowResolution,setWindowResolution]=useState(false);
  const [eligibilityResolution,setEligibilityResolution]=useState<string|null>(null);
  const [quickBusy,setQuickBusy]=useState(false);
  const [horarioStatus, setHorarioStatus] = useState<TimetablePublicationState>("sem_horario");
  const [turmaId, setTurmaId] = useState<string | null>(initialTurmaId ?? null);
  const versionScope = JSON.stringify([escolaId, turmaId]);
  const versaoId = version?.scope === versionScope ? version.id : null;
  const [saving, setSaving] = useState(false);
  const writeLock=useRef(false);
  const confirmationLock=useRef(false);
  const [publishing, setPublishing] = useState(false);
  const [validating,setValidating]=useState(false);
  const [historyOpen,setHistoryOpen]=useState(false);
  const [proposalScope,setProposalScope]=useState<string|null>(null);
  const [historyLoading,setHistoryLoading]=useState(false);
  const [historyError,setHistoryError]=useState<string|null>(null);
  const [versionHistory,setVersionHistory]=useState<Array<{id:string;status:string;created_at?:string|null;publicado_em?:string|null}>>([]);
  const [publishedAtInfo,setPublishedAtInfo]=useState<{scope:string;at:string|null}|null>(null);
  const [acceptedProposal,setAcceptedProposal]=useState<{scope:string;message:string}|null>(null);
  const [publishedProof,setPublishedProof]=useState<{scope:string}|null>(null);
  const [showPublishedDetails,setShowPublishedDetails]=useState(false);
  const [jointDraftFeedback,setJointDraftFeedback]=useState<{scope:string;key:string;peer:string}|null>(null);
  const [draftJointPicker,setDraftJointPicker]=useState<{scope:string;key:string;subject:string;peer:string|null}|null>(null);
  const [sharedLessonPanel,setSharedLessonPanel]=useState<{scope:string;key:string;cell:SharedLessonCell}|null>(null);
  const [previewProfessor,setPreviewProfessor]=useState(false);
  const [autoConfiguring, setAutoConfiguring] = useState(false);
  const [autoScheduling, setAutoScheduling] = useState(false);

  const [saveError, setSaveError] = useState<string | null>(null);
  const [conflictSlots, setConflictSlots] = useState<Record<string, boolean>>({});
  const [conflictReasons, setConflictReasons] = useState<Record<string, string[]>>({});
  const [autoDraftDirty, setAutoDraftDirty] = useState(false);
  const [validated, setValidated] = useState(false);
  const [importOpen,setImportOpen]=useState(false);
  const [copyOpen,setCopyOpen]=useState(false);
  type GeneratedResources = {scope:string; rows:Map<string,{professor_id:string|null;sala_id:string|null;aula_conjunta_turma_id?:string|null}>};
  type GridSnapshot = {grid:Record<string,string|null>;resources:GeneratedResources};
  const [undoStack, setUndoStack] = useState<GridSnapshot[]>([]);
  const [redoStack, setRedoStack] = useState<GridSnapshot[]>([]);
  const initialQueryApplied = useRef(false);
  const initialSetupQueryApplied = useRef(false);
  const generatedResources = useRef<GeneratedResources>({scope:"",rows:new Map()});
  const [autoProposalSummary, setAutoProposalSummary] = useState<{ filled: number; total: number; unmet: number } | null>(null);
  const [turmaRefreshToken, setTurmaRefreshToken] = useState(0);
  const regenerateAfterRefresh=useRef<{scope:string;after:number}|null>(null);
  const [adjustingSlots, setAdjustingSlots] = useState(false);
  const [downloadingPdf, setDownloadingPdf] = useState(false);
  const [curriculoModalOpen, setCurriculoModalOpen] = useState(false);
  const [curriculoDisciplinas, setCurriculoDisciplinas] = useState<CurriculoDisciplinaItem[]>([]);
  const [curriculoClasses, setCurriculoClasses] = useState<Array<{ id: string; nome: string }>>([]);
  const [curriculoSelectedId, setCurriculoSelectedId] = useState<string | null>(null);
  const [revertingAll, setRevertingAll] = useState(false);
  const [curriculoStatusRows, setCurriculoStatusRows] = useState<CurriculoStatusItem[]>([]);
  const [publishingCurriculo, setPublishingCurriculo] = useState(false);
  const curriculoDataCacheRef = useRef(
    new Map<string, { disciplinas: CurriculoDisciplinaItem[]; classes: Array<{ id: string; nome: string }> }>()
  );

  useLayoutEffect(() => {
    if (!closeGuardRef) return;
    closeGuardRef.current = () => Boolean(turmaId || showWizard || autoDraftDirty || saving || publishing || validating || autoScheduling || adjustingSlots || autoConfiguring || publishingCurriculo || revertingAll || historyLoading || downloadingPdf || setupBusyRef.current || modalClosingRef.current);
    return () => { closeGuardRef.current = null; };
  }, [closeGuardRef, turmaId, showWizard, autoDraftDirty, saving, publishing, validating, autoScheduling, adjustingSlots, autoConfiguring, publishingCurriculo, revertingAll, historyLoading, downloadingPdf]);

  const {
    rawSlots,
    salas,
    turmas,
    loading: baseLoading,
    error: baseError,
    setTurmas,
    setRawSlots,
    refreshBaseData,
  } = useHorarioDataContext();

  const contextualTurmas=useMemo(()=>pendingIds?turmas.filter(t=>pendingIds.includes(t.id)&&t.horario_status!=="publicado"):turmas,[turmas,pendingIds]);
  const selectedTurma = useMemo(
    () => turmas.find((turma) => turma.id === turmaId) || null,
    [turmaId, turmas]
  );
  const yearId=selectedTurma?.ano_letivo_id??selectedTurma?.session_id??null;
  const revisionReadScope=JSON.stringify([versionScope,yearId,turmaRefreshToken]);
  const revisionSnapshot=revisionState?.scope===revisionReadScope?revisionState.snapshot:null;
  const actorChanged=useTimetableActorBoundary(revisionSnapshot?.actor_id);
  // The pending-onboarding flow retains its narrower first-publication contract.
  const revisionMode=!inlineContext;
  const versionReady=revisionMode?!!revisionSnapshot&&!revisionStale:!!versaoId;
  const selectedTurno = selectedTurma?.turno?.toUpperCase();
  const turnoId = selectedTurno === "M" ? "matinal" : selectedTurno === "T" ? "tarde" : selectedTurno === "N" ? "noite" : null;
  const primarySlots = useMemo(
    () => mapSlots(turnoId ? rawSlots.filter((slot) => slot.turno_id === turnoId) : []),
    [rawSlots, turnoId]
  );
  const janelaTurno = turnoId ? TURNO_OPOSTO[turnoId as keyof typeof TURNO_OPOSTO] : null;
  const hasOppositeWindow = Boolean(revisionSnapshot?.subjects?.some((subject) => normalizarJanela(subject.janela_horario) === "turno_oposto"));
  const windowSlots = useMemo(
    () => mapSlots(hasOppositeWindow && janelaTurno ? rawSlots.filter((slot) => slot.turno_id === janelaTurno) : [], `janela-${janelaTurno ?? "oposto"}`),
    [rawSlots, hasOppositeWindow, janelaTurno]
  );
  const exceptionalSlots = useMemo(() =>
    (revisionSnapshot?.slots ?? []).filter(slot => slot.disciplina_excepcional_id && slot.turno_id)
      .map(slot => ({ ...slot, turno_id: slot.turno_id!, ordem: slot.ordem ?? 1 })),
    [revisionSnapshot]);
  const exceptionRows = useMemo(() => exceptionalSlots.map(slot => mapSlots([slot], `especial-${slot.id}`)), [exceptionalSlots]);
  const { slots, slotLookup } = useMemo(
    () => ({
      slots: [...primarySlots.slots, ...windowSlots.slots, ...exceptionRows.flatMap(row => row.slots)],
      slotLookup: Object.assign({}, primarySlots.slotLookup, windowSlots.slotLookup, ...exceptionRows.map(row => row.slotLookup)),
    }),
    [primarySlots, windowSlots, exceptionRows]
  );
  const diasSemana = useMemo(
    () => (exceptionalSlots.some(slot => slot.dia_semana === 6)
      || (turnoId && rawSlots.some(slot => slot.turno_id === turnoId && slot.dia_semana === 6 && !slot.is_intervalo))
      ? [...DIAS_SEMANA, "Sábado"] : DIAS_SEMANA),
    [rawSlots, turnoId, exceptionalSlots]
  );

  const {
    aulas,
    grid,
    existingAssignments,
    loading: turmaLoading,
    disciplinasLoading,
    quadroLoading,
    disciplinasError,
    error: turmaError,
    setAulas,
    setGrid,
  } = useHorarioTurmaData({ escolaId, turmaId, versaoId, slotLookup, refreshToken: turmaRefreshToken, revisionSnapshot:revisionMode?revisionSnapshot:undefined, recoveredGrid:recoveredGrid?.scope===revisionReadScope?recoveredGrid:null });
  const rawSlotById = useMemo(() => new Map([...rawSlots, ...exceptionalSlots].map(slot => [slot.id, slot])), [rawSlots, exceptionalSlots]);
  const exceptionalSubjectBySlot = useMemo(() => new Map(exceptionalSlots.map(slot => [slot.id, slot.disciplina_excepcional_id])), [exceptionalSlots]);
  const aulaByIdMap = useMemo(() => new Map(aulas.map((aula) => [aula.id, aula])), [aulas]);
  const slotAllowsAula = useCallback((slotKey: string, aulaId: string) => {
    const rawSlot = rawSlotById.get(slotLookup[slotKey] ?? "");
    const aula = aulaByIdMap.get(aulaId);
    if (!rawSlot || !aula || !turnoId) return false;
    const exceptionalSubject = exceptionalSubjectBySlot.get(rawSlot.id);
    if (exceptionalSubject) return exceptionalSubject === aulaId;
    return slotPermitidoParaDisciplina(rawSlot, turnoId as Parameters<typeof slotPermitidoParaDisciplina>[1], aula.janelaHorario);
  }, [rawSlotById, slotLookup, aulaByIdMap, turnoId, exceptionalSubjectBySlot]);
  const occupancy = useTeacherOccupancy(revisionMode && !actorChanged ? revisionSnapshot?.school_id ?? escolaId : null, turmaId, yearId,
    revisionSnapshot && revisionSnapshot.revision + ":" + revisionSnapshot.subjects.map((subject) => subject.professor_id ?? "").join());
  const teacherBusy = useMemo(() => teacherBusyMap({ occupancy, turmaId: turmaId ?? "", slotLookup, slots: rawSlotById, subjects: aulas, candidates: revisionSnapshot?.joint_candidates }),
    [occupancy, turmaId, slotLookup, rawSlotById, aulas, revisionSnapshot]);
  const refreshTurmaData = () => { setValidated(false); setTurmaRefreshToken((prev) => prev + 1); };
  const hasMissingLoadInAulas = aulas.some((aula) => aula.missingLoad);
  useEffect(() => {
    setIsMounted(true);
  }, []);

  // The workspace opens setup only on explicit action or a configuration deep link.
  useEffect(() => {
    if (embedded || dashboardModal) return;
    if (searchParams?.get("configurar") !== "1") { initialSetupQueryApplied.current=false; return; }
    if (baseLoading || baseError || initialSetupQueryApplied.current || autoDraftDirty || saving || publishing || validating || autoScheduling) return;
    initialSetupQueryApplied.current = true;
    setShowWizard(true);
  }, [baseLoading, baseError, searchParams, autoDraftDirty, saving, publishing, validating, autoScheduling, embedded, dashboardModal]);

  const openSetupAt = (target:{turno:TurnoId;day:number}|null) => {
    if (saving || publishing || validating || autoScheduling || baseLoading || baseError) return;
    if (autoDraftDirty) {
      warning("Guarde o rascunho primeiro", "A alteração dos tempos ou salas recarrega o quadro. Guarde a edição antes de configurar.");
      return;
    }
    setupTriggerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setTimeSetupTarget(target);
    setShowWizard(true);
  };
  const openSetup = () => openSetupAt(null);
  const prepareSubjectTime=(aula:SchedulerAula,dayName:string)=>{
    const janela=normalizarJanela(aula.janelaHorario);
    if(!turnoId||janela==="turno_da_turma")return null;
    if(janela==="sabado")return {label:"Preparar tempos de sábado",onClick:()=>openSetupAt({turno:turnoId,day:6})};
    if(!janelaTurno)return null;
    const targetDay=DIAS_SEMANA.indexOf(dayName)+1;
    return {label:janelaTurno==="tarde"?"Preparar tempos da tarde":"Preparar tempos da manhã",onClick:()=>openSetupAt({turno:janelaTurno,day:targetDay||1})};
  };
  const onSetupBusy = useCallback((busy: boolean) => {
    setupBusyRef.current = busy; setSetupBusy(busy);
  }, []);
  const closeSetup = () => {
    if (setupBusyRef.current) return;
    setShowWizard(false);
    setTimeSetupTarget(null);
    if (!embedded && !dashboardModal && searchParams?.get("configurar") === "1" && pathname) {
      const query = new URLSearchParams(searchParams.toString()); query.delete("configurar");
      router.replace(pathname + (query.size ? `?${query.toString()}` : ""), { scroll:false });
    }
    invalidateSetupStateCache(escolaId);
    if(escolaParam!==escolaId) invalidateSetupStateCache(escolaParam);
    refreshBaseData();
    if (turmaId) refreshTurmaData();
    if(inlineContext)onUpdated?.();
  };


  useEffect(() => {
    if (!escolaId || !turmaId) return;
    if(revisionMode&&!yearId){if(!baseLoading)setVersionError("Não foi possível identificar o ano lectivo da turma.");return;}
    setHorarioStatus("sem_horario");
    const key = `horarios:versao:${escolaId}:${turmaId}`;
    setVersion(null);
    setVersionError(null);
    setHasSavedDraft(false);
    setRevisionStale(false);setRevisionState(null);
    let active = true;
    const controller = new AbortController();
    if(revisionMode&&yearId){
      void readTimetableEditor({schoolId:escolaId,turmaId,yearId},controller.signal).then(snapshot=>{
        if(!active)return;
        setRevisionState({scope:revisionReadScope,snapshot});
        setVersion({scope:versionScope,id:timetableSource(snapshot)});
        setHorarioStatus(snapshot.official_id?"publicado":snapshot.draft_id?"rascunho":"sem_horario");
        setPublishedAtInfo({scope:versionScope,at:snapshot.versions?.find(v=>v.status==="publicada")?.publicado_em??null});
        setHasSavedDraft(!!snapshot.official_id&&!!snapshot.draft_id&&timetableSource(snapshot)===snapshot.draft_id);
      }).catch(err=>{if(active)setVersionError(err instanceof Error?err.message:"Quadro indisponível.");});
      return ()=>{active=false;controller.abort();};
    }
    fetch(`/api/secretaria/turmas/${turmaId}/horario/versao?escola_id=${encodeURIComponent(escolaId)}`, { cache: "no-store", signal: controller.signal })
      .then(async (res) => {
        const json = await res.json();
        if (!active) return;
        if (!res.ok || !json?.ok) throw new Error(json?.error || "Não foi possível consultar o horário.");
        if(inlineContext&&json.versao_publicada_id){setVersionError("O horário já foi publicado. Volte às turmas e actualize.");setTurmas(prev=>prev.map(t=>t.id===turmaId?{...t,horario_status:"publicado"}:t));return;}
        const versaoPreferida = json.versao_edicao_id ?? json.versao_publicada_id ?? json.versao_id;
        if (["sem_horario", "rascunho", "publicado"].includes(json.horario_status)) {
          setHorarioStatus(json.horario_status as TimetablePublicationState);
        }
        setHasSavedDraft(Boolean(json.tem_rascunho_nao_publicado));
        setPublishedAtInfo({scope:versionScope,at:Array.isArray(json.versoes)?json.versoes.find((v:any)=>v?.status==="publicada")?.publicado_em??null:null});
        setVersion({ scope: versionScope, id: versaoPreferida ?? null });
        if (versaoPreferida) {
          try { window.sessionStorage.setItem(key, versaoPreferida); } catch {}
        }
      })
      .catch((err) => {
        if (!active) return;
        setVersionError(err instanceof Error ? err.message : "Não foi possível consultar o horário.");
      });

    return () => {
      active = false;
      controller.abort();
    };
  }, [escolaId, turmaId, versionScope, revisionMode, yearId, revisionReadScope, baseLoading]);

  useEffect(() => {
    if (embedded || dashboardModal || baseLoading || baseError) return;
    if (turmas.length === 0) return;
    const turmaIdFromQuery = searchParams?.get("turmaId") ?? null;
    if (!initialQueryApplied.current) {
      initialQueryApplied.current = true;
      if (turmaIdFromQuery && turmas.some((turma) => turma.id === turmaIdFromQuery)) setTurmaId(turmaIdFromQuery);
    }
  }, [searchParams, turmas, baseLoading, baseError, embedded, dashboardModal]);

  const loadCurriculoDisciplinas = useCallback(async (targetCursoId: string, options?: { force?: boolean }) => {
    const cached = curriculoDataCacheRef.current.get(targetCursoId);
    if (cached && !options?.force) {
      setCurriculoClasses(cached.classes);
      setCurriculoDisciplinas(cached.disciplinas);
      setCurriculoSelectedId((prev) => {
        if (prev && cached.disciplinas.some((disc) => disc.id === prev)) return prev;
        return cached.disciplinas[0]?.id ?? null;
      });
      return cached.disciplinas;
    }

    const normalize = (value: string) =>
      value
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .toLowerCase();
    const parseClassNumber = (value: string) => {
      const match = value.match(/(\d{1,2})/);
      return match ? Number(match[1]) : null;
    };
    const currentTurmaClassId = turmas.find((turma) => turma.id === turmaId)?.classe_id ?? null;

    const [disciplinasJson, padroesJson] = await Promise.all([
      fetch(`/api/escolas/${escolaId}/disciplinas?curso_id=${targetCursoId}&limit=500`, {
        cache: "no-store",
      }).then((res) => res.json()),
      fetch(`/api/escolas/${escolaId}/curriculo/padroes?curso_id=${targetCursoId}`, {
        cache: "no-store",
      }).then((res) => res.json()),
    ]);

    const rows = Array.isArray(disciplinasJson?.data) ? disciplinasJson.data : [];
    const presetMap = new Map<string, number>();
    const presetItems = Array.isArray(padroesJson?.items) ? padroesJson.items : [];
    for (const item of presetItems) {
      const classNum = parseClassNumber(item.grade_level ?? "");
      if (!classNum) continue;
      const key = `${classNum}:${normalize(item.name ?? "")}`;
      presetMap.set(key, Number(item.weekly_hours) || 0);
    }

    const classMap = new Map<string, string>();
    rows.forEach((row: any) => {
      if (row.classe_id) {
        classMap.set(row.classe_id, row.classe_nome ?? row.classe_id);
      }
    });
    const classes = Array.from(classMap.entries()).map(([id, nome]) => ({ id, nome }));

    const disciplinaGroups = new Map<string, any[]>();
    rows.forEach((item: any) => {
      const key = item.disciplina_id ?? item.nome ?? item.id;
      const bucket = disciplinaGroups.get(key) ?? [];
      bucket.push(item);
      disciplinaGroups.set(key, bucket);
    });

    const statusWeight = (status?: string | null) => {
      if (status === "draft") return 3;
      if (status === "published") return 2;
      return 1;
    };

    const disciplinaList: CurriculoDisciplinaItem[] = [];
    disciplinaGroups.forEach((items) => {
      const preferredByClass = new Map<string, any>();
      items.forEach((item: any) => {
        const classKey = item.classe_id ?? "__no_class__";
        const current = preferredByClass.get(classKey);
        if (!current) {
          preferredByClass.set(classKey, item);
          return;
        }
        const currentWeight = statusWeight(current.curriculo_status);
        const nextWeight = statusWeight(item.curriculo_status);
        if (nextWeight > currentWeight) {
          preferredByClass.set(classKey, item);
        }
      });

      const preferredItems = Array.from(preferredByClass.values());
      const primary =
        preferredItems.find((item: any) => item.classe_id === currentTurmaClassId) ??
        preferredItems[0] ??
        items[0];
      const matrixIds = preferredItems.map((item: any) => item.id).filter(Boolean);
      const classIds = preferredItems.map((item: any) => item.classe_id).filter(Boolean);
      const matrixByClass: Record<string, string[]> = {};
      preferredItems.forEach((item: any) => {
        if (!item.classe_id || !item.id) return;
        matrixByClass[item.classe_id] = matrixByClass[item.classe_id] || [];
        matrixByClass[item.classe_id].push(item.id);
      });
      const classNum = parseClassNumber(primary.classe_nome ?? "");
      const baseKey = classNum ? `${classNum}:${normalize(primary.nome ?? "")}` : null;
      const baseWeeklyHours = baseKey ? presetMap.get(baseKey) ?? null : null;
      disciplinaList.push({
        id: primary.disciplina_id ?? primary.id,
        nome: primary.nome ?? "Disciplina",
        codigo: primary.sigla ?? primary.codigo ?? "",
        carga_horaria_semanal: primary.carga_horaria_semanal ?? 0,
        base_weekly_hours: baseWeeklyHours,
        classificacao: primary.classificacao ?? null,

        grupo_opcao_turma: primary.grupo_opcao_turma ?? null,
        periodos_ativos: primary.periodos_ativos ?? null,
        entra_no_horario: primary.entra_no_horario ?? true,
        is_avaliavel: primary.is_avaliavel ?? true,
        conta_para_media_med: primary.conta_para_media_med ?? true,
        avaliacao_mode_key: primary.avaliacao_mode ?? null,
        avaliacao_disciplina_id: primary.avaliacao_disciplina_id ?? null,
        area: primary.area ?? null,
        is_core: primary.is_core ?? null,
        matrix_ids: matrixIds,
        class_ids: classIds,
        matrix_by_class: matrixByClass,
      });
    });

    disciplinaList.sort((a, b) => a.nome.localeCompare(b.nome));
    curriculoDataCacheRef.current.set(targetCursoId, { disciplinas: disciplinaList, classes });
    setCurriculoClasses(classes);
    setCurriculoDisciplinas(disciplinaList);
    setCurriculoSelectedId((prev) => {
      if (prev && disciplinaList.some((disc) => disc.id === prev)) return prev;
      return disciplinaList[0]?.id ?? null;
    });
    return disciplinaList;
  }, [escolaId, turmaId, turmas]);

  useEffect(() => {
    const targetCursoId = turmas.find((turma) => turma.id === turmaId)?.curso_id;
    if ((!curriculoModalOpen && !hasMissingLoadInAulas) || !targetCursoId || !escolaId) return;
    const timer = window.setTimeout(() => {
      loadCurriculoDisciplinas(targetCursoId).catch(() => null);
    }, curriculoModalOpen ? 0 : 300);
    return () => {
      window.clearTimeout(timer);
    };
  }, [curriculoModalOpen, escolaId, turmaId, turmas, hasMissingLoadInAulas, loadCurriculoDisciplinas]);

  const turmaOptions = useMemo(() => {
    if (contextualTurmas.length === 0) {
      return [{ value: "", label: "Sem turmas" }];
    }
    return [
      { value: "", label: "Selecione uma turma" },
      ...contextualTurmas.map((turma) => ({
        value: turma.id,
        label: formatHorarioTurmaNome(turma),
      })),
    ];
  }, [contextualTurmas]);



  const loadCurriculoStatus = useCallback(async () => {
    if (!escolaParam) return [] as CurriculoStatusItem[];
    const res = await fetch(`/api/escola/${escolaParam}/admin/curriculo/status`, { cache: "no-store" });
    const json = await res.json().catch(() => null);
    if (!res.ok || json?.ok === false) {
      throw new Error(json?.error || "Falha ao carregar status do currículo.");
    }
    const rows = Array.isArray(json?.curriculos) ? json.curriculos : [];
    setCurriculoStatusRows(rows);
    return rows as CurriculoStatusItem[];
  }, [escolaParam]);

  useEffect(() => {
    if (disciplinasLoading || disciplinasError || !selectedTurma?.curso_id || !selectedTurma?.classe_id) return;
    loadCurriculoStatus().catch(() => null);
  }, [loadCurriculoStatus, selectedTurma?.classe_id, selectedTurma?.curso_id, disciplinasLoading, disciplinasError]);

  const selectedCurriculoStatus = useMemo(() => {
    if (!selectedTurma?.curso_id || !selectedTurma?.classe_id) return null;
    return curriculoStatusRows.find(
      (row) => row.curso_id === selectedTurma.curso_id && row.classe_id === selectedTurma.classe_id
    ) ?? null;
  }, [curriculoStatusRows, selectedTurma?.classe_id, selectedTurma?.curso_id]);

  const hasCurriculoDraft = selectedCurriculoStatus?.status === "draft";

  const aulasWithAllocations = useMemo(() => {
    if (!aulas.length) return [];
    const counts: Record<string, number> = {};
    for (const value of Object.values(grid)) {
      if (!value) continue;
      counts[value] = (counts[value] || 0) + 1;
    }
    return aulas.map((aula) => ({
      ...aula,
      temposAlocados: counts[aula.id] ?? 0,
    }));
  }, [aulas, grid]);

  const horariosDisponiveis = slots;
  const missingLoad = useMemo(() => aulasWithAllocations.filter((aula) => aula.missingLoad), [aulasWithAllocations]);
  const missingLoadCount = missingLoad.length;
  const isLoading = baseLoading || turmaLoading;
  const showOfflineStatus = isMounted && !online;
  const totalDias = useMemo(() => {
    const unique = new Set(Object.keys(slotLookup).map((key) => key.split("-")[0]));
    return unique.size || 5;
  }, [slotLookup]);
  const temposAulaCount = useMemo(
    () => (horariosDisponiveis ?? []).filter((slot) => slot.tipo !== "intervalo").length,
    [horariosDisponiveis]
  );
  const totalSlots = Object.entries(slotLookup).filter(([key]) => (horariosDisponiveis ?? []).some((slot) => slot.tipo === "aula" && key.endsWith(`-${slot.id}`))).length;
  const filledSlots = useMemo(
    () => Object.values(grid).filter((value) => Boolean(value)).length,
    [grid]
  );
  const canPublicar = (!inlineContext||horarioStatus!=="publicado") && !!selectedTurma && !isLoading && !baseError && !turmaError && !versionError && versionReady && online && !saving && !publishing && !validating && filledSlots > 0;
  const publicationLine=timetablePublicationLine({status:horarioStatus,publishedAt:publishedAtInfo?.scope===versionScope?publishedAtInfo.at:null,hasUnpublishedChanges:hasSavedDraft||autoDraftDirty,draftSaved:hasSavedDraft});
  const nextTurmaToPublish=contextualTurmas.find(t=>t.id!==turmaId&&(t.horario_status==="rascunho"||t.horario_status==="sem_horario"))??null;
  const totalCarga = useMemo(
    () => aulasWithAllocations.reduce((acc, aula) => acc + (aula.temposTotal || 0), 0),
    [aulasWithAllocations]
  );
  const excessoCarga = Math.max(0, totalCarga - totalSlots);
  const allCurriculoAtMed = useMemo(
    () =>
      curriculoDisciplinas.length > 0 &&
      curriculoDisciplinas.every((disc) => {
        if (disc.base_weekly_hours === null || disc.base_weekly_hours === undefined) return true;
        return Number(disc.base_weekly_hours) === Number(disc.carga_horaria_semanal ?? 0);
      }),
    [curriculoDisciplinas]
  );
  useEffect(() => {
    const targetCursoId = selectedTurma?.curso_id;
    if (excessoCarga <= 0 || !targetCursoId || !escolaId) return;
    const timer = window.setTimeout(() => {
      loadCurriculoDisciplinas(targetCursoId).catch(() => null);
    }, 300);
    return () => {
      window.clearTimeout(timer);
    };
  }, [escolaId, excessoCarga, loadCurriculoDisciplinas, selectedTurma?.curso_id]);
  const turnoLabel = useMemo(() => {
    const turno = selectedTurma?.turno?.toString().toUpperCase() ?? "";
    if (turno === "M") return "manhã";
    if (turno === "T") return "tarde";
    if (turno === "N") return "noite";
    return "turno";
  }, [selectedTurma?.turno]);
  const disciplinasCompletas = useMemo(
    () => aulasWithAllocations.filter((aula) => !aula.missingLoad && aula.temposTotal>0 && aula.temposAlocados===aula.temposTotal).length,
    [aulasWithAllocations]
  );
  const disciplinasPendentes = useMemo(
    () =>
      aulasWithAllocations.filter(
        (aula) => aula.missingLoad || aula.temposAlocados !== aula.temposTotal
      ),
    [aulasWithAllocations]
  );
  const conflitosCount = Object.keys(conflictSlots).length;
  const missingLoadSuggestions = useMemo(
    () =>
      missingLoad.map((aula) => {
        const curriculo = curriculoDisciplinas.find((disc) => disc.id === aula.id);
        return {
          ...aula,
          suggestedHours: curriculo?.base_weekly_hours ?? null,
          currentHours: curriculo?.carga_horaria_semanal ?? 0,
        };
      }),
    [curriculoDisciplinas, missingLoad]
  );
  const professorLoad = useMemo(() => {
    const map = new Map<string, { id: string; nome: string; count: number }>();
    for (const aula of aulasWithAllocations) {
      if (!aula.professorId) continue;
      const entry = map.get(aula.professorId) || {
        id: aula.professorId,
        nome: aula.professor || "Professor",
        count: 0,
      };
      entry.count += aula.temposAlocados;
      map.set(aula.professorId, entry);
    }
    return Array.from(map.values()).sort((a, b) => b.count - a.count);
  }, [aulasWithAllocations]);
  const salaLoad = useMemo(() => {
    const map = new Map<string, { id: string; nome: string; count: number }>();
    for (const aula of aulasWithAllocations) {
      if (!aula.salaId) continue;
      const sala = salas.find((item) => item.id === aula.salaId);
      const entry = map.get(aula.salaId) || {
        id: aula.salaId,
        nome: sala?.nome ?? `Sala ${aula.salaId.slice(0, 4)}`,
        count: 0,
      };
      entry.count += aula.temposAlocados;
      map.set(aula.salaId, entry);
    }
    return Array.from(map.values()).sort((a, b) => b.count - a.count);
  }, [aulasWithAllocations, salas]);
  const overloadProfessores = professorLoad.filter((item) => item.count >= 16);
  const overloadSalas = salaLoad.filter((item) => item.count >= 20);

  const mapTurnoId = (turno?: string | null) => {
    const normalized = turno?.toString().toUpperCase();
    if (normalized === "M") return "matinal";
    if (normalized === "T") return "tarde";
    if (normalized === "N") return "noite";
    return "matinal";
  };

  const maxSlotsPerDayForTurno = useMemo(() => {
    const normalized = selectedTurma?.turno?.toString().toUpperCase() ?? "M";
    if (normalized === "N") return 7;
    return 8;
  }, [selectedTurma?.turno]);

  const requiredSlotsPerDay = useMemo(() => {
    if (totalDias <= 0) return temposAulaCount;
    return Math.max(temposAulaCount, Math.ceil(totalCarga / totalDias));
  }, [totalCarga, totalDias, temposAulaCount]);

  const targetSlotsPerDay = useMemo(
    () => Math.min(requiredSlotsPerDay, maxSlotsPerDayForTurno),
    [maxSlotsPerDayForTurno, requiredSlotsPerDay]
  );

  const canCompressSameTurn = targetSlotsPerDay > temposAulaCount;
  const compressionLimitReached = requiredSlotsPerDay > maxSlotsPerDayForTurno;
  const weeklyCapacityAfterCompression = totalDias * targetSlotsPerDay;
  const remainingOverflowAfterCompression = Math.max(0, totalCarga - weeklyCapacityAfterCompression);

  const handleAutoAdjustSlots = async () => {
    if (!escolaId || !selectedTurma) return;
    if (!canCompressSameTurn) return;
    try {
      setAdjustingSlots(true);
      const res = await fetch(`/api/escolas/${escolaId}/horarios/slots`);
      const json = await res.json().catch(() => null);
      if (!res.ok || json?.ok === false) {
        throw new Error(json?.error || "Falha ao carregar slots.");
      }

      const slots = Array.isArray(json?.items) ? json.items : [];
      const turnoId = mapTurnoId(selectedTurma.turno ?? "M");
      const slotsDoTurno = slots.filter((slot: any) => slot.turno_id === turnoId);
      const slotsByDay = new Map<number, any[]>();
      slotsDoTurno.forEach((slot: any) => {
        const dia = Number(slot.dia_semana);
        if (!slotsByDay.has(dia)) slotsByDay.set(dia, []);
        slotsByDay.get(dia)!.push(slot);
      });

      const newSlots: Array<{
        turno_id: string;
        dia_semana: number;
        ordem: number;
        inicio: string;
        fim: string;
        is_intervalo: boolean;
      }> = [];

      slotsByDay.forEach((daySlots, day) => {
        const sorted = [...daySlots].sort((a, b) => a.ordem - b.ordem);
        const aulasExistentes = sorted.filter((slot) => !slot.is_intervalo).length;
        if (aulasExistentes >= targetSlotsPerDay) return;
        const lastSlot = sorted[sorted.length - 1];
        const [startH, startM] = String(lastSlot.inicio).split(":").map(Number);
        const [endH, endM] = String(lastSlot.fim).split(":").map(Number);
        const startMinutes = startH * 60 + startM;
        const endMinutes = endH * 60 + endM;
        const duration = Math.max(30, endMinutes - startMinutes);
        let currentEnd = endMinutes;
        let currentOrder = Number(lastSlot.ordem);
        let remaining = targetSlotsPerDay - aulasExistentes;

        while (remaining > 0) {
          currentOrder += 1;
          const nextStart = currentEnd;
          const nextEnd = currentEnd + duration;
          const pad = (value: number) => String(value).padStart(2, "0");
          const inicio = `${pad(Math.floor(nextStart / 60))}:${pad(nextStart % 60)}`;
          const fim = `${pad(Math.floor(nextEnd / 60))}:${pad(nextEnd % 60)}`;
          newSlots.push({
            turno_id: turnoId,
            dia_semana: day,
            ordem: currentOrder,
            inicio,
            fim,
            is_intervalo: false,
          });
          currentEnd = nextEnd;
          remaining -= 1;
        }
      });

      if (newSlots.length === 0) {
        rawToast({ variant: "info", title: "Slots já estão no limite." });
        return;
      }

      const saveRes = await fetch(`/api/escolas/${escolaId}/horarios/slots`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ slots: newSlots }),
      });
      const saveJson = await saveRes.json().catch(() => null);
      if (!saveRes.ok || saveJson?.ok === false) {
        throw new Error(formatSlotSaveError(saveJson));
      }

      success(`Slots ajustados para ${targetSlotsPerDay} aulas/dia no mesmo turno.`);
      if (Array.isArray(saveJson?.items)) {
        setRawSlots((prev) => {
          const merged = new Map(prev.map((slot) => [slot.id, slot]));
          for (const slot of saveJson.items) {
            if (!slot?.id) continue;
            merged.set(slot.id, slot);
          }
          return Array.from(merged.values());
        });
      } else {
        refreshBaseData();
      }
    } catch (e: any) {
      error(e?.message || "Falha ao ajustar slots.");
    } finally {
      setAdjustingSlots(false);
    }
  };


  const switchTurma = async (nextTurmaId: string | null) => {
    if(nextTurmaId&&pendingIds&&!contextualTurmas.some(t=>t.id===nextTurmaId))return;
    if (nextTurmaId === turmaId || writeLock.current || confirmationLock.current || recovering || teacherResolution || roomResolution || shiftResolution || loadResolution || eligibilityResolution || windowResolution || quickBusy || saving || publishing || validating || autoScheduling || adjustingSlots || autoConfiguring || publishingCurriculo || revertingAll || historyLoading || showWizard || modalClosingRef.current) return;
    if (autoDraftDirty) {
      modalClosingRef.current = true;
      try {
        if(revisionMode){if(!persistence.durable){warning("Aguarde a gravação","O rascunho ainda não foi confirmado neste dispositivo.");return;} }
        else if (!(await confirm({ title: "Alterações por guardar", message: "Pretende sair sem guardar as alterações deste horário?", confirmLabel: "Sair sem guardar" }))) return;
      }
      finally { modalClosingRef.current = false; }
    }
    setAutoDraftDirty(false); setValidated(false); setUndoStack([]); setRedoStack([]); setImportOpen(false); setCopyOpen(false);  setHistoryOpen(false); setVersionHistory([]); setCurriculoModalOpen(false);
    generatedResources.current={scope:"",rows:new Map()};
    setAutoProposalSummary(null); setConflictSlots({}); setConflictReasons({}); setSaveError(null);
    regenerateAfterRefresh.current=null;
    setVersion(null); setRevisionState(null); setRevisionStale(false); setRecoveredGrid(null); setPending([]); setGenerationIssue(null); setHasSavedDraft(false); setVersionError(null); setHorarioStatus("sem_horario");
    setPublishedAtInfo(null); setAcceptedProposal(null); setPublishedProof(null); setPreviewProfessor(false);
    if (nextTurmaId && !turmaId) editorTriggerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (embedded && nextTurmaId === null) { onClose?.(); return; }
    setTurmaId(nextTurmaId);
  };
  const editGrid = (next: Record<string,string|null>, resources = generatedResources.current) => {
    if(writeLock.current||confirmationLock.current||(revisionMode&&!persistence.ready))return;
    if (JSON.stringify(next) === JSON.stringify(grid) && resources===generatedResources.current) return;
    const snapshot={grid:{...grid},resources:{scope:versionScope,rows:new Map(buildLocalLessons(grid).map(item=>[`${item.slot_id}:${item.disciplina_id}`,{professor_id:item.professor_id,sala_id:item.sala_id,aula_conjunta_turma_id:item.aula_conjunta_turma_id??null}]))}};
    setUndoStack(prev=>[...prev.slice(-49), snapshot]); setRedoStack([]);
    generatedResources.current=resources;
    setGrid(next); setConflictSlots({}); setConflictReasons({}); setValidated(false);
    setAutoDraftDirty(true); setAutoProposalSummary(null); setPending([]); setGenerationIssue(null); setPublishedProof(null); setPreviewProfessor(false);
  };
  const openHistory=async()=>{
    if(!turmaId||historyLoading)return;
    setHistoryOpen(true);setHistoryLoading(true);setHistoryError(null);setVersionHistory([]);
    try{
      if(revisionMode&&yearId){
        const data=await readTimetableEditor({schoolId:escolaId,turmaId,yearId});
        if(!Array.isArray(data.versions))throw new Error("Histórico indisponível.");
        setVersionHistory(data.versions);
      }else{
        const res=await fetch(`/api/secretaria/turmas/${turmaId}/horario/versao?escola_id=${encodeURIComponent(escolaId)}`,{cache:"no-store"});
        const json=await res.json().catch(()=>({}));
        if(!res.ok||!json.ok||!Array.isArray(json.versoes))throw new Error(json.error||"Não foi possível consultar o histórico.");
        setVersionHistory(json.versoes);
      }
    }catch(e){setHistoryError(e instanceof Error?e.message:"Falha na consulta.");}finally{setHistoryLoading(false);}
  };
  const copyCandidates = turmas.filter(t=>t.id!==turmaId && t.horario_status==="publicado" && !!selectedTurma?.curso_id && !!selectedTurma?.classe_id && !!selectedTurma?.ano_letivo_id && t.curso_id===selectedTurma.curso_id && t.classe_id===selectedTurma.classe_id && t.ano_letivo_id===selectedTurma.ano_letivo_id && t.turno===selectedTurma.turno);
  const copyHorario = async (sourceId:string) => {
    if(!sourceId || !copyCandidates.some(t=>t.id===sourceId) || !selectedTurma?.ano_letivo_id || !turmaId || !online || autoScheduling || saving || publishing || validating)return;
    setAutoScheduling(true);
    try{
      let next:Record<string,string|null>;
      if(revisionMode&&yearId)next=await copyTimetableDistribution({schoolId:escolaId,turmaId,yearId},sourceId,slotLookup,aulas.map(a=>a.id));
      else{
        const params=new URLSearchParams({turma_id:sourceId,ano_letivo_id:selectedTurma.ano_letivo_id});
        const res=await fetch(`/api/escolas/${escolaId}/horarios/quadro?${params}`,{cache:"no-store"});
        const json=await res.json().catch(()=>({}));
        if(!res.ok||!json.ok||!json.versao_id||!Array.isArray(json.items)||!json.items.length)throw new Error(json.error||"A turma de origem não tem um horário publicado.");
        next=mapCopiedDistribution(json.items,slotLookup,aulas.map(a=>a.id));
      }
      editGrid(next,{scope:versionScope,rows:new Map()});setCopyOpen(false);
      success("Distribuição copiada","Reveja e publique quando estiver pronto.");
    }catch(e){error(e instanceof Error?e.message:"Não foi possível copiar o horário.");}finally{setAutoScheduling(false);}
  };
  const undoGrid = () => {
    if(writeLock.current||confirmationLock.current||(revisionMode&&!persistence.ready))return;
    const previous = undoStack[undoStack.length - 1]; if (!previous) return;
    const snapshot={grid:{...grid},resources:{scope:versionScope,rows:new Map(buildLocalLessons(grid).map(item=>[`${item.slot_id}:${item.disciplina_id}`,{professor_id:item.professor_id,sala_id:item.sala_id,aula_conjunta_turma_id:item.aula_conjunta_turma_id??null}]))}};
    setUndoStack(prev=>prev.slice(0,-1)); setRedoStack(prev=>[...prev.slice(-49), snapshot]);
    generatedResources.current=previous.resources;
    setGrid(previous.grid); setConflictSlots({}); setConflictReasons({}); setValidated(false); setAutoDraftDirty(true); setAutoProposalSummary(null);
  };
  const redoGrid = () => {
    if(writeLock.current||confirmationLock.current||(revisionMode&&!persistence.ready))return;
    const next = redoStack[redoStack.length - 1]; if (!next) return;
    const snapshot={grid:{...grid},resources:{scope:versionScope,rows:new Map(buildLocalLessons(grid).map(item=>[`${item.slot_id}:${item.disciplina_id}`,{professor_id:item.professor_id,sala_id:item.sala_id,aula_conjunta_turma_id:item.aula_conjunta_turma_id??null}]))}};
    setRedoStack(prev=>prev.slice(0,-1)); setUndoStack(prev=>[...prev.slice(-49), snapshot]);
    generatedResources.current=next.resources;
    setGrid(next.grid); setConflictSlots({}); setConflictReasons({}); setValidated(false); setAutoDraftDirty(true); setAutoProposalSummary(null);
  };

  const handleClearQuadro = async () => {
    if (!turmaId || !versionReady || saving || publishing || validating) return;
    const ok = await confirm({title:"Limpar quadro em edição",message:"Os tempos serão limpos apenas no editor. O horário oficial mantém-se. Pode desfazer a operação.",confirmLabel:"Limpar quadro",variant:"danger"});
    if (ok) editGrid({});
  };

  const handleDownloadPdf = async () => {
    if (!selectedTurma || !horariosDisponiveis || horariosDisponiveis.length === 0) {
      error("Selecione uma turma e configure os horários.");
      return;
    }

    try {
      setDownloadingPdf(true);
      await downloadHorarioTurmaPdf({ escolaId, turma: { id: selectedTurma.id } });
    } catch (e: any) {
      error(e?.message || "Falha ao gerar PDF.");
    } finally {
      setDownloadingPdf(false);
    }
  };

  const handlePrint = () => {
    if (!selectedTurma || horarioStatus !== "publicado") return;
    const href = `/api/secretaria/turmas/${encodeURIComponent(selectedTurma.id)}/horario/pdf?inline=1`;
    window.open(href, "_blank", "noopener,noreferrer");
  };

  const buildLocalLessons=(nextGrid:Record<string,string|null>)=>{
    // The timetable has its own optional teacher attribution.
    // Never infer professor_id from academic turma-disciplina assignments:
    // doing so can prevent publishing an otherwise valid grid.
    const existingBySlotAndDiscipline = new Map(
      existingAssignments.map((item) => [`${item.slot_id}:${item.disciplina_id}`, item])
    );
    return Object.entries(nextGrid)
      .map(([slotKey, disciplinaId]) => ({ slotKey, disciplinaId }))
      .filter(({ slotKey, disciplinaId }) => disciplinaId && slotLookup[slotKey])
      .map(({ slotKey, disciplinaId }) => {
        const slotId = slotLookup[slotKey];
        const previous = existingBySlotAndDiscipline.get(`${slotId}:${disciplinaId}`);
        const proposed = generatedResources.current.scope===versionScope ? generatedResources.current.rows.get(`${slotId}:${disciplinaId}`) : undefined;
        const salaId = selectedTurma?.sala
          ? salas.find((sala) => sala.nome === selectedTurma.sala)?.id ?? null
          : null;
        return {
          slot_id: slotId,
          disciplina_id: disciplinaId as string,
          professor_id: proposed ? proposed.professor_id : previous?.professor_id ?? null,
          sala_id: proposed ? proposed.sala_id : previous ? previous.sala_id ?? null : salaId,
           aula_conjunta_turma_id: proposed && 'aula_conjunta_turma_id' in proposed ? proposed.aula_conjunta_turma_id ?? null : previous?.aula_conjunta_turma_id ?? null,
        };
      });

  };
  const recoverRevision=async()=>{
    if(!revisionMode||!persistence.ready||!turmaId||!yearId||!revisionSnapshot||recoveryLock.current||saving||publishing||validating||autoScheduling)return;
    recoveryLock.current=true;setRecovering(true);
    try{
      if(autoDraftDirty&&Object.entries(grid).some(([key,id])=>id&&!slotLookup[key]))throw new Error("Há alterações locais em tempos que já não estão disponíveis. Reveja a configuração antes de recuperar.");
      const local=autoDraftDirty?buildLocalLessons(grid):revisionSnapshot.items;
      const latest=await readTimetableEditor({schoolId:escolaId,turmaId,yearId});
      const recovered=recoverTimetableEdits(revisionSnapshot.items,local,latest);
      if(latest.revision!==revisionSnapshot.revision)setRevisionStale(true);
      if(recovered.conflicts.length&&!(await confirm({title:"Rever alterações concorrentes?",message:recovered.conflicts.length+" tempo(s) também foram alterados por outro responsável. Manter as suas alterações nesses tempos? As restantes alterações serão preservadas.",confirmLabel:"Manter as minhas alterações"})))return;
      if(recovered.removed.length&&!(await confirm({title:"Actualizar configuração?",message:recovered.removed.length+" aula(s) têm tempos, disciplinas ou salas que já não existem. Retirar apenas essas aulas da edição? O horário oficial não será alterado.",confirmLabel:"Recuperar quadro"})))return;
      const next=projectRecoveredGrid(recovered.items,slotLookup);
      generatedResources.current={scope:versionScope,rows:new Map(recovered.items.map(item=>[`${item.slot_id}:${item.disciplina_id}`,{professor_id:item.professor_id,sala_id:item.sala_id,aula_conjunta_turma_id:item.aula_conjunta_turma_id??null}]))};
      setRevisionState({scope:revisionReadScope,snapshot:latest});
      setVersion({scope:versionScope,id:timetableSource(latest)});
      setRecoveredGrid({scope:revisionReadScope,revision:latest.revision,nonce:++recoveryNonce.current,grid:next});
      setHorarioStatus(latest.official_id?"publicado":latest.draft_id?"rascunho":"sem_horario");
      setPublishedAtInfo({scope:versionScope,at:latest.versions?.find(v=>v.status==="publicada")?.publicado_em??null});
      setHasSavedDraft(!!latest.official_id&&!!latest.draft_id&&timetableSource(latest)===latest.draft_id);
      setRevisionStale(false);setVersionError(null);setSaveError(null);setAutoDraftDirty(recovered.dirty);setUndoStack([]);setRedoStack([]);setConflictSlots({});setConflictReasons({});setValidated(false);setPending([]);setGenerationIssue(null);
      if(!recovered.dirty&&recovered.removed.length)persistence.clearResolvedCheckpoint();
      success("Quadro actualizado","Reveja e publique quando estiver pronto.");
    }catch(err){setRevisionStale(true);setSaveError(err instanceof Error?err.message:"Não foi possível recuperar o quadro.");}
    finally{recoveryLock.current=false;setRecovering(false);}
  };
  const submitQuadro = async (
    nextGrid: Record<string, string | null>,
    mode: "draft" | "publish" | "validate",
    options?: { successTitle?: string; successMessage?: string; syncMissingTeachers?: boolean; automatic?:boolean; quiet?:boolean; onResult?:(result:{ok:boolean;conflicts:number})=>void }
  ): Promise<boolean> => {
    if(actorChanged||writeLock.current||confirmationLock.current||(revisionMode&&(!persistence.ready||!revisionSnapshot?.actor_id||!revisionSnapshot.school_id)))return false;
    if(inlineContext&&horarioStatus==="publicado"){error("O horário já está publicado. Volte às turmas.");return false;}
    if(inlineContext&&!online){error("Conecte-se para guardar ou publicar o horário.");return false;}
    if (!escolaId || !turmaId || !selectedTurma || !versionReady || recovering || teacherResolution || roomResolution || shiftResolution || loadResolution || eligibilityResolution || windowResolution || quickBusy || isLoading || baseError || turmaError || versionError || saving || publishing || validating || !turnoId || !Object.keys(slotLookup).length) return false;
    if (Object.entries(nextGrid).some(([key, id]) => id && !slotLookup[key])) {
      error("Existem aulas fora dos tempos configurados. Recarregue antes de guardar.");
      return false;
    }
    if (mode !== "draft" && !Object.values(nextGrid).some(Boolean)) {
      error("Adicione pelo menos uma aula antes de publicar.");
      return false;
    }

    const anoLetivoId = selectedTurma?.ano_letivo_id ?? selectedTurma?.session_id ?? null;
    if (!anoLetivoId) {
      const message = "Não foi possível identificar o ano letivo desta turma. Recarregue a turma e tente novamente.";
      setSaveError(message);
      error("Contexto incompleto", message);
      return false;
    }

    if(!online){if(!options?.automatic&&mode!=="draft")error("Conecte-se para publicar o horário.");return false;}
    writeLock.current=true;
    if (mode === "draft") setSaving(true);
    else if (mode === "validate") setValidating(true);
    else setPublishing(true);
    setSaveError(null);

    const items = buildLocalLessons(nextGrid);

    const scope={schoolId:revisionSnapshot?.school_id??escolaId,turmaId,yearId:anoLetivoId};
    const revisionWrite=revisionMode&&mode!=="validate"&&!options?.syncMissingTeachers;
    const payload = revisionWrite&&revisionSnapshot ? timetableRevisionPayload(scope,revisionSnapshot.revision,items,mode as "draft"|"publish",revisionSnapshot.actor_id) : {
      ano_letivo_id: anoLetivoId,
      versao_id: versaoId??undefined,
      turma_id: turmaId,
      items,
      mode,
      ...(inlineContext?{only_unpublished:true}:{}),
      ...(options?.syncMissingTeachers ? { sync_missing_teachers: true } : {}),
    };

    setGrid(() => nextGrid);

    try {
      let persistedRevision:TimetableRevision|null=null;
      let json:any,responseOk:boolean;
      if(revisionWrite){
        if(!revisionSnapshot)throw new Error("Recarregue a revisão antes de guardar.");
        persistedRevision=await saveTimetableRevision(scope,revisionSnapshot.revision,items,mode as "draft"|"publish",revisionSnapshot.actor_id);
        responseOk=true;
        json={ok:true,versao_id:timetableSource(persistedRevision)};
      }else{
        const res=await fetch(`/api/escolas/${escolaId}/horarios/quadro`,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(payload)});
        json=await res.json().catch(()=>({}));responseOk=res.ok;
      }

      if (!responseOk || !json?.ok) {
        options?.onResult?.({ok:false,conflicts:Array.isArray(json?.conflicts)?json.conflicts.length:0});
        setValidated(false);
        setSaveError(json?.error || "Falha ao guardar ou validar o quadro");
        if (json?.conflicts && Array.isArray(json.conflicts)) {
          const nextConflicts: Record<string, boolean> = {};
          const nextReasons: Record<string, string[]> = {};
          for (const conflict of json.conflicts) {
            const slotKey = Object.entries(slotLookup).find(([, id]) => id === conflict.slot_id)?.[0];
            if (slotKey) {
              nextConflicts[slotKey] = true;
              const reason = conflict.kind === "professor" ? "Professor ocupado" : conflict.kind === "sala" ? "Sala ocupada" : "Turma já possui aula neste tempo";
              nextReasons[slotKey] = Array.from(new Set([...(nextReasons[slotKey] ?? []), reason]));
            }
          }
          setConflictSlots(nextConflicts);
          setConflictReasons(nextReasons);
          const reasons = Array.from(new Set(Object.values(nextReasons).flat()));
          error(
            "Conflito de horário",
            `${json.conflicts.length} slot(s) em conflito${reasons.length ? `: ${reasons.join(", ")}` : "."} Os horários foram destacados.`
          );
        }
        if (json?.details?.missing?.length) {
          const nomes = json.details.missing
            .map((item: any) => item.disciplina || item.disciplina_nome)
            .filter(Boolean);
          error("Cargas horárias pendentes", nomes.length ? nomes.join(", ") : json?.error);
        }
        if (json?.details?.mismatch?.length) {
          const nomes = json.details.mismatch
            .map((item: any) => item.disciplina || item.disciplina_nome)
            .filter(Boolean);
          error("Distribuição incompleta", nomes.length ? nomes.join(", ") : json?.error);
        }
        return false;
      }

      setConflictSlots({});
      setConflictReasons({});
      if (mode === "validate") { options?.onResult?.({ok:true,conflicts:0}); setValidated(true); if(!options?.quiet)success("Validação concluída", "Nenhum conflito encontrado."); return true; }
      setAutoDraftDirty(false);
      setRecoveredGrid(null);if(!options?.automatic){setPending([]);setGenerationIssue(null);}
      generatedResources.current={scope:"",rows:new Map()};
      if(persistedRevision&&revisionSnapshot)setRevisionState({scope:revisionReadScope,snapshot:{...revisionSnapshot,...persistedRevision}});
      else if(revisionMode&&options?.syncMissingTeachers)refreshTurmaData();
      const persistedVersion = json?.versao_id;
      if (typeof persistedVersion === "string") {
        setVersion({ scope: versionScope, id: persistedVersion });
        window.sessionStorage.setItem(`horarios:versao:${escolaId}:${turmaId}`, persistedVersion);
      }
      setHasSavedDraft(mode === "draft" && horarioStatus === "publicado");
      const nextStatus = mode === "publish" || horarioStatus === "publicado" ? "publicado" : "rascunho";
      setHorarioStatus(nextStatus);
      setTurmas(prev=>prev.map(t=>t.id===turmaId?{...t,horario_status:nextStatus}:t));
      if(!options?.automatic)onUpdated?.();
      setValidated(mode === "publish"); if(mode==="publish"){setUndoStack([]);setRedoStack([]);}
      setAutoProposalSummary(null);
      if (mode === "publish" && Array.isArray(json?.warnings) && json.warnings.length > 0) {
        const publishWarnings = json.warnings as PublishWarning[];
        const warningDetails = publishWarnings
          .map((item) => {
            const count = Array.isArray(item?.details) ? item.details.length : 0;
            if (item?.code === "CARGA_HORARIA_MISSING") return `${count} disciplina(s) sem carga`;
            if (item?.code === "CARGA_HORARIA_MISMATCH") return `${count} disciplina(s) com distribuição divergente`;
            return item?.message || "Pendência no quadro";
          })
          .join(" | ");
        warning(
          "Referência curricular — informativo",
          warningDetails || "O horário foi publicado. A comparação curricular é informativa."
        );
      }
      if(!options?.automatic)success(
        options?.successTitle ?? (mode === "publish" ? "Quadro publicado." : "Quadro salvo."),
        options?.successMessage
          ?? (options?.syncMissingTeachers ? `${json.synced_teachers ?? 0} tempo(s) preenchidos no rascunho. Valide os conflitos e publique quando estiver correcto.` : mode === "publish"
            ? "Horário disponível para consulta."
            : "Rascunho guardado. O horário publicado não foi alterado.")
      );
      return true;
    } catch (err) {
      options?.onResult?.({ok:false,conflicts:0});
      if(err instanceof TimetableEditorError&&err.code==="STALE_REVISION")setRevisionStale(true);
      const message = err instanceof Error ? err.message : "Falha ao salvar quadro";
      if(err instanceof TimetableEditorError)setGenerationIssue({code:err.code,message});
      setSaveError(message);
      if(!options?.automatic)error(message);
      return false;
    } finally {
      writeLock.current=false;
      if (mode === "draft") setSaving(false);
      else if (mode === "validate") setValidating(false);
      else setPublishing(false);
    }
  };

  const missingScheduledTeachers = existingAssignments.filter(row => !row.professor_id && aulas.some(aula => aula.id === row.disciplina_id && aula.professorId)).length;
  const canSyncMissingTeachers = horarioStatus === "publicado" && !hasSavedDraft && !autoDraftDirty
    && missingScheduledTeachers > 0 && online && !isLoading && !saving && !publishing && !validating
    && !autoScheduling && !baseError && !turmaError && !versionError && Boolean(versaoId);
  const handleSyncMissingTeachers = async () => {
    if (!canSyncMissingTeachers) return;
    if (!(await confirm({ title: "Sincronizar docentes?", message: "Preencher os tempos sem professor num rascunho?", confirmLabel: "Preparar rascunho" }))) return;
    await submitQuadro(grid, "draft", { syncMissingTeachers: true, successTitle: "Docentes sincronizados no rascunho" });
  };

  const handleSalvar = (nextGrid: Record<string, string | null>) => submitQuadro(nextGrid, "draft");
  const handlePublicar = async (nextGrid: Record<string, string | null>) => {
    if(writeLock.current||confirmationLock.current||(revisionMode&&!persistence.ready))return;
    if(!online){error("Conecte-se para publicar o horário.");return;}
    if(!Object.values(nextGrid).some(Boolean)){error("Adicione pelo menos uma aula antes de publicar.");return;}
    // Existing server validation first; conflicts it reports block the sheet.
    // An inconclusive validation never blocks: the sheet declares that the
    // server verifies cross-turma conflicts when publishing.
    const validation:{current:{ok:boolean;conflicts:number}|null}={current:null};
    await submitQuadro(nextGrid,"validate",{quiet:true,onResult:result=>{validation.current=result;}});
    if(validation.current&&!validation.current.ok&&validation.current.conflicts>0){warning("Conflitos por resolver","Resolva os conflitos assinalados no quadro antes de publicar.");return;}
    const nextLessons=buildLocalLessons(nextGrid);
    let diff:TimetablePublicationDiff|null=null;
    const officialId=revisionMode?revisionSnapshot?.official_id??null:null;
    if(officialId&&turmaId&&yearId){
      try{diff=diffTimetablePublication(await readTimetableVersionItems({schoolId:revisionSnapshot?.school_id??escolaId,turmaId,yearId},officialId),nextLessons);}
      catch{diff=null;}
    }else if(!officialId){
      diff=diffTimetablePublication(null,nextLessons);
    }
    const subjectNames=new Map<string,string>(aulas.map((aula):[string,string]=>[aula.id,aula.disciplina]));
    const teacherNames=new Map<string,string>(aulas.filter(aula=>aula.professorId&&aula.professor&&aula.professor!=="—").map((aula):[string,string]=>[aula.professorId as string,aula.professor]));
    const pendingLines:string[]=[];
    if(pending.length)pendingLines.push(`Pendências da geração por resolver: ${pending.length}.`);
    if(disciplinasPendentes.length)pendingLines.push(`Disciplinas com carga por completar: ${disciplinasPendentes.map(aula=>aula.disciplina).join(", ")}.`);
    const details=timetablePublicationImpactLines({diff,subjectNames,teacherNames,conflicts:conflitosCount,pending:pendingLines,serverValidated:validation.current?.ok===true}).join("\n");
    confirmationLock.current=true;
    let accepted=false;
    try{accepted=await confirm({title: "Publicar horário?",message: "O novo horário ficará disponível para professores e alunos.",details,confirmLabel: "Publicar horário"});}
    finally{confirmationLock.current=false;}
    if(!accepted){if(revisionMode)persistence.retry();return;}
    const published=await submitQuadro(nextGrid,"publish");
    if(!published)return;
    // Proof and next step only after the server confirmed publication.
    setPublishedProof({scope:versionScope});setShowPublishedDetails(false);setJointDraftFeedback(null);setPreviewProfessor(false);
    // Revalidate the publication date from the server; never invent it.
    setPublishedAtInfo({scope:versionScope,at:null});
    try{
      if(revisionMode&&turmaId&&yearId){
        const fresh=await readTimetableEditor({schoolId:escolaId,turmaId,yearId});
        setPublishedAtInfo({scope:versionScope,at:fresh.versions?.find(v=>v.status==="publicada")?.publicado_em??null});
      }else if(turmaId){
        const res=await fetch(`/api/secretaria/turmas/${turmaId}/horario/versao?escola_id=${encodeURIComponent(escolaId)}`,{cache:"no-store"});
        const json=await res.json().catch(()=>null);
        if(res.ok&&json?.ok&&Array.isArray(json.versoes))setPublishedAtInfo({scope:versionScope,at:json.versoes.find((v:any)=>v?.status==="publicada")?.publicado_em??null});
      }
    }catch{/* date stays undeclared until the next read */}
  };

  const handleAutoConfigurar = async (options?: { rerunAutoComplete?: boolean }) => {
    if (!escolaId || !turmaId || autoConfiguring || recovering) return;
    if(autoDraftDirty){warning("Guarde a edição antes de configurar as cargas.");return;}
    setAutoConfiguring(true);
    try {
      const res = await fetch(`/api/escolas/${escolaId}/horarios/cargas/auto`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ turma_id: turmaId, strategy: "preset_then_default", overwrite: false }),
      });
      const json = await res.json().catch(() => ({}));
      if (res.ok && json.ok) {
        success("Cargas preenchidas", `${json?.data?.updated ?? 0} disciplina(s) atualizadas.`);
        if (selectedTurma?.curso_id) {
          await loadCurriculoDisciplinas(selectedTurma.curso_id, { force: true }).catch(() => null);
        }
        if(options?.rerunAutoComplete&&Number(json?.data?.updated??0)>0)regenerateAfterRefresh.current={scope:versionScope,after:turmaRefreshToken};
        refreshTurmaData();
      } else {
        error(json?.error || "Falha ao configurar cargas");
      }
    } catch(err){error(err instanceof Error?err.message:"Não foi possível configurar as cargas.");}
    finally {
      setAutoConfiguring(false);
    }
  };

  const handleRevertAllToStandard = async () => {
    if (!escolaId || !selectedTurma?.curso_id) return;

    setRevertingAll(true);
    try {
      const sourceDisciplinas = curriculoDisciplinas.length > 0
        ? curriculoDisciplinas
        : await loadCurriculoDisciplinas(selectedTurma.curso_id);
      const mismatches = sourceDisciplinas.filter(
        (disc) => disc.base_weekly_hours !== null && disc.base_weekly_hours !== disc.carga_horaria_semanal
      );

      if (mismatches.length === 0) {
        success("Tudo em ordem", "Todas as disciplinas já estão no padrão do MED.");
        return;
      }

      await Promise.all(
        mismatches.flatMap((disc) =>
          disc.matrix_ids.map(async (matrixId) => {
            const res = await fetch(`/api/escolas/${escolaId}/disciplinas/${matrixId}`, {
              method: "PUT",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                carga_horaria_semanal: disc.base_weekly_hours,
                carga_horaria: disc.base_weekly_hours,
              }),
            });
            const json = await res.json().catch(() => null);
            if (!res.ok || json?.ok === false) {
              throw new Error(json?.error || `Falha ao atualizar ${disc.nome}.`);
            }
          })
        )
      );

      success("Currículo atualizado", "Todas as disciplinas foram redefinidas para o padrão do MED.");
      const loadByDisciplina = new Map<string, number>(
        mismatches
          .filter((disc) => typeof disc.base_weekly_hours === "number")
          .map((disc) => [disc.id, Number(disc.base_weekly_hours)])
      );
      setAulas((prev) =>
        prev.map((aula) => {
          const nextLoad = loadByDisciplina.get(aula.id);
          return nextLoad === undefined
            ? aula
            : { ...aula, temposTotal: nextLoad, missingLoad: nextLoad <= 0 };
        })
      );
      if (selectedCurriculoStatus) {
        setCurriculoStatusRows((prev) =>
          prev.map((row) =>
            row.id === selectedCurriculoStatus.id ? { ...row, status: "draft" } : row
          )
        );
      }
      await loadCurriculoDisciplinas(selectedTurma.curso_id, { force: true }).catch(() => null);
      refreshTurmaData();
    } catch (err) {
      error(err instanceof Error ? err.message : "Falha ao redefinir disciplinas.");
    } finally {
      setRevertingAll(false);
    }
  };

  const handlePublishCurriculo = async () => {
    if (!escolaParam || !selectedCurriculoStatus) return;
    setPublishingCurriculo(true);
    try {
      const buildPublishBody = (confirmNoRebuildWithExistingTurmas: boolean) => ({
        cursoId: selectedCurriculoStatus.curso_id,
        anoLetivoId: selectedCurriculoStatus.ano_letivo_id,
        version: selectedCurriculoStatus.version,
        rebuildTurmas: false,
        confirmNoRebuildWithExistingTurmas,
        bulk: true,
      });

      const impactDigest=await reviewCurriculumPublication(escolaParam,buildPublishBody(true),confirm);
      if(!impactDigest)return;
      let res = await fetch(`/api/escola/${escolaParam}/admin/curriculo/publish`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({...buildPublishBody(true),expectedImpactDigest:impactDigest}),
      });
      let json = await res.json().catch(() => null);
      if (json?.code === "CURRICULO_REBUILD_CONFIRM_REQUIRED") {
        const confirmed = await confirm({
          title: "Publicar sem reconstruir turmas",
          message: "Existem turmas já criadas para este curso. A publicação irá sincronizar as disciplinas sem reconstruí-las. Deseja continuar?",
          confirmLabel: "Sincronizar",
        });
        if (!confirmed) return;
        res = await fetch(`/api/escola/${escolaParam}/admin/curriculo/publish`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({...buildPublishBody(true),expectedImpactDigest:impactDigest}),
        });
        json = await res.json().catch(() => null);
      }

      if (!res.ok || json?.ok === false) {
        throw new Error(json?.error || "Falha ao aplicar as cargas a todas as turmas.");
      }

      success("Cargas aplicadas a todas as turmas.");
      await loadCurriculoStatus().catch(() => null);
      refreshTurmaData();
    } catch (e: any) {
      error(e?.message || "Erro ao aplicar as cargas a todas as turmas.");
    } finally {
      setPublishingCurriculo(false);
    }
  };

  const openCurriculoForDisciplina = (disciplinaId: string) => {
    setCurriculoSelectedId(disciplinaId);
    setCurriculoModalOpen(true);
  };

  const handleAutoCompletar = async () => {
    if (!escolaId || !turmaId || !versionReady || isLoading || saving || publishing || validating || autoScheduling || recovering) return;
    setAutoScheduling(true);
    try {
      if (filledSlots > 0 && !(await confirm(regenerateConfirmation))) return;
      const proposal=await generateTimetableDraft({schoolId:escolaId,turmaId,turno:selectedTurma?mapTurnoId(selectedTurma.turno??"M"):undefined,slotLookup,subjectIds:aulas.map(aula=>aula.id)});
      if (!proposal.items.length) { setPending(proposal.unmet); setGenerationIssue(null); warning("Nenhum tempo gerado", "Não foi encontrada uma distribuição. O quadro anterior foi mantido."); return; }
      if(!await confirm({title:"Rever proposta de horário",message:timetableProposalMessage(filledSlots,proposal.items.length,proposal.unmet,proposal.detail),confirmLabel:"Aplicar ao rascunho"}))return;
      const resources:GeneratedResources={scope:versionScope,rows:new Map(proposal.items.map(item=>[`${item.slot_id}:${item.disciplina_id}`,{professor_id:item.professor_id,sala_id:item.sala_id,aula_conjunta_turma_id:item.aula_conjunta_turma_id??null}]))};
      editGrid(proposal.grid,resources);
      setPending(proposal.unmet);setGenerationIssue(null);
      setAutoProposalSummary({filled:proposal.items.length,total:totalSlots,unmet:proposal.unmet.length});
      if(proposal.unmet.length) warning("Horário gerado com pendências",proposal.detail);
      else success(`${proposal.items.length} tempo(s) gerado(s)`,"Reveja e publique quando estiver pronto.");
    } catch (err) {
      setGenerationIssue({code:err instanceof TimetableGenerationError?err.code:undefined,message:err instanceof Error?err.message:"Falha ao gerar horário."});
      error(err instanceof Error ? err.message : "Falha ao gerar horário.");
    } finally {
      setAutoScheduling(false);
    }
  };

  useEffect(()=>{
    const request=regenerateAfterRefresh.current;
    if(!request)return;
    if(request.scope!==versionScope||versionError||turmaError){regenerateAfterRefresh.current=null;return;}
    if(turmaRefreshToken<=request.after||!versionReady||isLoading||autoConfiguring||autoScheduling||recovering)return;
    regenerateAfterRefresh.current=null;
    void handleAutoCompletar();
  },[versionScope,turmaRefreshToken,versionReady,isLoading,autoConfiguring,autoScheduling,recovering,versionError,turmaError]);

  const canResolveTeachers=!inlineContext&&canAssignInPublishedTimetable(revisionSnapshot,autoDraftDirty);
  useEffect(()=>{if(!canResolveTeachers)setTeacherResolution(null);},[canResolveTeachers]);
  const requestTeacherAssignment=(subjectId:string,slotKey?:string)=>{
    if(!canResolveTeachers||!revisionMode||quickOpen||!persistence.ready||!yearId||!versionReady||recovering||saving||publishing||validating||autoScheduling)return;
    const matrix=subjectId?aulas.find(a=>a.id===subjectId)?.cursoMatrizId:null;
    if(subjectId&&!matrix){error("Disciplina sem vínculo curricular. Reveja o currículo.");return;}
    setTeacherResolution({id:matrix??"",slotKey});
  };

  const handleAssignTurmaSala = async (salaId: string, confirmedRoom?:{id:string;nome:string}) => {
    if (!escolaId || !turmaId || saving || publishing || validating || autoScheduling) return false;
    if (autoDraftDirty) { warning("Guarde o rascunho primeiro", "A configuração da sala recarrega os dados da turma."); return false; }
    const sala = confirmedRoom?.id===salaId?confirmedRoom:salas.find((item) => item.id === salaId);
    if (!sala) {
      error("Sala não encontrada.");
      return false;
    }
    try {
      const res = await fetch(`/api/escolas/${escolaId}/turmas/${turmaId}/sala`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sala: sala.nome }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || json?.ok !== true || json?.item?.id!==turmaId || json?.item?.sala!==sala.nome) {
        throw new Error(json?.error || "Falha ao atribuir sala.");
      }
      success("Sala atribuída à turma.");
      setTurmas((prev) =>
        prev.map((turma) =>
          turma.id === turmaId ? { ...turma, sala: sala.nome } : turma
        )
      );
      refreshTurmaData();
      return true;
    } catch (err) {
      error(err instanceof Error ? err.message : "Falha ao atribuir sala.");
      return false;
    }
  };

  const handleSaveCurriculoDisciplina = async (payload: DisciplinaForm) => {
    if (!escolaId) return;
    const target = curriculoDisciplinas.find((disc) => disc.id === payload.id);
    if (!target) return;
    let matrixIds = target.matrix_ids ?? [];
    if (payload.apply_scope === "selected" && payload.class_ids?.length) {
      matrixIds = payload.class_ids.flatMap(
        (classId) => target.matrix_by_class?.[classId] ?? []
      );
    }
    if (matrixIds.length === 0) return;
    try {
      await Promise.all(
        matrixIds.map(async (matrixId) => {
          const res = await fetch(`/api/escolas/${escolaId}/disciplinas/${matrixId}`, {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              nome: payload.nome,
              sigla: payload.codigo,
              carga_horaria_semanal: payload.carga_horaria_semanal,
              carga_horaria: payload.carga_horaria_semanal,
              classificacao: payload.classificacao,
                grupo_opcao_turma: payload.grupo_opcao_turma,
              is_avaliavel: true,
              area: payload.area ?? null,
              periodos_ativos: payload.periodos_ativos,
              entra_no_horario: payload.entra_no_horario,
              avaliacao_mode: payload.avaliacao.mode,
              avaliacao_modelo_id: null,
              avaliacao_disciplina_id:
                payload.avaliacao.mode === "inherit_disciplina"
                  ? payload.avaliacao.base_id ?? null
                  : null,
            }),
          });
          const json = await res.json().catch(() => null);
          if (!res.ok || json?.ok === false) {
            throw new Error(json?.error || "Falha ao atualizar disciplina.");
          }
        })
      );

      success("Disciplina atualizada.");
      if (selectedCurriculoStatus) {
        setCurriculoStatusRows((prev) =>
          prev.map((row) =>
            row.id === selectedCurriculoStatus.id ? { ...row, status: "draft" } : row
          )
        );
      }
      setCurriculoModalOpen(false);
      if (selectedTurma?.curso_id) {
        await loadCurriculoDisciplinas(selectedTurma.curso_id, { force: true }).catch(() => null);
      }
      refreshTurmaData();
    } catch (err) {
      error(err instanceof Error ? err.message : "Falha ao atualizar disciplina.");
    }
  };

  const handleQuickSaveCurriculoDisciplina = async (payload: DisciplinaForm) => {
    if (!escolaId) return;
    const target = curriculoDisciplinas.find((disc) => disc.id === payload.id);
    if (!target) return;
    let matrixIds = target.matrix_ids ?? [];
    if (payload.apply_scope === "selected" && payload.class_ids?.length) {
      matrixIds = payload.class_ids.flatMap(
        (classId) => target.matrix_by_class?.[classId] ?? []
      );
    }
    if (matrixIds.length === 0) return;
    try {
      await Promise.all(
        matrixIds.map(async (matrixId) => {
          const res = await fetch(`/api/escolas/${escolaId}/disciplinas/${matrixId}`, {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              carga_horaria_semanal: payload.carga_horaria_semanal,
              carga_horaria: payload.carga_horaria_semanal,
              periodos_ativos: payload.periodos_ativos,
              entra_no_horario: payload.entra_no_horario,
              conta_para_media_med: payload.conta_para_media_med ?? true,
            }),
          });
          const json = await res.json().catch(() => null);
          if (!res.ok || json?.ok === false) {
            throw new Error(json?.error || "Falha ao salvar carga da disciplina.");
          }
        })
      );

      success("Carga da disciplina salva.");
      const nextLoad = payload.carga_horaria_semanal ?? 0;
      setAulas((prev) =>
        prev.map((aula) =>
          aula.id === target.id
            ? { ...aula, temposTotal: nextLoad, missingLoad: nextLoad <= 0 }
            : aula
        )
      );
      if (selectedCurriculoStatus) {
        setCurriculoStatusRows((prev) =>
          prev.map((row) =>
            row.id === selectedCurriculoStatus.id ? { ...row, status: "draft" } : row
          )
        );
      }
      setCurriculoModalOpen(false);
      if (selectedTurma?.curso_id) {
        await loadCurriculoDisciplinas(selectedTurma.curso_id, { force: true }).catch(() => null);
      }
      refreshTurmaData();
    } catch (err) {
      error(err instanceof Error ? err.message : "Falha ao salvar carga da disciplina.");
    }
  };

  const applySuggestedLoad = async (
    disciplinaId: string,
    suggestedHours: number | null,
    options?: { rerunAutoComplete?: boolean }
  ) => {
    if (!suggestedHours || suggestedHours <= 0) {
      openCurriculoForDisciplina(disciplinaId);
      return;
    }
    const target = curriculoDisciplinas.find((disc) => disc.id === disciplinaId);
    if (!target) {
      openCurriculoForDisciplina(disciplinaId);
      return;
    }

    if(autoDraftDirty){warning("Guarde a edição antes de alterar a referência curricular.");return;}
    if(!selectedTurma?.classe_id){error("Não foi possível identificar a classe.");return;}
    await handleSaveCurriculoDisciplina({
      id: target.id,
      nome: target.nome,
      codigo: target.codigo,
      carga_horaria_semanal: suggestedHours,
      classificacao: target.classificacao ?? (target.is_core ? "core" : "complementar"),

      grupo_opcao_turma: target.grupo_opcao_turma ?? null,
      entra_no_horario: target.entra_no_horario ?? true,
      is_avaliavel: target.is_avaliavel ?? true,
      conta_para_media_med: target.conta_para_media_med ?? true,
      avaliacao: {
        mode: target.avaliacao_mode_key ?? "inherit_school",
        base_id: target.avaliacao_disciplina_id ?? null,
      },
      area: target.area ?? null,
      programa_texto: null,
      periodos_ativos: target.periodos_ativos?.length ? target.periodos_ativos : [1, 2, 3],
      periodo_mode: target.periodos_ativos?.length ? "custom" : "ano",
      class_ids: selectedTurma?.classe_id?[selectedTurma.classe_id]:[],
      apply_scope: "selected",
    });
    // The edited curriculum must be published before generating against it.
  };

  const persistence=useTimetableDraftPersistence({
    scope:!actorChanged&&revisionMode&&turmaId&&yearId?{schoolId:escolaId,turmaId,yearId}:null,
    snapshot:!actorChanged&&revisionMode?revisionSnapshot:null,
    dirty:autoDraftDirty,items:revisionSnapshot?buildLocalLessons(grid):[],
    blocked:!!(writeLock.current||confirmationLock.current||!versionReady||baseError||turmaError||versionError||isLoading||saving||publishing||validating||autoScheduling||recovering||teacherResolution||roomResolution||shiftResolution||loadResolution||eligibilityResolution||windowResolution||quickBusy||showWizard||curriculoModalOpen||importOpen||copyOpen||historyOpen||autoConfiguring||adjustingSlots||publishingCurriculo||revertingAll),
    online,saveDraft:()=>submitQuadro(grid,"draft",{automatic:true}),
  });
  useEffect(() => {
    if (!autoDraftDirty || (revisionMode&&persistence.durable)) return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => {
      window.removeEventListener("beforeunload", onBeforeUnload);
    };
  }, [autoDraftDirty,revisionMode,persistence.durable]);


  const restoreLocalDraft=async()=>{
    const record=persistence.recovery;
    if(!record||!revisionSnapshot||recovering||writeLock.current)return;
    setRecovering(true);
    try{
      const recovered=recoverTimetableEdits(record.base,record.items,revisionSnapshot);
      if(recovered.conflicts.length&&!(await confirm({title:"Rever alterações concorrentes?",message:recovered.conflicts.length+" tempo(s) foram alterados também no servidor. Manter as suas alterações?",confirmLabel:"Manter as minhas alterações"})))return;
      if(recovered.removed.length&&!(await confirm({title:"Actualizar configuração?",message:recovered.removed.length+" aula(s) estão fora da configuração actual. Retirar apenas essas aulas?",confirmLabel:"Recuperar quadro"})))return;
      const next=projectRecoveredGrid(recovered.items,slotLookup);
      generatedResources.current={scope:versionScope,rows:new Map(recovered.items.map(item=>[`${item.slot_id}:${item.disciplina_id}`,{professor_id:item.professor_id,sala_id:item.sala_id,aula_conjunta_turma_id:item.aula_conjunta_turma_id??null}]))};
      setRecoveredGrid({scope:revisionReadScope,revision:revisionSnapshot.revision,nonce:++recoveryNonce.current,grid:next});
      setAutoDraftDirty(recovered.dirty);setUndoStack([]);setRedoStack([]);persistence.acceptRecovery(!recovered.dirty);
    }catch(err){setSaveError(err instanceof Error?err.message:"Não foi possível recuperar o rascunho.");}
    finally{setRecovering(false);}
  };

  const activeSharedLesson=sharedLessonPanel?.scope===revisionReadScope&&!actorChanged?sharedLessonPanel:null;
  const activeDraftJoint=draftJointPicker?.scope===revisionReadScope&&!actorChanged?draftJointPicker:null;
  const eligibleGradeIds=new Set(jointPeerRoster(turmas.map(t=>({...t,horario_status:t.horario_status??"publicado"})),turmaId??"").map(t=>t.id));
  const draftJointOptions:Record<string,{peer:string;label:string;room:string|null;professor:string}[]>={};
  const jointActions:Record<string,{label:string;peer:string;room:string|null;professor:string;joined?:boolean}>={};
  if(revisionMode&&revisionSnapshot?.joint_candidates&&persistence.ready&&!saving&&!publishing&&!validating&&!recovering){
    for(const [key,subject] of Object.entries(grid)){
      if(!subject)continue;
      const lesson=buildLocalLessons({[key]:subject})[0];
      if(!lesson)continue;
      const peers=revisionSnapshot.joint_candidates.filter(p=>p.slot_id===lesson.slot_id&&p.disciplina_id===subject);
      const draftPeers=peers.filter(p=>eligibleGradeIds.has(p.turma_id)&&(!lesson.professor_id||lesson.professor_id===p.professor_id));
      draftJointOptions[key]=draftPeers.map(p=>({peer:p.turma_id,label:turmas.find(t=>t.id===p.turma_id)?jointTurmaLabel(turmas.find(t=>t.id===p.turma_id)!):assignmentTurmaLabel(p.turma_nome),room:p.sala_id,professor:p.professor_id}));
      const linked=peers.find(p=>p.joint_with_current&&p.professor_id===lesson.professor_id&&p.sala_id===lesson.sala_id);
      if(lesson.aula_conjunta_turma_id){
        jointActions[key]={label:"Desvincular aula conjunta",peer:lesson.aula_conjunta_turma_id,room:lesson.sala_id,professor:lesson.professor_id??"",joined:true};
      }else if(linked&&revisionSnapshot.official_id&&!revisionSnapshot.draft_id&&!autoDraftDirty){
        jointActions[key]={label:"Gerir aula conjunta",peer:linked.turma_id,room:lesson.sala_id,professor:linked.professor_id,joined:true};
      }else if(draftPeers.length){
        const p=draftJointOptions[key][0]; jointActions[key]={label:"Juntar com outra turma",peer:draftPeers.length===1?p.peer:"",room:p.room,professor:p.professor};
      }else if(revisionSnapshot.official_id&&!revisionSnapshot.draft_id&&!autoDraftDirty&&lesson.professor_id){
        jointActions[key]={label:"Juntar com outra turma",peer:"",room:lesson.sala_id,professor:lesson.professor_id};
      }
    }
  }
  const jointLinks:Record<string,string[]>={};
  for(const [key,subject] of Object.entries(grid)){
    if(!subject)continue;
    const lesson=buildLocalLessons({[key]:subject})[0];if(!lesson)continue;
    const candidates=revisionSnapshot?.joint_candidates?.filter(p=>p.slot_id===lesson.slot_id&&p.disciplina_id===subject&&
      p.professor_id===lesson.professor_id&&p.sala_id===lesson.sala_id&&(p.joint_with_current||p.turma_id===lesson.aula_conjunta_turma_id))??[];
    const ids=new Set([...candidates.map(p=>p.turma_id),...(lesson.aula_conjunta_turma_id?[lesson.aula_conjunta_turma_id]:[])]);
    const names=[...ids].map(id=>{const row=turmas.find(t=>t.id===id);return row?jointTurmaLabel(row):assignmentTurmaLabel(candidates.find(p=>p.turma_id===id)?.turma_nome);});
    if(names.length)jointLinks[key]=names;
  }
  const sharedFocus=useRef<string|null>(null);
  useEffect(()=>{
    if(activeSharedLesson||activeDraftJoint||!sharedFocus.current)return;
    const key=sharedFocus.current;sharedFocus.current=null;
    document.querySelector<HTMLButtonElement>('#montador-timetable-grid button[data-joint-slot="'+CSS.escape(key)+'"]')?.focus({preventScroll:true});
  },[activeSharedLesson,activeDraftJoint]);
  const toggleJoint=async(key:string,mode?:JointCellMode)=>{
    const action=jointActions[key], subject=grid[key]; if(!action||!subject||writeLock.current||confirmationLock.current)return;
    const lesson=buildLocalLessons({[key]:subject})[0]; if(!lesson)return;
    // Clean official boards share the same group-aware panel as the
    // institutional editor. A local draft or first assignment retains its
    // legacy edit, never silently publishes another class's draft.
    const slot=revisionSnapshot?.slots.find(s=>s.id===lesson.slot_id);
    if(revisionSnapshot?.official_id&&!revisionSnapshot.draft_id&&!autoDraftDirty&&!revisionStale&&!actorChanged&&
      lesson.professor_id&&slot&&yearId&&turmaId){
      const verified=!!lesson.aula_conjunta_turma_id&&revisionSnapshot.joint_candidates?.some(p=>
        p.slot_id===lesson.slot_id&&p.disciplina_id===lesson.disciplina_id&&p.turma_id===lesson.aula_conjunta_turma_id&&
        p.professor_id===lesson.professor_id&&p.sala_id===lesson.sala_id);
      const joinMode=mode==="join"||!action.joined;
      sharedFocus.current=key;
      setSharedLessonPanel({scope:revisionReadScope,key,cell:{subjectId:subject,subjectName:aulas.find(a=>a.id===subject)?.disciplina??"Disciplina",
        slotId:lesson.slot_id,day:slot.dia_semana,start:slot.inicio,end:slot.fim,mode:joinMode?"join":"separate",editGroup:!joinMode&&mode==="edit",
        initialPeerId:joinMode?undefined:action.peer||undefined,suggestedPeerIds:!joinMode?[]:revisionSnapshot.joint_candidates?.filter(p=>p.slot_id===lesson.slot_id&&p.disciplina_id===subject&&p.professor_id===lesson.professor_id).map(p=>p.turma_id),professorId:lesson.professor_id,
        roomId:lesson.sala_id??undefined,roomName:revisionSnapshot.rooms.find(r=>r.id===lesson.sala_id)?.nome,
        legacyLinkVerified:!joinMode&&verified}});
      return;
    }
    if(revisionStale||actorChanged)return;
    if(!lesson.aula_conjunta_turma_id&&!draftJointOptions[key]?.length)return;
    sharedFocus.current=key;
    setDraftJointPicker({scope:revisionReadScope,key,subject,peer:lesson.aula_conjunta_turma_id??(draftJointOptions[key]?.length===1?draftJointOptions[key][0].peer:null)});
  };
  // Colocar e ligar numa só alteração, pelo mesmo contrato de rascunho de applyDraftJoint.
  const placeJointLesson=(key:string,subject:string)=>{
    const slotId=slotLookup[key],join=teacherBusy[key]?.[subject]?.join;
    if(!slotId||!join||writeLock.current||confirmationLock.current||revisionStale||actorChanged||quickOpen||grid[key]&&grid[key]!==subject||!slotAllowsAula(key,subject))return;
    const rows=new Map(buildLocalLessons(grid).map(item=>[`${item.slot_id}:${item.disciplina_id}`,{professor_id:item.professor_id,sala_id:item.sala_id,aula_conjunta_turma_id:item.aula_conjunta_turma_id??null}]));
    rows.set(`${slotId}:${subject}`,{professor_id:join.professorId,sala_id:join.roomId,aula_conjunta_turma_id:join.turmaId});
    editGrid({...grid,[key]:subject},{scope:versionScope,rows});
    setJointDraftFeedback({scope:versionScope,key,peer:join.turmaId});
  };
  const applyDraftJoint=()=>{
    if(!activeDraftJoint?.peer||writeLock.current||confirmationLock.current||revisionStale||actorChanged||grid[activeDraftJoint.key]!==activeDraftJoint.subject)return;
    const lesson=buildLocalLessons({[activeDraftJoint.key]:activeDraftJoint.subject})[0];if(!lesson)return;
    const unlink=lesson.aula_conjunta_turma_id===activeDraftJoint.peer;
    const candidate=draftJointOptions[activeDraftJoint.key]?.find(p=>p.peer===activeDraftJoint.peer);
    if(!unlink&&(!candidate||lesson.aula_conjunta_turma_id))return;
    const rows=new Map(buildLocalLessons(grid).map(item=>[`${item.slot_id}:${item.disciplina_id}`,{professor_id:item.professor_id,sala_id:item.sala_id,aula_conjunta_turma_id:item.aula_conjunta_turma_id??null}]));
    rows.set(`${lesson.slot_id}:${lesson.disciplina_id}`,{professor_id:unlink?lesson.professor_id:candidate!.professor,sala_id:unlink?lesson.sala_id:candidate!.room,aula_conjunta_turma_id:unlink?null:activeDraftJoint.peer});
    editGrid({...grid},{scope:versionScope,rows});
    setJointDraftFeedback(unlink?null:{scope:versionScope,key:activeDraftJoint.key,peer:activeDraftJoint.peer});
    setDraftJointPicker(null);
  };
  const draftJointUnlink=!!activeDraftJoint&&jointActions[activeDraftJoint.key]?.joined;
  const draftJointContent=activeDraftJoint?<section onKeyDown={e=>{if(e.key==="Escape"){e.preventDefault();e.stopPropagation();setDraftJointPicker(null);}}} aria-label={draftJointUnlink?"Desvincular aula conjunta":"Juntar com outra turma"} className="space-y-2 rounded-xl border border-border bg-card p-3 text-sm">
    <h3 className="font-semibold">{aulas.find(a=>a.id===activeDraftJoint.subject)?.disciplina} · {activeDraftJoint.key.split("-")[0]}</h3>
    {draftJointUnlink?<p>Este tempo volta a ser validado como aula separada.</p>:<><p className="font-medium">Turmas compatíveis neste tempo</p><div className="grid gap-2 sm:grid-cols-2">{(draftJointOptions[activeDraftJoint.key]??[]).map(option=><Button key={option.peer} type="button" size="sm" variant={activeDraftJoint.peer===option.peer?"default":"outline"} aria-pressed={activeDraftJoint.peer===option.peer} className="h-auto min-h-11 whitespace-normal text-left" onClick={()=>setDraftJointPicker({...activeDraftJoint,peer:option.peer})}>{option.label}</Button>)}</div></>}
    <div className="flex flex-wrap gap-2"><Button type="button" disabled={!activeDraftJoint.peer} onClick={applyDraftJoint}>{draftJointUnlink?"Desvincular":"Confirmar aula conjunta"}</Button><Button type="button" variant="outline" onClick={()=>setDraftJointPicker(null)}>Fechar</Button></div>
  </section>:null;
  const unlinkVerifiedLegacy=()=>{
    const active=activeSharedLesson;
    if(!active?.cell.legacyLinkVerified||autoDraftDirty||revisionStale||actorChanged||writeLock.current)return false;
    const lesson=buildLocalLessons({[active.key]:active.cell.subjectId})[0];
    if(!lesson?.aula_conjunta_turma_id||lesson.aula_conjunta_turma_id!==active.cell.initialPeerId)return false;
    const rows=new Map(buildLocalLessons(grid).map(item=>[`${item.slot_id}:${item.disciplina_id}`,
      {professor_id:item.professor_id,sala_id:item.sala_id,aula_conjunta_turma_id:item.aula_conjunta_turma_id??null}]));
    rows.set(`${lesson.slot_id}:${lesson.disciplina_id}`,{professor_id:lesson.professor_id,sala_id:lesson.sala_id,aula_conjunta_turma_id:null});
    editGrid({...grid},{scope:versionScope,rows});setSharedLessonPanel(null);setJointDraftFeedback(null);return true;
  };
  const quickOpen=!!(teacherResolution||roomResolution||shiftResolution||loadResolution||eligibilityResolution||windowResolution||quickBusy||activeSharedLesson||activeDraftJoint);
  const canOpenQuick=async()=>{if(quickOpen||writeLock.current||saving||publishing||validating||autoScheduling||recovering||!persistence.ready)return false;
    if(autoDraftDirty&&!await submitQuadro(grid,"draft",{automatic:true})){warning("Não foi possível sincronizar o rascunho","As alterações permanecem no editor. Resolva o erro de gravação antes de alterar a configuração.");return false;}
    return true;
  };
  const openQuickRoom=async()=>{if(await canOpenQuick())setRoomResolution(true);};
  const openQuickShift=async()=>{if(turnoId&&await canOpenQuick())setShiftResolution(true);};
  const openQuickWindow=async()=>{if(autoDraftDirty){warning("Guarde o rascunho primeiro","A alteração da janela recarrega o quadro.");return;}if(await canOpenQuick())setWindowResolution(true);};
  const openQuickLoad=async(id:string)=>{if(!await canOpenQuick())return;const matrix=aulas.find(a=>a.id===id)?.cursoMatrizId;if(matrix&&yearId&&revisionSnapshot?.actor_id&&revisionSnapshot.school_id&&selectedTurma?.curso_id&&selectedTurma.classe_id)setLoadResolution(matrix);else{document.getElementById("horario-curriculum-references")?.setAttribute("open","");document.getElementById("horario-curriculum-references")?.scrollIntoView({block:"nearest"});}};
  const teacherPicker=canResolveTeachers&&teacherResolution&&turmaId&&yearId&&<TeacherAssignmentQuickPicker key={versionScope+":"+teacherResolution.id} schoolId={revisionSnapshot?.school_id??escolaId} yearId={yearId} turmaId={turmaId} matrixId={teacherResolution.id||undefined} canAssign={true} canReplace={true} onClose={()=>setTeacherResolution(null)} onSaved={()=>{setTeacherResolution(null);void recoverRevision();}} onResolveEligibility={revisionSnapshot?.actor_id&&revisionSnapshot.school_id&&turnoId?matrix=>{setTeacherResolution(null);setEligibilityResolution(matrix);}:undefined}/>;
   const editorBody=turmaId?<>{/* Shared timetable body; no second main dialog in Sistema. */}
          <div className="shrink-0 border-b border-border px-3 py-2 text-left sm:px-5 sm:py-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0 flex-1 basis-full sm:basis-0">
                {inlineContext?<h3 className="break-words text-base font-semibold text-klasse-green">{selectedTurma ? formatHorarioTurmaNome(selectedTurma) : "Quadro de horários"}</h3>:<DialogTitle className="whitespace-normal break-words text-base leading-snug text-klasse-green sm:text-xl">{selectedTurma ? formatHorarioTurmaNome(selectedTurma) : "Quadro de horários"}</DialogTitle>}
              </div>
              {!inlineContext&&<div className="min-w-0 basis-full sm:basis-auto"><Select
              value={turmaId ?? ""}
              options={turmaOptions}
              disabled={quickOpen||saving || publishing || validating || autoScheduling}
              onChange={(event) => void switchTurma(event.target.value || null)}
              aria-label="Selecionar turma"
              className="w-full min-w-0 rounded-xl border-border focus:border-amber focus:ring-amber text-foreground"
            /></div>}
              <Button type="button" variant="outline" disabled={quickOpen||saving||publishing||validating||autoScheduling||adjustingSlots||autoConfiguring||publishingCurriculo||revertingAll||historyLoading} onClick={()=>void switchTurma(null)} className="gap-2"><ArrowLeft size={16}/> {embedded&&!inlineContext ? "Fechar" : "Voltar às turmas"}</Button>
            </div>
          </div>
      <div className="min-h-0 min-w-0 flex-1 overflow-y-auto overscroll-contain p-2 sm:p-4">
      <TimetableSummary filled={filledSlots} total={totalSlots} version={publicationLine} status={saving?"A guardar…":publishing?"A publicar…":validating?"A validar…":revisionMode?persistence.status:autoDraftDirty?"Alterações por guardar":hasSavedDraft?"Rascunho guardado":"Sem alterações locais"} offline={showOfflineStatus}>
        {conflitosCount?<button type="button" className="font-medium text-destructive underline" onClick={()=>{const first=firstTimetableConflict(conflictSlots,diasSemana);if(first)window.dispatchEvent(new CustomEvent("klasse:timetable-jump-to-conflict",{detail:{slotKey:first}}));}}>{conflitosCount+" conflito(s)"}</button>:<span className="text-muted-foreground">{validated?"Sem conflitos":"Por validar"}</span>}
        {isLoading&&<span role="status" className="text-muted-foreground">A carregar…</span>}
      </TimetableSummary>
      {acceptedProposal?.scope===versionScope&&<div className="mb-3 flex flex-wrap items-center gap-2 rounded-xl border border-border bg-card p-3 text-sm"><p className="min-w-0 flex-1"><span className="font-semibold">Proposta aceite em tratamento:</span> <span className="whitespace-pre-wrap break-words">{acceptedProposal.message}</span><span className="mt-1 block text-xs text-muted-foreground">Faça as alterações neste quadro e publique. Publicar não fecha a proposta automaticamente.</span></p><Button type="button" variant="outline" size="sm" className="min-h-11" onClick={()=>setProposalScope(JSON.stringify([versionScope,yearId]))}>Ver propostas</Button><Button type="button" variant="outline" size="sm" className="min-h-11" onClick={()=>setAcceptedProposal(null)}>Fechar aviso</Button></div>}
      {publishedProof?.scope===versionScope&&horarioStatus==="publicado"&&<div className={"mb-3 space-y-2 rounded-xl border border-border bg-card p-3 text-sm"+(showPublishedDetails?"":" lg:hidden")}><p className="font-semibold">Horário publicado.</p><div className="flex flex-wrap gap-2"><Button type="button" variant="outline" size="sm" className="min-h-11" aria-expanded={previewProfessor} onClick={()=>setPreviewProfessor(v=>!v)}>{previewProfessor?"Fechar vista do professor":"Ver como o professor vê"}</Button>{nextTurmaToPublish&&<Button type="button" variant="outline" size="sm" className="min-h-11" onClick={()=>void switchTurma(nextTurmaToPublish.id)}>Próxima turma por publicar: {formatHorarioTurmaNome(nextTurmaToPublish)}</Button>}<Button type="button" variant="outline" size="sm" className="min-h-11" onClick={()=>{setPublishedProof(null);setPreviewProfessor(false);}}>Fechar</Button></div><p className="text-xs text-muted-foreground">A vista do aluno usa a sessão do próprio aluno, por isso não é possível abri-la aqui.</p>{previewProfessor&&turmaId&&yearId&&<div className="rounded-xl border border-border p-3"><ProfessorTurmaHorario embedded turmaId={turmaId} directionSchool={escolaId} academicYearId={yearId} showProposals={false}/></div>}</div>}
      {[baseError,turmaError,versionError,saveError].filter(Boolean).map((message,index)=><p key={index} role="alert" className="mb-2 rounded-xl border border-destructive/30 px-3 py-2 text-sm text-destructive">{message}</p>)}
      {revisionMode&&persistence.recovery&&<div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border p-3 text-sm"><span>Existe um rascunho por sincronizar neste dispositivo.</span><Button variant="outline" disabled={recovering} onClick={()=>void restoreLocalDraft()}>Recuperar rascunho</Button></div>}
      {revisionMode&&persistence.error&&<p role="alert" className="text-xs text-destructive">{persistence.error} Guarde manualmente antes de sair.</p>}
      {revisionMode&&revisionSnapshot&&persistence.ready&&(revisionStale||turmaError)&&<Button variant="outline" disabled={recovering||saving||publishing} onClick={()=>void recoverRevision()}>{recovering?"A recuperar…":"Recuperar quadro"}</Button>}
      {versionError&&!revisionSnapshot&&<Button variant="outline" disabled={baseLoading} onClick={refreshTurmaData}>Tentar novamente</Button>}
      {/* Teacher assignment opens in the timetable cell itself; no duplicate top entry. */}
      <TimetablePendingActions pending={pending} issue={generationIssue} busy={recovering||saving||publishing||validating||autoScheduling||quickOpen}
        onCurriculum={openQuickLoad}
        onSetup={!inlineContext&&turnoId?openQuickShift:openSetup} onRoom={!inlineContext?openQuickRoom:undefined} onRegenerate={()=>void handleAutoCompletar()} onRefresh={()=>{if(revisionMode&&revisionSnapshot&&persistence.ready)void recoverRevision();else if(!autoDraftDirty&&!persistence.recovery)refreshTurmaData();}} onReview={()=>document.getElementById("montador-timetable-grid")?.scrollIntoView({block:"nearest"})}/>

       {!teacherResolution?.slotKey&&teacherPicker}
      {eligibilityResolution&&revisionSnapshot?.actor_id&&revisionSnapshot.school_id&&turmaId&&yearId&&turnoId&&<TeacherEligibilityQuickEditor key={eligibilityResolution} schoolId={revisionSnapshot.school_id} actorId={revisionSnapshot.actor_id} yearId={yearId} turmaId={turmaId} matrixId={eligibilityResolution} subject={aulas.find(a=>a.cursoMatrizId===eligibilityResolution)?.disciplina??"Disciplina"} turno={turnoId==="matinal"?"Manhã":turnoId==="tarde"?"Tarde":"Noite"} onBusyChange={setQuickBusy} onClose={()=>setEligibilityResolution(null)} onSaved={()=>{const id=eligibilityResolution;setEligibilityResolution(null);setTeacherResolution({id});}}/>}
      {roomResolution&&<RoomQuickEditor schoolId={revisionSnapshot?.school_id??escolaId} rooms={salas} initialRoom={salas.find(s=>s.nome===selectedTurma?.sala)?.id} canCreate onBusyChange={setQuickBusy} onCreated={()=>{}} onClose={()=>{setRoomResolution(false);refreshBaseData();}} onAssign={async room=>{const ok=await handleAssignTurmaSala(room.id,room);if(ok){setRoomResolution(false);setGenerationIssue(null);refreshBaseData();}return ok;}}/>}
      {shiftResolution&&turnoId&&<ShiftSlotsQuickEditor schoolId={revisionSnapshot?.school_id??escolaId} turno={turnoId} slots={rawSlots} onBusyChange={setQuickBusy} onClose={()=>setShiftResolution(false)} onSaved={()=>{setShiftResolution(false);setGenerationIssue(null);refreshBaseData();refreshTurmaData();}}/>}
      {windowResolution&&yearId&&turmaId&&turnoId&&revisionSnapshot?.school_id&&<SubjectWindowQuickEditor key={versionScope} schoolId={revisionSnapshot.school_id} yearId={yearId} turmaId={turmaId} turno={turnoId} subjects={aulas.map(a=>({id:a.id,cursoMatrizId:a.cursoMatrizId??null,disciplina:a.disciplina,janelaHorario:a.janelaHorario??null}))} onBusyChange={setQuickBusy} onClose={()=>setWindowResolution(false)} onSaved={()=>{setWindowResolution(false);setGenerationIssue(null);void recoverRevision();}}/>}
      {loadResolution&&yearId&&revisionSnapshot?.actor_id&&revisionSnapshot.school_id&&selectedTurma?.curso_id&&selectedTurma.classe_id&&<TeachingLoadQuickEditor key={loadResolution} schoolId={revisionSnapshot.school_id} actorId={revisionSnapshot.actor_id} yearId={yearId} courseId={selectedTurma.curso_id} classId={selectedTurma.classe_id} matrixId={loadResolution} onBusyChange={setQuickBusy} onSaved={()=>{setLoadResolution(null);void loadCurriculoStatus();void recoverRevision();}} onClose={()=>setLoadResolution(null)}/>}



      <TimetableMoreOptions>
            <TimetableEditingTools busy={saving||publishing||validating||autoScheduling||historyLoading||downloadingPdf||quickOpen} canEdit={versionReady&&(!revisionMode||persistence.ready)&&!isLoading&&!baseError&&!turmaError&&!!aulas.length&&!!totalSlots}
              canClear={filledSlots>0}
              onClear={()=>void handleClearQuadro()} onImport={()=>setImportOpen(true)} onCopy={online?()=>setCopyOpen(true):undefined}
              onHistory={()=>void openHistory()} onDownload={horarioStatus==="publicado"?()=>void handleDownloadPdf():undefined} onPrint={horarioStatus==="publicado"?handlePrint:undefined}
              editExtra={<div className="flex flex-wrap gap-2"><Button variant="outline" size="sm" onClick={openSetup} disabled={saving||publishing||validating||autoScheduling||baseLoading||quickOpen} className="gap-2"><Wand2 size={16}/> Configurar tempos e salas</Button>{revisionMode&&<Button variant="outline" size="sm" onClick={()=>void openQuickWindow()} disabled={saving||publishing||validating||autoScheduling||recovering||baseLoading||quickOpen||!versionReady||!aulas.length} className="gap-2">Janelas das disciplinas</Button>}</div>}
              consultExtra={selectedTurma && yearId ? <Button type="button" variant="outline" size="sm" className="gap-2" aria-expanded={proposalScope===JSON.stringify([versionScope,yearId])} onClick={()=>setProposalScope(v=>v===JSON.stringify([versionScope,yearId])?null:JSON.stringify([versionScope,yearId]))}>Propostas do director de turma</Button> : undefined}/>
      </TimetableMoreOptions>
      {selectedTurma && yearId && proposalScope===JSON.stringify([versionScope,yearId]) && <div className="mb-3"><TimetableProposals key={JSON.stringify([versionScope,yearId])} school={escolaId} year={yearId} turma={selectedTurma.id} mode="manager" onAccepted={item=>setAcceptedProposal({scope:versionScope,message:item.message})}/></div>}
        {!baseLoading && !baseError && !selectedTurma && <p role="alert" className="mb-4 rounded-xl border border-destructive/30 p-4 text-sm text-destructive">Esta turma não está disponível no ano lectivo activo.</p>}
        {turmaId && !isLoading && !Object.keys(slotLookup).length && (
          <div className="mb-4 rounded-xl border border-border bg-card p-4 text-sm">
            <p className="font-semibold">Ainda não existem tempos para o turno desta turma.</p>

            <Button type="button" tone="gold" onClick={inlineContext?openSetup:openQuickShift} disabled={saving||publishing||validating||autoScheduling||baseLoading||quickOpen} className="mt-2">Configurar tempos do turno</Button>
          </div>
        )}
        {autoDraftDirty && autoProposalSummary && <p className="mb-2 text-xs text-muted-foreground">{autoProposalSummary.filled}/{autoProposalSummary.total} posições preenchidas{autoProposalSummary.unmet ? " · "+autoProposalSummary.unmet+" pendência(s)" : ""}.</p>}
        {turmaId && (
          <>
          {horarioStatus === "publicado" && !hasSavedDraft && !autoDraftDirty && !isLoading && missingScheduledTeachers > 0 && (
            <div className="mb-3 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-card p-3">
              <p className="text-sm text-muted-foreground">{missingScheduledTeachers} tempo(s) sem docente no quadro com professor atribuído à disciplina.</p>
              <Button type="button" variant="outline" disabled={!canSyncMissingTeachers} onClick={() => void handleSyncMissingTeachers()}><UserCheck size={16}/> Sincronizar docentes</Button>
            </div>
          )}
          {revisionMode && revisionSnapshot && yearId && turnoId && selectedTurma && escolaId && (
            <ExceptionalTimeQuickEditor
              key={turmaId}
              schoolId={revisionSnapshot.school_id ?? escolaId} yearId={yearId} turmaId={selectedTurma.id}
              defaultTurn={janelaTurno ?? turnoId} subjects={revisionSnapshot.subjects}
              peers={selectedTurma.classe_id ? turmas.filter(t => t.id !== selectedTurma.id && (t.classe_id === selectedTurma.classe_id || (exceptionalGrade(selectedTurma.classe?.nome ?? selectedTurma.turma_codigo ?? selectedTurma.nome ?? "") !== null && exceptionalGrade(t.classe?.nome ?? t.turma_codigo ?? t.nome ?? "") === exceptionalGrade(selectedTurma.classe?.nome ?? selectedTurma.turma_codigo ?? selectedTurma.nome ?? ""))) && (t.ano_letivo_id ?? t.session_id) === yearId).map(t => ({id:t.id, nome:formatHorarioTurmaNome(t)})) : []}
              disabled={saving || publishing || validating || autoScheduling || recovering || autoDraftDirty || quickOpen || !persistence.ready || revisionStale}
              onBusyChange={setQuickBusy}
              onCreated={refreshTurmaData}
            />
          )}

          <div id="montador-timetable-grid"><SchedulerBoard
            externalActions
            key={turmaId}
            diasSemana={diasSemana}
            tempos={horariosDisponiveis}
            aulas={aulasWithAllocations}
            disciplinasLoading={disciplinasLoading}
            disciplinasError={disciplinasError}
            quadroLoading={baseLoading || quadroLoading || (version?.scope !== versionScope && !versionError)}
            quadroUnavailable={Boolean(baseError || turmaError || versionError)}
            onSalvar={handleSalvar}
            grid={grid}
            onGridChange={editGrid}
            onUndo={undoGrid} onRedo={redoGrid} canUndo={undoStack.length>0} canRedo={redoStack.length>0}
            slotLookup={slotLookup}
            slotAllowsAula={slotAllowsAula}
            prepareSubjectTime={prepareSubjectTime}
            existingAssignments={existingAssignments}
            conflictSlots={conflictSlots}
            conflictReasons={conflictReasons} teacherBusy={teacherBusy} onPlaceJoint={revisionMode?placeJointLesson:undefined}
            jointPrimaryLabel={selectedTurma?jointTurmaLabel(selectedTurma):undefined} jointLinks={jointLinks} jointMapDraft={autoDraftDirty||!!revisionSnapshot?.draft_id}
             jointPicker={activeSharedLesson&&yearId?{slotKey:activeSharedLesson.key,content:<SharedLessonPreviewPanel key={activeSharedLesson.scope+":"+activeSharedLesson.key}
            schoolId={revisionSnapshot?.school_id??escolaId} yearId={yearId} turmaId={turmaId}
            cell={activeSharedLesson.cell} hasLocalChanges={autoDraftDirty} onClose={()=>setSharedLessonPanel(null)}
            onSaved={async()=>{await recoverRevision();}} onLegacyUnlink={activeSharedLesson.cell.legacyLinkVerified?unlinkVerifiedLegacy:undefined}/>} : activeDraftJoint?{slotKey:activeDraftJoint.key,content:draftJointContent}:null}
             jointActions={Object.fromEntries(Object.entries(jointActions).map(([key,action])=>[
               key,action.joined&&revisionSnapshot?.official_id&&!revisionSnapshot.draft_id&&!autoDraftDirty?
                 [{label:"Juntar com outra turma",mode:"join" as const},{label:"Gerir aula conjunta",mode:"separate" as const}]:action.label
             ]))}
            onJointAction={(key,mode)=>void toggleJoint(key,mode)}
            jointDraftFeedbackSlot={jointDraftFeedback?.scope===versionScope&&jointActions[jointDraftFeedback.key]?.label==="Desvincular aula conjunta"&&jointActions[jointDraftFeedback.key]?.peer===jointDraftFeedback.peer?jointDraftFeedback.key:null}
            salas={salas}
            onRequestProfessor={!canResolveTeachers||!persistence.ready||quickOpen?undefined:(aula,slotKey)=>requestTeacherAssignment(aula.id,slotKey)}
             teacherPicker={teacherResolution?.slotKey?{slotKey:teacherResolution.slotKey,content:teacherPicker}:null}
            turmaSala={selectedTurma?.sala ?? null}
            onRequestTurmaSala={inlineContext||quickOpen ? undefined : ()=>void openQuickRoom()}
            onAutoCompletar={handleAutoCompletar}
            autoCompleting={autoScheduling}
            onPublicar={handlePublicar}
            canPublicar={canPublicar}
            publishDisabledReason={filledSlots === 0 ? "Adicione pelo menos uma aula." : "Aguarde os dados ou verifique a ligação."}
            publishing={publishing}
            busy={!selectedTurma || isLoading || !!baseError || !!turmaError || !!versionError || !versionReady || (revisionMode&&!persistence.ready) || !totalSlots || saving || publishing || validating || autoScheduling || recovering || (quickOpen&&!teacherResolution?.slotKey&&!activeSharedLesson&&!activeDraftJoint)}
          /></div>
          </>
        )}


        {turmaId && !inlineContext && (
          <details id="horario-curriculum-references" className="mt-4 rounded-xl border border-border bg-card p-4">
            <summary className="flex min-h-11 cursor-pointer items-center text-sm font-semibold text-foreground">Referências curriculares{(missingLoadCount > 0 || excessoCarga > 0 || disciplinasPendentes.length > 0 || hasCurriculoDraft) && <span className="ml-2 rounded-full bg-muted px-2 py-1 text-xs text-muted-foreground">A rever</span>}</summary>
            {autoDraftDirty && <p className="mt-2 text-sm text-muted-foreground">Guarde o rascunho antes de efectuar alterações ao currículo.</p>}
            <fieldset disabled={autoDraftDirty || saving || publishing || validating || autoScheduling}>
            <ul className="mt-3 space-y-3">
                    {turmaId && excessoCarga > 0 && (
          <li className="rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">
            <p className="font-semibold">Referência curricular acima da capacidade do turno</p>
            <p className="text-xs text-rose-700 mt-1">
              A carga semanal do curso é {totalCarga} e o turno da {turnoLabel} suporta {totalSlots}.
            </p>
            {allCurriculoAtMed ? (
              <p className="text-xs text-rose-700 mt-1">
                Pode rever os tempos do turno.
              </p>
            ) : (
              <p className="text-xs text-rose-700 mt-1">
                Reveja a carga semanal ou os tempos do turno.
              </p>
            )}

            <div className="mt-3 flex flex-wrap gap-2">
              {selectedTurma?.curso_id && (
                <>
                  <button
                    type="button"
                    onClick={() => setCurriculoModalOpen(true)}
                    className="rounded-lg bg-rose-600 inline-flex min-h-11 items-center px-3 py-2 text-sm font-bold text-white hover:bg-rose-700"
                  >
                    Corrigir carga no currículo
                  </button>
                  {!allCurriculoAtMed ? (
                    <button
                      type="button"
                      onClick={handleRevertAllToStandard}
                      disabled={revertingAll}
                      className="rounded-lg bg-emerald-600 inline-flex min-h-11 items-center px-3 py-2 text-sm font-bold text-white hover:bg-emerald-700 transition-all disabled:opacity-50"
                    >
                      {revertingAll ? "Corrigindo..." : "Corrigir cargas automaticamente (Padrão MED)"}
                    </button>
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={handleAutoAdjustSlots}
                        disabled={adjustingSlots || !canCompressSameTurn}
                        className="rounded-lg bg-amber-600 inline-flex min-h-11 items-center px-3 py-2 text-sm font-bold text-white hover:bg-amber-700 transition-all disabled:opacity-50"
                      >
                        {adjustingSlots ? "Ajustando..." : `Comprimir no mesmo turno (${targetSlotsPerDay}/dia)`}
                      </button>
                    </>
                  )}
                </>
              )}
            </div>
            {allCurriculoAtMed && (
              <div className="mt-3 space-y-1 text-xs text-rose-700">
                <p>
                  Meta de compressão deste turno: até {maxSlotsPerDayForTurno} tempos/dia.
                  {canCompressSameTurn ? ` O quadro pode subir de ${temposAulaCount} para ${targetSlotsPerDay} tempos/dia.` : " O turno já está nesse limite."}
                </p>
                {compressionLimitReached && (
                  <p>
                    Ainda faltarão {remainingOverflowAfterCompression} tempo(s) por semana.
                  </p>
                )}
              </div>
            )}
          </li>
        )}
        {turmaId && disciplinasPendentes.length > 0 && (
          <li className="rounded-xl border border-border bg-card p-4 shadow-sm">
            <p className="text-sm font-semibold text-foreground">Disciplinas por completar</p>
            <div className="mt-2 flex flex-wrap gap-2">
              {disciplinasPendentes.slice(0, 6).map((disc) => (
                <span
                  key={disc.id}
                  className="rounded-full border border-amber-200 bg-amber-50 px-3 py-1 text-xs font-semibold text-amber-700"
                >
                  {disc.disciplina}
                </span>
              ))}
              {disciplinasPendentes.length > 6 && (
                <span className="text-xs text-muted-foreground">+{disciplinasPendentes.length - 6} mais</span>
              )}
            </div>
          </li>
        )}
        {turmaId && (overloadProfessores.length > 0 || overloadSalas.length > 0) && (
          <li className="rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">
            <p className="font-semibold">Tempos por professor e sala</p>
            <div className="mt-2 flex flex-wrap gap-2">
              {overloadProfessores.map((prof) => (
                <span
                  key={`prof-${prof.id}`}
                  className="rounded-full border border-rose-200 bg-card px-3 py-1 text-xs font-semibold text-rose-700"
                >
                  {prof.nome}: {prof.count} tempos
                </span>
              ))}
              {overloadSalas.map((sala) => (
                <span
                  key={`sala-${sala.id}`}
                  className="rounded-full border border-rose-200 bg-card px-3 py-1 text-xs font-semibold text-rose-700"
                >
                  {sala.nome}: {sala.count} tempos
                </span>
              ))}
            </div>
          </li>
        )}
        {missingLoadCount > 0 && (
          <li className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-800">
            <div className="font-semibold">{missingLoadCount} disciplina(s) sem carga horária.</div>

            <div className="mt-3 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => handleAutoConfigurar({ rerunAutoComplete: true })}
                disabled={autoConfiguring}
                className="rounded-lg bg-amber inline-flex min-h-11 items-center px-3 py-2 text-sm font-bold text-white disabled:opacity-50"
              >
                {autoConfiguring ? "Ajustando..." : "Configurar referências e sugerir distribuição"}
              </button>
            </div>
            <div className="mt-3 space-y-2">
              {missingLoadSuggestions.slice(0, 6).map((disc) => (
                <div
                  key={disc.id}
                  className="flex flex-col gap-2 rounded-xl border border-amber-200 bg-card/80 p-3 md:flex-row md:items-center md:justify-between"
                >
                  <div>
                    <div className="font-semibold text-foreground">{disc.disciplina}</div>
                    <div className="text-xs text-muted-foreground">
                      {disc.suggestedHours && disc.suggestedHours > 0
                        ? `Sugestão MED: ${disc.suggestedHours} aula(s)/semana`
                        : "Sem MED encontrada. Ajuste manualmente."}
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {disc.suggestedHours && disc.suggestedHours > 0 && (
                      <button
                        type="button"
                        onClick={() =>
                          applySuggestedLoad(disc.id, disc.suggestedHours, { rerunAutoComplete: true })
                        }
                        className="rounded-lg border border-amber-300 bg-amber-100 inline-flex min-h-11 items-center px-3 py-2 text-sm font-bold text-amber-900"
                      >
                        Usar MED {disc.suggestedHours}h e redistribuir
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => openCurriculoForDisciplina(disc.id)}
                      className="rounded-lg border border-border bg-card inline-flex min-h-11 items-center px-3 py-2 text-sm font-bold text-foreground"
                    >
                      Editar
                    </button>
                  </div>
                </div>
              ))}
              {missingLoadSuggestions.length > 6 && (
                <div className="text-xs text-muted-foreground">
                  +{missingLoadSuggestions.length - 6} disciplina(s) com pendência. Use o modal para revisar o restante.
                </div>
              )}
            </div>
          </li>
        )}
        {hasCurriculoDraft && turmaId && (
          <li className="rounded-2xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-800 shadow-sm flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div>
              <div className="font-semibold flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 animate-pulse" />
                Alterações de currículo salvas em rascunho
              </div>
              <div className="mt-1 text-emerald-700">
                Os ajustes de carga horária estão em rascunho. Aplique as cargas a todas as turmas para as tornar oficiais.
              </div>
            </div>
            <div>
              <button
                type="button"
                onClick={handlePublishCurriculo}
                disabled={publishingCurriculo}
                className="rounded-lg bg-emerald-600 px-4 py-2 text-xs font-bold text-white shadow hover:bg-emerald-700 disabled:opacity-50 transition-all whitespace-nowrap"
              >
                {publishingCurriculo ? "A aplicar..." : "Aplicar cargas a todas as turmas"}
              </button>
            </div>
          </li>
        )}
            {!(excessoCarga > 0 || disciplinasPendentes.length > 0 || overloadProfessores.length > 0 || overloadSalas.length > 0 || missingLoadCount > 0 || hasCurriculoDraft) && <li className="text-sm text-muted-foreground">Sem pendências curriculares.</li>}
            </ul>
            </fieldset>
          </details>
        )}

      </div>
      <TimetableActionBar>
          <TimetableUndoRedo busy={saving||publishing||validating||autoScheduling||historyLoading||downloadingPdf||quickOpen} canEdit={versionReady&&(!revisionMode||persistence.ready)&&!isLoading&&!baseError&&!turmaError&&!!aulas.length&&!!totalSlots} canUndo={undoStack.length>0} canRedo={redoStack.length>0} onUndo={undoGrid} onRedo={redoGrid}/>
          <TimetableEditorActions onGenerate={()=>void handleAutoCompletar()} onSave={()=>void handleSalvar(grid)} onPublish={()=>void handlePublicar(grid)}
            busy={!selectedTurma||isLoading||!!baseError||!!turmaError||!!versionError||!versionReady||(revisionMode&&!persistence.ready)||!totalSlots||saving||validating||recovering||quickOpen} generating={autoScheduling} publishing={publishing} published={publishedProof?.scope===versionScope&&horarioStatus==="publicado"} onViewPublished={()=>setShowPublishedDetails(value=>!value)} canPublish={canPublicar&&(!revisionMode||persistence.ready)}/>
      </TimetableActionBar>
  </>:null;
  if(actorChanged)return <div role="alert" className="rounded-xl border border-border p-4 text-sm">A sessão mudou. Reabra o quadro com a sua conta. <Button variant="outline" onClick={()=>window.location.reload()}>Reabrir quadro</Button></div>;
  const setupBody=<HorarioWizard escolaId={escolaId} initialTurno={timeSetupTarget?.turno??turnoId} initialDay={timeSetupTarget?.day} onFinish={closeSetup} onBusyChange={onSetupBusy} embedded/>;
  return (
    <>
      {!embedded && (!inlineContext||(!turmaId&&!showWizard)) && <div className={dashboardModal ? "min-w-0 text-foreground font-sans" : "min-h-screen bg-muted text-foreground font-sans"}>
        <div className={dashboardModal ? "min-w-0" : "mx-auto max-w-7xl p-6"}>
          <HorariosWorkspace turmas={contextualTurmas} loading={baseLoading} error={baseError} onOpen={(id)=>void switchTurma(id)} onRefresh={refreshBaseData} onConfigure={openSetup}/>
        </div>
      </div>}
      {turmaId && (inlineContext?<section hidden={showWizard} className="min-w-0 rounded-xl border border-border bg-card">{editorBody}</section>:<Dialog open={Boolean(turmaId)} onOpenChange={open=>{if(!open)void switchTurma(null)}}>
        <DialogContent closeButton={false} onCloseAutoFocus={event=>{event.preventDefault();editorTriggerRef.current?.focus({preventScroll:true})}} onInteractOutside={event=>event.preventDefault()} className="flex h-[100dvh] w-screen max-w-[1600px] flex-col gap-0 overflow-hidden rounded-none border-border bg-card p-0 text-foreground sm:h-[96dvh] sm:w-[98vw] sm:rounded-xl">
          {editorBody}
        </DialogContent>
      </Dialog>)}
      {showWizard && (inlineContext?<section className="space-y-3 rounded-xl border border-border p-3"><div className="flex items-center justify-between gap-3"><h3 className="font-semibold text-klasse-green">Configurar tempos e salas</h3><Button variant="outline" disabled={setupBusy} onClick={closeSetup}>Voltar</Button></div>{setupBody}</section>:<Dialog open={showWizard} onOpenChange={open=>{if(!open)closeSetup()}}>
        <DialogContent closeButton={false} onCloseAutoFocus={event=>{event.preventDefault();setupTriggerRef.current?.focus({preventScroll:true})}} onInteractOutside={event=>event.preventDefault()} className="flex max-h-[88vh] w-[92vw] max-w-5xl flex-col gap-0 overflow-hidden rounded-xl bg-card p-0">
          <DialogHeader className="shrink-0 border-b border-border px-5 py-4 text-left">
            <div className="flex items-center justify-between gap-3">
              <div><DialogTitle className="text-klasse-green">Configurar tempos e salas</DialogTitle><DialogDescription>Os tempos são partilhados pelas turmas do turno. As salas são opcionais.</DialogDescription></div>
              <Button type="button" variant="outline" disabled={setupBusy} onClick={closeSetup}>Fechar</Button>
            </div>
          </DialogHeader>
          <div className="min-h-0 overflow-y-auto overscroll-contain p-5">
            {setupBody}
          </div>
        </DialogContent>
      </Dialog>)}


      {historyOpen&&<TimetableHistoryDialog open={historyOpen} onClose={()=>setHistoryOpen(false)} loading={historyLoading} error={historyError} versions={versionHistory} sourceId={versaoId}/>}
      {importOpen && <ImportHorarioDialog open={importOpen} onClose={()=>setImportOpen(false)} onApply={next=>editGrid(next,{scope:versionScope,rows:new Map()})} slots={rawSlots.filter(s=>s.turno_id===turnoId)} disciplines={aulas}/>}
      {copyOpen&&<TimetableCopyDialog open={copyOpen} onClose={()=>setCopyOpen(false)} candidates={copyCandidates.map(t=>({id:t.id,nome:formatHorarioTurmaNome(t)}))} busy={autoScheduling} onApply={id=>void copyHorario(id)}/>}
      {curriculoModalOpen && selectedTurma?.curso_id && (
        <Dialog open={curriculoModalOpen} onOpenChange={open=>{if(!open)setCurriculoModalOpen(false)}}><DialogContent closeButton={false} onEscapeKeyDown={event=>event.preventDefault()} onInteractOutside={event=>event.preventDefault()} className="max-h-[88vh] w-[92vw] max-w-3xl overflow-y-auto rounded-xl p-0"><DialogTitle className="sr-only">Configurar disciplina</DialogTitle><DialogDescription className="sr-only">Alterações de referência curricular</DialogDescription>
        <DisciplinaModal escolaId={escolaId ?? undefined}
          embedded
          open={curriculoModalOpen}
          mode="edit"
          initial={(() => {
            const disciplina = curriculoDisciplinas.find((d) => d.id === curriculoSelectedId);
            if (!disciplina) return null;
            return {
              id: disciplina.id,
              nome: disciplina.nome,
              codigo: disciplina.codigo,
              periodos_ativos: disciplina.periodos_ativos?.length
                ? disciplina.periodos_ativos
                : [1, 2, 3],
              periodo_mode: disciplina.periodos_ativos?.length ? "custom" : "ano",
              carga_horaria_semanal: disciplina.carga_horaria_semanal,
              classificacao: disciplina.classificacao ?? (disciplina.is_core ? "core" : "complementar"),

              grupo_opcao_turma: disciplina.grupo_opcao_turma ?? null,
              entra_no_horario: disciplina.entra_no_horario ?? true,
              is_avaliavel: disciplina.is_avaliavel ?? true,
              conta_para_media_med: disciplina.conta_para_media_med ?? true,
              avaliacao: {
                mode: disciplina.avaliacao_mode_key ?? "inherit_school",
                base_id: disciplina.avaliacao_disciplina_id ?? null,
              },
              area: disciplina.area ?? null,
              programa_texto: null,
              class_ids: disciplina.class_ids ?? [],
            };
          })()}
          existingCodes={curriculoDisciplinas.map((d) => d.codigo)}
          existingNames={curriculoDisciplinas.map((d) => d.nome)}
          existingDisciplines={curriculoDisciplinas.map((d) => ({ id: d.id, nome: d.nome, codigo: d.codigo, grupo_opcao_turma: d.grupo_opcao_turma }))}
          classOptions={curriculoClasses}
          disciplineSelector={{
            label: "Disciplina do currículo",
            value: curriculoSelectedId ?? undefined,
            options: curriculoDisciplinas.map((d) => {
              const base = d.base_weekly_hours;
              const isOut = base && base !== d.carga_horaria_semanal;
              return {
                id: d.id,
                nome: d.nome,
                label: isOut ? `⚠ ${d.nome} (MED ${base})` : d.nome,
              };
            }),
            onChange: (id) => setCurriculoSelectedId(id),
          }}
          standardInfo={(() => {
            const disciplina = curriculoDisciplinas.find((d) => d.id === curriculoSelectedId);
            if (!disciplina) return undefined;
            const baseHours = disciplina.base_weekly_hours ?? null;
            const isOut = Boolean(baseHours && baseHours !== disciplina.carga_horaria_semanal);
            return { baseHours, isOutOfStandard: isOut };
          })()}
          onClose={() => setCurriculoModalOpen(false)}
          onSave={handleSaveCurriculoDisciplina}
          onQuickSave={handleQuickSaveCurriculoDisciplina}
        />
        </DialogContent></Dialog>
      )}
    </>
  );
}

