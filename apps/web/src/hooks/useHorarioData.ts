import { useEffect, useRef, useState } from "react";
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
  existingAssignments: Array<{ slot_id: string; disciplina_id: string; professor_id: string | null; sala_id?: string | null }>;
  loading: boolean;
  error: string | null;
};

const DIAS_SEMANA = ["Segunda", "Terça", "Quarta", "Quinta", "Sexta"];
const BASE_CACHE_TTL_MS = 5 * 60 * 1000;

const getBaseCacheKey = (escolaId: string) => `horarios:base:v2:${escolaId}`;

export const mapSlots = (slots: SlotApi[]): { slots: SchedulerSlot[]; slotLookup: Record<string, string> } => {
  const grouped = new Map<number, SlotApi[]>();
  const lookup: Record<string, string> = {};

  for (const slot of slots) {
    if (slot.dia_semana < 1 || slot.dia_semana > 5) continue;
    const list = grouped.get(slot.ordem) || [];
    list.push(slot);
    grouped.set(slot.ordem, list);
    const dia = DIAS_SEMANA[slot.dia_semana - 1];
    if (!slot.is_intervalo) lookup[`${dia}-${slot.ordem}`] = slot.id;
  }

  const formatted: SchedulerSlot[] = Array.from(grouped.entries())
    .sort(([a], [b]) => a - b)
    .map(([ordem, items]) => {
      const sorted = items
        .filter((slot) => slot.inicio && slot.fim)
        .sort((a, b) => String(a.inicio).localeCompare(String(b.inicio)));
      const horarioPorDia: Record<string, string> = {};
      for (const slot of sorted) {
        const dia = DIAS_SEMANA[slot.dia_semana - 1];
        horarioPorDia[dia] = `${slot.inicio} - ${slot.fim}`;
      }
      const first = sorted[0];
      const labelDefault = first ? `${first.inicio} - ${first.fim}` : "";
      const tipo = (items.every((item) => item.is_intervalo) ? "intervalo" : "aula") as "aula" | "intervalo";
      return {
        id: String(ordem),
        labelDefault,
        tipo,
        horariosPorDia: horarioPorDia,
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
      fetchJson(`/api/escolas/${escolaId}/salas`, controller.signal, "no-store"),
      fetchJson(
        `/api/escolas/${escolaId}/horarios/overview`,
        controller.signal,
        "no-store"
      ),
    ])
      .then(([slotsRes, salasRes, turmasRes]) => {
        if (controller.signal.aborted || requestId !== requestRef.current) return;

        if (!slotsRes.res.ok || !slotsRes.json.ok || !salasRes.res.ok || !salasRes.json.ok || !turmasRes.res.ok || !turmasRes.json.ok) {
          throw new Error("Não foi possível carregar todos os dados do horário. Tente novamente.");
        }
        const slotsPayload = slotsRes.json.items || [];
        const salasPayload = salasRes.res.ok && salasRes.json.ok ? (salasRes.json.items || []) : [];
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

export function useHorarioTurmaData({
  escolaId,
  turmaId,
  versaoId,
  slotLookup,
  refreshToken,
}: {
  escolaId?: string;
  turmaId?: string | null;
  versaoId?: string | null;
  slotLookup: Record<string, string>;
  refreshToken?: number;
}) {
  const [loadedKey, setLoadedKey] = useState<string | null>(null);
  const [state, setState] = useState<TurmaDataState>({
    aulas: [],
    grid: {},
    existingAssignments: [],
    loading: false,
    error: null,
  });
  const requestRef = useRef(0);

  // Curriculum offerings exist before timetable setup. Never gate their read on slots or a version.
  const canLoadTurmaData = Boolean(escolaId && turmaId);
  const contextKey = JSON.stringify([escolaId, turmaId, versaoId, slotLookup, refreshToken]);

  useEffect(() => {
    if (!canLoadTurmaData) {
      return;
    }

    const currentEscolaId = escolaId;
    const currentTurmaId = turmaId;
    const currentVersaoId = versaoId;

    if (!currentEscolaId || !currentTurmaId) {
      return;
    }

    const controller = new AbortController();
    const requestId = ++requestRef.current;
    const params = currentVersaoId ? new URLSearchParams({
      versao_id: currentVersaoId,
      turma_id: currentTurmaId,
    }) : null;


    setState((prev) => ({ ...prev, loading: true }));

    Promise.all([
      fetchJson(
        `/api/secretaria/turmas/${currentTurmaId}/disciplinas?escola_id=${encodeURIComponent(currentEscolaId)}`,
        controller.signal,
        "no-store",
      ),
      params
        ? fetchJson(`/api/escolas/${currentEscolaId}/horarios/quadro?${params.toString()}`, controller.signal, "no-store")
        : Promise.resolve({ res: new Response(null, { status: 200 }), json: { ok: true, items: [] } }),
    ])
      .then(([disciplinasRes, quadroRes]) => {
        if (controller.signal.aborted || requestId !== requestRef.current) return;

        const disciplinasError =
          !disciplinasRes.res.ok || !disciplinasRes.json?.ok || !Array.isArray(disciplinasRes.json?.items)
            ? disciplinasRes.json?.error ?? `Falha ao carregar disciplinas (HTTP ${disciplinasRes.res.status})`
            : null;
        const quadroError =
          !quadroRes.res.ok || !quadroRes.json?.ok || !Array.isArray(quadroRes.json?.items)
            ? quadroRes.json?.error ?? `Falha ao carregar quadro (HTTP ${quadroRes.res.status})`
            : null;

        const aulasPayload =
          disciplinasRes.res.ok && disciplinasRes.json.ok && Array.isArray(disciplinasRes.json.items)
            ? disciplinasRes.json.items
            : [];
        const quadroPayload =
          quadroRes.res.ok && quadroRes.json.ok && Array.isArray(quadroRes.json.items)
            ? quadroRes.json.items
            : [];

        const slotKeyById = new Map(Object.entries(slotLookup).map(([key, id]) => [id, key]));
        const nextGrid: Record<string, string | null> = {};
        let unmapped = 0;
        for (const item of quadroPayload) {
          const slotKey = slotKeyById.get(item.slot_id);
          if (slotKey) nextGrid[slotKey] = item.disciplina_id;
          else unmapped++;
        }

        const aulasFiltradas = aulasPayload.filter((item: any) => {
          const rulesInput = (item?.meta ?? item) as SchedulerDisciplineRulesInput;
          return shouldAppearInScheduler(rulesInput);
        });

        const mappedAulas = mapAulas(aulasFiltradas);
        const allowed = new Set(mappedAulas.map((aula) => aula.id));
        const missingDiscipline = quadroPayload.some((item: any) => !allowed.has(item.disciplina_id));
        setLoadedKey(contextKey);
        setState({
          aulas: mappedAulas,
          grid: nextGrid,
          existingAssignments: quadroPayload.map((item: any) => ({
            slot_id: item.slot_id,
            disciplina_id: item.disciplina_id,
            professor_id: item.professor_id ?? null,
            sala_id: item.sala_id ?? null,
          })),
          loading: false,
          error: disciplinasError || quadroError || (unmapped || missingDiscipline ? "O horário contém aulas fora dos tempos ou disciplinas carregados. A edição foi bloqueada para preservar os registos." : null),
        });
      })
      .catch((error) => {
        if (controller.signal.aborted || requestId !== requestRef.current) return;
        setLoadedKey(contextKey);
        setState((prev) => ({
          ...prev,
          loading: false,
          error: error instanceof Error ? error.message : "Falha ao carregar turma",
        }));
      });

    return () => controller.abort();
  }, [canLoadTurmaData, escolaId, turmaId, versaoId, slotLookup, refreshToken, contextKey]);

  const setAulas = (updater: (prev: SchedulerAula[]) => SchedulerAula[]) => {
    setState((prev) => ({ ...prev, aulas: updater(prev.aulas) }));
  };

  const setGrid = (
    updater:
      | Record<string, string | null>
      | ((prev: Record<string, string | null>) => Record<string, string | null>)
  ) => {
    setState((prev) => ({
      ...prev,
      grid: typeof updater === "function" ? updater(prev.grid) : updater,
    }));
  };

  const setExistingAssignments = (
    updater: (prev: TurmaDataState["existingAssignments"]) => TurmaDataState["existingAssignments"]
  ) => {
    setState((prev) => ({ ...prev, existingAssignments: updater(prev.existingAssignments) }));
  };

  const effectiveState = canLoadTurmaData && loadedKey === contextKey
    ? state
    : {
        ...state,
        aulas: [],
        grid: {},
        existingAssignments: [],
        loading: canLoadTurmaData,
        error: null,
      };

  return { ...effectiveState, setAulas, setGrid, setExistingAssignments };
}
