"use client";
import {isAcademicFollowup} from "@/lib/setupStateContract";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useParams, usePathname } from "next/navigation";
import {
  AlertCircle,
  ArrowRight,
  BookOpenCheck,
  CheckCircle2,
  RefreshCw,
  Plus,
  Search,
  Pencil,
  Trash2,
  UserRound,
  Wand2,
} from "lucide-react";
import { ModalShell as SharedModalShell } from "@/components/ui/ModalShell";
import ConfigSystemShell from "@/components/escola/settings/ConfigSystemShell";
import AuthRequiredNotice from "@/components/escola/settings/AuthRequiredNotice";
import { buildConfigMenuItems } from "@/app/escola/[id]/(portal)/admin/configuracoes/_shared/menuItems";
import CurriculumStatusIdentity from "@/components/escola/settings/_components/CurriculumStatusIdentity";
import OfficialCourseInstall from "@/components/escola/settings/OfficialCourseInstall";
import CurriculumBatchEditor, { type CurriculumFollowUp } from "@/components/escola/settings/_components/CurriculumBatchEditor";
import { CurricularChoiceEditor } from "@/components/escola/settings/_components/CurricularChoiceEditor";
import { DisciplinaModal, type DisciplinaForm } from "@/components/escola/settings/_components/DisciplinaModal";
import { useToast, useConfirm } from "@/components/feedback/FeedbackSystem";
import { CoursesSettingsSkeleton } from "@/components/escola/settings/SettingsLoadingSkeletons";
import { useEscolaId } from "@/hooks/useEscolaId";
import { buildContextualPortalHref } from "@/lib/navigation";
import { invalidateSetupStateCache,getOperationalBlockerLink } from "@/lib/setupStateClient";
import { classDefinitionDraft, prepareClassDefinitionBatch, saveClassDefinitionBatch, ClassDefinitionSaveError, type ClassDefinitionDraft } from "@/lib/academico/class-definition-batch";
import { fetchAcademicCataloguePages, AcademicCatalogueReadError, fetchCurriculumRows } from "@/lib/academico/curriculum-class-client";
import { publishCurriculum, reviewCurriculumPublication } from "@/lib/academico/curriculum-publication-client";
import { ClassCapacityField } from "@/components/academico/ClassCapacityField";
import { parseClassCapacity } from "@/lib/academico/class-capacity";
import { buildClassCurriculumApplicationRequest, buildSelfServicePublicationRequest } from "@/lib/academico/curriculo-operacao";
import { cohortGroupLabel, loadPublishedCohortGroups, resizeCohortChoices, validCohortChoices, type CohortChoices, type CohortGroup } from "@/lib/admission/curricular-cohort";

type Curso = { id: string; nome: string; curriculum_key?:string|null; codigo?:string|null; course_code?:string|null };
type Classe = { id: string; curso_id?: string; nome: string; turno?: string | null };
type CurriculoStatus = {
  curso_id: string;
  classe_id?: string | null;
  status: "draft" | "published" | "archived" | "none";
  version: number;
  ano_letivo_id: string;
};

type ImpactData = {
  turmas?: number;
  alunos?: number;
  professores?: number;
};

type SetupReadiness = {
  ano_letivo?: number | null;
  progress_percent?: number;
  ano_letivo_ok?: boolean;
  periodos_ok?: boolean;
  curriculo_ok?: boolean;
  turmas_ok?: boolean;
  operational_readiness?: {
    summary?: { operational_ok?: boolean };
    blockers?: Array<{ code?: string; title?: string; detail?: string; severity?: string }>;
  };
};

type ModalKey = null | "publish" | "classes" | "generate" | "disciplinas";
type ReadinessBlocker = { code?: string; title?: string; detail?: string; severity?: string };

type DisciplinaItem = {
  id: string;
  catalogId: string;
  curriculoId: string;
  nome: string;
  codigo: string;
  carga_horaria_semanal: number;
  is_core: boolean;
  participa_horario: boolean;
  is_avaliavel: boolean;
  conta_para_media_med: boolean;
  avaliacao_mode: "herdar_escola" | "personalizada";
  area?: string | null;
  classificacao?: "core" | "complementar" | "optativa" | null;
  grupo_opcao_turma?: string | null;
  periodos_ativos?: number[] | null;
  entra_no_horario?: boolean | null;
  avaliacao_mode_key?: "inherit_school" | "custom" | "inherit_disciplina" | null;
  avaliacao_disciplina_id?: string | null;
  avaliacao_modelo_id?: string | null;
  modelo_excecao_id?: string | null;
  status_completude?: string | null;
  curriculo_status?: string | null;
  matrix_ids: string[];
  class_ids?: string[];
  matrix_by_class?: Record<string, string[]>;
};

type CursoContext = {
  cursoId: string;
  classesBase?: Classe[];
  disciplinas?: DisciplinaItem[];
};

type ClassDraft = ClassDefinitionDraft;

type GenerateRow = {
  classId: string;
  nome: string;
  turno: "M" | "T" | "N";
  quantidade: number;
  enabled: boolean;
  groups: CohortGroup[];
  choices: CohortChoices[];
};

const getDefaultTurno = (turno?: string | null): "M" | "T" | "N" => {
  const value = (turno ?? "").toUpperCase();
  if (value === "T" || value === "N") return value;
  return "M";
};

const ModalShell = ({title, subtitle, children, footer, onClose, closeDisabled=false}: {
  title: string;
  subtitle?: string;
  children: React.ReactNode;
  footer?: React.ReactNode;
  onClose: () => void;
  closeDisabled?: boolean;
}) => (
  <SharedModalShell open title={title} description={subtitle} onClose={onClose} footer={footer} closeDisabled={closeDisabled} mobileFullscreen>
    <div className="space-y-4">{children}</div>
  </SharedModalShell>
);

