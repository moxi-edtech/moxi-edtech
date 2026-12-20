import { useEffect, useMemo, useRef, useState } from "react";
import { fetchAllRooms } from "@/lib/horarios/fetch-all-rooms";
import type { TimetableEditorSnapshot } from "@/lib/horarios/timetable-editor-contract";
import type { SchedulerAula, SchedulerSlot } from "@/components/escola/horarios/SchedulerBoard";
import {
  calculateTotalSlots,
  hasMissingLoad,
  shouldAppearInScheduler,
  type SchedulerDisciplineRulesInput,
} from "@/lib/rules/scheduler-rules";

type SlotApi = {
  id: string;
  turno_id: string;
  dia_semana: number;
  ordem: number;
  inicio: string;
  fim: string;
  is_intervalo?: boolean | null;
};

type BaseDataState = {
  rawSlots: SlotApi[];
  slots: SchedulerSlot[];
  slotLookup: Record<string, string>;
  salas: Array<{ id: string; nome: string }>;
  turmas: Array<{
    id: string;
    nome?: string | null;
    turma_nome?: string | null;
    turma_codigo?: string | null;
    turma_code?: string | null;
    sala?: string | null;
    curso_id?: string | null;
    classe_id?: string | null;
    session_id?: string | null;
    ano_letivo_id?: string | null;
    ano_letivo?: number | null;
    turno?: string | null;
    horario_status?: "sem_horario" | "rascunho" | "publicado";
    curso?: { nome?: string | null } | null;
    classe?: { nome?: string | null } | null;
  }>;
  loading: boolean;
  error: string | null;
};

type TurmaDataState = {
  aulas: SchedulerAula[];
  grid: Record<string, string | null>;
  existingAssignments: Array<{ slot_id: string; disciplina_id: string; professor_id: string | null; sala_id?: string | null; aula_conjunta_turma_id?:string|null }>;
  loading: boolean;
  error: string | null;
};

const DIAS_SEMANA = ["Segunda", "Terça", "Quarta", "Quinta", "Sexta", "Sábado"];
const BASE_CACHE_TTL_MS = 5 * 60 * 1000;

const getBaseCacheKey = (escolaId: string) => `horarios:base:v2:${escolaId}`;

export const mapSlots = (slots: SlotApi[], prefix = ""): { slots: SchedulerSlot[]; slotLookup: Record<string, string> } => {
  const grouped = new Map<number, SlotApi[]>();
  const lookup: Record<string, string> = {};
  const tempoId = (ordem: number) => prefix ? `${prefix}-${ordem}` : String(ordem);

  for (const slot of slots) {
    if (slot.dia_semana < 1 || slot.dia_semana > 6) continue;
    const list = grouped.get(slot.ordem) || [];
    list.push(slot);
    grouped.set(slot.ordem, list);
    const dia = DIAS_SEMANA[slot.dia_semana - 1];
    if (!slot.is_intervalo) lookup[`${dia}-${tempoId(slot.ordem)}`] = slot.id;
  }

  const formatted: SchedulerSlot[] = Array.from(grouped.entries())
    .sort(([a], [b]) => a - b)
    .map(([ordem, items]) => {
      const sorted = items
        .filter((slot) => slot.inicio && slot.fim)
        .sort((a, b) => String(a.inicio).localeCompare(String(b.inicio)));
      const horarioPorDia: Record<string, string> = {};
      const intervalosPorDia: Record<string, boolean> = {};
      for (const slot of sorted) {
        const dia = DIAS_SEMANA[slot.dia_semana - 1];
        horarioPorDia[dia] = `${slot.inicio} - ${slot.fim}`;
        if(slot.is_intervalo)intervalosPorDia[dia]=true;
      }
      const first = sorted[0];
      const labelDefault = first ? `${first.inicio} - ${first.fim}` : "";
      const tipo = (items.every((item) => item.is_intervalo) ? "intervalo" : "aula") as "aula" | "intervalo";
      return {
        id: tempoId(ordem),
        labelDefault,
        tipo,
        horariosPorDia: horarioPorDia,
        intervalosPorDia,
      };
    });

  return { slots: formatted, slotLookup: lookup };
};

