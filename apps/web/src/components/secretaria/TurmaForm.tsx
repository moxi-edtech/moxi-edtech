"use client";
import {TurmaMetadataField} from "./TurmaMetadataFields";

import { useEffect, useMemo, useRef, useState } from "react";
import { Loader2, AlertCircle, Wand2, Check, Save } from "lucide-react";
import { parseTurmaCode, findCursoIdByFuzzy as findCursoBySigla, findClasseByNum, normalizeTurmaCode } from "@/lib/turma";
import { saveAndValidateTurma } from "@/features/turmas/actions";
import { cohortGroupLabel, initialCohortChoices, loadPublishedCohortGroups, validCohortChoices, type CohortChoices, type CohortGroup } from "@/lib/admission/curricular-cohort";
import { useToast } from "@/components/feedback/FeedbackSystem";

import { TurmaItem } from "~/types/turmas";

// Tipos
interface ItemSelect {
  id: string;
  nome: string;
  data_inicio?: string | null;
  data_fim?: string | null;
  course_code?: string;
  codigo?: string;
  status?: string;
  curriculum_key?: string;
  curso_id?: string | null;
  numero?: number | null;
  ano_letivo_id?: string | null;
  ano_letivo?: number;
}

interface TurmaFormProps {
  escolaId: string;
  onSuccess: () => void;
  initialData?: TurmaItem | null;
  academicYearId?: string | null;
}

function normalizeCodigo(input: string) {
  return normalizeTurmaCode(input || "");
}

function normalizeTurno(input: string) {
  return (input || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^A-Za-z]/g, "")
    .toUpperCase();
}

function extractCodigoFromNome(nome?: string) {
  if (!nome) return "";
  const match = nome.toUpperCase().match(/([A-Z]{2,}[-_\/]?\d{1,2}[-_\/]?[MTN]?[-_\/]?[A-Z]?)/);
  return match?.[1] || "";
}

function extractAnoLetivoFromSessionName(nome?: string) {
  const digits = (nome || "").replace(/\D/g, "");
  // se vier "2025/2026" pega o primeiro bloco
  const first = digits.slice(0, 4);
  return first && first.length === 4 ? first : new Date().getFullYear().toString();
}

const monthFormatter = new Intl.DateTimeFormat("pt-PT", { month: "long" });

function monthName(month: number) {
  return monthFormatter.format(new Date(2020, month - 1, 1));
}

function formatDatePt(value?: string | null) {
  if (!value) return null;
  const date = new Date(`${value.slice(0, 10)}T00:00:00`);
  if (Number.isNaN(date.getTime())) return null;
  return new Intl.DateTimeFormat("pt-PT").format(date);
}

function getCalendarMonth(value?: string | null) {
  if (!value) return null;
  const month = Number(value.slice(5, 7));
  return Number.isFinite(month) && month >= 1 && month <= 12 ? month : null;
}

function getCalendarYear(value?: string | null) {
  if (!value) return null;
  const year = Number(value.slice(0, 4));
  return Number.isFinite(year) && year >= 1900 ? year : null;
}

function useDebouncedEffect(effect: () => void, deps: Array<unknown>, delayMs: number) {
  useEffect(() => {
    const t = setTimeout(() => effect(), delayMs);
    return () => clearTimeout(t);
  }, [effect, delayMs, deps]);
}

