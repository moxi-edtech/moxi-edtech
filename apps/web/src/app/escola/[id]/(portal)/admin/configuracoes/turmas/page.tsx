"use client";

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
  School,
  Trash2,
  UserRound,
  Wand2,
} from "lucide-react";
import ConfigSystemShell from "@/components/escola/settings/ConfigSystemShell";
import AuthRequiredNotice from "@/components/escola/settings/AuthRequiredNotice";
import { buildConfigMenuItems } from "../_shared/menuItems";
import { CurricularChoiceEditor } from "@/components/escola/settings/_components/CurricularChoiceEditor";
import { DisciplinaModal, type DisciplinaForm } from "@/components/escola/settings/_components/DisciplinaModal";
import { useToast, useConfirm } from "@/components/feedback/FeedbackSystem";
import { CoursesSettingsSkeleton } from "@/components/escola/settings/SettingsLoadingSkeletons";
import { useEscolaId } from "@/hooks/useEscolaId";
import { buildContextualPortalHref } from "@/lib/navigation";
import { cohortGroupLabel, loadPublishedCohortGroups, resizeCohortChoices, validCohortChoices, type CohortChoices, type CohortGroup } from "@/lib/admission/curricular-cohort";

type Curso = { id: string; nome: string };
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

type ClassDraft = {
  id: string;
  nome: string;
  turno?: string | null;
  isNew?: boolean;
  isDirty?: boolean;
};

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

const ModalShell = ({
  title,
  subtitle,
  children,
  footer,
  onClose,
}: {
  title: string;
  subtitle?: string;
  children: React.ReactNode;
  footer?: React.ReactNode;
  onClose: () => void;
}) => (
  <div className="fixed inset-0 z-50 flex items-center justify-center bg-klasse-dark/60 backdrop-blur-sm p-4">
    <div className="w-full max-w-3xl rounded-xl border border-border bg-card shadow-sm overflow-hidden">
      <div className="flex items-start justify-between gap-4 border-b border-border bg-muted px-6 py-4">
        <div>
          <h3 className="text-sm font-semibold text-foreground">{title}</h3>
          {subtitle && <p className="text-xs text-muted-foreground mt-1">{subtitle}</p>}
        </div>
        <button
          type="button"
          onClick={onClose}
          className="rounded-full border border-border px-3 py-1 text-xs font-semibold text-muted-foreground hover:text-foreground"
        >
          Fechar
        </button>
      </div>
      <div className="p-6 space-y-5">{children}</div>
      {footer && <div className="border-t border-border bg-muted px-6 py-4">{footer}</div>}
    </div>
  </div>
);