const mapAulas = (items: any[]): SchedulerAula[] =>
  items.map((item) => {
    const rulesInput = (item?.meta ?? item) as SchedulerDisciplineRulesInput;
    const missingLoad = hasMissingLoad(rulesInput);
    const cursoMatrizId = item.curso_matriz_id ?? item.cursoMatrizId ?? null;
    return {
      id: item.disciplina?.id ?? item.id,
      cursoMatrizId,
      disciplina: item.disciplina?.nome ?? "Disciplina",
      sigla: (item.disciplina?.nome ?? "").slice(0, 3).toUpperCase() || "DISC",
      professor: item.professor?.nome ?? "—",
      professorId: item.professor?.id ?? null,
      salaId: null,
      janelaHorario: item.janela_horario ?? item.janelaHorario ?? null,
      cor: "bg-white border-slate-200 text-slate-700 hover:border-amber",
      temposTotal: calculateTotalSlots(rulesInput),
      temposAlocados: 0,
      missingLoad,
    };
  });

const fetchJson = async (url: string, signal: AbortSignal, cache: RequestCache = "force-cache") => {
  try {
    const res = await fetch(url, { cache, signal });
    const json = await res.json().catch(() => ({}));
    return { res, json };
  } catch (err: any) {
    if (err?.name === "AbortError") {
      return { res: new Response(null, { status: 499 }), json: {} };
    }
    throw err;
  }
};