export default function CurriculumConfigurationWorkspace({schoolId,academicOnly=false,canManageClasses=true,canEditClassDefinitions=false,canInstallCourses=false,installationOnly=false,polos=[]}:{schoolId?:string;academicOnly?:boolean;canManageClasses?:boolean;canEditClassDefinitions?:boolean;canInstallCourses?:boolean;installationOnly?:boolean;polos?:{id:string;nome:string}[]}={}) {
  const params = useParams() as { id?: string };
  const escolaId = schoolId ?? params?.id;
  const { escolaSlug } = useEscolaId();
  const escolaParam = schoolId ?? escolaSlug ?? escolaId;
  const baseRaw = "/admin/configuracoes";
  const pathname = usePathname();
  const portalHref = (path: string) => buildContextualPortalHref(escolaParam, path, pathname);
  const base = portalHref(baseRaw);
  const { success, error, toast: rawToast, dismiss } = useToast();
  const confirm = useConfirm();
  const menuItems = academicOnly ? [] : buildConfigMenuItems(base);

  const generationRetry=useRef<{body:string;key:string}|null>(null);
  const generationLock=useRef(false);
  const [generationCapacity,setGenerationCapacity]=useState("");
  const [generationPole,setGenerationPole]=useState(polos.length===1?polos[0].id:"");
  const [loading, setLoading] = useState(true);
  const [loadError,setLoadError]=useState("");
  const [authRequired, setAuthRequired] = useState(false);
  const [impact, setImpact] = useState<ImpactData>({});
  const [setupReadiness, setSetupReadiness] = useState<SetupReadiness | null>(null);
  const [assigningTeachers, setAssigningTeachers] = useState(false);
  const [cursos, setCursos] = useState<Curso[]>([]);
  const [courseSearch, setCourseSearch] = useState("");
  const [disciplineSearch, setDisciplineSearch] = useState("");
  const [classes, setClasses] = useState<Classe[]>([]);
  const [curriculos, setCurriculos] = useState<CurriculoStatus[]>([]);
  const [anoLetivo, setAnoLetivo] = useState<{ id: string; ano: number } | null>(null);

  const [modal, setModal] = useState<ModalKey>(null);
  const [selectedCursoId, setSelectedCursoId] = useState<string | null>(null);
  const [ctx, setCtx] = useState<CursoContext | null>(null);
  const [modalLoading, setModalLoading] = useState(false);
  const [modalActionLoading, setModalActionLoading] = useState(false);

  const [publishIdempotencyKey, setPublishIdempotencyKey] = useState<string | null>(null);
  const [activeReadinessBlocker, setActiveReadinessBlocker] = useState<ReadinessBlocker | null>(null);

  const classDefinitionLock=useRef(false);
  const [classDefinitionRefreshRequired,setClassDefinitionRefreshRequired]=useState(false);
  const classDefinitionEditable=!installationOnly&&(!academicOnly||(canManageClasses&&canEditClassDefinitions));
  const [classesDrafts, setClassesDrafts] = useState<ClassDraft[]>([]);
  const [generateRows, setGenerateRows] = useState<GenerateRow[]>([]);
  const [choiceEditorOpen,setChoiceEditorOpen]=useState(false);
  const batchEnabled = process.env.NEXT_PUBLIC_KLASSE_CURRICULUM_SELF_SERVICE === "true";
  const atomicEditEnabled = process.env.NEXT_PUBLIC_KLASSE_CURRICULUM_ATOMIC_EDIT === "true";
  const [batch, setBatch] = useState<{ source: { id: string; nome: string } | null; draftOnly?:boolean } | null>(null);
  const [batchBusy, setBatchBusy] = useState(false);
  const [publicationFollowUp, setPublicationFollowUp] = useState<CurriculumFollowUp | null>(null);
  const [disciplineClassId,setDisciplineClassId] = useState<string | null>(null);
  const autoOpen = useRef(false);
  const modalRequest = useRef(0);

  const [disciplinaModalOpen, setDisciplinaModalOpen] = useState(false);
  const [evaluationModels,setEvaluationModels]=useState<{id:string;nome:string;curso_id:string|null}[]>([]);
  useEffect(()=>{if(!disciplinaModalOpen||!escolaId)return;const controller=new AbortController();setEvaluationModels([]);void fetch(`/api/escolas/${escolaId}/modelos-avaliacao?tipo=trimestral&limit=50`,{cache:"no-store",signal:controller.signal}).then(async res=>{const j=await res.json();if(!controller.signal.aborted&&res.ok&&j.ok===true&&Array.isArray(j.data))setEvaluationModels(j.data);}).catch(()=>undefined);return()=>controller.abort();},[disciplinaModalOpen,escolaId]);
  const [disciplinaModalMode, setDisciplinaModalMode] = useState<"create" | "edit">("create");
  const [disciplinaEditing, setDisciplinaEditing] = useState<DisciplinaForm | null>(null);
  const [disciplinaEditingMatrixIds, setDisciplinaEditingMatrixIds] = useState<string[]>([]);
  const [disciplinaEditingMatrixByClass, setDisciplinaEditingMatrixByClass] = useState<Record<string, string[]>>({});

  const fetchCurriculoStatus = useCallback(async () => {
    if (!escolaParam) return;
    const res = await fetch(`/api/escola/${escolaParam}/admin/curriculo/status`, { cache: "no-store" });
    const json = await res.json().catch(() => null);
    if (res.ok) {
      setCurriculos(json?.curriculos ?? []);
      setAnoLetivo(json?.ano_letivo ?? null);
    }
  }, [escolaParam]);

  const loadData = useCallback(async (requireSuccess=false) => {
    if (!escolaId || !escolaParam) {if(requireSuccess)throw new Error("Escola indisponível.");return;}
    setLoading(true);
    setLoadError("");
    try {
      const [cursosRows, classesRows, curriculoRes, impactRes, setupRes] = await Promise.all([
        fetchAcademicCataloguePages<Curso>(`/api/escolas/${escolaId}/cursos`),
        fetchAcademicCataloguePages<Classe>(`/api/escolas/${escolaId}/classes`),
        fetch(`/api/escola/${escolaParam}/admin/curriculo/status`, { cache: "no-store" }),
        academicOnly ? Promise.resolve(null) : fetch(`/api/escola/${escolaParam}/admin/setup/impact`, {
          method: "POST",
          body: JSON.stringify({}),
        }),
        academicOnly ? Promise.resolve(null) : fetch(`/api/escola/${escolaParam}/admin/setup/status`, { cache: "no-store" }),
      ]);
      if ([curriculoRes, impactRes, setupRes].some((res) => res?.status === 401)) {
        setAuthRequired(true);
        if(requireSuccess)throw new Error("Sessão expirada.");
        return;
      }
      setAuthRequired(false);
      if(!curriculoRes.ok)throw new Error("Não foi possível carregar os dados académicos.");
      setCursos(cursosRows);
      setClasses(classesRows);

      const curriculoJson = await curriculoRes.json().catch(() => null);
      if(requireSuccess&&(!Array.isArray(curriculoJson?.curriculos)||!curriculoJson?.ano_letivo?.id))throw new Error("Currículo não confirmado.");
      if (curriculoRes.ok) {
        setCurriculos(curriculoJson?.curriculos ?? []);
        setAnoLetivo(curriculoJson?.ano_letivo ?? null);
      }

      const impactJson = await impactRes?.json().catch(() => null);
      if (impactRes?.ok) {
        setImpact({
          turmas: impactJson?.data?.counts?.turmas_afetadas,
          alunos: impactJson?.data?.counts?.alunos_afetados,
          professores: impactJson?.data?.counts?.professores_afetados,
        });
      }

      const setupJson = await setupRes?.json().catch(() => null);
      if (setupRes?.ok && setupJson?.ok) {
        setSetupReadiness(setupJson.data ?? null);
      }
    } catch (e) {
      if(e instanceof AcademicCatalogueReadError&&e.status===401){setAuthRequired(true);if(requireSuccess)throw e;return;}
      setLoadError(e instanceof Error?e.message:"Não foi possível carregar os dados académicos.");
      console.error(e);
      rawToast({
        variant: "error",
        title: "Erro ao carregar dados acadêmicos.",
        duration: 6000,
      });
      if(requireSuccess)throw e;
    } finally {
      setLoading(false);
    }
  }, [academicOnly, rawToast, escolaId, escolaParam]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const fetchCourseClasses = useCallback(
    async (cursoId: string): Promise<Classe[]> => {
      return fetchAcademicCataloguePages<Classe>(`/api/escolas/${escolaId}/classes?curso_id=${encodeURIComponent(cursoId)}`);
    },
    [escolaId]
  );

  const fetchCourseDisciplinas = useCallback(
    async (cursoId: string): Promise<DisciplinaItem[]> => {
      if (!anoLetivo?.id) throw new Error("Seleccione o ano lectivo.");
      const rows=await fetchCurriculumRows(escolaId!,cursoId,anoLetivo.id);
      const draftVersions = new Map<string,Set<string>>();
      for (const row of rows.filter(row=>row.curriculo_status==="draft")) {
        const versions = draftVersions.get(row.classe_id) ?? new Set<string>();
        versions.add(row.curriculo_id);
        draftVersions.set(row.classe_id,versions);
      }
      if ([...draftVersions.values()].some(versions=>versions.size>1)) throw new Error("Existe mais de um rascunho para uma classe. Reveja o currículo.");
      const draftClasses = new Set(draftVersions.keys());
      const effectiveRows = rows.filter(row=>draftClasses.has(row.classe_id)?row.curriculo_status==="draft":row.curriculo_status==="published");
      const map = new Map<string, DisciplinaItem>();
      effectiveRows.forEach((item: any) => {
        const key = item.id;
        const existing = map.get(key);
        const incomingStatus = item.curriculo_status ?? null;
        const base = existing ?? {
          id: key,
          catalogId: item.disciplina_id,
          curriculoId: item.curriculo_id,
          nome: item.nome,
          codigo: item.sigla ?? item.codigo ?? item.nome?.slice(0, 6)?.toUpperCase() ?? "",
          carga_horaria_semanal: Number(item.carga_horaria_semanal ?? item.carga_horaria ?? 0),
          is_core: Boolean(item.is_core ?? (item.classificacao === "core" || item.tipo === "core")),
          participa_horario: item.entra_no_horario ?? true,
          is_avaliavel: item.is_avaliavel ?? true,
          conta_para_media_med: item.conta_para_media_med ?? true,
          avaliacao_mode: item.avaliacao_mode === "custom" ? "personalizada" : "herdar_escola",
          area: item.area ?? null,
          classificacao: item.classificacao ?? null,

          grupo_opcao_turma: item.grupo_opcao_turma ?? null,
          periodos_ativos: item.periodos_ativos ?? null,
          entra_no_horario: item.entra_no_horario ?? null,
          avaliacao_mode_key: item.avaliacao_mode ?? null,
          avaliacao_disciplina_id: item.avaliacao_disciplina_id ?? null,
          avaliacao_modelo_id: item.avaliacao_modelo_id ?? null,
          modelo_excecao_id: item.modelo_excecao_id ?? null,
          status_completude: item.status_completude ?? null,
          curriculo_status: incomingStatus,
          matrix_ids: [] as string[], // Explicitly cast to string[]
          class_ids: [] as string[],
          matrix_by_class: {} as Record<string, string[]>,
        };

        const shouldReplace =
          existing && incomingStatus === "draft" && existing.curriculo_status !== "draft";
        const nextBase = shouldReplace ? { ...base, matrix_ids: [] as string[] } : base;

        const matrixIds = nextBase.matrix_ids ?? [];
        if (item.id && !matrixIds.includes(item.id as string)) {
          matrixIds.push(item.id as string);
        }

        const classId = item.classe_id as string | undefined;
        const classIds = nextBase.class_ids ?? [];
        const matrixByClass = nextBase.matrix_by_class ?? {};
        if (classId) {
          if (!classIds.includes(classId)) classIds.push(classId);
          const classMatrixIds = matrixByClass[classId] ?? [];
          if (item.id && !classMatrixIds.includes(item.id as string)) {
            classMatrixIds.push(item.id as string);
          }
          matrixByClass[classId] = classMatrixIds;
        }

        map.set(key, {
          ...nextBase,
          matrix_ids: matrixIds,
          class_ids: classIds,
          matrix_by_class: matrixByClass,
        });
      });

      return Array.from(map.values());
    },
    [escolaId,anoLetivo?.id]
  );

  const closeModal = () => {
    if (batchBusy || classDefinitionLock.current) return;
    setClassDefinitionRefreshRequired(false);
    setBatch(null);
    setPublicationFollowUp(null);
    setModal(null);
    setSelectedCursoId(null);
    setCtx(null);
    setPublishIdempotencyKey(null);
    setClassesDrafts([]);
    modalRequest.current += 1;
    setGenerateRows([]);
    setDisciplineClassId(null);
    setChoiceEditorOpen(false);
    setDisciplinaModalOpen(false);
  };

  const openModal = async (cursoId: string, key: ModalKey, requestedClassId?: string) => {
    if (installationOnly || !escolaId || classDefinitionLock.current || (key === "generate" && !canManageClasses)) return;
    setClassDefinitionRefreshRequired(false);
    const request = ++modalRequest.current;
    setSelectedCursoId(cursoId);
    setModal(key);
    setModalLoading(true);
    if (key === "publish") setPublishIdempotencyKey(crypto.randomUUID());
    if (key === "generate") setGenerationCapacity("");

    try {
      let classesBase: Classe[] | undefined;
      let disciplinas: DisciplinaItem[] | undefined;

      if (key === "classes" || key === "generate" || key === "disciplinas") {
        classesBase = await fetchCourseClasses(cursoId);
      }
      if (key === "disciplinas") {
        disciplinas = await fetchCourseDisciplinas(cursoId);
      }

      const publishedGroups = key === "generate" && anoLetivo?.id ? await loadPublishedCohortGroups(escolaId,cursoId,anoLetivo.id) : null;
      if (key === "generate" && (!publishedGroups || classesBase?.some(c => !Object.prototype.hasOwnProperty.call(publishedGroups,c.id)))) {
        throw new Error("Publique o currículo das classes antes de criar turmas.");
      }
      if (request !== modalRequest.current) return;
      if (requestedClassId && !classesBase?.some(c=>c.id===requestedClassId)) throw new Error("A classe já não está disponível. Actualize o estado da escola.");
      setCtx({ cursoId, classesBase, disciplinas });
      setDisciplineClassId(classesBase?.find(c=>c.id===requestedClassId)?.id ?? classesBase?.[0]?.id ?? null);

      if (classesBase) {
        setClassesDrafts(
          classesBase.map(c=>classDefinitionDraft(c,academicOnly))
        );
        setGenerateRows(
          classesBase.map((c) => ({
            classId: c.id,
            nome: c.nome,
            turno: getDefaultTurno(c.turno),
            quantidade: 1,
            enabled: true,
            groups: publishedGroups?.[c.id] ?? [],
            choices: resizeCohortChoices(publishedGroups?.[c.id] ?? [],[],1),
          }))
        );
      }
    } catch (e: any) {
      if (request !== modalRequest.current) return;
      error(e?.message || "Falha ao carregar dados do curso.");
      setModal(null);
    } finally {
      if (request === modalRequest.current) setModalLoading(false);
    }
  };

  useEffect(()=>{
    if (installationOnly || autoOpen.current || loading || !anoLetivo?.id) return;
    const query = new URLSearchParams(window.location.search);
    const editCourse=query.get("editarCurso");
    const editClass=query.get("editarClasse");
    if(editCourse&&editClass&&cursos.some(c=>c.id===editCourse)){
      autoOpen.current=true;
      void openModal(editCourse,"disciplinas",editClass);
      return;
    }
    const requested = query.get("criarTurmas");
    if (!requested || !cursos.some(c=>c.id===requested)) return;
    autoOpen.current=true;
    void openModal(requested,"generate");
  },[installationOnly,loading,anoLetivo?.id,cursos]);

  const selectedCurso = useMemo(
    () => cursos.find((curso) => curso.id === selectedCursoId) ?? null,
    [cursos, selectedCursoId]
  );

  const selectedCurriculo = useMemo(() => {
    const rows = curriculos.filter((c) => c.curso_id === selectedCursoId);
    if (rows.length === 0) return null;
    return rows.reduce((latest, row) => (row.version > latest.version ? row : latest), rows[0]);
  }, [curriculos, selectedCursoId]);
  const selectedClassDraft = useMemo(() => {
    if (!selectedCursoId || !disciplineClassId || !anoLetivo?.id) return null;
    return curriculos.find(c => c.curso_id === selectedCursoId && c.classe_id === disciplineClassId && c.ano_letivo_id === anoLetivo.id && c.status === "draft") ?? null;
  }, [curriculos, selectedCursoId, disciplineClassId, anoLetivo?.id]);
  const classApplyLock = useRef(false);
  const selectedCurriculoAllPublished = useMemo(() => {
    const rows = curriculos.filter((c) => c.curso_id === selectedCursoId);
    if (rows.length === 0) return false;
    return rows.every((row) => row.status === "published");
  }, [curriculos, selectedCursoId]);
  const pendingPublishedClasses = useMemo(() => {
    if (!selectedCursoId) return [] as Classe[];
    const courseClasses = classes.filter((c) => c.curso_id === selectedCursoId);
    if (courseClasses.length === 0) return [];
    const publishedSet = new Set(
      curriculos
        .filter((c) => c.curso_id === selectedCursoId && c.status === "published")
        .map((c) => c.classe_id)
    );
    return courseClasses.filter((cls) => !publishedSet.has(cls.id));
  }, [classes, curriculos, selectedCursoId]);

  const buildPublishSyncMessage = (json: any) => {
    const syncInfo = json?.sync_turmas;
    const existingSync = json?.sync_existing_turmas;
    const existingSyncExecuted = Boolean(existingSync?.executed);
    const existingSyncInserted = Number(existingSync?.inserted ?? 0);
    const existingSyncUpdated = Number(existingSync?.updated ?? 0);
    const retained = Number(existingSync?.obsolete_count ?? 0);
    const draftScheduleCount = Number(json?.silent_schedule?.draft_turmas?.length ?? 0);

    const baseMessage = syncInfo
      ? "As turmas existentes foram preservadas."
      : "";
    const syncMessage = existingSyncExecuted
      ? `${baseMessage}${baseMessage ? " " : ""}Disciplinas nas turmas: ${existingSyncInserted} adicionada(s), ${existingSyncUpdated} actualizada(s).`
      : baseMessage;
    const scheduleMessage = draftScheduleCount > 0
      ? `${syncMessage ? `${syncMessage} ` : ""}Proposta de horário criada para ${draftScheduleCount} turma(s); revise antes de publicar.`
      : "";
    return [scheduleMessage || syncMessage, retained > 0 ? `${retained} vínculo(s) arquivado(s) preservado(s) para revisão.` : '', json?.pending?.auto_generate ? 'Currículo publicado; a geração de turmas ficou pendente.' : ''].filter(Boolean).join(' ') || undefined;
  };

  const resolvePublishNetworkIssue = (err: unknown) => {
    const message = String((err as any)?.message ?? "").toLowerCase();
    const isNavigatorOffline = typeof navigator !== "undefined" && navigator.onLine === false;
    const isTransientNetwork =
      isNavigatorOffline ||
      message.includes("err_network_changed") ||
      message.includes("network changed") ||
      message.includes("failed to fetch") ||
      message.includes("load failed") ||
      message.includes("networkerror");

    if (!isTransientNetwork) return null;

    return {
      title: "Falha de conexão ao publicar currículo.",
      detail:
        "A conexão de rede mudou durante a operação. Verifique internet/VPN e tente publicar novamente.",
    };
  };

  const handlePublish = async () => {
    if (!escolaId || !selectedCurriculo || !selectedCursoId) return;
    if (modalActionLoading) return;

    setModalActionLoading(true);
    try {
      const idempotencyKey = publishIdempotencyKey ?? crypto.randomUUID();
      if (!publishIdempotencyKey) setPublishIdempotencyKey(idempotencyKey);
      const impactDigest=await reviewCurriculumPublication(escolaId,buildSelfServicePublicationRequest({cursoId:selectedCursoId,anoLetivoId:selectedCurriculo.ano_letivo_id,version:selectedCurriculo.version}),confirm);
      if(!impactDigest)return;
      const {res,json}=await publishCurriculum(escolaId!,buildSelfServicePublicationRequest({
          cursoId: selectedCursoId,
          anoLetivoId: selectedCurriculo.ano_letivo_id,
          version: selectedCurriculo.version,
        }),idempotencyKey,impactDigest);
      if (!res.ok || json?.ok === false) {
        throw new Error(json?.error || "Falha ao publicar currículo.");
      }
      await fetchCurriculoStatus();
      success(
        "Currículo publicado.",
        buildPublishSyncMessage(json)
      );
      closeModal();
    } catch (e: any) {
      const networkIssue = resolvePublishNetworkIssue(e);
      if (networkIssue) {
        error(networkIssue.title, networkIssue.detail);
        return;
      }
      error(e?.message || "Erro ao publicar currículo.");
    } finally {
      setModalActionLoading(false);
    }
  };

  const handleApplySelectedClass = async () => {
    if (!escolaId || !selectedCursoId || !selectedClassDraft || !disciplineClassId || modalActionLoading || modalLoading || classApplyLock.current) return;
    classApplyLock.current = true;
    setModalActionLoading(true);
    const courseId = selectedCursoId;
    try {
      const impactDigest=await reviewCurriculumPublication(escolaId,buildClassCurriculumApplicationRequest({cursoId:courseId,classeId:disciplineClassId,anoLetivoId:selectedClassDraft.ano_letivo_id,version:selectedClassDraft.version}),confirm);
      if(!impactDigest)return;
      const {res,json} = await publishCurriculum(escolaId, buildClassCurriculumApplicationRequest({
        cursoId: courseId,
        classeId: disciplineClassId,
        anoLetivoId: selectedClassDraft.ano_letivo_id,
        version: selectedClassDraft.version,
      }), crypto.randomUUID(),impactDigest);
      if (!res.ok || json?.ok === false) throw new Error(json?.error || "Não foi possível aplicar as alterações.");
      success("Alterações aplicadas.", buildPublishSyncMessage(json));
      // Refresh separately: a read failure after a committed publication must
      // not be presented as a failed write or trigger a duplicate publication.
      try {
        const disciplinas = await fetchCourseDisciplinas(courseId);
        setCtx(prev => prev?.cursoId === courseId ? {...prev, disciplinas} : prev);
        await fetchCurriculoStatus();
      } catch {
        error("Actualize a página para consultar o currículo actualizado.");
      }
    } catch (e) {
      const networkIssue = resolvePublishNetworkIssue(e);
      if (networkIssue) error(networkIssue.title, networkIssue.detail);
      else error(e instanceof Error ? e.message : "Não foi possível aplicar as alterações.");
    } finally {
      classApplyLock.current = false;
      setModalActionLoading(false);
    }
  };

  const handleSaveClasses = async () => {
    if (!classDefinitionEditable || !escolaId || !selectedCursoId || modalLoading || classDefinitionRefreshRequired || classDefinitionLock.current) return;
    const updates=classesDrafts.filter(row=>row.isNew||row.isDirty);
    if(!updates.length)return;
    const batch=academicOnly?prepareClassDefinitionBatch(selectedCursoId,updates):null;
    if(batch&&!batch.success){error(batch.error.issues[0]?.message||"Dados inválidos.");return;}
    classDefinitionLock.current=true;
    setModalActionLoading(true);
    try {
      if(batch?.success){
        await saveClassDefinitionBatch(escolaId,batch.data);
        invalidateSetupStateCache(escolaId);
      }else await Promise.all(
        updates.map(async (row) => {
          if (row.isNew) {
            const res = await fetch(`/api/escolas/${escolaId}/classes`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                nome: row.nome,
                curso_id: selectedCursoId,
                turno: row.turno ?? "M",
              }),
            });
            const json = await res.json().catch(() => null);
            if (!res.ok || json?.ok === false) {
              throw new Error(json?.error || "Falha ao criar classe.");
            }
          } else if (row.isDirty) {
            const res = await fetch(`/api/escolas/${escolaId}/classes/${row.id}`, {
              method: "PUT",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ nome: row.nome, turno: row.turno ?? "M" }),
            });
            const json = await res.json().catch(() => null);
            if (!res.ok || json?.ok === false) {
              throw new Error(json?.error || "Falha ao atualizar classe.");
            }
          }
        })
      );

      if(academicOnly)success("Classes guardadas.");
      let classesBase:Classe[];
      try{classesBase=await fetchCourseClasses(selectedCursoId);}
      catch{
        if(academicOnly){setClassDefinitionRefreshRequired(true);error("Classes guardadas. Actualize a listagem antes de editar novamente.");return;}
        throw new Error("Actualize as classes.");
      }
      setCtx((prev) => (prev ? { ...prev, classesBase } : prev));
      setClasses((prev) => prev.filter((c) => c.curso_id !== selectedCursoId).concat(classesBase));
      setClassesDrafts(
        classesBase.map(c=>classDefinitionDraft(c,academicOnly))
      );
      if(!academicOnly)success("Classes base guardadas.");
    } catch (e: any) {
      if(e instanceof ClassDefinitionSaveError&&e.refreshRequired)setClassDefinitionRefreshRequired(true);
      error(e?.message || "Falha ao guardar classes.");
    } finally {
      classDefinitionLock.current=false;
      setModalActionLoading(false);
    }
  };

  const handleDeleteClass = async (id: string) => {
    if (!escolaId || classDefinitionLock.current || !classDefinitionEditable || classDefinitionRefreshRequired) return;
    const draft = classesDrafts.find((row) => row.id === id);
    if (!draft || (academicOnly&&!draft.isNew)) return;
    if (draft.isNew) {
      setClassesDrafts((prev) => prev.filter((row) => row.id !== id));
      return;
    }
    try {
      const res = await fetch(`/api/escolas/${escolaId}/classes/${id}`, { method: "DELETE" });
      const json = await res.json().catch(() => null);
      if (!res.ok || json?.ok === false) {
        throw new Error(json?.error || "Falha ao remover classe.");
      }
      setClassesDrafts((prev) => prev.filter((row) => row.id !== id));
      success("Classe removida.");
    } catch (e: any) {
      error(e?.message || "Erro ao remover classe.");
    }
  };

  const handleGenerateTurmas = async () => {
    if (!canManageClasses || !escolaId || !selectedCursoId || !anoLetivo || generationLock.current) return;
    const capacity=parseClassCapacity(generationCapacity);
    if(capacity===null||(polos.length>0&&!polos.some(p=>p.id===generationPole))){error("Confirme a capacidade e o polo das turmas.");return;}
    if (!selectedCurriculoAllPublished) {
      const names = pendingPublishedClasses.map((cls) => cls.nome).join(", ");
      error(
        names
          ? `Publique o currículo das classes: ${names}.`
          : "Publique o currículo antes de gerar turmas."
      );
      return;
    }

    if (generateRows.some(row=>row.enabled && (row.choices.length !== row.quantidade || row.choices.some(choice=>!validCohortChoices(row.groups,choice))))) {
      error("Seleccione as disciplinas de cada turma.");
      return;
    }
    const payload = generateRows
      .filter(row=>row.enabled)
      .flatMap(row=>row.groups.length ? row.choices.map(choice=>({
        classeId:row.classId,turno:row.turno,quantidade:1,opcoes_curriculares_turma:choice,
      })) : [{classeId:row.classId,turno:row.turno,quantidade:row.quantidade}]);

    if (!payload.length) {
      error("Selecione ao menos uma classe.");
      return;
    }

    const body=JSON.stringify({cursoId:selectedCursoId,anoLetivo:anoLetivo.ano,capacidadeMaxima:capacity,...(generationPole?{poloId:generationPole}:{}),turmas:payload});
    if(generationRetry.current?.body!==body)generationRetry.current={body,key:crypto.randomUUID()};
    generationLock.current=true;
    setModalActionLoading(true);
    try {
      const res = await fetch(`/api/escola/${escolaParam}/admin/turmas/generate`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": generationRetry.current.key,
        },
        body,
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || json?.ok === false) {
        throw new Error(json?.error || "Falha ao gerar turmas.");
      }
      generationRetry.current=null;
      success("Turmas geradas com sucesso.");
      closeModal();
    } catch (e: any) {
      error(e?.message || "Erro ao gerar turmas.");
    } finally {
      generationLock.current=false;
      setModalActionLoading(false);
    }
  };

  const openCreateDisciplina = () => {
    setDisciplinaModalMode("create");
    setDisciplinaEditing(null);
    setDisciplinaEditingMatrixIds([]);
    setDisciplinaModalOpen(true);
  };

  const openEditDisciplina = (disciplina: DisciplinaItem) => {
    setDisciplinaModalMode("edit");
    setDisciplinaEditing({
      id: disciplina.id,
      nome: disciplina.nome,
      codigo: disciplina.codigo,
      periodos_ativos: disciplina.periodos_ativos?.length ? disciplina.periodos_ativos : [1, 2, 3],
      periodo_mode: disciplina.periodos_ativos?.length ? "custom" : "ano",
      carga_horaria_semanal: disciplina.carga_horaria_semanal,
      classificacao: disciplina.classificacao ?? (disciplina.is_core ? "core" : "complementar"),

      grupo_opcao_turma: disciplina.grupo_opcao_turma ?? null,
      entra_no_horario: disciplina.entra_no_horario ?? disciplina.participa_horario,
      is_avaliavel: disciplina.is_avaliavel ?? true,
      conta_para_media_med: disciplina.conta_para_media_med ?? true,
      avaliacao: {
        mode: disciplina.avaliacao_mode_key ?? (disciplina.avaliacao_mode === "personalizada" ? "custom" : "inherit_school"),
        base_id: disciplina.avaliacao_disciplina_id ?? null,
      },
      modelo_excecao_id: disciplina.modelo_excecao_id ?? disciplina.avaliacao_modelo_id ?? null,
      area: disciplina.area ?? null,
      programa_texto: null,
      class_ids: disciplina.class_ids ?? [],
    });
    setDisciplinaEditingMatrixIds(disciplina.matrix_ids ?? []);
    setDisciplinaEditingMatrixByClass(disciplina.matrix_by_class ?? {});
    setDisciplinaModalOpen(true);
  };

  // The atomic writer is deliberately restricted to an existing official
  // ordinary subject. Never silently fall back to a two-request mutation
  // after an atomic request fails or its result cannot be confirmed.
  const officialClass = ctx?.disciplinas?.find(d=>d.class_ids?.includes(disciplineClassId??"")&&d.curriculo_status==="published");
  const atomicEditSelected = atomicEditEnabled && Boolean(officialClass) && (disciplinaModalMode==="create" ||
    Boolean(disciplinaEditing?.id && ctx?.disciplinas?.find(d=>d.id===disciplinaEditing.id&&d.curriculo_status==="published")));
  const mutationLock=useRef(false);
  const performAtomicMutation=async (body:Record<string,unknown>)=>{
    if(!escolaId||!selectedCursoId||!disciplineClassId||!anoLetivo?.id||!officialClass)throw new Error("Actualize o currículo e seleccione a classe.");
    if(mutationLock.current)throw new Error("Uma alteração está em curso.");
    const courseId=selectedCursoId;mutationLock.current=true;setModalActionLoading(true);
    try{
      const res=await fetch(`/api/escolas/${escolaId}/disciplinas/atomic-edit`,{method:"POST",headers:{"Content-Type":"application/json"},
        body:JSON.stringify({cursoId:courseId,classeId:disciplineClassId,anoLetivoId:anoLetivo.id,...body})});
      const json=await res.json().catch(()=>null);
      if(!res.ok||json?.ok!==true)throw new Error(json?.error||"Não foi possível confirmar a alteração. Actualize o currículo antes de repetir.");
      invalidateSetupStateCache(escolaId);setPublicationFollowUp(json.data?.followUp??null);
      success(json.data?.unchanged?"Não há alterações por aplicar.":json.data?.reviewRequired?"Alterações guardadas para revisão.":"Alterações aplicadas.",json.data?.reviewRequired?"Reveja e publique o currículo da classe.":undefined);
      try{const disciplinas=await fetchCourseDisciplinas(courseId);setCtx(prev=>prev?.cursoId===courseId?{...prev,disciplinas}:prev);await fetchCurriculoStatus();}
      catch{error("Actualize a página para consultar o currículo actualizado.");}
    }finally{mutationLock.current=false;setModalActionLoading(false);}
  };
  const handleAtomicEdit=async(payload:DisciplinaForm)=>{
    if(!disciplineClassId)throw new Error("Seleccione a classe.");
    if(payload.class_ids&&(payload.class_ids.length!==1||payload.class_ids[0]!==disciplineClassId))throw new Error("Seleccione apenas a classe actual.");
    const source=ctx?.disciplinas?.find(d=>d.id===disciplinaEditing?.id&&d.class_ids?.includes(disciplineClassId));
    const current=ctx?.disciplinas?.find(d=>d.class_ids?.includes(disciplineClassId)&&d.curriculo_status==="published");
    const curriculumId=disciplinaModalMode==="create"?current?.curriculoId:source?.curriculoId;
    if(!curriculumId)throw new Error("Actualize o currículo antes de aplicar.");
    const evaluation={mode:payload.avaliacao.mode,modelId:payload.avaliacao.mode==="custom"?payload.modelo_excecao_id??null:null,baseId:payload.avaliacao.mode==="inherit_disciplina"?payload.avaliacao.base_id??null:null};
    const fields={curriculumId,carga:payload.carga_horaria_semanal,periodos:payload.periodos_ativos,horario:payload.entra_no_horario,media:payload.conta_para_media_med,classificacao:payload.classificacao,evaluation};
    if(payload.grupo_opcao_turma!==undefined)throw new Error("Para alterar as alternativas, utilize Escolhas da turma.");
    if(disciplinaModalMode==="create"){
      await performAtomicMutation({action:"create",...fields,nome:payload.nome,sigla:payload.codigo,area:payload.area??null,isAvaliavel:payload.is_avaliavel});return;
    }
    if(!source||!disciplinaEditing||source.curriculo_status!=="published"||payload.nome!==disciplinaEditing.nome||payload.codigo!==disciplinaEditing.codigo||
      (payload.area??null)!==(disciplinaEditing.area??null)||payload.is_avaliavel!==disciplinaEditing.is_avaliavel)throw new Error("A identidade partilhada da disciplina não pode ser alterada nesta classe.");
    await performAtomicMutation({action:"edit",...fields,matrixId:source.id});
  };

  const handleSaveDisciplina = async (payload: DisciplinaForm) => {
    if (!escolaId || !selectedCursoId || !ctx?.classesBase) throw new Error("Seleccione o curso e a classe.");
    try {
      if (atomicEditSelected) { await handleAtomicEdit(payload); return; }
      if (disciplinaModalMode === "create") {
        if (!ctx.classesBase.length) {
          throw new Error("Cadastre classes antes.");
        }
        const targetClassIds = payload.class_ids?.length
          ? payload.class_ids
          : ctx.classesBase.map((classe) => classe.id);
        const targetClasses = ctx.classesBase.filter((classe) => targetClassIds.includes(classe.id));
        if (!targetClasses.length) {
          throw new Error("Seleccione ao menos uma classe.");
        }
        await Promise.all(
          targetClasses.map(async (classe) => {
            const res = await fetch(`/api/escolas/${escolaId}/disciplinas`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                nome: payload.nome,
                curso_id: selectedCursoId,
                classe_id: classe.id,
                sigla: payload.codigo,
                carga_horaria_semanal: payload.carga_horaria_semanal,
                carga_horaria: payload.carga_horaria_semanal,
                classificacao: payload.classificacao,
                grupo_opcao_turma: payload.grupo_opcao_turma,
                is_avaliavel: payload.is_avaliavel ?? true,
                conta_para_media_med: payload.conta_para_media_med ?? true,
                area: payload.area ?? null,
                periodos_ativos: payload.periodos_ativos,
                entra_no_horario: payload.entra_no_horario,
                avaliacao_mode: payload.avaliacao.mode,
                avaliacao_modelo_id: payload.avaliacao.mode === "custom" ? payload.modelo_excecao_id ?? null : null,
                modelo_excecao_id: payload.avaliacao.mode === "custom" ? payload.modelo_excecao_id ?? null : null,
                avaliacao_disciplina_id:
                  payload.avaliacao.mode === "inherit_disciplina"
                    ? payload.avaliacao.base_id ?? null
                    : null,
                create_local_disciplina: true,
              }),
            });
            const json = await res.json().catch(() => null);
            if (!res.ok || json?.ok === false) {
              throw new Error(json?.error || "Falha ao criar disciplina.");
            }
          })
        );
      } else if (disciplinaEditingMatrixIds.length > 0) {
        let matrixIds = disciplinaEditingMatrixIds;
        if (payload.apply_scope === "selected" && payload.class_ids?.length) {
          matrixIds = payload.class_ids.flatMap(
            (classId) => disciplinaEditingMatrixByClass[classId] ?? []
          );
        }

        if (!matrixIds.length) {
          throw new Error("Seleccione uma classe para aplicar as alterações.");
        }

        await Promise.all(
          matrixIds.map(async (matrixId) => {
            const res = await fetch(`/api/escolas/${escolaId}/disciplinas/${matrixId}`, {
              method: "PUT",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                carga_horaria_semanal: payload.carga_horaria_semanal,
                carga_horaria: payload.carga_horaria_semanal,
                classificacao: payload.classificacao,
                grupo_opcao_turma: payload.grupo_opcao_turma,
                ...(payload.is_avaliavel !== disciplinaEditing?.is_avaliavel ? { is_avaliavel: payload.is_avaliavel } : {}),
                conta_para_media_med: payload.conta_para_media_med ?? true,
                periodos_ativos: payload.periodos_ativos,
                entra_no_horario: payload.entra_no_horario,
                avaliacao_mode: payload.avaliacao.mode,
                avaliacao_modelo_id: payload.avaliacao.mode === "custom" ? payload.modelo_excecao_id ?? null : null,
                modelo_excecao_id: payload.avaliacao.mode === "custom" ? payload.modelo_excecao_id ?? null : null,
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
      }

      const disciplinas = await fetchCourseDisciplinas(selectedCursoId);
      setCtx((prev) => (prev ? { ...prev, disciplinas } : prev));
      await fetchCurriculoStatus();
      invalidateSetupStateCache(escolaId);
      success("Disciplina guardada.", "Aplique as alterações da classe para as tornar efectivas.");
    } catch (e: any) {
      error(e?.message || "Falha ao salvar disciplina.");
      throw e;
    }
  };

  const handleQuickSaveDisciplina = async (payload: DisciplinaForm) => {
    if (!escolaId || !selectedCursoId || !ctx?.classesBase || disciplinaModalMode !== "edit" || disciplinaEditingMatrixIds.length === 0) throw new Error("Seleccione uma disciplina da classe.");

    let matrixIds = disciplinaEditingMatrixIds;
    if (payload.apply_scope === "selected" && payload.class_ids?.length) {
      matrixIds = payload.class_ids.flatMap(
        (classId) => disciplinaEditingMatrixByClass[classId] ?? []
      );
    }

    if (!matrixIds.length) {
      throw new Error("Seleccione uma classe para aplicar as alterações.");
    }

    try {
      if (atomicEditSelected) { await handleAtomicEdit(payload); return; }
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

      const disciplinas = await fetchCourseDisciplinas(selectedCursoId);
      setCtx((prev) => (prev ? { ...prev, disciplinas } : prev));
      await fetchCurriculoStatus();
      success("Alteração guardada.", "Aplique as alterações da classe para as tornar efectivas.");
    } catch (e: any) {
      error(e?.message || "Falha ao guardar carga da disciplina.");
      throw e;
    }
  };

  const handleDeleteDisciplina = async (disciplinaId: string) => {
    if (!escolaId || !selectedCursoId || !ctx?.disciplinas) return;
    const disciplina = ctx.disciplinas.find((d) => d.id === disciplinaId);
    const matrixIds = disciplina?.matrix_ids ?? [];
    if (!matrixIds.length) return;
    try {
      if(atomicEditEnabled&&disciplina?.curriculo_status==="published"){
        if(matrixIds.length!==1||!disciplina.class_ids?.includes(disciplineClassId??""))throw new Error("Seleccione a classe.");
        await performAtomicMutation({action:"remove",matrixId:disciplina.id,curriculumId:disciplina.curriculoId});return;
      }
      await Promise.all(
        matrixIds.map(async (matrixId) => {
          const res = await fetch(`/api/escolas/${escolaId}/disciplinas/${matrixId}`, {
            method: "DELETE",
          });
          const json = await res.json().catch(() => null);
          if (!res.ok || json?.ok === false) {
            throw new Error(json?.error || "Falha ao remover disciplina.");
          }
        })
      );
      const disciplinas = await fetchCourseDisciplinas(selectedCursoId);
      setCtx((prev) => (prev ? { ...prev, disciplinas } : prev));
      await fetchCurriculoStatus();
      success("Remoção preparada.", "Aplique as alterações da classe para as tornar efectivas.");
    } catch (e: any) {
      error(e?.message || "Falha ao remover disciplina.");
      throw e;
    }
  };

  const handleConfirmSetup = async () => {
    if(academicOnly)return;
    if (!escolaId) return;
    let toastId: string | null = null;
    try {
      toastId = rawToast({ variant: "syncing", title: "Publicando configuração...", duration: 0 });
      const res = await fetch(`/api/escola/${escolaParam}/admin/setup/commit`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": crypto.randomUUID(),
        },
        body: JSON.stringify({ changes: { turmas: true } }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || json?.ok === false) {
        throw new Error(json?.error || "Falha ao publicar configurações.");
      }
      if (toastId) dismiss(toastId);
      success("Configurações publicadas.");
    } catch (err) {
      if (toastId) dismiss(toastId);
      error(err instanceof Error ? err.message : "Falha ao publicar configurações.");
    }
  };

  const handleAutoAssignTeachers = async () => {
    if (academicOnly || !escolaParam || assigningTeachers) return;
    const confirmed = await confirm({
      title: "Atribuir professores automaticamente?",
      message: "O KLASSE vai usar especialidade e disponibilidade para preencher as disciplinas sem professor. Revise o resultado antes de publicar horários.",
      confirmLabel: "Atribuir professores",
    });
    if (!confirmed) return;

    setAssigningTeachers(true);
    try {
      const res = await fetch(`/api/escola/${escolaParam}/admin/setup/auto-resolve`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "teachers" }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || json?.ok === false) {
        throw new Error(json?.error || "Não foi possível atribuir professores.");
      }
      success("Atribuição concluída", json?.message || "Professores vinculados. Revise as pendências restantes.");
      await loadData();
    } catch (err) {
      error(err instanceof Error ? err.message : "Não foi possível atribuir professores.");
    } finally {
      setAssigningTeachers(false);
    }
  };

  const visibleDisciplines = useMemo(()=> (ctx?.disciplinas ?? []).filter(d=>d.class_ids?.includes(disciplineClassId ?? "")),[ctx?.disciplinas,disciplineClassId]);
  const disciplineClassOptions = useMemo(()=> (ctx?.classesBase ?? []).filter(c=>c.id===disciplineClassId),[ctx?.classesBase,disciplineClassId]);
  const totalGeneratePreview = generateRows
    .filter((row) => row.enabled)
    .reduce((acc, row) => acc + row.quantidade, 0);
  const contextYear = anoLetivo?.ano ?? setupReadiness?.ano_letivo ?? null;
  const filteredCourses = cursos.filter(c => c.nome.toLocaleLowerCase("pt").includes(courseSearch.trim().toLocaleLowerCase("pt")));
  const filteredDisciplines = visibleDisciplines.filter(d => d.nome.toLocaleLowerCase("pt").includes(disciplineSearch.trim().toLocaleLowerCase("pt")));

  const readinessBlockers = (setupReadiness?.operational_readiness?.blockers ?? []).filter(b=>!isAcademicFollowup(b));


  if (authRequired) {
    return (
      <ConfigSystemShell
        escolaId={escolaId ?? ""}
        title={installationOnly ? "Oferta formativa" : "Turmas e currículo"}
        subtitle={contextYear ? "Ano lectivo " + contextYear : "Ano lectivo por definir"}
        menuItems={menuItems}
        showInternalMenu={false}
        embedded
        compact
        compactSaveInOptions
        backHref={base}
        prevHref={academicOnly?undefined:portalHref(`${baseRaw}/avaliacao`)}
        nextHref={academicOnly?undefined:portalHref(`${baseRaw}/financeiro`)}
        testHref={academicOnly?undefined:portalHref(`${baseRaw}/sandbox`)}
        onSave={academicOnly?undefined:handleConfirmSetup}
        saveDisabled={modalActionLoading}
      >
        <AuthRequiredNotice
          nextPath={portalHref("/admin/configuracoes/turmas")}
          compact
          description="Faça login novamente para continuar a gestão de turmas e currículo."
        />
      </ConfigSystemShell>
    );
  }

  return (
    <ConfigSystemShell
      escolaId={escolaId ?? ""}
      title={installationOnly ? "Oferta formativa" : "Turmas e currículo"}
      subtitle={contextYear ? "Ano lectivo " + contextYear : "Ano lectivo por definir"}
      menuItems={menuItems}
      showInternalMenu={false}
      embedded
      compact
      compactSaveInOptions
      backHref={base}
      prevHref={academicOnly?undefined:portalHref(`${baseRaw}/avaliacao`)}
      nextHref={academicOnly?undefined:portalHref(`${baseRaw}/financeiro`)}
      testHref={academicOnly?undefined:portalHref(`${baseRaw}/sandbox`)}
      impact={academicOnly?undefined:impact}
      onSave={academicOnly?undefined:handleConfirmSetup}
      saveDisabled={modalActionLoading}
    >
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm font-medium text-muted-foreground">{cursos.length} {cursos.length === 1 ? "curso" : "cursos"}</p>
          {academicOnly&&canInstallCourses&&escolaId&&anoLetivo?.id&&<OfficialCourseInstall key={escolaId+":"+anoLetivo.id} schoolId={escolaId} yearId={anoLetivo.id} courses={cursos} disabled={loading||!!loadError||modal!==null||modalActionLoading} onRefresh={()=>loadData(true)}/>}
          <label className="relative w-full sm:w-72">
            <Search className="absolute left-3 top-3 h-4 w-4 text-muted-foreground" />
            <input aria-label="Pesquisar cursos" value={courseSearch} onChange={e=>setCourseSearch(e.target.value)} placeholder="Pesquisar curso" className="w-full rounded-xl border border-border bg-card py-2.5 pl-9 pr-3 text-sm focus:border-klasse-gold focus:outline-none focus:ring-4 focus:ring-klasse-gold/20" />
          </label>
        </div>
        {!installationOnly && selectedCursoId && pendingPublishedClasses.length > 0 && (
          <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-800">
            <p className="font-semibold">Classes sem currículo publicado</p>
            <p className="text-xs text-amber-700 mt-1">
              Publique o currículo destas classes antes de gerar turmas.
            </p>
            <div className="mt-2 flex flex-wrap gap-2">
              {pendingPublishedClasses.map((cls) => (
                <span
                  key={cls.id}
                  className="rounded-full border border-amber-200 bg-card px-3 py-1 text-xs font-semibold text-amber-700"
                >
                  {cls.nome}
                </span>
              ))}
            </div>
            <button
              type="button"
              onClick={async () => {
                if (!selectedCursoId || !selectedCurriculo) return;
                setModalActionLoading(true);
                const idempotencyKey = crypto.randomUUID();
                try {
                  const impactDigest=await reviewCurriculumPublication(escolaId!,buildSelfServicePublicationRequest({cursoId:selectedCursoId,anoLetivoId:selectedCurriculo.ano_letivo_id,version:selectedCurriculo.version}),confirm);
      if(!impactDigest)return;
                  const {res,json}=await publishCurriculum(escolaId!,buildSelfServicePublicationRequest({
                      cursoId: selectedCursoId,
                      anoLetivoId: selectedCurriculo.ano_letivo_id,
                      version: selectedCurriculo.version,
                    }),idempotencyKey,impactDigest);
                  if (!res.ok || json?.ok === false) {
                    throw new Error(json?.error || "Falha ao publicar currículo.");
                  }
                  await fetchCurriculoStatus();
                  success(
                    "Currículo publicado para todas as classes.",
                    buildPublishSyncMessage(json)
                  );
                } catch (e: any) {
                  const networkIssue = resolvePublishNetworkIssue(e);
                  if (networkIssue) {
                    error(networkIssue.title, networkIssue.detail);
                    return;
                  }
                  error(e?.message || "Erro ao publicar currículo.");
                } finally {
                  setModalActionLoading(false);
                }
              }}
              disabled={modalActionLoading}
              className="mt-3 rounded-xl bg-amber-600 px-4 py-2 text-xs font-bold text-white hover:bg-amber-700 disabled:opacity-50"
            >
              {modalActionLoading ? "Publicando..." : "Publicar todas as classes"}
            </button>
          </div>
        )}
        {installationOnly&&<p className="text-sm text-muted-foreground">Os novos cursos são guardados em rascunho.</p>}
        {loadError?<div role="alert" className="rounded-xl border border-border p-4 text-sm"><p>{loadError}</p><button type="button" className="mt-2 min-h-11 underline" onClick={()=>void loadData()}>Tentar novamente</button></div>:loading ? (
          <CoursesSettingsSkeleton />
        ) : cursos.length === 0 ? (
          <div className="text-center py-8 text-muted-foreground border border-dashed rounded-xl">
            Nenhum curso cadastrado na escola.
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-2">
            {filteredCourses.length === 0 && <p className="py-6 text-sm text-muted-foreground">Nenhum curso corresponde à pesquisa.</p>}
            {filteredCourses.map((curso) => {
              const courseCurriculos = curriculos.filter((c) => c.curso_id === curso.id);
              const latestByClass = new Map<string, CurriculoStatus>();
              for (const row of courseCurriculos) {
                const key = row.classe_id ?? "default";
                const current = latestByClass.get(key);
                if (!current || row.version > current.version) {
                  latestByClass.set(key, row);
                }
              }
              const latestList = Array.from(latestByClass.values());
              const status =
                latestList.length === 0
                  ? "none"
                  : latestList.every((row) => row.status === "published")
                    ? "published"
                    : latestList.some((row) => row.status === "draft")
                      ? "draft"
                      : latestList[0]?.status ?? "none";
              const isPublished = status === "published";
              const classesDoCurso = classes.filter((c) => c.curso_id === curso.id).length;


              return (
                <div
                  key={curso.id}
                  className="rounded-xl border border-border bg-card p-3 sm:p-4 flex flex-col gap-2"
                >
                  <div className="flex flex-col gap-2 md:flex-row md:items-center md:justify-between">
                    <CurriculumStatusIdentity name={curso.nome} status={status} detail={classesDoCurso+" classes"}/>

                    {!installationOnly&&<div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => { setDisciplineSearch(""); void openModal(curso.id, "disciplinas"); }}
                        className="inline-flex min-h-10 items-center gap-2 rounded-xl bg-klasse-gold px-3 py-2 text-sm font-semibold text-klasse-gold-900 hover:brightness-95"
                      >
                        <Pencil className="h-4 w-4" /> Personalizar disciplinas
                      </button>
                      <button
                        type="button"
                        onClick={() => openModal(curso.id, "classes")}
                        className="inline-flex items-center gap-2 rounded-xl border border-border bg-card px-3 py-2 text-xs font-semibold text-foreground hover:bg-muted"
                      >
                        Classes
                      </button>
                      {!isPublished ? (
                        <button
                          type="button"
                          onClick={() => openModal(curso.id, "publish")}
                          className="inline-flex items-center gap-2 rounded-xl bg-amber px-3 py-2 text-xs font-semibold text-white hover:brightness-95"
                        >
                          <BookOpenCheck className="h-4 w-4" />
                          Aplicar currículo
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={!canManageClasses} onClick={() => openModal(curso.id, "generate")}
                          className="inline-flex min-h-10 items-center gap-2 rounded-xl border border-border bg-card px-3 py-2 text-sm font-medium text-foreground hover:bg-muted"
                        >
                          <Wand2 className="h-4 w-4" />
                          Gerar turmas
                        </button>
                      )}
                    </div>}
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {setupReadiness && (
          <details className="rounded-xl border border-border bg-card p-4">
            <summary className="cursor-pointer text-sm font-semibold text-foreground">Estado da configuração académica e pendências</summary>
            <div className="mt-4 flex flex-wrap items-start justify-between gap-3">
              <div>
                <p className="text-sm font-semibold text-foreground">Prontidão académica</p>
                <p className="mt-1 text-xs text-muted-foreground">
                  Ano letivo {setupReadiness.ano_letivo ?? "não definido"}. O estado mostra o próximo passo operacional.
                </p>
              </div>
              <span className={`rounded-full px-3 py-1 text-xs font-semibold ${setupReadiness.operational_readiness?.summary?.operational_ok
                ? "bg-emerald-50 text-emerald-700"
                : "bg-amber-50 text-amber-700"
                }`}>
                {setupReadiness.operational_readiness?.summary?.operational_ok ? "Pronta" : "Pendente"}
              </span>
            </div>
            <div className="mt-4 grid gap-2 sm:grid-cols-4">
              {[
                ["Ano letivo", setupReadiness.ano_letivo_ok, `${baseRaw}/estrutura`],
                ["Períodos", setupReadiness.periodos_ok, `${baseRaw}/calendario`],
                ["Currículo", setupReadiness.curriculo_ok, `${baseRaw}/turmas`],
                ["Turmas", setupReadiness.turmas_ok, `${baseRaw}/turmas`],
              ].map(([label, ok, href]) => (
                <Link
                  key={String(label)}
                  href={portalHref(String(href))}
                  className={`rounded-lg border px-3 py-3 text-xs transition hover:border-amber ${ok ? "border-emerald-200 bg-emerald-50/60" : "border-amber-200 bg-amber-50/60"}`}
                >
                  <span className="flex items-center gap-2 font-semibold text-foreground">
                    {ok ? <CheckCircle2 className="h-4 w-4 text-emerald-600" /> : <AlertCircle className="h-4 w-4 text-amber-600" />}
                    {String(label)}
                  </span>
                  <span className="mt-1 block text-muted-foreground">{ok ? "Concluído" : "Ver próximo passo"}</span>
                </Link>
              ))}
            </div>
            {readinessBlockers.length > 0 && (
              <div className="mt-3 space-y-2 rounded-lg bg-muted px-3 py-3 text-xs text-muted-foreground">
                <p className="font-semibold text-foreground">Próximos bloqueios</p>
                {readinessBlockers.slice(0, 3).map((blocker) => (
                  <div key={blocker.code ?? blocker.title} className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-card px-3 py-2">
                    <span>{blocker.detail || blocker.title || "Revise a configuração académica."}</span>
                    <button type="button" onClick={() => setActiveReadinessBlocker(blocker)} className="inline-flex shrink-0 items-center gap-1 font-semibold text-amber-700 hover:underline">
                      Corrigir agora <ArrowRight className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
            <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-muted px-3 py-3">
              <div className="flex items-start gap-2">
                <UserRound className="mt-0.5 h-4 w-4 text-muted-foreground" />
                <div>
                  <p className="text-xs font-semibold text-foreground">Professores sem atribuição?</p>
                  <p className="mt-0.5 text-xs text-muted-foreground">Preencher por especialidade e disponibilidade; o horário continua em revisão.</p>
                </div>
              </div>
              <button
                type="button"
                onClick={handleAutoAssignTeachers}
                disabled={assigningTeachers}
                className="inline-flex items-center gap-2 rounded-lg bg-klasse-gold px-3 py-2 text-xs font-semibold text-klasse-gold-900 hover:brightness-95 disabled:cursor-wait disabled:opacity-60"
              >
                {assigningTeachers && <RefreshCw className="h-3.5 w-3.5 animate-spin" />}
                {assigningTeachers ? "Atribuindo..." : "Atribuir automaticamente"}
              </button>
            </div>
          </details>
        )}

        {!installationOnly&&<Link
          href={portalHref("/admin/turmas")}
          className="inline-flex w-full items-center justify-center gap-2 rounded-xl border border-border bg-card px-4 py-3 text-sm font-semibold text-foreground transition-colors hover:bg-muted sm:w-auto"
        >
          <span>Gerenciar turmas manualmente</span>
          <ArrowRight className="h-4 w-4" />
        </Link>}
      </div>

      {activeReadinessBlocker && (
        <ModalShell
          title={activeReadinessBlocker.title ?? "Pendência de configuração"}
          subtitle={`Contexto preservado: ${escolaParam ?? "escola"} · ano ${contextYear ?? "não definido"}`}
          onClose={() => setActiveReadinessBlocker(null)}
          footer={
            <div className="flex flex-wrap items-center justify-between gap-2">
              <button type="button" onClick={() => setActiveReadinessBlocker(null)} className="rounded-xl border border-border bg-card px-3 py-2 text-xs font-semibold text-foreground hover:bg-muted">
                Voltar à revisão
              </button>
              <Link href={getOperationalBlockerLink(escolaParam, activeReadinessBlocker, pathname)?.href ?? portalHref(`${baseRaw}/sistema`)} onClick={() => setActiveReadinessBlocker(null)} className="inline-flex items-center gap-2 rounded-xl bg-klasse-gold px-3 py-2 text-xs font-semibold text-klasse-gold-900 hover:brightness-95">
                Abrir configuração completa <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            </div>
          }
        >
          <div className="space-y-4 text-sm text-muted-foreground">
            <p>{activeReadinessBlocker.detail ?? "Esta pendência precisa de atenção antes de a escola ficar operacional."}</p>
            <div className="rounded-xl border border-border bg-muted p-4 text-xs">
              <p className="font-semibold text-foreground">Próximo passo</p>
              <p className="mt-1">A revisão atual será mantida. Ao concluir a correção, volte a esta tela para atualizar o estado e continuar.</p>
            </div>
            {(activeReadinessBlocker.code === "TEAM_TEACHERS_MISSING" || activeReadinessBlocker.code === "TEAM_TEACHER_CONSISTENCY") && (
              <button
                type="button"
                onClick={async () => {
                  setActiveReadinessBlocker(null);
                  await handleAutoAssignTeachers();
                }}
                disabled={assigningTeachers}
                className="inline-flex items-center gap-2 rounded-xl bg-amber px-4 py-2 text-xs font-semibold text-white disabled:opacity-60"
              >
                <UserRound className="h-4 w-4" />
                {assigningTeachers ? "A atribuir professores..." : "Tentar atribuição automática"}
              </button>
            )}
            {(activeReadinessBlocker.code === "ACADEMIC_CURRICULUM_UNPUBLISHED" || activeReadinessBlocker.code === "ACADEMIC_TURMAS_INVALID") && selectedCursoId && (
              <button
                type="button"
                onClick={() => {
                  const cursoId = selectedCursoId;
                  setActiveReadinessBlocker(null);
                  void openModal(cursoId, activeReadinessBlocker.code === "ACADEMIC_TURMAS_INVALID" ? "classes" : "disciplinas");
                }}
                className="inline-flex items-center gap-2 rounded-xl bg-amber px-4 py-2 text-xs font-semibold text-white"
              >
                <BookOpenCheck className="h-4 w-4" />
                Corrigir neste curso
              </button>
            )}
          </div>
        </ModalShell>
      )}

      {modal === "publish" && selectedCurso && selectedCurriculo && (
        <ModalShell
          title="Aplicar alterações ao currículo"
          subtitle="As turmas existentes serão actualizadas sem as recriar."
          onClose={closeModal}
          footer={
            <div className="flex items-center justify-between">
              <button type="button" onClick={closeModal} disabled={modalActionLoading} className="rounded-xl border border-border px-4 py-2 text-sm font-medium">Cancelar</button>
              <button
                type="button"
                onClick={handlePublish}
                disabled={modalActionLoading}
                className="inline-flex items-center gap-2 rounded-xl bg-amber px-4 py-2 text-xs font-semibold text-white disabled:opacity-60"
              >
                {modalActionLoading ? <RefreshCw className="h-4 w-4 animate-spin" /> : <BookOpenCheck className="h-4 w-4" />}
                Aplicar alterações
              </button>
            </div>
          }
        >
          <div className="space-y-3 text-sm text-muted-foreground">
            <div className="rounded-xl border border-border bg-muted p-4 text-xs">
              <p className="font-semibold text-foreground">O que será publicado</p>
              <div className="mt-3 grid gap-2 sm:grid-cols-2">
                <div className="rounded-lg border border-border bg-card px-3 py-2">
                  <span className="block text-muted-foreground">Escola</span>
                  <span className="font-semibold text-foreground">{escolaParam ?? "não identificada"}</span>
                </div>
                <div className="rounded-lg border border-border bg-card px-3 py-2">
                  <span className="block text-muted-foreground">Ano letivo</span>
                  <span className="font-semibold text-foreground">{selectedCurriculo.ano_letivo_id === anoLetivo?.id ? anoLetivo.ano : contextYear ?? "não definido"}</span>
                </div>
                <div className="rounded-lg border border-border bg-card px-3 py-2">
                  <span className="block text-muted-foreground">Curso</span>
                  <span className="font-semibold text-foreground">{selectedCurso.nome}</span>
                </div>
                <div className="rounded-lg border border-border bg-card px-3 py-2">
                  <span className="block text-muted-foreground">Classes do curso</span>
                  <span className="font-semibold text-foreground">{classes.filter((item) => item.curso_id === selectedCurso.id).length}</span>
                </div>
              </div>
            </div>
            <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-xs text-amber-900">
              <p className="font-semibold">Horários</p>
              <p className="mt-1">Se houver alterações nos horários, reveja as propostas antes de as publicar.</p>
            </div>
          </div>
        </ModalShell>
      )}

      {modal === "classes" && (
        <ModalShell
          title="Classes base do curso"
          subtitle={classDefinitionEditable?"Gerir as classes base do curso.":"Consulte as classes base do curso."}
          onClose={closeModal}
          closeDisabled={modalActionLoading}
          footer={
            <div className="flex items-center justify-between">
              {classDefinitionEditable&&<button
                type="button"
                disabled={modalLoading||modalActionLoading||classDefinitionRefreshRequired}
                onClick={() =>
                  setClassesDrafts((prev) => [
                    ...prev,
                    {
                      id: crypto.randomUUID(),
                      nome: "",
                      turno: "M",
                      isNew: true,
                      isDirty: true,
                    },
                  ])
                }
                className="inline-flex items-center gap-2 rounded-xl border border-border bg-card px-3 py-2 text-xs font-semibold text-foreground hover:bg-muted"
              >
                <Plus className="h-4 w-4" /> Nova classe
              </button>}
              {classDefinitionEditable&&<button
                type="button"
                onClick={handleSaveClasses}
                disabled={modalActionLoading||modalLoading||classDefinitionRefreshRequired||!classesDrafts.some(row=>row.isNew||row.isDirty)}
                className="inline-flex items-center gap-2 rounded-xl bg-klasse-gold px-4 py-2 text-xs font-semibold text-klasse-gold-900 hover:brightness-95 disabled:opacity-60"
              >
                {modalActionLoading ? <><RefreshCw className="h-4 w-4 animate-spin" /> A guardar…</> : "Guardar alterações"}
              </button>}
            </div>
          }
        >
          {modalLoading ? (
            <div className="py-10 flex justify-center">
              <RefreshCw className="animate-spin text-muted-foreground" />
            </div>
          ) : (
            <div className="space-y-3">
              {classDefinitionRefreshRequired&&<div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border p-3 text-sm"><span>Actualize as classes antes de continuar.</span><button type="button" disabled={modalActionLoading} onClick={()=>selectedCursoId&&void openModal(selectedCursoId,"classes")} className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-border px-3"><RefreshCw size={16}/> Actualizar</button></div>}
              {classesDrafts.map((row) => (
                <div key={row.id} className="flex flex-wrap items-center gap-2">
                  <input
                    aria-label="Nome da classe"
                    value={row.nome}
                    disabled={!classDefinitionEditable||modalActionLoading||classDefinitionRefreshRequired}
                    onChange={(e) =>
                      setClassesDrafts((prev) =>
                        prev.map((item) =>
                          item.id === row.id
                            ? { ...item, nome: e.target.value, isDirty: true }
                            : item
                        )
                      )
                    }
                    className="flex-1 rounded-xl border border-border px-3 py-2 text-sm"
                    placeholder="Ex: 10ª Classe"
                  />
                  <select
                    aria-label={"Turno de "+(row.nome||"nova classe")}
                    value={row.turno ?? ""}
                    disabled={!classDefinitionEditable||modalActionLoading||classDefinitionRefreshRequired}
                    onChange={(e) =>
                      setClassesDrafts((prev) =>
                        prev.map((item) =>
                          item.id === row.id
                            ? { ...item, turno: e.target.value, isDirty: true }
                            : item
                        )
                      )
                    }
                    className="rounded-xl border border-border px-3 py-2 text-sm"
                  >
                    <option value="" disabled>Seleccionar turno</option>
                    <option value="M">Manhã</option>
                    <option value="T">Tarde</option>
                    <option value="N">Noite</option>
                  </select>
                  {classDefinitionEditable&&(!academicOnly||row.isNew)&&<button
                    type="button"
                    disabled={modalActionLoading||classDefinitionRefreshRequired}
                    aria-label={"Remover "+row.nome}
                    onClick={() => handleDeleteClass(row.id)}
                    className="rounded-xl border border-border px-3 py-2 text-xs text-muted-foreground hover:text-red-600"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>}
                </div>
              ))}
              {classesDrafts.length === 0 && (
                <div className="text-sm text-muted-foreground">Nenhuma classe base cadastrada.</div>
              )}
            </div>
          )}
        </ModalShell>
      )}

      {modal === "generate" && (
        <ModalShell
          title="Criar turmas"
          subtitle="Indique quantas turmas tem cada classe e as disciplinas que frequentam."
          onClose={closeModal}
          footer={
            <div className="flex items-center justify-between">
              <div className="text-xs text-muted-foreground">
                {totalGeneratePreview} turmas · {parseClassCapacity(generationCapacity)===null?"Capacidade por confirmar":`${parseClassCapacity(generationCapacity)} alunos/turma`}
              </div>
              <button
                type="button"
                onClick={handleGenerateTurmas}
                disabled={modalActionLoading || modalLoading || parseClassCapacity(generationCapacity)===null || !generateRows.some(row=>row.enabled) || generateRows.some(row=>row.enabled && row.choices.some(choice=>!validCohortChoices(row.groups,choice)))}
                className="inline-flex items-center gap-2 rounded-xl bg-klasse-gold px-4 py-2 text-xs font-semibold text-klasse-gold-900 hover:brightness-95 disabled:opacity-60"
              >
                {modalActionLoading ? <RefreshCw className="h-4 w-4 animate-spin" /> : <Wand2 className="h-4 w-4" />}
                Criar turmas
              </button>
            </div>
          }
        >
          {modalLoading ? (
            <div className="py-10 flex justify-center">
              <RefreshCw className="animate-spin text-muted-foreground" />
            </div>
          ) : (
            <div className="space-y-3">
              <div className="grid gap-3 sm:grid-cols-2"><ClassCapacityField value={generationCapacity} onChange={setGenerationCapacity} disabled={modalActionLoading}/>{polos.length>0&&<label className="space-y-1 text-sm font-medium"><span>Polo</span><select aria-label="Polo" className="min-h-11 w-full rounded-xl border border-border bg-card px-3" value={generationPole} onChange={e=>setGenerationPole(e.target.value)} disabled={modalActionLoading}><option value="">Seleccionar</option>{polos.map(p=><option key={p.id} value={p.id}>{p.nome}</option>)}</select></label>}</div>
              {generateRows.map((row) => (
                <div key={row.classId} className="rounded-xl border border-border bg-card p-3 space-y-3">
                  <div className="flex flex-wrap items-center gap-2">
                  <label className="flex items-center gap-2 text-xs text-muted-foreground">
                    <input
                      type="checkbox"
                      checked={row.enabled}
                      onChange={(e) =>
                        setGenerateRows((prev) =>
                          prev.map((item) =>
                            item.classId === row.classId
                              ? { ...item, enabled: e.target.checked }
                              : item
                          )
                        )
                      }
                    />
                    {row.nome}
                  </label>
                  <span className="rounded-xl border border-border px-3 py-2 text-xs text-muted-foreground">
                    {row.turno === "T" ? "Tarde" : row.turno === "N" ? "Noite" : "Manhã"}
                  </span>
                  <input
                    type="number"
                    aria-label={`Quantidade de turmas de ${row.nome}`}
                    min={1}
                    max={10}
                    value={row.quantidade}
                    onChange={(e) =>
                      setGenerateRows((prev) =>
                        prev.map((item) =>
                          item.classId === row.classId
                            ? { ...item, quantidade: Math.min(10,Math.max(1,Math.trunc(Number(e.target.value)) || 1)), choices: resizeCohortChoices(item.groups,item.choices,Number(e.target.value)) }
                            : item
                        )
                      )
                    }
                    className="w-24 rounded-xl border border-border px-3 py-2 text-sm"
                  />
                  </div>
                  {row.enabled && row.groups.length > 0 && row.choices.map((choices,index)=>(
                    <div key={index} className="rounded-xl border border-border p-3 space-y-3">
                      <p className="font-semibold text-sm text-foreground">Turma {String.fromCharCode(65+index)}</p>
                      {row.groups.map(group=>(<fieldset key={group.key} className="space-y-2">
                        <legend className="text-sm font-medium">{cohortGroupLabel(group.key)}</legend>
                        <div className="grid gap-2 sm:grid-cols-2">{group.options.map(option=>(<label key={option.id} className={`flex items-center gap-2 rounded-xl border p-3 text-sm cursor-pointer ${choices[group.key]===option.id ? "border-klasse-gold bg-klasse-gold/10" : "border-border"}`}>
                          <input type="radio" name={`${row.classId}-${index}-${group.key}`} checked={choices[group.key]===option.id} onChange={()=>setGenerateRows(prev=>prev.map(item=>item.classId===row.classId?{...item,choices:item.choices.map((choice,i)=>i===index?{...choice,[group.key]:option.id}:choice)}:item))} className="accent-klasse-gold" />{option.nome}
                        </label>))}</div>
                      </fieldset>))}
                    </div>
                  ))}
                </div>
              ))}
              {generateRows.length === 0 && (
                <div className="text-sm text-muted-foreground">Nenhuma classe base disponível.</div>
              )}
            </div>
          )}
        </ModalShell>
      )}

      {modal === "disciplinas" && (
        <SharedModalShell open presentation="drawer" mobileFullscreen
          title="Gerir currículo"
          description={selectedCurso?.nome ?? "Disciplinas do curso"}
          closeDisabled={disciplinaModalOpen || batchBusy || modalActionLoading}
          onClose={() => { if (!classApplyLock.current && !mutationLock.current && !disciplinaModalOpen) closeModal(); }}
          footer={batch || disciplinaModalOpen ? undefined : (
            <div className="flex flex-wrap items-center justify-end gap-2">
              {batchEnabled && anoLetivo && <button type="button" disabled={modalLoading || modalActionLoading} onClick={()=>setBatch({source:null})} className="inline-flex items-center gap-2 rounded-xl border border-border px-3 py-2 text-sm font-medium"><Plus size={16}/> Adicionar em várias classes</button>}

              <button
                type="button"
                onClick={openCreateDisciplina}
                disabled={!disciplineClassId || modalActionLoading || modalLoading}
                className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-sm font-semibold ${selectedClassDraft ? "border border-border bg-card text-foreground" : "bg-klasse-gold text-klasse-gold-900"}`}
              >
                <Plus className="h-4 w-4" /> Nova disciplina
              </button>
              {selectedClassDraft && <button type="button" disabled={modalActionLoading || modalLoading} onClick={handleApplySelectedClass} className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-klasse-gold px-4 py-2 text-sm font-semibold text-klasse-gold-900 disabled:opacity-60"><BookOpenCheck size={16}/>{modalActionLoading ? "A aplicar…" : "Aplicar alterações"}</button>}
            </div>
          )}
        >
          {disciplinaModalOpen ? (
            <DisciplinaModal escolaId={escolaId ?? undefined}
        open={disciplinaModalOpen}
        embedded
        submitLabel={atomicEditSelected ? "Aplicar alterações" : "Guardar alterações"}
        groupManagedSeparately={atomicEditSelected}
        catalogIdentityLocked={atomicEditSelected && disciplinaModalMode==="edit"}
        mode={disciplinaModalMode}
        initial={disciplinaEditing}
        avaliacaoModelos={evaluationModels.filter(m=>!m.curso_id||m.curso_id===selectedCursoId)}
        existingCodes={visibleDisciplines.map((d) => d.codigo)}
        existingNames={visibleDisciplines.map((d) => d.nome)}
        existingDisciplines={visibleDisciplines.map((d) => ({ id: d.id, catalogId: d.catalogId, nome: d.nome, grupo_opcao_turma: d.grupo_opcao_turma }))}
        classOptions={disciplineClassOptions}
        contextLabel={[selectedCurso?.nome, ctx?.classesBase?.find(c=>c.id===disciplineClassId)?.nome].filter(Boolean).join(" · ")}
        onClose={() => setDisciplinaModalOpen(false)}
        onSave={handleSaveDisciplina}
        onQuickSave={handleQuickSaveDisciplina}
      />
          ) : batch && escolaId && anoLetivo ? <CurriculumBatchEditor key={`${escolaId}:${anoLetivo.id}:${batch.source?.id ?? "new"}`} escolaId={escolaId} anoLetivoId={anoLetivo.id} initialClassId={disciplineClassId} initialDraftOnly={batch.draftOnly} source={batch.source} onBusyChange={setBatchBusy} onCancel={()=>setBatch(null)} onApplied={(result)=>{setBatch(null);setPublicationFollowUp(result.followUp ?? null);success(result.reviewRequired?"Currículos guardados para revisão":"Currículo actualizado",result.reviewRequired?`${result.classes} classe(s) por publicar. Reveja o impacto de cada currículo.`:`${result.classes} classe(s) actualizada(s).${result.archivedRetained ? ` ${result.archivedRetained} vínculo(s) anteriores preservados para revisão.` : ""}`); void fetchCurriculoStatus();if(selectedCursoId)void fetchCourseDisciplinas(selectedCursoId).then(disciplinas=>setCtx(prev=>prev?.cursoId===selectedCursoId?{...prev,disciplinas}:prev)).catch(()=>error("Actualize a página para consultar o currículo."));}}/> : modalLoading ? (
            <div className="py-10 flex justify-center">
              <RefreshCw className="animate-spin text-muted-foreground" />
            </div>
          ) : (
            <fieldset disabled={modalActionLoading} className="min-w-0 space-y-3">
              {selectedClassDraft && <p role="status" className="text-sm text-muted-foreground">Há alterações por aplicar na classe seleccionada. A aplicação não recria turmas; se houver incompatibilidades, o KLASSE bloqueia a operação.</p>}
              {publicationFollowUp && <section className="rounded-xl border border-border p-3 space-y-2" aria-label="Após publicação">
                <p className="font-semibold text-sm text-klasse-green">Currículo actualizado</p>
                {publicationFollowUp.notificationPending && <p className="text-xs text-muted-foreground">O envio do aviso aos professores não foi confirmado.</p>}
                {publicationFollowUp.scheduleReviewPending && <p className="text-xs text-muted-foreground">Não foi possível confirmar todas as turmas. Consulte os horários.</p>}
                {publicationFollowUp.scheduleReview.length>0 && <details><summary className="cursor-pointer text-sm font-medium">Rever horários de {publicationFollowUp.scheduleReview.length} turma(s)</summary><ul className="mt-2 text-xs text-muted-foreground space-y-1">{publicationFollowUp.scheduleReview.map(t=><li key={t.id}>{t.nome}</li>)}</ul></details>}
                {(publicationFollowUp.scheduleReviewPending || publicationFollowUp.scheduleReview.length>0) && <Link href={portalHref("/horarios/quadro")} className="inline-flex items-center gap-2 text-sm font-semibold text-klasse-green"><ArrowRight size={16}/> Abrir quadro de horários</Link>}
                <button type="button" onClick={()=>setPublicationFollowUp(null)} className="block text-xs text-muted-foreground">Fechar resumo</button>
              </section>}
              <div className="flex flex-wrap gap-2" aria-label="Classes">
                {ctx?.classesBase?.map(cls=><button key={cls.id} type="button" aria-pressed={cls.id===disciplineClassId} onClick={()=>{setChoiceEditorOpen(false);setDisciplineSearch("");setDisciplineClassId(cls.id);}} className={`rounded-xl border px-3 py-2 text-sm font-medium ${cls.id===disciplineClassId?"border-klasse-gold bg-klasse-gold/10 text-foreground":"border-border bg-card text-muted-foreground"}`}>{cls.nome}</button>)}
              </div>
              <label className="relative block"><Search className="absolute left-3 top-3 h-4 w-4 text-muted-foreground"/><input aria-label="Pesquisar disciplinas" value={disciplineSearch} onChange={e=>setDisciplineSearch(e.target.value)} placeholder="Pesquisar disciplina" className="w-full rounded-xl border border-border bg-card py-2.5 pl-9 pr-3 text-sm focus:border-klasse-gold focus:outline-none focus:ring-4 focus:ring-klasse-gold/20"/></label>
              <p className="text-sm text-muted-foreground">{filteredDisciplines.length} disciplina(s) {disciplineSearch.trim() ? "encontrada(s)" : "nesta classe"}</p>
              {[
                {title:"Disciplinas obrigatórias e complementares",rows:filteredDisciplines.filter(d=>d.classificacao!=="optativa"&&!d.grupo_opcao_turma)},
                ...Array.from(new Set(visibleDisciplines.map(d=>d.grupo_opcao_turma).filter((key):key is string=>Boolean(key)))).map(key=>({title:cohortGroupLabel(key)+" · Escolha da turma",rows:filteredDisciplines.filter(d=>d.grupo_opcao_turma===key)})),
                {title:"Disciplinas facultativas",rows:filteredDisciplines.filter(d=>d.classificacao==="optativa"&&!d.grupo_opcao_turma)},
              ].filter(group=>group.rows.length).map(group=><section key={group.title} className="divide-y divide-border rounded-xl border border-border bg-card">
                <h3 className="px-3 py-2 text-sm font-semibold text-foreground">{group.title}</h3>
                {group.rows.map(disc=><div key={disc.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5">
                  <div className="min-w-0">
                    <div className="font-semibold text-sm text-foreground">{disc.nome}</div>
                    <div className="text-xs text-muted-foreground">{disc.carga_horaria_semanal} aulas por semana</div>
                  </div>
                  <div className="flex items-center gap-2">
                    <button type="button" onClick={()=>openEditDisciplina(disc)} className="inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-border px-3 py-2 text-sm font-medium hover:bg-muted"><Pencil size={16}/> Editar</button>
                    {batchEnabled && anoLetivo && ["published","draft"].includes(disc.curriculo_status??"") && !disc.grupo_opcao_turma && <button type="button" onClick={()=>setBatch({source:{id:disc.catalogId,nome:disc.nome},draftOnly:disc.curriculo_status==="draft"})} className="rounded-xl border border-border px-3 py-2 text-xs font-medium hover:bg-muted">Substituir</button>}
                    <button type="button" onClick={async()=>{const accepted=await confirm({title:"Remover disciplina?",message:`Remover ${disc.nome} do currículo desta classe?`,confirmLabel:"Remover disciplina"});if(accepted) await handleDeleteDisciplina(disc.id).catch(()=>undefined);}} className="rounded-xl border border-border px-3 py-2 text-xs text-red-600">Remover</button>
                  </div>
                </div>)}
              </section>)}
              {visibleDisciplines.length>=2 && !choiceEditorOpen && <button type="button" onClick={()=>setChoiceEditorOpen(true)} className="inline-flex items-center gap-2 rounded-xl border border-border px-3 py-2 text-sm font-medium"><Plus size={16}/> Escolhas da turma</button>}
              {choiceEditorOpen && <CurricularChoiceEditor allowRemoval={atomicEditEnabled&&Boolean(officialClass)&&!selectedClassDraft} submitLabel={atomicEditEnabled&&officialClass?"Aplicar alterações":"Guardar escolha"} key={disciplineClassId} subjects={visibleDisciplines.map(d=>({id:d.catalogId,nome:d.nome,grupo_opcao_turma:d.grupo_opcao_turma}))} onClose={()=>setChoiceEditorOpen(false)} onSave={async(group,ids,exits)=>{if(!escolaId||!selectedCursoId||!disciplineClassId||!anoLetivo?.id||!visibleDisciplines[0]?.curriculoId)throw new Error("Seleccione a classe."); if(atomicEditEnabled&&officialClass){await performAtomicMutation({action:"group",curriculumId:visibleDisciplines[0].curriculoId,group,disciplineIds:ids,exits});return;} const res=await fetch(`/api/escolas/${escolaId}/disciplinas`,{method:"PATCH",headers:{"Content-Type":"application/json"},body:JSON.stringify({cursoId:selectedCursoId,classeId:disciplineClassId,anoLetivoId:anoLetivo.id,curriculoId:visibleDisciplines[0].curriculoId,group,disciplinaIds:ids})});const json=await res.json();if(!res.ok||!json.ok)throw new Error(json.error||"Não foi possível guardar."); const disciplinas=await fetchCourseDisciplinas(selectedCursoId);setCtx(prev=>prev?{...prev,disciplinas}:prev);await fetchCurriculoStatus();success("Escolha guardada.");}}/>}
              {visibleDisciplines.length > 0 && filteredDisciplines.length === 0 && <p className="text-sm text-muted-foreground">Nenhuma disciplina corresponde à pesquisa.</p>}
              {!visibleDisciplines.length && <p className="text-sm text-muted-foreground">Ainda não há disciplinas nesta classe.</p>}
            </fieldset>
          )}
        </SharedModalShell>
      )}

    </ConfigSystemShell>
  );
}