export default function TurmasConfiguracoesPage() {
  const params = useParams() as { id?: string };
  const escolaId = params?.id;
  const { escolaSlug } = useEscolaId();
  const escolaParam = escolaSlug || escolaId;
  const baseRaw = "/admin/configuracoes";
  const pathname = usePathname();
  const portalHref = (path: string) => buildContextualPortalHref(escolaParam, path, pathname);
  const base = portalHref(baseRaw);
  const { success, error, warning, toast: rawToast, dismiss } = useToast();
  const confirm = useConfirm();
  const menuItems = buildConfigMenuItems(base);

  const [loading, setLoading] = useState(true);
  const [authRequired, setAuthRequired] = useState(false);
  const [impact, setImpact] = useState<ImpactData>({});
  const [setupReadiness, setSetupReadiness] = useState<SetupReadiness | null>(null);
  const [assigningTeachers, setAssigningTeachers] = useState(false);
  const [cursos, setCursos] = useState<Curso[]>([]);
  const [classes, setClasses] = useState<Classe[]>([]);
  const [curriculos, setCurriculos] = useState<CurriculoStatus[]>([]);
  const [anoLetivo, setAnoLetivo] = useState<{ id: string; ano: number } | null>(null);

  const [modal, setModal] = useState<ModalKey>(null);
  const [selectedCursoId, setSelectedCursoId] = useState<string | null>(null);
  const [ctx, setCtx] = useState<CursoContext | null>(null);
  const [modalLoading, setModalLoading] = useState(false);
  const [modalActionLoading, setModalActionLoading] = useState(false);

  const [publishRebuild, setPublishRebuild] = useState(false);
  const [publishConfirm, setPublishConfirm] = useState(false);
  const [publishNoRebuildAcknowledge, setPublishNoRebuildAcknowledge] = useState(false);
  const [publishExistingTurmasCount, setPublishExistingTurmasCount] = useState(0);
  const [publishIdempotencyKey, setPublishIdempotencyKey] = useState<string | null>(null);
  const [activeReadinessBlocker, setActiveReadinessBlocker] = useState<ReadinessBlocker | null>(null);

  const [classesDrafts, setClassesDrafts] = useState<ClassDraft[]>([]);
  const [generateRows, setGenerateRows] = useState<GenerateRow[]>([]);
  const [choiceEditorOpen,setChoiceEditorOpen]=useState(false);
  const [disciplineClassId,setDisciplineClassId] = useState<string | null>(null);
  const autoOpen = useRef(false);
  const modalRequest = useRef(0);

  const [disciplinaModalOpen, setDisciplinaModalOpen] = useState(false);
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

  const loadData = useCallback(async () => {
    if (!escolaId || !escolaParam) return;
    setLoading(true);
    try {
      const [cursosRes, classesRes, curriculoRes, impactRes, setupRes] = await Promise.all([
        fetch(`/api/escolas/${escolaId}/cursos`, { cache: "no-store" }),
        fetch(`/api/escolas/${escolaId}/classes`, { cache: "no-store" }),
        fetch(`/api/escola/${escolaParam}/admin/curriculo/status`, { cache: "no-store" }),
        fetch(`/api/escola/${escolaParam}/admin/setup/impact`, {
          method: "POST",
          body: JSON.stringify({}),
        }),
        fetch(`/api/escola/${escolaParam}/admin/setup/status`, { cache: "no-store" }),
      ]);
      if ([cursosRes, classesRes, curriculoRes, impactRes, setupRes].some((res) => res.status === 401)) {
        setAuthRequired(true);
        return;
      }
      setAuthRequired(false);

      const cursosJson = await cursosRes.json().catch(() => null);
      if (cursosRes.ok) setCursos(cursosJson?.data ?? []);

      const classesJson = await classesRes.json().catch(() => null);
      if (classesRes.ok) setClasses(classesJson?.data ?? []);

      const curriculoJson = await curriculoRes.json().catch(() => null);
      if (curriculoRes.ok) {
        setCurriculos(curriculoJson?.curriculos ?? []);
        setAnoLetivo(curriculoJson?.ano_letivo ?? null);
      }

      const impactJson = await impactRes.json().catch(() => null);
      if (impactRes.ok) {
        setImpact({
          turmas: impactJson?.data?.counts?.turmas_afetadas,
          alunos: impactJson?.data?.counts?.alunos_afetados,
          professores: impactJson?.data?.counts?.professores_afetados,
        });
      }

      const setupJson = await setupRes.json().catch(() => null);
      if (setupRes.ok && setupJson?.ok) {
        setSetupReadiness(setupJson.data ?? null);
      }
    } catch (e) {
      console.error(e);
      rawToast({
        variant: "error",
        title: "Erro ao carregar dados acadêmicos.",
        duration: 6000,
      });
    } finally {
      setLoading(false);
    }
  }, [rawToast, escolaId, escolaParam]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const fetchCourseClasses = useCallback(
    async (cursoId: string): Promise<Classe[]> => {
      const res = await fetch(`/api/escolas/${escolaId}/classes?curso_id=${cursoId}&limit=50`, {
        cache: "no-store",
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || json?.ok === false) {
        throw new Error(json?.error || "Falha ao carregar classes base.");
      }
      return json?.data ?? [];
    },
    [escolaId]
  );

  const fetchCourseDisciplinas = useCallback(
    async (cursoId: string): Promise<DisciplinaItem[]> => {
      if (!anoLetivo?.id) throw new Error("Seleccione o ano lectivo.");
      const rows: any[] = [];
      const seen = new Set<string>();
      let cursor: string | null = null;
      do {
        const query = new URLSearchParams({curso_id:cursoId,curriculum_year_id:anoLetivo.id,limit:"200"});
        if (cursor) query.set("cursor",cursor);
        const res = await fetch(`/api/escolas/${escolaId}/disciplinas?${query}`,{cache:"no-store"});
        const json = await res.json();
        if (!res.ok || json?.ok !== true || !Array.isArray(json.data)) throw new Error("Falha ao carregar disciplinas.");
        rows.push(...json.data);
        cursor = json.next_cursor ?? null;
        if (cursor && (seen.has(cursor)||seen.size>=99)) throw new Error("Não foi possível carregar todas as disciplinas.");
        if(cursor) seen.add(cursor);
      } while(cursor);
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
    setModal(null);
    setSelectedCursoId(null);
    setCtx(null);
    setPublishConfirm(false);
    setPublishRebuild(false);
    setPublishNoRebuildAcknowledge(false);
    setPublishExistingTurmasCount(0);
    setPublishIdempotencyKey(null);
    setClassesDrafts([]);
    modalRequest.current += 1;
    setGenerateRows([]);
    setDisciplineClassId(null);
    setChoiceEditorOpen(false);
    setDisciplinaModalOpen(false);
  };

  const openModal = async (cursoId: string, key: ModalKey) => {
    if (!escolaId) return;
    const request = ++modalRequest.current;
    setSelectedCursoId(cursoId);
    setModal(key);
    setModalLoading(true);
    setPublishConfirm(false);
    setPublishRebuild(false);
    setPublishNoRebuildAcknowledge(false);
    setPublishExistingTurmasCount(0);
    if (key === "publish") setPublishIdempotencyKey(crypto.randomUUID());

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
      setCtx({ cursoId, classesBase, disciplinas });
      setDisciplineClassId(classesBase?.[0]?.id ?? null);

      if (classesBase) {
        setClassesDrafts(
          classesBase.map((c) => ({
            id: c.id,
            nome: c.nome,
            turno: c.turno ?? "M",
          }))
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
    if (autoOpen.current || loading || !anoLetivo?.id) return;
    const query = new URLSearchParams(window.location.search);
    const requested = query.get("criarTurmas");
    if (!requested || !cursos.some(c=>c.id===requested)) return;
    autoOpen.current=true;
    void openModal(requested,"generate");
  },[loading,anoLetivo?.id,cursos]);

  const selectedCurso = useMemo(
    () => cursos.find((curso) => curso.id === selectedCursoId) ?? null,
    [cursos, selectedCursoId]
  );

  const selectedCurriculo = useMemo(() => {
    const rows = curriculos.filter((c) => c.curso_id === selectedCursoId);
    if (rows.length === 0) return null;
    return rows.reduce((latest, row) => (row.version > latest.version ? row : latest), rows[0]);
  }, [curriculos, selectedCursoId]);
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
    const turmasAfetadas = Number(syncInfo?.turmas_afetadas ?? 0);
    const existingSync = json?.sync_existing_turmas;
    const existingSyncExecuted = Boolean(existingSync?.executed);
    const existingSyncInserted = Number(existingSync?.inserted ?? 0);
    const existingSyncUpdated = Number(existingSync?.updated ?? 0);
    const retained = Number(existingSync?.obsolete_count ?? 0);
    const draftScheduleCount = Number(json?.silent_schedule?.draft_turmas?.length ?? 0);

    const baseMessage = syncInfo
      ? `Sincronização: ${syncInfo?.rebuild_executado ? "rebuild executado" : "sem rebuild"} · turmas afetadas: ${turmasAfetadas}.`
      : "";
    const syncMessage = existingSyncExecuted
      ? `${baseMessage}${baseMessage ? " " : ""}Turmas existentes: ${existingSyncInserted} vínculo(s) criado(s), ${existingSyncUpdated} actualizado(s).`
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
    if (!publishConfirm) {
      error("Confirme a publicação para continuar.");
      return;
    }

    setModalActionLoading(true);
    try {
      const idempotencyKey = publishIdempotencyKey ?? crypto.randomUUID();
      if (!publishIdempotencyKey) setPublishIdempotencyKey(idempotencyKey);
      const res = await fetch(`/api/escola/${escolaParam}/admin/curriculo/publish`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "Idempotency-Key": idempotencyKey },
        body: JSON.stringify({
          cursoId: selectedCursoId,
          anoLetivoId: selectedCurriculo.ano_letivo_id,
          version: selectedCurriculo.version,
          rebuildTurmas: publishRebuild,
          confirmNoRebuildWithExistingTurmas: publishNoRebuildAcknowledge,
          bulk: true,
        }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || json?.ok === false) {
        if (json?.code === "CURRICULO_REBUILD_CONFIRM_REQUIRED") {
          const existing = Number(json?.details?.existing_turmas ?? 0);
          setPublishExistingTurmasCount(existing);
          warning(
            "Confirmação adicional necessária",
            existing > 0
              ? `Existem ${existing} turma(s) já criada(s). Confirme publicação sem reconstrução para continuar.`
              : "Existem turmas já criadas. Confirme publicação sem reconstrução para continuar."
          );
          return;
        }
        throw new Error(json?.error || "Falha ao publicar currículo.");
      }
      await fetchCurriculoStatus();
      success(
        "Currículo publicado.",
        buildPublishSyncMessage(json)
      );
      const activatedCursoId = selectedCursoId;
      closeModal();
      if (activatedCursoId) {
        void openModal(activatedCursoId, "generate");
      }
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

  const handleSaveClasses = async () => {
    if (!escolaId || !selectedCursoId) return;
    setModalActionLoading(true);
    try {
      const updates = classesDrafts.filter((row) => row.isNew || row.isDirty);
      await Promise.all(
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

      const classesBase = await fetchCourseClasses(selectedCursoId);
      setCtx((prev) => (prev ? { ...prev, classesBase } : prev));
      setClasses((prev) => prev.filter((c) => c.curso_id !== selectedCursoId).concat(classesBase));
      setClassesDrafts(
        classesBase.map((c) => ({ id: c.id, nome: c.nome, turno: c.turno ?? "M" }))
      );
      success("Classes base salvas.");
    } catch (e: any) {
      error(e?.message || "Falha ao salvar classes.");
    } finally {
      setModalActionLoading(false);
    }
  };

  const handleDeleteClass = async (id: string) => {
    if (!escolaId) return;
    const draft = classesDrafts.find((row) => row.id === id);
    if (!draft) return;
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
    if (!escolaId || !selectedCursoId || !anoLetivo) return;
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

    setModalActionLoading(true);
    try {
      const res = await fetch(`/api/escola/${escolaParam}/admin/turmas/generate`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": crypto.randomUUID(),
        },
        body: JSON.stringify({
          cursoId: selectedCursoId,
          anoLetivo: anoLetivo.ano,
          turmas: payload,
        }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || json?.ok === false) {
        throw new Error(json?.error || "Falha ao gerar turmas.");
      }
      success("Turmas geradas com sucesso.");
      closeModal();
    } catch (e: any) {
      error(e?.message || "Erro ao gerar turmas.");
    } finally {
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
      area: disciplina.area ?? null,
      programa_texto: null,
      class_ids: disciplina.class_ids ?? [],
    });
    setDisciplinaEditingMatrixIds(disciplina.matrix_ids ?? []);
    setDisciplinaEditingMatrixByClass(disciplina.matrix_by_class ?? {});
    setDisciplinaModalOpen(true);
  };

  const handleSaveDisciplina = async (payload: DisciplinaForm) => {
    if (!escolaId || !selectedCursoId || !ctx?.classesBase) return;
    try {
      if (disciplinaModalMode === "create") {
        if (!ctx.classesBase.length) {
          error("Cadastre classes base antes.");
          return;
        }
        const targetClassIds = payload.class_ids?.length
          ? payload.class_ids
          : ctx.classesBase.map((classe) => classe.id);
        const targetClasses = ctx.classesBase.filter((classe) => targetClassIds.includes(classe.id));
        if (!targetClasses.length) {
          error("Selecione ao menos uma classe.");
          return;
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
                avaliacao_modelo_id: null,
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
          error("Nenhuma classe selecionada para aplicar alterações.");
          return;
        }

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
                is_avaliavel: payload.is_avaliavel ?? true,
                conta_para_media_med: payload.conta_para_media_med ?? true,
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
      }

      const disciplinas = await fetchCourseDisciplinas(selectedCursoId);
      setCtx((prev) => (prev ? { ...prev, disciplinas } : prev));
      success("Disciplina salva.");
    } catch (e: any) {
      error(e?.message || "Falha ao salvar disciplina.");
      throw e;
    }
  };

  const handleQuickSaveDisciplina = async (payload: DisciplinaForm) => {
    if (!escolaId || !selectedCursoId || !ctx?.classesBase) return;
    if (disciplinaModalMode !== "edit" || disciplinaEditingMatrixIds.length === 0) return;

    let matrixIds = disciplinaEditingMatrixIds;
    if (payload.apply_scope === "selected" && payload.class_ids?.length) {
      matrixIds = payload.class_ids.flatMap(
        (classId) => disciplinaEditingMatrixByClass[classId] ?? []
      );
    }

    if (!matrixIds.length) {
      error("Nenhuma classe selecionada para aplicar alterações.");
      return;
    }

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

      const disciplinas = await fetchCourseDisciplinas(selectedCursoId);
      setCtx((prev) => (prev ? { ...prev, disciplinas } : prev));
      success("Carga da disciplina salva.");
    } catch (e: any) {
      error(e?.message || "Falha ao salvar carga da disciplina.");
    }
  };

  const handleDeleteDisciplina = async (disciplinaId: string) => {
    if (!escolaId || !selectedCursoId || !ctx?.disciplinas) return;
    const disciplina = ctx.disciplinas.find((d) => d.id === disciplinaId);
    const matrixIds = disciplina?.matrix_ids ?? [];
    if (!matrixIds.length) return;
    try {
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
      success("Disciplina removida.");
    } catch (e: any) {
      error(e?.message || "Falha ao remover disciplina.");
    }
  };

  const handleConfirmSetup = async () => {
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
    if (!escolaParam || assigningTeachers) return;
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
  const contextStage = modal ? "A rever curso" : "Preparação académica";
  const contextStatus = setupReadiness?.operational_readiness?.summary?.operational_ok
    ? "Pronta para revisão"
    : setupReadiness
      ? "Existem pendências"
      : "A consultar estado";
  const readinessBlockers = setupReadiness?.operational_readiness?.blockers ?? [];
  const blockerHref = (code?: string) => {
    const hrefByCode: Record<string, string> = {
      ACADEMIC_YEAR_MISSING: `${baseRaw}/estrutura`,
      ACADEMIC_PERIODS_INVALID: `${baseRaw}/calendario`,
      ACADEMIC_EVALUATION_MISSING: `${baseRaw}/avaliacao`,
      ACADEMIC_COURSES_MISSING: `${baseRaw}/estrutura`,
      ACADEMIC_CURRICULUM_UNPUBLISHED: `${baseRaw}/turmas`,
      ACADEMIC_TURMAS_INVALID: `${baseRaw}/turmas`,
      TEAM_TEACHERS_MISSING: "/admin/professores",
      TEAM_TEACHER_CONSISTENCY: "/admin/professores",
      HORARIOS_SLOTS_MISSING: "/horarios/slots",
      HORARIOS_PUBLISH_MISSING: "/horarios/quadro",
      PORTAL_ALUNO_DISABLED: "/operacoes/acesso-alunos",
      PORTAL_PROFESSOR_BLOCKED: "/admin/professores",
      STUDENTS_MISSING: "/admin/alunos",
    };
    return hrefByCode[code ?? ""] ?? `${baseRaw}/sistema`;
  };

  if (authRequired) {
    return (
      <ConfigSystemShell
        escolaId={escolaId ?? ""}
        title="Gestão de Turmas & Currículo"
        subtitle="Controle central: publique currículos, ajuste classes e gere turmas com segurança."
        menuItems={menuItems}
        showInternalMenu={false}
        embedded
        backHref={base}
        prevHref={portalHref(`${baseRaw}/avaliacao`)}
        nextHref={portalHref(`${baseRaw}/financeiro`)}
        testHref={portalHref(`${baseRaw}/sandbox`)}
        onSave={handleConfirmSetup}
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
      title="Gestão de Turmas & Currículo"
      subtitle="Controle central: publique currículos, ajuste classes e gere turmas com segurança."
      menuItems={menuItems}
      showInternalMenu={false}
      embedded
      backHref={base}
      prevHref={portalHref(`${baseRaw}/avaliacao`)}
      nextHref={portalHref(`${baseRaw}/financeiro`)}
      testHref={portalHref(`${baseRaw}/sandbox`)}
      impact={impact}
      onSave={handleConfirmSetup}
      saveDisabled={modalActionLoading}
    >
      <div className="space-y-6">
        <div className="rounded-xl bg-muted border border-border p-5 text-sm text-muted-foreground flex gap-4">
          <div className="rounded-full bg-muted p-2 text-muted-foreground h-fit">
            <School className="h-5 w-5" />
          </div>
          <div>
            <p className="font-semibold text-foreground">Command Center de Turmas</p>
            <p className="mt-1">
              Publique currículos, ajuste classes base e gere turmas sem navegar. Todas as ações são
              seguras por padrão.
            </p>
          </div>
        </div>
        <nav
          aria-label="Contexto da preparação académica"
          className="rounded-xl border border-border bg-card px-4 py-3 shadow-sm"
        >
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-xs">
            <span className="font-semibold text-foreground">Contexto atual</span>
            <span className="text-muted-foreground" aria-hidden="true">/</span>
            <span className="text-muted-foreground">Escola: <strong className="text-foreground">{escolaParam ?? "não identificada"}</strong></span>
            <span className="text-muted-foreground" aria-hidden="true">/</span>
            <span className="text-muted-foreground">Ano: <strong className="text-foreground">{contextYear ?? "não definido"}</strong></span>
            <span className="text-muted-foreground" aria-hidden="true">/</span>
            <span className="text-muted-foreground">Curso: <strong className="text-foreground">{selectedCurso?.nome ?? "todos"}</strong></span>
            <span className="text-muted-foreground" aria-hidden="true">/</span>
            <span className="text-muted-foreground">Etapa: <strong className="text-foreground">{contextStage}</strong></span>
            <span className={`ml-auto rounded-full px-2.5 py-1 font-semibold ${contextStatus === "Pronta para revisão" ? "bg-emerald-50 text-emerald-700" : "bg-amber-50 text-amber-700"}`}>
              {contextStatus}
            </span>
          </div>
        </nav>
        {selectedCursoId && pendingPublishedClasses.length > 0 && (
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
                  const buildPublishBody = (confirmNoRebuildWithExistingTurmas: boolean) => ({
                    cursoId: selectedCursoId,
                    anoLetivoId: selectedCurriculo.ano_letivo_id,
                    version: selectedCurriculo.version,
                    rebuildTurmas: false,
                    confirmNoRebuildWithExistingTurmas,
                    bulk: true,
                  });

                  let res = await fetch(`/api/escola/${escolaParam}/admin/curriculo/publish`, {
                    method: "POST",
                    headers: { "Content-Type": "application/json", "Idempotency-Key": idempotencyKey },
                    body: JSON.stringify(buildPublishBody(false)),
                  });
                  let json = await res.json().catch(() => null);
                  if (json?.code === "CURRICULO_REBUILD_CONFIRM_REQUIRED") {
                    const existing = Number(json?.details?.existing_turmas ?? 0);
                    const confirmed = await confirm({
                      title: "Publicar sem reconstruir turmas",
                      message: existing > 0
                        ? `Existem ${existing} turma(s) já criada(s). A publicação irá sincronizar novas disciplinas sem apagar ou reconstruir as turmas existentes. Deseja continuar?`
                        : "Existem turmas já criadas. A publicação irá sincronizar novas disciplinas sem reconstruir as turmas. Deseja continuar?",
                      confirmLabel: "Publicar e sincronizar",
                    });
                    if (!confirmed) return;
                    res = await fetch(`/api/escola/${escolaParam}/admin/curriculo/publish`, {
                      method: "POST",
                      headers: { "Content-Type": "application/json", "Idempotency-Key": idempotencyKey },
                      body: JSON.stringify(buildPublishBody(true)),
                    });
                    json = await res.json().catch(() => null);
                  }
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
        {setupReadiness && (
          <div className="rounded-xl border border-border bg-card p-5 shadow-sm">
            <div className="flex flex-wrap items-start justify-between gap-3">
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
          </div>
        )}

        {loading ? (
          <CoursesSettingsSkeleton />
        ) : cursos.length === 0 ? (
          <div className="text-center py-8 text-muted-foreground border border-dashed rounded-xl">
            Nenhum curso cadastrado na escola.
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4">
            {cursos.map((curso) => {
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
              const latestCurriculo = courseCurriculos
                .slice()
                .sort((a, b) => (b.version ?? 0) - (a.version ?? 0))[0];

              return (
                <div
                  key={curso.id}
                  className="rounded-xl border border-border bg-card p-5 shadow-sm flex flex-col gap-4"
                >
                  <div className="flex flex-col gap-2 md:flex-row md:items-center md:justify-between">
                    <div className="flex items-start gap-3">
                      <div
                        className={`mt-1 rounded-full p-1.5 ${
                          isPublished
                            ? "bg-emerald-100 text-emerald-600"
                            : "bg-amber-100 text-amber-600"
                        }`}
                      >
                        {isPublished ? (
                          <CheckCircle2 className="h-4 w-4" />
                        ) : (
                          <AlertCircle className="h-4 w-4" />
                        )}
                      </div>
                      <div>
                        <h4 className="font-bold text-foreground">{curso.nome}</h4>
                        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground mt-0.5">
                          <span className={`font-medium ${isPublished ? "text-emerald-700" : "text-amber-700"}`}>
                            {isPublished ? "Currículo Publicado" : "Rascunho"}
                          </span>
                          <span>•</span>
                          <span>v.{latestCurriculo?.version ?? 1}</span>
                          <span>•</span>
                          <span>{classesDoCurso} classes base</span>
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => openModal(curso.id, "disciplinas")}
                        className="inline-flex items-center gap-2 rounded-xl border border-border bg-card px-3 py-2 text-xs font-semibold text-foreground hover:bg-muted"
                      >
                        Disciplinas
                      </button>
                      <button
                        type="button"
                        onClick={() => openModal(curso.id, "classes")}
                        className="inline-flex items-center gap-2 rounded-xl border border-border bg-card px-3 py-2 text-xs font-semibold text-foreground hover:bg-muted"
                      >
                        Classes base
                      </button>
                      {!isPublished ? (
                        <button
                          type="button"
                          onClick={() => openModal(curso.id, "publish")}
                          className="inline-flex items-center gap-2 rounded-xl bg-amber px-3 py-2 text-xs font-semibold text-white hover:brightness-95"
                        >
                          <BookOpenCheck className="h-4 w-4" />
                          Ativar currículo
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => openModal(curso.id, "generate")}
                          className="inline-flex items-center gap-2 rounded-xl bg-klasse-gold px-3 py-2 text-xs font-semibold text-klasse-gold-900 hover:brightness-95"
                        >
                          <Wand2 className="h-4 w-4" />
                          Gerar turmas
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        <Link
          href={portalHref("/admin/turmas")}
          className="inline-flex w-full items-center justify-center gap-2 rounded-xl border border-border bg-card px-4 py-3 text-sm font-semibold text-foreground transition-colors hover:bg-muted sm:w-auto"
        >
          <span>Gerenciar turmas manualmente</span>
          <ArrowRight className="h-4 w-4" />
        </Link>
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
              <Link href={portalHref(blockerHref(activeReadinessBlocker.code))} onClick={() => setActiveReadinessBlocker(null)} className="inline-flex items-center gap-2 rounded-xl bg-klasse-gold px-3 py-2 text-xs font-semibold text-klasse-gold-900 hover:brightness-95">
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
          title="Ativar currículo"
          subtitle="Passo 1 de 2 · confirme o contexto antes de preparar as turmas."
          onClose={closeModal}
          footer={
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-xs text-muted-foreground">
                <input
                  type="checkbox"
                  checked={publishConfirm}
                  onChange={(e) => setPublishConfirm(e.target.checked)}
                />
                Confirmo que entendo a publicação.
              </div>
              <button
                type="button"
                onClick={handlePublish}
                disabled={
                  !publishConfirm ||
                  modalActionLoading ||
                  (!publishRebuild && publishExistingTurmasCount > 0 && !publishNoRebuildAcknowledge)
                }
                className="inline-flex items-center gap-2 rounded-xl bg-amber px-4 py-2 text-xs font-semibold text-white disabled:opacity-60"
              >
                {modalActionLoading ? <RefreshCw className="h-4 w-4 animate-spin" /> : <BookOpenCheck className="h-4 w-4" />}
                Publicar e continuar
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
                  <span className="block text-muted-foreground">Versão / classes</span>
                  <span className="font-semibold text-foreground">v.{selectedCurriculo.version} · {classes.filter((item) => item.curso_id === selectedCurso.id).length}</span>
                </div>
              </div>
            </div>
            <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-xs text-amber-900">
              <p className="font-semibold">Próximo estado</p>
              <p className="mt-1">O currículo ficará publicado e qualquer horário automático será criado apenas como proposta para revisão posterior.</p>
            </div>
            <div className="rounded-xl border border-border bg-card p-4 text-xs">
              <p className="font-semibold text-foreground">Impacto estimado</p>
              <div className="mt-2 grid grid-cols-1 sm:grid-cols-3 gap-2">
                <div className="rounded-lg border border-border px-3 py-2">
                  Turmas afetadas: {impact.turmas ?? "-"}
                </div>
                <div className="rounded-lg border border-border px-3 py-2">
                  Alunos afetados: {impact.alunos ?? "-"}
                </div>
                <div className="rounded-lg border border-border px-3 py-2">
                  Professores: {impact.professores ?? "-"}
                </div>
              </div>
            </div>
            <label className="flex items-center gap-2 text-xs">
              <input
                type="checkbox"
                checked={publishRebuild}
                onChange={(e) => {
                  setPublishRebuild(e.target.checked);
                  if (e.target.checked) {
                    setPublishNoRebuildAcknowledge(false);
                    setPublishExistingTurmasCount(0);
                  }
                }}
              />
              Reconstruir turmas (opcional, destrutivo)
            </label>
            {!publishRebuild && publishExistingTurmasCount > 0 && (
              <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800 space-y-2">
                <p className="font-semibold">
                  Existem {publishExistingTurmasCount} turma(s) já criada(s) neste curso/ano letivo.
                </p>
                <p>
                  Publicar sem rebuild sincroniza disciplinas novas nas turmas existentes, sem reconstruir turmas.
                </p>
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={publishNoRebuildAcknowledge}
                    onChange={(e) => setPublishNoRebuildAcknowledge(e.target.checked)}
                  />
                  Confirmo publicar sem reconstruir turmas existentes.
                </label>
              </div>
            )}
          </div>
        </ModalShell>
      )}

      {modal === "classes" && (
        <ModalShell
          title="Classes base do curso"
          subtitle="Cadastre as classes base que alimentam o gerador."
          onClose={closeModal}
          footer={
            <div className="flex items-center justify-between">
              <button
                type="button"
                onClick={() =>
                  setClassesDrafts((prev) => [
                    ...prev,
                    {
                      id: `new-${Date.now()}`,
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
              </button>
              <button
                type="button"
                onClick={handleSaveClasses}
                disabled={modalActionLoading}
                className="inline-flex items-center gap-2 rounded-xl bg-amber px-4 py-2 text-xs font-semibold text-white disabled:opacity-60"
              >
                {modalActionLoading ? <RefreshCw className="h-4 w-4 animate-spin" /> : "Salvar mudanças"}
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
              {classesDrafts.map((row) => (
                <div key={row.id} className="flex flex-wrap items-center gap-2">
                  <input
                    value={row.nome}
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
                    value={row.turno ?? "M"}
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
                    <option value="M">Manhã</option>
                    <option value="T">Tarde</option>
                    <option value="N">Noite</option>
                  </select>
                  <button
                    type="button"
                    onClick={() => handleDeleteClass(row.id)}
                    className="rounded-xl border border-border px-3 py-2 text-xs text-muted-foreground hover:text-red-600"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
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
                {totalGeneratePreview} turmas
              </div>
              <button
                type="button"
                onClick={handleGenerateTurmas}
                disabled={modalActionLoading || modalLoading || !generateRows.some(row=>row.enabled) || generateRows.some(row=>row.enabled && row.choices.some(choice=>!validCohortChoices(row.groups,choice)))}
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
        <ModalShell
          title="Personalizar currículo"
          subtitle={selectedCurso?.nome ?? "Disciplinas do curso"}
          onClose={closeModal}
          footer={
            <div className="flex justify-end">
              <button
                type="button"
                onClick={openCreateDisciplina}
                disabled={!disciplineClassId}
                className="inline-flex items-center gap-2 rounded-xl bg-klasse-gold px-4 py-2 text-xs font-semibold text-klasse-gold-900"
              >
                <Plus className="h-4 w-4" /> Nova disciplina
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
              <div className="flex flex-wrap gap-2" aria-label="Classes">
                {ctx?.classesBase?.map(cls=><button key={cls.id} type="button" aria-pressed={cls.id===disciplineClassId} onClick={()=>{setChoiceEditorOpen(false);setDisciplineClassId(cls.id);}} className={`rounded-xl border px-3 py-2 text-sm font-medium ${cls.id===disciplineClassId?"border-klasse-gold bg-klasse-gold/10 text-foreground":"border-border bg-card text-muted-foreground"}`}>{cls.nome}</button>)}
              </div>
              {[
                {title:"Disciplinas obrigatórias e complementares",rows:visibleDisciplines.filter(d=>d.classificacao!=="optativa"&&!d.grupo_opcao_turma)},
                ...Array.from(new Set(visibleDisciplines.map(d=>d.grupo_opcao_turma).filter((key):key is string=>Boolean(key)))).map(key=>({title:cohortGroupLabel(key)+" · Escolha da turma",rows:visibleDisciplines.filter(d=>d.grupo_opcao_turma===key)})),
                {title:"Disciplinas facultativas",rows:visibleDisciplines.filter(d=>d.classificacao==="optativa"&&!d.grupo_opcao_turma)},
              ].filter(group=>group.rows.length).map(group=><section key={group.title} className="space-y-2">
                <h3 className="text-sm font-semibold text-klasse-green dark:text-klasse-green-300">{group.title}</h3>
                {group.rows.map(disc=><div key={disc.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-card px-4 py-3">
                  <div className="min-w-0">
                    <div className="font-semibold text-sm text-foreground">{disc.nome}</div>
                    <div className="text-xs text-muted-foreground">{disc.carga_horaria_semanal} aulas por semana</div>
                  </div>
                  <div className="flex items-center gap-2">
                    <button type="button" onClick={()=>openEditDisciplina(disc)} className="rounded-xl border border-border px-3 py-2 text-xs font-medium hover:bg-muted">Editar</button>
                    <button type="button" onClick={()=>handleDeleteDisciplina(disc.id)} className="rounded-xl border border-border px-3 py-2 text-xs text-red-600">Remover</button>
                  </div>
                </div>)}
              </section>)}
              {visibleDisciplines.length>=2 && !choiceEditorOpen && <button type="button" onClick={()=>setChoiceEditorOpen(true)} className="inline-flex items-center gap-2 rounded-xl border border-border px-3 py-2 text-sm font-medium"><Plus size={16}/> Criar escolha da turma</button>}
              {choiceEditorOpen && <CurricularChoiceEditor key={disciplineClassId} subjects={visibleDisciplines.map(d=>({id:d.catalogId,nome:d.nome,grupo_opcao_turma:d.grupo_opcao_turma}))} onClose={()=>setChoiceEditorOpen(false)} onSave={async(group,ids)=>{if(!escolaId||!selectedCursoId||!disciplineClassId||!anoLetivo?.id||!visibleDisciplines[0]?.curriculoId)throw new Error("Seleccione a classe."); const res=await fetch(`/api/escolas/${escolaId}/disciplinas`,{method:"PATCH",headers:{"Content-Type":"application/json"},body:JSON.stringify({cursoId:selectedCursoId,classeId:disciplineClassId,anoLetivoId:anoLetivo.id,curriculoId:visibleDisciplines[0].curriculoId,group,disciplinaIds:ids})});const json=await res.json();if(!res.ok||!json.ok)throw new Error(json.error||"Não foi possível guardar."); const disciplinas=await fetchCourseDisciplinas(selectedCursoId);setCtx(prev=>prev?{...prev,disciplinas}:prev);success("Escolha guardada.");}}/>}
              {!visibleDisciplines.length && <p className="text-sm text-muted-foreground">Ainda não há disciplinas nesta classe.</p>}
            </div>
          )}
        </ModalShell>
      )}

      <DisciplinaModal escolaId={escolaId ?? undefined}
        open={disciplinaModalOpen}
        mode={disciplinaModalMode}
        initial={disciplinaEditing}
        existingCodes={visibleDisciplines.map((d) => d.codigo)}
        existingNames={visibleDisciplines.map((d) => d.nome)}
        existingDisciplines={visibleDisciplines.map((d) => ({ id: d.id, catalogId: d.catalogId, nome: d.nome, grupo_opcao_turma: d.grupo_opcao_turma }))}
        classOptions={disciplineClassOptions}
        onClose={() => setDisciplinaModalOpen(false)}
        onSave={handleSaveDisciplina}
        onQuickSave={handleQuickSaveDisciplina}
        onDelete={disciplinaModalMode === "edit" ? handleDeleteDisciplina : undefined}
      />
    </ConfigSystemShell>
  );
}