function AdministrativeTurmaForm({ escolaId, onSuccess, initialData, academicYearId }: TurmaFormProps) {
  const { success, error: toastError, warning, toast: rawToast } = useToast();
  // Estados do Formulário
  const [nome, setNome] = useState(initialData?.nome || "");
  const [section, setSection] = useState("A");
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [turmaCodigo, setTurmaCodigo] = useState(initialData?.turma_codigo || "");
  const [turno, setTurno] = useState(initialData?.turno || "");
  const [sessionId, setSessionId] = useState(initialData?.session_id || "");
  const [sala, setSala] = useState(initialData?.sala || "");
  const [capacidade, setCapacidade] = useState(initialData?.capacidade_maxima || 70);
  const [cursoId, setCursoId] = useState(initialData?.curso_id || "");
  const [classeId, setClasseId] = useState(initialData?.classe_id || "");
  const [isClasseExame, setIsClasseExame] = useState(initialData?.is_classe_exame || false);
  const [examBillingEnd, setExamBillingEnd] = useState("");

  // Estados de UI
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loadingData, setLoadingData] = useState(true);
  const [autoFilled, setAutoFilled] = useState(false);
  const [initialAutoFillAttempted, setInitialAutoFillAttempted] = useState(false);

  // Listas
  const [sessions, setSessions] = useState<ItemSelect[]>([]);
  const [cursos, setCursos] = useState<ItemSelect[]>([]);
  const [classes, setClasses] = useState<ItemSelect[]>([]);
  const isNew = !initialData?.id;
  const selectedClass = classes.find(c => c.id === classeId && (!isNew || (c.curso_id === cursoId && (!c.ano_letivo_id || c.ano_letivo_id === sessionId))));
  const inheritedCourse = selectedClass?.curso_id ?? "";
  const cohortKey = isNew && inheritedCourse && classeId && sessionId ? [inheritedCourse, classeId, sessionId].join(":") : "";
  const [cohort, setCohort] = useState<{key: string; groups: CohortGroup[]; choices: CohortChoices; error?: string} | null>(null);
  useEffect(() => {
    if (!cohortKey) { setCohort(null); return; }
    let current = true;
    setCohort(null);
    loadPublishedCohortGroups(escolaId, inheritedCourse, sessionId).then(byClass => {
      if (!current) return;
      const groups = byClass[classeId];
      if (!groups) throw new Error("Publique o currículo desta classe antes de criar a turma.");
      setCohort({key: cohortKey, groups, choices: initialCohortChoices(groups)});
    }).catch(err => {
      if (current) setCohort({key: cohortKey, groups: [], choices: {}, error: err instanceof Error ? err.message : "Não foi possível carregar as disciplinas."});
    });
    return () => { current = false; };
  }, [cohortKey, escolaId, inheritedCourse, classeId, sessionId]);
  const cohortReady = !isNew || Boolean(cohortKey && cohort?.key === cohortKey && !cohort.error && validCohortChoices(cohort.groups, cohort.choices));

  // evita spam de auto-fill repetido no mesmo código
  const lastAutofillCodigoRef = useRef<string>("");

  const codigoReferencia = useMemo(
    () =>
      normalizeCodigo(
        turmaCodigo || initialData?.turma_codigo || extractCodigoFromNome(initialData?.nome) || ""
      ),
    [turmaCodigo, initialData?.turma_codigo, initialData?.nome]
  );

  const isDraft = useMemo(
    () => !initialData,
    [initialData]
  );

  const parserInfo = useMemo(() => parseTurmaCode(codigoReferencia), [codigoReferencia]);

  const selectedSession = useMemo(
    () => sessions.find((session) => session.id === sessionId) ?? null,
    [sessions, sessionId]
  );

  const billingPreview = useMemo(() => {
    const calendarStart = getCalendarMonth(selectedSession?.data_inicio);
    const effectiveBillingEnd = isClasseExame && examBillingEnd
      ? examBillingEnd
      : selectedSession?.data_fim;
    const calendarEnd = getCalendarMonth(effectiveBillingEnd);
    const calendarStartYear = getCalendarYear(selectedSession?.data_inicio);
    const calendarEndYear = getCalendarYear(effectiveBillingEnd);
    if (!calendarStart || !calendarEnd || !calendarStartYear || !calendarEndYear) return null;

    const calendarStartIndex = calendarStartYear * 12 + calendarStart - 1;
    const calendarEndIndex = calendarEndYear * 12 + calendarEnd - 1;
    const firstIndex = calendarStartIndex;
    const lastIndex = isClasseExame ? calendarEndIndex : calendarEndIndex - 1;
    const months = firstIndex <= lastIndex
      ? Array.from({ length: lastIndex - firstIndex + 1 }, (_, index) => monthName((firstIndex + index) % 12 + 1))
      : [];

    return {
      firstMonth: firstIndex % 12 + 1,
      lastMonth: lastIndex % 12 + 1,
      months,
      calendarStart,
      calendarEnd,
      calendarStartLabel: formatDatePt(selectedSession?.data_inicio),
      calendarEndLabel: formatDatePt(effectiveBillingEnd),
      usesCustomEnd: Boolean(
        isClasseExame
        && examBillingEnd
        && examBillingEnd !== selectedSession?.data_fim?.slice(0, 10)
      ),
    };
  }, [examBillingEnd, isClasseExame, selectedSession]);

  const changedExamRule = Boolean(
    initialData && initialData.is_classe_exame !== isClasseExame
  );

  // Se vier com o código só no nome (ex: "TI-10-M-A (Imp. Auto)"), preenche o campo de código
  useEffect(() => {
    if (turmaCodigo) return;
    if (!codigoReferencia) return;
    setTurmaCodigo(codigoReferencia);
  }, [codigoReferencia, turmaCodigo]);

  // Reseta o formulário sempre que uma nova turma é aberta para edição
  useEffect(() => {
    setNome(initialData?.nome || "");
    setTurmaCodigo(initialData?.turma_codigo || "");
    setTurno(initialData?.turno || "");
    setSessionId(initialData?.session_id || academicYearId || "");
    setSection("A");
    setAdvancedOpen(false);
    setSala(initialData?.sala || "");
    setCapacidade(initialData?.capacidade_maxima || 70);
    setCursoId(initialData?.curso_id || "");
    setClasseId(initialData?.classe_id || "");
    setIsClasseExame(initialData?.is_classe_exame || false);
    setExamBillingEnd("");
    setAutoFilled(false);
    setInitialAutoFillAttempted(false);
    lastAutofillCodigoRef.current = "";
  }, [initialData, academicYearId]);

  useEffect(() => {
    if (!examBillingEnd && selectedSession?.data_fim) {
      setExamBillingEnd(selectedSession.data_fim.slice(0, 10));
    }
  }, [examBillingEnd, selectedSession]);

  useEffect(() => {
    const turmaId = initialData?.id;
    if (!turmaId) return;
    let mounted = true;
    fetch(`/api/secretaria/turmas/${turmaId}/janela-cobranca`, { cache: "no-store" })
      .then((response) => response.json())
      .then((payload) => {
        if (mounted && payload?.data?.data_fim) setExamBillingEnd(String(payload.data.data_fim).slice(0, 10));
      })
      .catch(() => undefined);
    return () => {
      mounted = false;
    };
  }, [initialData?.id]);

  // --- 1) Carregar dados iniciais (fetch correto) ---
  useEffect(() => {
    let mounted = true;

    const controller = new AbortController();
    async function fetchJson(url: string): Promise<ItemSelect[]> {
      const rows = new Map<string, ItemSelect>();
      const seen = new Set<string>();
      let cursor: string | null = null;
      do {
        const [path, initialQuery] = url.split("?");
        const params = new URLSearchParams(initialQuery);
        params.set("limit", "50");
        if (cursor) params.set("cursor", cursor);
        const res = await fetch(`${path}?${params}`, { signal: controller.signal, cache: "no-store" });
        const json = await res.json();
        const payload = json?.data ?? json?.items ?? [];
        if (!res.ok || json?.ok !== true || !Array.isArray(payload)) throw new Error("Não foi possível carregar os dados da escola.");
        for (const row of payload) if (row.id && row.nome) rows.set(row.id, row);
        cursor = json.next_cursor ?? null;
        if (cursor && seen.has(cursor)) throw new Error("Não foi possível carregar todos os dados.");
        if (cursor) seen.add(cursor);
      } while (cursor && !controller.signal.aborted);
      return Array.from(rows.values());
    }

    const loadAll = async () => {
      try {
        setLoadingData(true);

        const [sessionsData, cursosData, classesData] = await Promise.all([
          fetchJson(`/api/secretaria/school-sessions?escola_id=${encodeURIComponent(escolaId)}`),
          fetchJson(`/api/escolas/${encodeURIComponent(escolaId)}/cursos`),
          fetchJson(`/api/escolas/${encodeURIComponent(escolaId)}/classes`),
        ]);

        if (!mounted) return;
        setSessions(sessionsData);
        setCursos(cursosData);
        setClasses(classesData);
        if (isNew) {
          const active = sessionsData.filter(s => ["ativa", "active"].includes(s.status ?? ""));
          const selected = academicYearId ? active.find(s => s.id === academicYearId) : active.length === 1 ? active[0] : undefined;
          setSessionId(selected?.id ?? "");
          if (!selected) setError("Seleccione um ano lectivo activo antes de criar a turma.");
        }
      } catch (e: unknown) {
        console.error("Erro loading lists:", e);
        const message = e instanceof Error ? e.message : "Erro de conexão ao carregar listas.";
        if (mounted) setError(message);
      } finally {
        if (mounted) setLoadingData(false);
      }
    };

    loadAll();
    return () => {
      mounted = false;
      controller.abort();
    };
  }, [escolaId, academicYearId, isNew]);

  // Mapa de turno robusto
  const turnoMap = useMemo(() => {
    return {
      M: "Manhã",
      T: "Tarde",
      N: "Noite",
      MANHA: "Manhã",
      MANHÃ: "Manhã",
      TARDE: "Tarde",
      NOITE: "Noite",
    } as Record<string, string>;
  }, []);

  const parserSugestao = useMemo(() => {
    if (!parserInfo) return "";
    const partes: string[] = [];

    if (parserInfo.classeNum) {
      const letraParte = parserInfo.letraTurma ? ` ${parserInfo.letraTurma}` : "";
      partes.push(`${parserInfo.classeNum}ª Classe${letraParte}`);
    }

    if (parserInfo.cursoSugeridoNome || parserInfo.siglaCurso) {
      partes.push(parserInfo.cursoSugeridoNome || parserInfo.siglaCurso || "");
    }

    const turnoLabel = parserInfo.turnoSigla ? turnoMap[parserInfo.turnoSigla] || parserInfo.turnoSigla : "";
    const base = partes.filter(Boolean).join(" - ");

    if (!base && !turnoLabel) return "";
    return turnoLabel ? `${base || ""}${base ? " • " : ""}${turnoLabel}` : base;
  }, [parserInfo, turnoMap]);

  // --- 2) Inteligência: AutoFill determinístico (sem race) ---
  const executeAutoFill = (force: boolean) => {
    if ((cursos.length === 0 || classes.length === 0) && force) {
      warning("Listas não carregadas — usando apenas o código para sugerir.");
    }

    const codigoAlvo = codigoReferencia;
    if (!codigoAlvo) return;

    const info = parseTurmaCode(codigoAlvo);
    if (!info) {
      if (force) toastError("Código inválido. Use o formato CURSO-CLASSE-TURNO-LETRA (ex: TI-10-M-A).");
      return;
    }

    // evita ficar rodando à toa quando não mudou
    if (!force && lastAutofillCodigoRef.current === codigoAlvo) return;

    let corrections = 0;

    // calcula “próximo estado” em variáveis locais (evita race com setState)
    let nextCursoId = cursoId;
    let nextClasseId = classeId;
    let nextTurno = turno;
    let nextNome = nome;
    let nextSessionId = sessionId;
    let nextIsClasseExame = isClasseExame;

    // 1) Curso
    if (!isNew && (!nextCursoId || force)) {
      const foundId = findCursoBySigla(info, cursos);
      if (foundId && foundId !== nextCursoId) {
        nextCursoId = foundId;
        corrections++;
      }
    }

    // 2) Classe
    if (!isNew && (!nextClasseId || force)) {
      const foundId = findClasseByNum(info.classeNum, classes);
      if (foundId && foundId !== nextClasseId) {
        nextClasseId = foundId;
        corrections++;
      }
    }

    // 2.1) Sugestão automática de Classe de Exame (6ª e 9ª)
    if (info.classeNum === "6" || info.classeNum === "9") {
       if (!nextIsClasseExame) {
         nextIsClasseExame = true;
         corrections++;
       }
    }

    // 3) Turno
    const turnoAtualNormalized = normalizeTurno(nextTurno);
    const turnoPlaceholder = ["ND", "NDA", "NA", "N", "SEM", "SEMTURNO", "SN"].includes(turnoAtualNormalized);
    const turnoAtualInvalido =
      !nextTurno ||
      turnoPlaceholder ||
      ["M", "T", "N", "MANHA", "TARDE", "NOITE"].includes(turnoAtualNormalized);

    const sigla = normalizeTurno(info.turnoSigla || "");
    const mapped = turnoMap[sigla] || turnoMap[normalizeCodigo(info.turnoSigla || "")];
    if ((turnoAtualInvalido || force) && mapped && mapped !== nextTurno) {
      nextTurno = mapped;
      corrections++;
    }

    // 4) Nome (só monta se realmente fizer sentido)
    const shouldRebuildName =
      force || !nextNome || nextNome.includes("(Imp. Auto)");

    if (shouldRebuildName) {
      const clsName =
        classes.find((c) => c.id === nextClasseId)?.nome ||
        (info.classeNum ? `${info.classeNum}ª Classe` : "");

      const crsName =
        cursos.find((c) => c.id === nextCursoId)?.nome ||
        info.cursoSugeridoNome ||
        "";

      let novoNome = `${clsName} ${info.letraTurma || "A"}`.trim();
      if (crsName) novoNome += ` - ${crsName}`;

      if (novoNome.trim().length > 3 && novoNome !== nextNome) {
        nextNome = novoNome;
        corrections++;
      }
    }

    // 5) Sessão ativa
    if ((!nextSessionId || force) && sessions.length > 0) {
      const active = sessions.find((s) => ["ativa", "active"].includes((s.status || "").toLowerCase()));
      if (active?.id && active.id !== nextSessionId) {
        nextSessionId = active.id;
        corrections++;
      }
    }

    // aplica de uma vez
    setCursoId(nextCursoId);
    setClasseId(nextClasseId);
    setTurno(nextTurno);
    setNome(nextNome);
    setSessionId(nextSessionId);
    setIsClasseExame(nextIsClasseExame);

    const hadParserHints = Boolean(info && (info.cursoSugeridoNome || info.classeNum || info.curriculumKey));
    if (corrections > 0) {
      setAutoFilled(true);
      lastAutofillCodigoRef.current = codigoAlvo;
      if (force) success(`${corrections} campos sugeridos automaticamente.`);
    } else if (hadParserHints) {
      setAutoFilled(true);
      lastAutofillCodigoRef.current = codigoAlvo;
    } else {
      if (force) {
        rawToast({ variant: "info", title: "Nada para corrigir — já está consistente." });
      }
    }
  };

  // --- 3) Trigger automático: quando listas carregam + quando código muda (debounced) ---
  useEffect(() => {
    if (loadingData || isNew) return;
    if (initialAutoFillAttempted) return;

    if (!codigoReferencia) return;

    // Em rascunho ou nova turma, tentamos preencher automaticamente
    if (isDraft) {
      executeAutoFill(false);
      setInitialAutoFillAttempted(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loadingData, isDraft, initialData?.id, codigoReferencia, initialAutoFillAttempted]);

  useDebouncedEffect(
    () => {
      if (loadingData || isNew) return;
      if (!turmaCodigo) return;
      // Para novas turmas ou rascunhos, deixa a IA atuar ao digitar o código
      if (isDraft) {
        executeAutoFill(false);
      }
    },
    [turmaCodigo, loadingData, isDraft],
    350
  );

  // --- 4) Submit ---
  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);

    try {
      if (isNew) {
        if (!selectedSession || !selectedClass || !inheritedCourse || !cohortReady) throw new Error("Seleccione a classe e as disciplinas da turma.");
        if (!["Manhã", "Tarde", "Noite"].includes(turno)) throw new Error("Seleccione um turno.");
        if (!Number.isInteger(capacidade) || capacidade < 1) throw new Error("Informe uma capacidade válida.");
        await saveAndValidateTurma({
          escola_id: escolaId, curso_id: inheritedCourse, classe_id: selectedClass.id,
          ano_letivo_id: selectedSession.id, ano_letivo: String(selectedSession.ano_letivo ?? extractAnoLetivoFromSessionName(selectedSession.nome)),
          letra: section, turno: turno.charAt(0).toUpperCase(), sala: sala.trim(), capacidade,
          opcoes_curriculares_turma: cohort?.choices ?? {},
          is_classe_exame: isClasseExame,
        });
        success("Turma criada com sucesso.");
        onSuccess();
        return;
      }
      const codigoNorm = normalizeCodigo(turmaCodigo);
      if (!codigoNorm) throw new Error("Informe o código da turma.");
      if (!turno) throw new Error("Selecione um turno.");

      const info = parserInfo || parseTurmaCode(codigoNorm);
      const cursoSelecionado = cursos.find((c) => c.id === (isNew ? inheritedCourse : cursoId));
      const cursoCodigoSugerido = info?.siglaCurso || codigoNorm.split("-")[0] || "";
      const cursoNomeSugerido = cursoSelecionado?.nome || info?.cursoSugeridoNome || "";
      const curriculumKey = cursoSelecionado?.curriculum_key || info?.curriculumKey || null;
      const classeNumeroSugerido = info?.classeNum ? Number(info.classeNum) : undefined;

      if (isNew && (!selectedClass || !inheritedCourse || !cohortReady)) throw new Error("Seleccione a classe e as disciplinas da turma.");
      let resolvedCursoId = isNew ? inheritedCourse : cursoId;
      if (!resolvedCursoId) {
        const foundId = findCursoBySigla(info, cursos);
        if (foundId) {
          resolvedCursoId = foundId;
          setCursoId(foundId);
        }
      }

      if (!resolvedCursoId) {
        throw new Error("Informe ou selecione um curso (curso_id é obrigatório). Use o código ou escolha na lista.");
      }

      const sessionObj = sessions.find((s) => s.id === sessionId);
      const anoLetivoStr = sessionObj?.ano_letivo ? String(sessionObj.ano_letivo) : extractAnoLetivoFromSessionName(sessionObj?.nome);

      // Scaffolding: se não tem classeId, cria pelo código ou nome
      let nomeClasseParaCriar: string | undefined = undefined;
      let classeNumeroParaCriar: number | undefined = undefined;
      if (!classeId) {
        if (info?.classeNum) {
          nomeClasseParaCriar = `${info.classeNum}ª Classe`;
          classeNumeroParaCriar = Number(info.classeNum) || undefined;
        } else {
          const matchNum = (nome || "").match(/(\d+)(ª|a)?/i);
          if (matchNum) {
            nomeClasseParaCriar = `${matchNum[1]}ª Classe`;
            classeNumeroParaCriar = Number(matchNum[1]) || undefined;
          } else throw new Error("Selecione a Classe (não foi possível detectar automaticamente).");
        }
      }

      const letra = info?.letraTurma || "A";

      const turnoAbrev = turno.charAt(0).toUpperCase();

      const payload = {
        id: initialData?.id,
        escola_id: escolaId,

        curso_id: resolvedCursoId,
        curso_codigo: cursoCodigoSugerido || undefined,
        curso_nome: cursoNomeSugerido || undefined,
        curriculum_key: curriculumKey || undefined,
        classe_id: classeId || undefined,
        classe_nome: nomeClasseParaCriar,
        classe_num: isNew ? selectedClass?.numero ?? null : classeNumeroParaCriar ?? classeNumeroSugerido,

        nome_turma: nome,
        letra,
        turno: turnoAbrev,
        sala,
        capacidade: Number(capacidade),
        ano_letivo: anoLetivoStr,
        ...(isNew ? { ano_letivo_id: sessionId, opcoes_curriculares_turma: cohort?.choices ?? {} } : {}),

        turma_codigo: codigoNorm,
        is_classe_exame: isClasseExame,
        janela_cobranca: isClasseExame
          && examBillingEnd
          && selectedSession?.data_inicio
          && examBillingEnd !== selectedSession.data_fim?.slice(0, 10)
          ? {
              data_inicio: selectedSession.data_inicio.slice(0, 10),
              data_fim: examBillingEnd,
            }
          : undefined,

      };

      await saveAndValidateTurma(payload);

      success(isNew ? "Turma criada com sucesso." : "Turma actualizada com sucesso.");
      onSuccess();
    } catch (e: unknown) {
      console.error(e);
      const message = e instanceof Error ? e.message : "Erro ao salvar.";
      setError(message);
      toastError(message);
    } finally {
      setLoading(false);
    }
  };

  if (loadingData) {
    return (
      <div className="p-12 flex justify-center">
        <Loader2 className="w-8 h-8 animate-spin text-amber" />
      </div>
    );
  }

  if (isNew) {
    const fieldClass = "min-h-11 w-full rounded-xl border border-border bg-card px-3 py-2 text-sm text-foreground outline-none focus:border-klasse-gold focus:ring-4 focus:ring-klasse-gold/20";
    const labelClass = "block space-y-1 text-sm font-medium text-foreground";
    const availableClasses = classes.filter(c => c.curso_id === cursoId && (!c.ano_letivo_id || c.ano_letivo_id === sessionId));
    const availableCourses = cursos.filter(c => classes.some(cl => cl.curso_id === c.id && (!cl.ano_letivo_id || cl.ano_letivo_id === sessionId)));
    return (
      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="rounded-xl border border-border bg-muted/30 px-3 py-2">
          <span className="block text-xs text-muted-foreground">Ano lectivo</span>
          <span className="text-sm font-semibold text-foreground">{selectedSession?.nome ?? "Sem ano lectivo activo"}</span>
        </div>
        <label className={labelClass}>Curso / Nível
          <select required value={cursoId} disabled={!selectedSession} onChange={e => { setCursoId(e.target.value); setClasseId(""); }} className={fieldClass}>
            <option value="">Seleccione o curso</option>
            {availableCourses.map(c => <option key={c.id} value={c.id}>{c.nome}</option>)}
          </select>
        </label>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <label className={labelClass}>Classe
            <select required value={classeId} disabled={!cursoId || !selectedSession} onChange={e => setClasseId(e.target.value)} className={fieldClass}>
              <option value="">Seleccione a classe</option>
              {availableClasses.map(c => <option key={c.id} value={c.id}>{c.nome}</option>)}
            </select>
          </label>
          <label className={labelClass}>Turma
            <select value={section} onChange={e => setSection(e.target.value)} className={fieldClass}>
              {Array.from("ABCDEFGHIJKLMNOPQRSTUVWXYZ").map(letter => <option key={letter} value={letter}>Turma {letter}</option>)}
            </select>
          </label>
        </div>
        {cohortKey && (cohort?.key !== cohortKey ? <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 size={16} className="animate-spin" /> A carregar disciplinas...</p>
          : cohort.error ? <p role="alert" className="text-sm text-destructive">{cohort.error}</p>
          : cohort.groups.map(group => (
            <label key={group.key} className={labelClass}>{cohortGroupLabel(group.key)}
              <select required value={cohort.choices[group.key] ?? ""} onChange={e => {
                const value = e.target.value;
                setCohort(prev => prev?.key === cohortKey ? {...prev, choices: {...prev.choices, [group.key]: value}} : prev);
              }} className={fieldClass}>
                <option value="">Seleccione...</option>
                {group.options.map(option => <option key={option.id} value={option.id}>{option.nome}</option>)}
              </select>
            </label>
          )))}
        <fieldset className="space-y-2">
          <legend className="text-sm font-medium text-foreground">Turno</legend>
          <div className="grid grid-cols-3 gap-2">
            {["Manhã", "Tarde", "Noite"].map(value => <label key={value} className={`flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-xl border px-2 text-sm ${turno === value ? "border-klasse-gold bg-klasse-gold/10 text-foreground" : "border-border text-muted-foreground"}`}>
              <input type="radio" name="novo-turno" value={value} required checked={turno === value} onChange={() => setTurno(value)} className="accent-klasse-gold" />{value}
            </label>)}
          </div>
        </fieldset>
        <div className="grid grid-cols-2 gap-3">
          <label className={labelClass}>Sala <input value={sala} onChange={e => setSala(e.target.value)} placeholder="Ex.: 04" className={fieldClass} /></label>
          <label className={labelClass}>Capacidade <input type="number" min={1} step={1} required value={capacidade} onChange={e => setCapacidade(Number(e.target.value))} className={fieldClass} /></label>
        </div>
        <button type="button" aria-expanded={advancedOpen} onClick={() => setAdvancedOpen(value => !value)}
          className="flex items-center gap-2 text-sm font-medium text-muted-foreground hover:text-foreground">
          <span>{advancedOpen ? "−" : "+"}</span> Opções avançadas
        </button>
        {advancedOpen && <label className="flex items-center gap-2 rounded-xl border border-border p-3 text-sm">
          <input type="checkbox" checked={isClasseExame} onChange={e => setIsClasseExame(e.target.checked)} className="accent-klasse-gold" />
          Incluir o mês final de exames na cobrança
        </label>}
        {selectedClass && <div className="rounded-xl border border-border bg-muted/30 p-3">
          <p className="text-xs text-muted-foreground">Nome da turma</p>
          <p className="mt-1 text-sm font-semibold text-klasse-green dark:text-klasse-green-300">{selectedClass.nome} — Turma {section}</p>
          <p className="mt-1 text-xs text-muted-foreground">{[turno, ...(cohort?.key === cohortKey ? cohort.groups.flatMap(g => g.options.filter(o => o.id === cohort.choices[g.key]).map(o => o.nome)) : [])].filter(Boolean).join(" · ")}</p>
        </div>}
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <div className="flex flex-wrap justify-end gap-2 border-t border-border pt-3">
          <button type="button" disabled={loading} onClick={onSuccess} className="rounded-xl border border-border px-4 py-2 text-sm font-medium">Cancelar</button>
          <button type="submit" disabled={loading || !cohortReady || !selectedSession || !turno || !Number.isInteger(capacidade) || capacidade < 1}
            className="inline-flex items-center gap-2 rounded-xl bg-klasse-gold px-4 py-2 text-sm font-semibold text-klasse-gold-900 hover:brightness-95 disabled:opacity-50">
            {loading ? <Loader2 size={16} className="animate-spin" /> : <Save size={16} />} {loading ? "A criar..." : "Criar turma"}
          </button>
        </div>
      </form>
    );
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-6">
      {/* Banner */}
      {isDraft && !isNew && (
        <div
          className={[
            "p-4 rounded-xl border flex gap-3 transition-colors",
            autoFilled ? "bg-emerald-50 border-emerald-200" : "bg-amber-50 border-amber-200",
          ].join(" ")}
        >
          {autoFilled ? (
            <Wand2 className="w-5 h-5 text-emerald-700 mt-1" />
          ) : (
            <AlertCircle className="w-5 h-5 text-amber-700 mt-1" />
          )}
          <div className="flex-1">
            <h4 className={["text-sm font-bold", autoFilled ? "text-emerald-900" : "text-amber-900"].join(" ")}>
              {autoFilled ? "Dados sugeridos" : "Validação necessária"}
            </h4>
            <p className="text-xs mt-1 opacity-80 leading-relaxed">
              {autoFilled
                ? "Curso/Classe/Turno foram inferidos do código. Confere e salva para ativar."
                : "Sem correspondência automática ainda. Usa a varinha, escolhe manualmente ou salva que criamos o curso/classe se precisar."}
            </p>
            {parserSugestao && (
              <p className="text-[11px] text-foreground mt-2 flex items-center gap-1">
                <Wand2 className="w-3 h-3" /> Sugestão do código: {parserSugestao}. Confirma?
              </p>
            )}
          </div>
        </div>
      )}

      {/* Identificação */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <TurmaMetadataField name="nome" label="Nome da Turma" value={nome} onChange={v=>setNome(v)} type="text"/>

        <div>
          <label htmlFor="turmaCodigo" className="block text-xs font-bold text-foreground mb-1">
            Código (Sistema) *
          </label>
          <div className="flex gap-2">
            <input
              id="turmaCodigo"
              name="turmaCodigo"
              required
              value={turmaCodigo}
              onChange={(e) => setTurmaCodigo(normalizeCodigo(e.target.value))}
              className="w-full px-3 py-2 border border-border rounded-xl text-sm bg-muted font-mono uppercase text-foreground focus:ring-4 focus:ring-amber/20 focus:border-amber outline-none"
            />
            <button
              type="button"
              onClick={() => executeAutoFill(true)}
              title="Forçar identificação automática"
              className="p-2 bg-card border border-border rounded-xl hover:bg-muted transition-colors"
            >
              <Wand2 className="w-5 h-5 text-amber" />
            </button>
          </div>
        </div>
      </div>

      {/* Logística */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div>
          <label htmlFor="turno" className="block text-xs font-bold text-foreground mb-1">
            Turno *
          </label>
          <select
            id="turno"
            name="turno"
            required
            value={turno}
            onChange={(e) => setTurno(e.target.value)}
            className="w-full px-3 py-2 border border-border rounded-xl text-sm bg-card focus:ring-4 focus:ring-amber/20 focus:border-amber outline-none"
          >
            <option value="">Selecione...</option>
            <option value="Manhã">Manhã</option>
            <option value="Tarde">Tarde</option>
            <option value="Noite">Noite</option>
          </select>
        </div>
        <TurmaMetadataField name="capacidade" label="Capacidade" value={capacidade} onChange={v=>setCapacidade(Number(v))} type="number"/>
        <TurmaMetadataField name="sala" label="Sala" value={sala} onChange={v=>setSala(v)} type="text"/>
      </div>

      <hr className="border-border" />

      {/* Académico */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div>
          <label htmlFor="classeId" className="block text-xs font-bold text-foreground mb-1">
            Classe
          </label>
          <select
            id="classeId"
            name="classeId"
            value={classeId}
            required={isNew}
            onChange={(e) => {
              const id = e.target.value;
              setClasseId(id);
              if (isNew) setCursoId(classes.find(c => c.id === id)?.curso_id ?? "");
            }}
            className="w-full px-3 py-2 border border-border rounded-xl text-sm bg-card focus:ring-4 focus:ring-amber/20 focus:border-amber outline-none"
          >
            <option value="">Selecione...</option>
            {classes.filter(c => !isNew || (c.curso_id && (!c.ano_letivo_id || !sessionId || c.ano_letivo_id === sessionId))).map((c) => (
              <option key={c.id} value={c.id}>
                {c.nome}{isNew ? ` — ${cursos.find(course => course.id === c.curso_id)?.nome ?? ""}` : ""}
              </option>
            ))}
          </select>
          {!isNew && !classeId && isDraft && (
            <p className="text-[10px] text-amber-700 mt-1">
              ⚠️ Se deixar vazio, o sistema criará a classe automaticamente baseada no código (ex: &quot;10&quot;).
            </p>
          )}
        </div>

        <div>
          <label htmlFor="sessionId" className="block text-xs font-bold text-foreground mb-1">
            Ano Letivo (Sessão) *
          </label>
          <select
            id="sessionId"
            name="sessionId"
            required
            value={sessionId}
            onChange={(e) => setSessionId(e.target.value)}
            className="w-full px-3 py-2 border border-border rounded-xl text-sm bg-card focus:ring-4 focus:ring-amber/20 focus:border-amber outline-none"
          >
            <option value="">Selecione...</option>
            {sessions.map((s) => (
              <option key={s.id} value={s.id}>
                {s.nome}
              </option>
            ))}
          </select>
        </div>

        <div className="md:col-span-2">
          {isNew ? (
            <div className="rounded-xl border border-border bg-muted/30 p-3 text-sm">
              <span className="block text-xs font-medium text-muted-foreground">Curso</span>
              {cursos.find(c => c.id === inheritedCourse)?.nome ?? "Seleccione a classe"}
            </div>
          ) : <>
          <label htmlFor="cursoId" className="block text-xs font-bold text-foreground mb-1">
            Curso Associado *
          </label>
          <select
            id="cursoId"
            name="cursoId"
            required
            value={cursoId}
            onChange={(e) => setCursoId(e.target.value)}
            className={[
              "w-full px-3 py-2 border rounded-xl text-sm transition-colors bg-card focus:ring-4 focus:ring-amber/20 focus:border-amber outline-none",
              autoFilled && cursoId ? "border-amber/60 bg-amber-50 text-foreground font-medium" : "border-border",
            ].join(" ")}
          >
            <option value="">Selecione o curso...</option>
            {cursos.map((c) => (
              <option key={c.id} value={c.id}>
                {c.nome} {c.course_code ? `(${c.course_code})` : c.codigo ? `(${c.codigo})` : ""}
              </option>
            ))}
          </select>
          {autoFilled && cursoId && (
            <p className="text-[10px] text-emerald-700 mt-1 flex items-center gap-1">
              <Check className="w-3 h-3" /> Curso detectado via código: {normalizeCodigo(turmaCodigo).split("-")[0] || ""}.
            </p>
          )}
          </>}
        </div>
        {isNew && cohortKey && (
          <div className="md:col-span-2 space-y-3">
            {cohort?.key !== cohortKey ? <p className="text-sm text-muted-foreground">A carregar disciplinas...</p> : cohort.error ? <p role="alert" className="text-sm text-red-600">{cohort.error}</p> : <>
              <p className="text-sm text-muted-foreground">Disciplinas herdadas do currículo da classe.</p>
              {cohort.groups.map(group => (
                <label key={group.key} className="block text-sm font-medium">
                  {cohortGroupLabel(group.key)}
                  <select required value={cohort.choices[group.key] ?? ""} onChange={e => {
                    const value = e.target.value;
                    setCohort(prev => prev?.key === cohortKey ? {...prev, choices: {...prev.choices, [group.key]: value}} : prev);
                  }} className="mt-1 w-full rounded-xl border border-border bg-card px-3 py-2 text-sm focus:ring-4 focus:ring-klasse-gold/20">
                    <option value="">Seleccione...</option>
                    {group.options.map(option => <option key={option.id} value={option.id}>{option.nome}</option>)}
                  </select>
                </label>
              ))}
            </>}
          </div>
        )}
      </div>

      {error && (
        <div className="p-3 bg-red-50 text-red-700 border border-red-200 text-sm rounded-xl flex items-start gap-2">
          <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 space-y-3">
          <div>
            <h3 className="text-sm font-semibold text-amber-900">Definição Financeira</h3>
            <p className="text-xs text-amber-800">A regra abaixo acompanha o calendário do ano letivo selecionado.</p>
          </div>

          <label className="flex items-start gap-2 text-sm text-amber-900">
            <input
              type="checkbox"
              className="mt-1 h-4 w-4 rounded border-amber-300 text-amber-600 focus:ring-amber-500"
              checked={isClasseExame}
              onChange={(e) => setIsClasseExame(e.target.checked)}
            />
            <span className="leading-tight font-bold">
              {isClasseExame ? "Classe de Exame" : "Turma regular"}
              <span className="block text-xs font-normal text-amber-700">
                {isClasseExame ? "Cobra até à data final de exames configurada." : "Não gera a mensalidade do último mês do calendário letivo."}
              </span>
            </span>
          </label>

          {isClasseExame && (
            <div className="space-y-1 rounded-lg border border-amber-200 bg-card/60 p-3">
              <label htmlFor="examBillingEnd" className="text-sm font-semibold text-amber-900 block">
                Fim da cobrança de exames
              </label>
              <input
                id="examBillingEnd"
                type="date"
                value={examBillingEnd}
                min={selectedSession?.data_fim?.slice(0, 10)}
                onChange={(event) => setExamBillingEnd(event.target.value)}
                className="w-full rounded-lg border border-amber-200 bg-card px-3 py-2 text-sm text-amber-900 focus:outline-none focus:ring-2 focus:ring-amber-500"
                required
              />
              <p className="text-[11px] text-amber-700">
                Por padrão é o fim do ano letivo. Estenda esta data apenas se a escola tiver um período oficial de exames posterior.
              </p>
            </div>
          )}

          <div className="rounded-lg border border-border/80 bg-card/70 p-3 text-xs text-amber-900 space-y-1">
            <p className="font-semibold">Previsão do calendário</p>
            {billingPreview ? (
              <>
                <p>
                  Calendário: {billingPreview.calendarStartLabel || "data inicial não informada"} até {billingPreview.calendarEndLabel || "data final não informada"}.
                </p>
                <p>
                  {billingPreview.months.length > 0
                    ? `Competências do calendário: ${billingPreview.months.join(", ")}.`
                    : "Não há meses elegíveis neste calendário."}
                </p>
                <p className="text-amber-700">
                  {isClasseExame
                    ? "Esta turma inclui o mês final porque está marcada como classe de exame."
                    : "Esta turma exclui o mês final porque é regular."}
                  {billingPreview.usesCustomEnd ? " A data final foi personalizada para esta turma." : ""}
                </p>
              </>
            ) : (
              <p className="text-amber-800">
                O ano letivo selecionado não tem datas completas. Configure início e fim antes de gerar mensalidades para obter uma previsão segura.
              </p>
            )}
          </div>

          {changedExamRule && (
            <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900">
              A regra foi alterada. Mensalidades já geradas não serão apagadas nem recriadas automaticamente; reveja as pendências financeiras antes de confirmar.
            </div>
          )}
        </div>

      <div className="flex justify-end gap-3 pt-4 border-t border-border">
        <button
          type="button"
          onClick={onSuccess}
          className="px-4 py-2 text-muted-foreground hover:bg-muted rounded-xl text-sm font-bold transition-colors"
        >
          Cancelar
        </button>
        <button
          type="submit"
          disabled={loading || !cohortReady || (!isNew && initialData?.status_validacao !== "ativo")}
          className="px-6 py-2 bg-amber text-white rounded-xl text-sm font-bold hover:brightness-95 disabled:opacity-70 flex items-center gap-2 shadow-sm transition-all active:scale-95"
        >
          {loading ? (
            <>
              <Loader2 className="w-4 h-4 animate-spin" /> Salvando...
            </>
          ) : (
            <>
              <Save className="w-4 h-4" /> {isNew ? "Criar turma" : "Guardar turma"}
            </>
          )}
        </button>
      </div>
    </form>
  );
}

export type TurmaAcademicMetadata = {
  id: string;
  nome: string;
  sala: string | null;
  capacity: number | null;
  updatedAt: string | null;
};
export default function TurmaForm(
  props: TurmaFormProps & {
    academicOnly?: boolean;
    academicMetadata?: TurmaAcademicMetadata;
    onCancel?: () => void;
    onBusyChange?: (busy: boolean) => void;
    onDirtyChange?: (dirty: boolean) => void;
  },
) {
  if (props.academicOnly)
    return props.academicMetadata ? (
      <AcademicMetadataForm
        escolaId={props.escolaId}
        data={props.academicMetadata}
        onSuccess={props.onSuccess}
        onCancel={props.onCancel}
        onBusyChange={props.onBusyChange}
        onDirtyChange={props.onDirtyChange}
      />
    ) : (
      <p role="alert">Turma indisponível.</p>
    );
  return <AdministrativeTurmaForm {...props} />;
}
function AcademicMetadataForm({
  escolaId,
  data,
  onSuccess,
  onCancel,
  onBusyChange,
  onDirtyChange,
}: {
  escolaId: string;
  data: TurmaAcademicMetadata;
  onSuccess: () => void;
  onCancel?: () => void;
  onBusyChange?: (busy: boolean) => void;
  onDirtyChange?: (dirty: boolean) => void;
}) {
  const lock = useRef(false);
  const [nome, setNome] = useState(data.nome),
    [sala, setSala] = useState(data.sala ?? ""),
    [capacidade, setCapacidade] = useState(String(data.capacity ?? 35)),
    [saving, setSaving] = useState(false),
    [message, setMessage] = useState("");
  const dirty =
    nome !== data.nome ||
    sala !== (data.sala ?? "") ||
    capacidade !== String(data.capacity ?? 35);
  useEffect(() => {
    onDirtyChange?.(dirty);
    return () => onDirtyChange?.(false);
  }, [dirty, onDirtyChange]);
  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (lock.current) return;
    const cap = Number(capacidade);
    if (!nome.trim() || !Number.isInteger(cap) || cap < 1 || cap > 200) {
      setMessage("Confirme o nome e a capacidade da turma.");
      return;
    }
    lock.current = true;
    setSaving(true);
    onBusyChange?.(true);
    setMessage("");
    try {
      const r = await fetch("/api/escolas/" + escolaId + "/turmas/" + data.id, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          nome: nome.trim(),
          sala: sala.trim() || null,
          capacidade_maxima: cap,
          expected_updated_at: data.updatedAt,
        }),
      });
      const j = await r.json();
      if (!r.ok || j.ok !== true)
        throw Error(j.error || "Não foi possível guardar a turma.");
      onSuccess();
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "Não foi possível guardar.");
    } finally {
      lock.current = false;
      setSaving(false);
      onBusyChange?.(false);
    }
  }
  return (
    <form onSubmit={save} className="space-y-4">
      <TurmaMetadataField
        name="nome"
        label="Nome da Turma"
        value={nome}
        disabled={saving}
        onChange={setNome}
      />
      <TurmaMetadataField
        name="sala"
        label="Sala"
        value={sala}
        disabled={saving}
        onChange={setSala}
      />
      <TurmaMetadataField
        name="capacidade"
        label="Capacidade"
        value={capacidade}
        type="number"
        max={200}
        disabled={saving}
        onChange={setCapacidade}
      />
      {message && (
        <p role="alert" className="text-sm text-destructive">
          {message}
        </p>
      )}
      <div className="flex flex-wrap justify-end gap-2">
        {onCancel && (
          <button
            type="button"
            className="min-h-11 rounded-xl border border-border px-4 py-2 text-sm font-medium"
            disabled={saving}
            onClick={onCancel}
          >
            Cancelar
          </button>
        )}
        <button
          type="submit"
          className="min-h-11 rounded-xl bg-klasse-gold px-4 py-2 text-sm font-medium text-klasse-gold-900 disabled:opacity-50"
          disabled={saving || !dirty}
        >
          {saving ? "A guardar…" : "Guardar"}
        </button>
      </div>
    </form>
  );
}
