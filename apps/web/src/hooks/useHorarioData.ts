import { useEffect, useRef, useState } from "react";
import { fetchAllRooms } from "@/lib/horarios/fetch-all-rooms";
import type { SchedulerSlot } from "@/components/escola/horarios/SchedulerBoard";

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