export function useHorarioBaseData(escolaId?: string, refreshToken?: number) {
  const [state, setState] = useState<BaseDataState>({
    rawSlots: [],
    slots: [],
    slotLookup: {},
    salas: [],
    turmas: [],
    loading: false,
    error: null,
  });
  const requestRef = useRef(0);

  useEffect(() => {
    if (!escolaId) return;
    const controller = new AbortController();
    const requestId = ++requestRef.current;
    const cacheKey = getBaseCacheKey(escolaId);
    const now = Date.now();
    const shouldForceRefresh = Boolean(refreshToken);

    setState((prev) => ({ ...prev, loading: true }));

    if (!shouldForceRefresh && typeof window !== "undefined") {
      try {
        const cachedRaw = window.sessionStorage.getItem(cacheKey);
        if (cachedRaw) {
          const cached = JSON.parse(cachedRaw) as {
            storedAt: number;
            rawSlots?: SlotApi[];
            slots: SchedulerSlot[];
            slotLookup: Record<string, string>;
            salas: Array<{ id: string; nome: string }>;
            turmas: BaseDataState["turmas"];
          };
          if (cached?.storedAt && now - cached.storedAt < BASE_CACHE_TTL_MS) {
            setState((prev) => ({
              ...prev,
              rawSlots: cached.rawSlots ?? prev.rawSlots,
              slots: cached.slots ?? prev.slots,
              slotLookup: cached.slotLookup ?? prev.slotLookup,
              salas: cached.salas ?? prev.salas,
              turmas: cached.turmas ?? prev.turmas,
              loading: false,
              error: null,
            }));
            return () => controller.abort();
          }
        }
      } catch {}
    }


    Promise.all([
      fetchJson(`/api/escolas/${escolaId}/horarios/slots`, controller.signal, "no-store"),
      fetchAllRooms(escolaId, controller.signal),
      fetchJson(
        `/api/escolas/${escolaId}/horarios/overview`,
        controller.signal,
        "no-store"
      ),
    ])
      .then(([slotsRes, salasPayload, turmasRes]) => {
        if (controller.signal.aborted || requestId !== requestRef.current) return;

        if (!slotsRes.res.ok || !slotsRes.json.ok || !turmasRes.res.ok || !turmasRes.json.ok) {
          const failed = [[slotsRes,"tempos"],[turmasRes,"turmas"]] as const;
          const detail = failed.filter(([r])=>!r.res.ok||r.json.ok!==true).map(([r,name])=>name+" (HTTP "+r.res.status+")").join(", ");
          throw new Error("Não foi possível carregar: "+detail+". Tente novamente.");
        }
        const slotsPayload = slotsRes.json.items || [];
        const turmasPayload = turmasRes.res.ok && turmasRes.json.ok ? (turmasRes.json.items || []) : [];

        const { slots, slotLookup } = mapSlots(slotsPayload as SlotApi[]);

        setState((prev) => {
          const mergedTurmas = turmasPayload.map((turma: any) => {
            const previous = prev.turmas.find((item) => item.id === turma.id);
            return {
              ...turma,
              sala: turma.sala ?? previous?.sala ?? null,
            };
          });
          const nextState = {
            rawSlots: slotsPayload as SlotApi[],
            slots,
            slotLookup,
            salas: salasPayload,
            turmas: mergedTurmas,
            loading: false,
            error: null,
          };
          if (typeof window !== "undefined") {
            try {
              window.sessionStorage.setItem(
                cacheKey,
                JSON.stringify({ storedAt: now, ...nextState })
              );
            } catch {}
          }
          return nextState;
        });
      })
      .catch((error) => {
        if (controller.signal.aborted || requestId !== requestRef.current) return;
        setState((prev) => ({
          ...prev,
          loading: false,
          error: error instanceof Error ? error.message : "Falha ao carregar dados",
        }));
      });

    return () => controller.abort();
  }, [escolaId, refreshToken]);

  const setSalas = (updater: (prev: Array<{ id: string; nome: string }>) => Array<{ id: string; nome: string }>) => {
    setState((prev) => ({ ...prev, salas: updater(prev.salas) }));
  };

  const setTurmas = (updater: (prev: BaseDataState["turmas"]) => BaseDataState["turmas"]) => {
    setState((prev) => ({ ...prev, turmas: updater(prev.turmas) }));
  };

  const setRawSlots = (updater: SlotApi[] | ((prev: SlotApi[]) => SlotApi[])) => {
    setState((prev) => {
      const rawSlots = typeof updater === "function" ? updater(prev.rawSlots) : updater;
      const { slots, slotLookup } = mapSlots(rawSlots);
      const nextState = { ...prev, rawSlots, slots, slotLookup };
      if (typeof window !== "undefined" && escolaId) {
        try {
          window.sessionStorage.setItem(
            getBaseCacheKey(escolaId),
            JSON.stringify({ storedAt: Date.now(), ...nextState })
          );
        } catch {}
      }
      return nextState;
    });
  };

  return { ...state, setSalas, setTurmas, setRawSlots };
}

// A → B → A is a new read, not permission to resurrect an earlier response or edit.
function useReadGeneration(scope: string) {
  const [state, setState] = useState({ scope, generation: 0 });
  if (state.scope !== scope) {
    const next = { scope, generation: state.generation + 1 };
    setState(next);
    return next.generation;
  }
  return state.generation;
}

export function useHorarioTurmaData({
  escolaId,
  turmaId,
  versaoId,
  slotLookup,
  refreshToken,
  revisionSnapshot,
  recoveredGrid,
}: {
  escolaId?: string;
  turmaId?: string | null;
  versaoId?: string | null;
  slotLookup: Record<string, string>;
  refreshToken?: number;
  revisionSnapshot?: TimetableEditorSnapshot | null;
  recoveredGrid?: {revision:string;nonce:number;grid:Record<string,string|null>} | null;
}) {
  const revisionMode=revisionSnapshot!==undefined;
  // Separate read lifecycles: a version or slot-map change must not reload subjects.
  const canLoadTurmaData = Boolean(escolaId && turmaId);
  const subjectScope = JSON.stringify([escolaId, turmaId, refreshToken]);
  const subjectGeneration = useReadGeneration(subjectScope);
  const subjectKey = JSON.stringify([subjectScope, subjectGeneration]);
  const quadroScope = JSON.stringify([subjectKey, versaoId, revisionSnapshot?.revision ?? null, revisionMode]);
  const quadroGeneration = useReadGeneration(quadroScope);
  const quadroKey = JSON.stringify([quadroScope, quadroGeneration]);
  const [subjects, setSubjects] = useState<{ key: string; aulas: SchedulerAula[]; error: string | null } | null>(null);
  const [quadro, setQuadro] = useState<{ key: string; items: TurmaDataState["existingAssignments"]; error: string | null } | null>(null);
  const subjectRequest = useRef(0);
  const quadroRequest = useRef(0);

  useEffect(() => {
    if (revisionMode || !escolaId || !turmaId) return;
    const controller = new AbortController();
    const id = ++subjectRequest.current;
    void fetchJson(
      `/api/secretaria/turmas/${encodeURIComponent(turmaId)}/disciplinas?escola_id=${encodeURIComponent(escolaId)}&view=horarios`,
      controller.signal, "no-store",
    ).then(disciplinasRes => {
      if (controller.signal.aborted || id !== subjectRequest.current) return;
      if (!disciplinasRes.res.ok || !disciplinasRes.json?.ok || !Array.isArray(disciplinasRes.json?.items)) {
        throw new Error(disciplinasRes.json?.error ?? "Não foi possível carregar as disciplinas.");
      }
      const aulas = mapAulas(disciplinasRes.json.items.filter((item: any) =>
        shouldAppearInScheduler((item?.meta ?? item) as SchedulerDisciplineRulesInput)));
      setSubjects({ key: subjectKey, aulas, error: null });
    }).catch(error => {
      if (controller.signal.aborted || id !== subjectRequest.current) return;
      setSubjects({ key: subjectKey, aulas: [], error: error instanceof Error ? error.message : "Não foi possível carregar as disciplinas." });
    });
    return () => controller.abort();
  }, [escolaId, turmaId, subjectKey, revisionMode]);

  useEffect(() => {
    if (revisionMode || !escolaId || !turmaId || !versaoId) return;
    const controller = new AbortController();
    const id = ++quadroRequest.current;
    const params = new URLSearchParams({ versao_id: versaoId, turma_id: turmaId });
    void fetchJson(`/api/escolas/${encodeURIComponent(escolaId)}/horarios/quadro?${params.toString()}`, controller.signal, "no-store")
      .then(quadroRes => {
        if (controller.signal.aborted || id !== quadroRequest.current) return;
        if (!quadroRes.res.ok || !quadroRes.json?.ok || !Array.isArray(quadroRes.json?.items)) {
          throw new Error(quadroRes.json?.error ?? "Não foi possível carregar o horário.");
        }
        const items = quadroRes.json.items.map((item: any) => ({
          slot_id: item.slot_id, disciplina_id: item.disciplina_id,
          professor_id: item.professor_id ?? null, sala_id: item.sala_id ?? null, aula_conjunta_turma_id:item.aula_conjunta_turma_id??null,
        }));
        setQuadro({ key: quadroKey, items, error: null });
      }).catch(error => {
        if (controller.signal.aborted || id !== quadroRequest.current) return;
        setQuadro({ key: quadroKey, items: [], error: error instanceof Error ? error.message : "Não foi possível carregar o horário." });
      });
    return () => controller.abort();
  }, [escolaId, turmaId, versaoId, quadroKey, revisionMode]);

  const canonicalSubjects=useMemo(()=>revisionSnapshot?{key:subjectKey,aulas:revisionSnapshot.subjects.map((s):SchedulerAula=>({
    id:s.id,cursoMatrizId:s.curso_matriz_id??null,disciplina:s.nome,sigla:s.nome.slice(0,3).toUpperCase(),
    professor:s.professor??"—",professorId:s.professor_id,salaId:null,janelaHorario:s.janela_horario??null,cor:"bg-muted border-border",
    temposTotal:Math.max(0,s.carga??0),temposAlocados:0,missingLoad:(s.carga??0)<=0,
  })),error:null}:null,[revisionSnapshot,subjectKey]);
  const canonicalQuadro=useMemo(()=>revisionSnapshot?{key:quadroKey,items:revisionSnapshot.items,error:null}:null,[revisionSnapshot,quadroKey]);
  const currentSubjects = revisionMode?canonicalSubjects:canLoadTurmaData && subjects?.key === subjectKey ? subjects : null;
  const currentQuadro = revisionMode?canonicalQuadro:canLoadTurmaData && versaoId && quadro?.key === quadroKey ? quadro : null;
  const disciplinasLoading = canLoadTurmaData && !currentSubjects;
  const quadroLoading = Boolean(canLoadTurmaData && (revisionMode||versaoId) && !currentQuadro);
  const mapped = useMemo(() => {
    const slotKeyById = new Map(Object.entries(slotLookup).map(([key, id]) => [id, key]));
    const grid: Record<string, string | null> = {};
    let unmapped = 0;
    for (const item of currentQuadro?.items ?? []) {
      const key = slotKeyById.get(item.slot_id);
      if (key) grid[key] = item.disciplina_id;
      else unmapped++;
    }
    return { grid, unmapped };
  }, [currentQuadro, slotLookup]);
  const aulas = currentSubjects?.aulas ?? [];
  const missingDiscipline = useMemo(() => {
    if (!currentSubjects || !currentQuadro) return false;
    const allowed = new Set(currentSubjects.aulas.map(aula => aula.id));
    return currentQuadro.items.some(item => !allowed.has(item.disciplina_id));
  }, [currentSubjects, currentQuadro]);
  const recovery=revisionMode&&recoveredGrid&&recoveredGrid.revision===revisionSnapshot?.revision&&currentSubjects&&Object.entries(recoveredGrid.grid).every(([key,id])=>!id||(!!slotLookup[key]&&currentSubjects.aulas.some(aula=>aula.id===id)))?recoveredGrid:null;
  const loading = disciplinasLoading || quadroLoading;
  const error = currentSubjects?.error || currentQuadro?.error ||
    (!loading && (mapped.unmapped || missingDiscipline) && !recovery ? "O horário contém aulas fora dos tempos ou disciplinas carregados. Reveja a turma." : null);
  // Local edits are bound to the exact version, refresh and slot map. Recomputing
  // the slot map does not trigger another network request.
  const editScope = JSON.stringify([quadroKey, slotLookup, recovery?.nonce??null]);
  const editGeneration = useReadGeneration(editScope);
  const editKey = JSON.stringify([editScope, editGeneration]);
  const [edited, setEdited] = useState<{ key: string; grid: Record<string,string|null> } | null>(null);
  const displayGrid=recovery?.grid??mapped.grid;
  const grid = edited?.key === editKey ? edited.grid : displayGrid;
  const setAulas = (updater: (prev: SchedulerAula[]) => SchedulerAula[]) => {
    if(revisionMode)return; // The shared reader is refreshed after confirmed metadata changes.
    setSubjects(prev => prev?.key === subjectKey && !prev.error ? { ...prev, aulas: updater(prev.aulas) } : prev);
  };
  const setGrid = (updater: Record<string,string|null> | ((prev: Record<string,string|null>) => Record<string,string|null>)) => {
    if (!currentSubjects || !currentQuadro || loading || error) return;
    setEdited(prev => ({ key: editKey, grid: typeof updater === "function" ? updater(prev?.key === editKey ? prev.grid : displayGrid) : updater }));
  };
  return { aulas, grid, existingAssignments: currentQuadro?.items ?? [], loading, quadroLoading, disciplinasLoading, disciplinasError: currentSubjects?.error ?? null, error, setAulas, setGrid };
}
