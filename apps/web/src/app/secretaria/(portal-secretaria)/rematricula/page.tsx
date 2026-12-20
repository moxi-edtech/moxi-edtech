"use client";
import { PORTAL_PAGE_INSET } from "@/lib/layout/portal-page";

import React, { useState, useEffect, useMemo, useRef } from "react";
import { usePathname, useRouter } from "next/navigation";
import { useEscolaId } from "@/hooks/useEscolaId";
import { buildPortalHref } from "@/lib/navigation";
import { DashboardHeader } from "@/components/layout/DashboardHeader";
import { GradeEntryGrid, type StudentGradeRow } from "@/components/professor/GradeEntryGrid";
import { gradeComponentFields, requiredGradeComponents, parseGradeAverageMode, type GradeAverageMode, type Component } from "@/lib/academico/grade-completeness";
import { useToast } from "@/components/feedback/FeedbackSystem";
import BalcaoAtendimento from "@/components/secretaria/BalcaoAtendimento";
import { useDebounce } from "@/hooks/useDebounce";
import { 
  ArrowRight, 
  Search, 
  Filter, 
  CheckCircle2, 
  XCircle, 
  AlertCircle, 
  Save,
  Lock,
  CalendarClock,
  X,
  Loader2,
} from "lucide-react";

// 1. Tipagens atualizadas para o Payload Enriquecido (UX Defensiva)
interface Turma {
  id: string;
  nome: string;
  classe_nome?: string | null;
  curso_id?: string;
  classe_id?: string;
  ano_letivo?: number;
  turno?: string | null;
}

type Session = { id: string; ano_letivo: number; status: string };
type TransitionResult = {
  total: number;
  sucesso: number;
  falhas: number;
  resultados: Array<Record<string, unknown>>;
};

function classeNumero(nome?: string | null) {
  const match = String(nome ?? "").match(/(\d{1,2})\s*(?:ª|a|º)?/i);
  return match ? Number(match[1]) : null;
}

function proximaClasse(numero: number | null) {
  if (numero == null) return null;
  if (numero === 12) return null;
  if (numero === 6) return 7;
  if (numero === 9) return 10;
  return numero + 1;
}

type NotesModalProps = {
  turmaId: string;
  academicYearId: string | null;
  alunoId: string;
  alunoNome: string;
  onClose: () => void;
  onSaved: () => void;
};

interface AlunoTriagem {
  id: string;
  nome: string;
  pode_transitar: boolean;
  motivos_bloqueio: string[];
  pedagogico: {
    status: "CONCLUIDA" | "REPROVADA" | "INCOMPLETA" | string;
  };
  financeiro: {
    em_dia: boolean;
    saldo_pendente: number;
  };
}

type AlunoBuscaGlobal = {
  id: string;
  nome: string;
  numero_processo?: string | null;
  bi_numero?: string | null;
  turma?: string | null;
  turma_contexto?: string | null;
  ano_letivo?: number | null;
};

type TriagemRow = {
  id?: string;
  aluno_id?: string;
  nome?: string;
  aluno_nome?: string;
  status?: string | null;
  status_matricula?: string | null;
  pode_transitar?: boolean;
  motivos_bloqueio?: string[];
  pedagogico?: {
    status?: string | null;
  };
  financeiro?: {
    em_dia?: boolean;
    saldo_pendente?: number | string | null;
  };
};

function NotesModal({ turmaId, academicYearId, alunoId, alunoNome, onClose, onSaved }: NotesModalProps) {
  const [disciplinas, setDisciplinas] = useState<{id:string; disciplina?: {id?:string; nome?:string}}[]>([]);
  const [periodos, setPeriodos] = useState<{ id: string; numero: number }[]>([]);
  const [offeringId, setOfferingId] = useState("");
  const [periodo, setPeriodo] = useState(1);
  const disciplinaId = disciplinas.find(item => item.id === offeringId)?.disciplina?.id;
  const scope = JSON.stringify([turmaId, academicYearId, alunoId, offeringId, periodo]);
  type Loaded = { scope: string; row: StudentGradeRow; matriculaId: string; components: Component[]; weights: Record<string,number>; max: number; cutoff: number; mode: "CURRENT" | "HISTORICAL_READ"; averageMode: GradeAverageMode };
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const current = loaded?.scope === scope ? loaded : null;
  const baseline = useRef<{scope:string; row: StudentGradeRow} | null>(null);
  const saveControl = useRef<(() => Promise<void>) | null>(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [reason, setReason] = useState("");
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    const abort = new AbortController();
    setDisciplinas([]); setPeriodos([]); setOfferingId(""); setMessage(null);
    if (!academicYearId) { setMessage("Ano lectivo de origem indisponível."); return; }
    const params = new URLSearchParams({ aluno_id: alunoId, ano_letivo_id: academicYearId });
    fetch(`/api/secretaria/turmas/${turmaId}/disciplinas?${params}`, { cache: "no-store", signal: abort.signal })
      .then(async res => {
        const json = await res.json();
        if (!res.ok || json.ok !== true) throw new Error(json.error || "Não foi possível carregar as disciplinas.");
        if (abort.signal.aborted) return;
        setDisciplinas((json.items ?? []).filter((item: any) => item.id && item.disciplina?.id));
        setPeriodos(json.periodos ?? []);
        const first = json.periodos?.[0]?.numero;
        if (typeof first === "number") setPeriodo(first);
      }).catch(error => { if (!abort.signal.aborted) setMessage(error.message); });
    return () => abort.abort();
  }, [turmaId, academicYearId, alunoId]);

  useEffect(() => {
    const abort = new AbortController();
    setLoaded(null); baseline.current = null; setDirty(false); setReason(""); setMessage(null);
    if (!academicYearId || !disciplinaId || !offeringId) return;
    setLoading(true);
    const params = new URLSearchParams({ disciplinaId, turmaDisciplinaId:offeringId, trimestre:String(periodo), anoLetivoId:academicYearId, alunoId });
    fetch(`/api/secretaria/turmas/${turmaId}/pauta-grid?${params}`, { cache:"no-store", signal:abort.signal })
      .then(async res => {
        const json = await res.json();
        if (abort.signal.aborted) return;
        if (!res.ok || json.ok !== true) throw new Error(json.error || "Não foi possível confirmar a pauta.");
        const meta = json.meta;
        const items = Array.isArray(json.items) ? json.items : [];
        const row = items[0];
        const components = requiredGradeComponents(meta?.componentes_ativos);
        if (items.length !== 1 || row.aluno_id !== alunoId || !row.matricula_id ||
          meta?.turma_disciplina_id !== offeringId || meta?.ano_letivo_id !== academicYearId ||
          !["CURRENT","HISTORICAL_READ"].includes(meta?.academic_mode) ||
          !components || !Number.isFinite(meta.nota_maxima) || meta.nota_maxima <= 0 ||
          !Number.isFinite(meta.nota_corte) || meta.entrada_numerica_permitida !== true)
          throw new Error("Não foi possível confirmar o modelo de avaliação desta matrícula.");
        const mapped: StudentGradeRow = {id:row.aluno_id, numero:row.numero_chamada??1, nome:row.nome??alunoNome, foto:row.foto??null, mac1:row.mac??null, npp1:row.npp??null, npt1:row.npt??null, mt1:row.mt??null, is_isento:!!row.is_isento, _status:"synced"};
        baseline.current = {scope,row:mapped};
        setLoaded({scope,row:mapped,matriculaId:row.matricula_id,components,weights:meta.peso_por_tipo??{},max:meta.nota_maxima,cutoff:meta.nota_corte,mode:meta.academic_mode,averageMode:parseGradeAverageMode(meta.media_modo)});
      }).catch(error => { if (!abort.signal.aborted) setMessage(error.message); })
      .finally(() => { if (!abort.signal.aborted) setLoading(false); });
    return () => abort.abort();
  }, [scope, turmaId, academicYearId, disciplinaId, offeringId, periodo, alunoId, alunoNome]);

  const saveNotes = async (rows: StudentGradeRow[]) => {
    const original = baseline.current;
    if (!current || original?.scope !== scope || !academicYearId || !disciplinaId || rows.length !== 1 || rows[0].id !== alunoId || current.row.is_isento)
      throw new Error("Seleccione novamente a matrícula e a disciplina.");
    const row = rows[0];
    const changes = current.components.flatMap(tipo => {
      const campo = gradeComponentFields[tipo];
      const valor = row[campo];
      if (valor === original.row[campo]) return [];
      if (typeof valor !== "number" || !Number.isFinite(valor) || valor < 0 || valor > current.max)
        throw new Error("Introduza uma nota válida; apagar não elimina uma nota existente.");
      return [{tipo_avaliacao:tipo, valor}];
    });
    if (!changes.length) {setDirty(false); return;}
    if (current.mode === "HISTORICAL_READ" && reason.trim().length < 12)
      throw new Error("Indique o motivo da correcção da pauta histórica.");
    setSaving(true);
    const post = async (url: string, body: object) => {
      const response = await fetch(url, {method:"POST",headers:{"Content-Type":"application/json","Idempotency-Key":crypto.randomUUID()},body:JSON.stringify(body)});
      const json = await response.json().catch(() => null);
      if (!response.ok || json?.ok !== true) throw new Error(json?.error || "Não foi possível guardar a nota.");
    };
    try {
      if (current.mode === "HISTORICAL_READ") {
        await post("/api/secretaria/notas/historicas", {turma_id:turmaId,ano_letivo_id:academicYearId,matricula_id:current.matriculaId,motivo:reason.trim(),
          notas:changes.map(cell=>({...cell,turma_disciplina_id:offeringId,trimestre:periodo}))});
        baseline.current = {scope,row:{...row}};
      } else {
        // Keep the canonical writer and track only committed cells if a later request fails.
        for (const cell of changes) {
          await post("/api/secretaria/notas", {turma_id:turmaId,ano_letivo_id:academicYearId,disciplina_id:disciplinaId,turma_disciplina_id:offeringId,trimestre:periodo,tipo_avaliacao:cell.tipo_avaliacao,notas:[{aluno_id:alunoId,valor:cell.valor}]});
          if (baseline.current?.scope === scope) baseline.current = {scope,row:{...baseline.current.row,[gradeComponentFields[cell.tipo_avaliacao]]:cell.valor}};
        }
      }
      setDirty(false); setMessage("Notas guardadas. A elegibilidade será recalculada."); onSaved();
    } finally { setSaving(false); }
  };
  const initialData = useMemo(() => current ? [current.row] : [], [current]);
  const historicalLocked = current?.mode === "HISTORICAL_READ" && reason.trim().length < 12;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-klasse-dark/50 p-4" role="dialog" aria-modal="true">
      <div className="flex max-h-[92vh] w-full max-w-5xl flex-col overflow-hidden rounded-xl bg-card shadow-2xl">
        <div className="flex items-center justify-between border-b border-border px-6 py-4">
          <div><p className="text-xs font-semibold text-muted-foreground">Resolver notas incompletas</p><h2 className="text-lg font-bold text-foreground">{alunoNome}</h2></div>
          <button type="button" disabled={saving || dirty} onClick={onClose} className="rounded-xl p-2 text-muted-foreground hover:bg-muted disabled:opacity-50" aria-label="Fechar"><X className="h-5 w-5" /></button>
        </div>
        <div className="grid gap-3 border-b border-border bg-muted p-4 sm:grid-cols-2">
          <select aria-label="Disciplina" disabled={saving||dirty} value={offeringId} onChange={event=>setOfferingId(event.target.value)} className="rounded-xl border-border text-sm">
            <option value="">Seleccione a disciplina</option>
            {disciplinas.map(item=><option key={item.id} value={item.id}>{item.disciplina?.nome??"Disciplina"}</option>)}
          </select>
          <select aria-label="Trimestre" disabled={saving||dirty||!periodos.length} value={periodo} onChange={event=>setPeriodo(Number(event.target.value))} className="rounded-xl border-border text-sm">
            {periodos.map(item=><option key={item.id} value={item.numero}>{item.numero}.º trimestre</option>)}
          </select>
        </div>
        <div className="min-h-0 flex-1 overflow-auto p-4">
          {current?.mode === "HISTORICAL_READ" && <label className="mb-3 block text-sm">Motivo da correcção histórica<textarea value={reason} onChange={event=>setReason(event.target.value)} maxLength={500} disabled={saving||dirty} className="mt-1 w-full rounded-xl border border-border p-2" /></label>}
          {loading ? <div className="flex items-center gap-2 p-6 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />A carregar a pauta...</div> : current ? (
            <GradeEntryGrid key={scope} initialData={initialData} title="Notas do aluno" subtitle={`${periodo}.º trimestre`} onSave={saveNotes} saveControl={saveControl} onSaveError={error=>setMessage(error instanceof Error?error.message:"Não foi possível guardar.")}
              onDataChange={rows=>setDirty(rows.some(row=>row._status!=="synced"))} componentesAtivos={current.components} pesoPorTipo={current.weights} averageMode={current.averageMode} trimestre={periodo} notaMaxima={current.max} notaCorte={current.cutoff} studentMode showIsento={false} readOnly={historicalLocked||!!current.row.is_isento} />
          ) : <p className="p-6 text-sm text-muted-foreground">Escolha a disciplina para consultar as notas.</p>}
          {dirty&&!saving&&<button type="button" onClick={()=>void saveControl.current?.().catch(error=>setMessage(error instanceof Error?error.message:"Não foi possível guardar."))} className="mt-2 rounded-xl border border-border px-3 py-2 text-sm">Tentar guardar novamente</button>}
          {saving && <p className="mt-3 text-xs text-muted-foreground">A guardar notas...</p>}
          {message && <p role="status" className="mt-3 rounded-xl bg-muted p-3 text-sm">{message}</p>}
        </div>
      </div>
    </div>
  );
}

type BalcaoTriagemModalProps = {
  escolaId: string;
  aluno: Pick<AlunoTriagem, "id" | "nome">;
  onClose: () => void;
};

function BalcaoTriagemModal({ escolaId, aluno, onClose }: BalcaoTriagemModalProps) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-klasse-dark/50 p-4" role="dialog" aria-modal="true" aria-label={`Atendimento de ${aluno.nome}`}>
      <div className="flex max-h-[94vh] w-full max-w-6xl flex-col overflow-hidden rounded-xl bg-card shadow-2xl">
        <div className="flex items-start justify-between gap-4 border-b border-border bg-muted px-6 py-4">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wide text-amber-700">Triagem · atendimento contextual</p>
            <h2 className="text-lg font-bold text-foreground">{aluno.nome}</h2>
            <p className="mt-1 text-sm text-muted-foreground">Resolva a pendência, registe o pagamento e defina a rematrícula sem sair deste atendimento.</p>
          </div>
          <button type="button" onClick={onClose} className="rounded-lg p-2 text-muted-foreground hover:bg-muted-foreground/15" aria-label="Fechar atendimento"><X className="h-5 w-5" /></button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto p-0">
          <BalcaoAtendimento escolaId={escolaId} selectedAlunoId={aluno.id} showSearch={false} embedded />
        </div>
      </div>
    </div>
  );
}

export default function RematriculaPage() {
  const router = useRouter();
  const { success, error: toastError } = useToast();
  const pathname = usePathname();
  const { escolaId, escolaSlug } = useEscolaId();
  const slugFromPath = useMemo(() => {
    const match = pathname?.match(/^\/escola\/([^/]+)/);
    return match?.[1] ?? null;
  }, [pathname]);
  const escolaParam = escolaSlug || slugFromPath || escolaId;
  
  // States de Seleção
  const [originTurmaId, setOriginTurmaId] = useState("");
  const [destinationTurmaId, setDestinationTurmaId] = useState("");
  const [turmas, setTurmas] = useState<Turma[]>([]);
  const [originYear, setOriginYear] = useState<number | null>(null);
  const [originAcademicYearId, setOriginAcademicYearId] = useState<string | null>(null);
  const [destinationYear, setDestinationYear] = useState<number | null>(null);
  const [notesStudent, setNotesStudent] = useState<AlunoTriagem | null>(null);
  const [balcaoStudent, setBalcaoStudent] = useState<Pick<AlunoTriagem, "id" | "nome"> | null>(null);
  const [reloadToken, setReloadToken] = useState(0);
  const [globalSearchTerm, setGlobalSearchTerm] = useState("");
  const [globalResults, setGlobalResults] = useState<AlunoBuscaGlobal[]>([]);
  const [globalSearching, setGlobalSearching] = useState(false);
  const globalSearchAbortRef = useRef<AbortController | null>(null);
  const debouncedGlobalSearch = useDebounce(globalSearchTerm, 350);
  
  // Limpa o destino se a origem mudar
  useEffect(() => {
    setDestinationTurmaId("");
  }, [originTurmaId]);

  useEffect(() => {
    const query = debouncedGlobalSearch.trim();
    globalSearchAbortRef.current?.abort();
    if (query.length < 2) {
      setGlobalResults([]);
      setGlobalSearching(false);
      return;
    }

    const controller = new AbortController();
    globalSearchAbortRef.current = controller;
    setGlobalSearching(true);
    fetch(`/api/secretaria/balcao/alunos/search?query=${encodeURIComponent(query)}`, {
      cache: "no-store",
      signal: controller.signal,
    })
      .then((response) => response.json().catch(() => ({})))
      .then((payload) => {
        if (!controller.signal.aborted) {
          setGlobalResults(payload?.ok && Array.isArray(payload.alunos) ? payload.alunos : []);
        }
      })
      .catch((searchError: unknown) => {
        if (!(searchError instanceof DOMException && searchError.name === "AbortError") && !controller.signal.aborted) {
          setGlobalResults([]);
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setGlobalSearching(false);
      });

    return () => controller.abort();
  }, [debouncedGlobalSearch]);
  
  // Memo para filtrar turmas de destino baseadas na origem
  const destinationOptions = React.useMemo(() => {
    if (!originTurmaId) return [];
    const origin = turmas.find(t => t.id === originTurmaId);
    if (!origin) return [];

    const targetClass = proximaClasse(classeNumero(origin.classe_nome));
    if (targetClass == null) return [];

    const candidates = turmas.filter(t =>
      t.curso_id === origin.curso_id &&
      t.id !== origin.id &&
      Number(t.ano_letivo ?? 0) > Number(origin.ano_letivo ?? 0) &&
      classeNumero(t.classe_nome) === targetClass
    );

    // Mantém o mesmo turno sempre que essa correspondência existir.
    const sameTurno = candidates.filter((candidate) => candidate.turno === origin.turno);
    return sameTurno.length > 0 ? sameTurno : candidates;
  }, [originTurmaId, turmas]);

  const destinationHint = useMemo(() => {
    if (!originTurmaId) return "Escolha primeiro a turma de origem.";
    const origin = turmas.find((turma) => turma.id === originTurmaId);
    if (!origin) return "Não foi possível identificar a turma de origem.";
    const nextClass = proximaClasse(classeNumero(origin.classe_nome));
    if (nextClass == null) return "Esta turma não tem uma classe seguinte configurada para transição em massa.";
    if (destinationOptions.length === 0) return `Não há turma da ${nextClass}ª classe preparada no próximo ano letivo para este curso.`;
    return "A turma sugerida mantém o turno quando houver disponibilidade; você pode escolher outra opção elegível.";
  }, [destinationOptions.length, originTurmaId, turmas]);
  
  // States de Dados
  const [alunos, setAlunos] = useState<AlunoTriagem[]>([]);
  const [selectedAlunos, setSelectedAlunos] = useState<string[]>([]);
  
  // States de UI
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [searchTerm, setSearchTerm] = useState("");
  const [statusFilter, setStatusFilter] = useState("todos");
  const [motivoFilter, setMotivoFilter] = useState("todos");
  const [transitionResult, setTransitionResult] = useState<TransitionResult | null>(null);

  // Contexto canónico: ano anterior → ano ativo (ou próximo ano preparado).
  useEffect(() => {
    const fetchContext = async () => {
      try {
        const sessionsRes = await fetch("/api/secretaria/school-sessions", { cache: "no-store" });
        const sessionsJson = await sessionsRes.json();
        const available = ((sessionsJson.data ?? []) as Session[]).sort((a, b) => b.ano_letivo - a.ano_letivo);
        const active = available.find((session) => session.status === "ativa") ?? available[0];
        const previous = active ? available.find((session) => session.ano_letivo < active.ano_letivo) : undefined;
        const source = previous ?? active;
        const target = active ?? available[0];
        if (source) {
          setOriginYear(source.ano_letivo);
          setOriginAcademicYearId(source.id);
        }
        if (target) setDestinationYear(target.ano_letivo);

        const years = Array.from(new Set([source?.ano_letivo, target?.ano_letivo].filter((year): year is number => typeof year === "number")));
        const responses = await Promise.all(years.map((year) => fetch(`/api/secretaria/turmas-simples?ano=${year}`, { cache: "no-store" }).then((res) => res.json())));
        const loaded = responses.flatMap((json) => json.ok ? (json.items ?? json.data ?? []) : []);
        setTurmas(loaded);
        const sourceTurmas = loaded.filter((turma: Turma) => turma.ano_letivo === source?.ano_letivo);
        if (sourceTurmas.length === 1) setOriginTurmaId(sourceTurmas[0].id);
      } catch {
        setError("Falha ao carregar o catálogo de turmas e anos letivos.");
      }
    };
    fetchContext();
  }, []);

  // 2. O Cérebro: Carregar Alunos e Fazer Auto-Select
  useEffect(() => {
    const fetchAlunos = async () => {
      if (!originTurmaId) {
        setAlunos([]);
        setSelectedAlunos([]);
        return;
      }

      setLoading(true);
      try {
        const res = await fetch(`/api/secretaria/turmas/${originTurmaId}/alunos`, { cache: "no-store" });
        const json = await res.json();
        
        if (json.ok) {
          // Mapeamento defensivo garantindo a estrutura nova (ou fazendo fallback seguro)
          const normalizePedagogico = (status?: string | null) => {
            const normalized = String(status || "").trim().toLowerCase();
            if (["concluido", "concluida", "aprovado", "aprovada", "concluida"].includes(normalized)) return "CONCLUIDA";
            if (["reprovado", "reprovada"].includes(normalized)) return "REPROVADA";
            if (!normalized) return "INCOMPLETA";
            return status as string;
          };

          const rows: AlunoTriagem[] = ((json.alunos || json.items || []) as TriagemRow[]).flatMap((row) => {
            const id = row.aluno_id || row.id;
            if (!id) return [];
            const pedagogicoStatus = normalizePedagogico(row.pedagogico?.status ?? row.status_matricula ?? row.status);
            const financeiroEmDia = row.financeiro?.em_dia ?? true;
            const saldoPendente = Number(row.financeiro?.saldo_pendente ?? 0);
            const podeTransitar = row.pode_transitar ?? (pedagogicoStatus === "CONCLUIDA" && financeiroEmDia);
            const motivos: string[] = [];
            if (!financeiroEmDia) motivos.push("inadimplencia");
            if (pedagogicoStatus === "REPROVADA") motivos.push("reprovacao");
            return [{
              id,
              nome: row.aluno_nome || row.nome || "Aluno",
              pode_transitar: podeTransitar,
              motivos_bloqueio: motivos,
              pedagogico: { status: pedagogicoStatus },
              financeiro: { em_dia: financeiroEmDia, saldo_pendente: saldoPendente },
            }];
          });
          
          setAlunos(rows);
          
          // O AUTO-SELECT MÁGICO: Marca apenas quem tem luz verde nos Gates
          const aptosIds = rows.filter((a: AlunoTriagem) => a.pode_transitar).map((a: AlunoTriagem) => a.id);
          setSelectedAlunos(aptosIds);
        }
      } catch {
        setError("Falha ao carregar a triagem de alunos.");
      } finally {
        setLoading(false);
      }
    };
    fetchAlunos();
  }, [originTurmaId, reloadToken]);

  const originOptions = useMemo(
    () => turmas.filter((turma) => originYear == null || turma.ano_letivo === originYear),
    [turmas, originYear],
  );

  useEffect(() => {
    if (!originTurmaId || destinationTurmaId) return;
    const options = destinationOptions;
    if (options.length === 1) setDestinationTurmaId(options[0].id);
  }, [originTurmaId, destinationTurmaId, destinationOptions]);

  // Filtros Visuais
  const filteredAlunos = alunos.filter((aluno) => {
    const matchesSearch = !searchTerm.trim() || aluno.nome.toLowerCase().includes(searchTerm.toLowerCase());
    if (statusFilter === "todos") return matchesSearch;
    if (statusFilter === "aptos") return matchesSearch && aluno.pode_transitar;
    if (statusFilter === "pendentes") return matchesSearch && !aluno.pode_transitar;
    return matchesSearch;
  }).filter((aluno) => {
    if (motivoFilter === "todos") return true;
    if (motivoFilter === "inadimplencia") return aluno.motivos_bloqueio.includes("inadimplencia");
    if (motivoFilter === "reprovacao") return aluno.motivos_bloqueio.includes("reprovacao");
    if (motivoFilter === "notas_incompletas") return aluno.pedagogico.status === "INCOMPLETA" && aluno.motivos_bloqueio.length === 0;
    return true;
  });

  const totals = React.useMemo(() => {
    const base = { total: alunos.length, aptos: 0, pendentes: 0, inadimplencia: 0, reprovacao: 0, notas_incompletas: 0 };
    for (const aluno of alunos) {
      if (aluno.pode_transitar) base.aptos += 1;
      else base.pendentes += 1;
      if (aluno.motivos_bloqueio.includes("inadimplencia")) base.inadimplencia += 1;
      if (aluno.motivos_bloqueio.includes("reprovacao")) base.reprovacao += 1;
      if (aluno.pedagogico.status === "INCOMPLETA" && aluno.motivos_bloqueio.length === 0) base.notas_incompletas += 1;
    }
    return base;
  }, [alunos]);

  const submitPromotion = async (alunoIds: string[]) => {
    if (alunoIds.length === 0 || !originTurmaId || !destinationTurmaId) return;
    
    const origin = turmas.find(t => t.id === originTurmaId);
    const destination = turmas.find(t => t.id === destinationTurmaId);

    if (!origin?.ano_letivo || !destination?.ano_letivo) {
      setError("Dados de ano letivo ausentes nas turmas selecionadas.");
      return;
    }

    setLoading(true);
    setError(null);
    setTransitionResult(null);

    try {
      const idempotencyKey = typeof crypto !== "undefined" && "randomUUID" in crypto
        ? crypto.randomUUID()
        : `${Date.now()}-${Math.random().toString(16).slice(2)}`;
      const res = await fetch("/api/secretaria/matriculas/transitar", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Idempotency-Key": idempotencyKey },
        body: JSON.stringify({
          turma_origem_id: originTurmaId,
          turma_destino_id: destinationTurmaId,
          ano_letivo_origem: origin.ano_letivo,
          ano_letivo_destino: destination.ano_letivo,
          aluno_ids: alunoIds,
        }),
      });

      const json = await res.json();
      if (!res.ok || !json.ok) throw new Error(json.error || "A transação falhou num dos Gates do servidor.");

      setTransitionResult({
        total: Number(json.total ?? 0),
        sucesso: Number(json.sucesso ?? 0),
        falhas: Number(json.falhas ?? 0),
        resultados: Array.isArray(json.resultados) ? json.resultados : [],
      });
      success("Transição processada", `${json.sucesso} alunos concluídos; ${json.falhas} com pendências.`);
      setSelectedAlunos([]);
      setReloadToken((value) => value + 1);
    } catch (e) {
      toastError("Falha na rematrícula", "Houve um erro técnico ao tentar processar a transição dos alunos. Por favor, tente novamente.");
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await submitPromotion(selectedAlunos);
  };

  return (
    <div className="${PORTAL_PAGE_INSET} rounded-xl border border-border bg-card shadow-sm font-sans">
      
      {/* HEADER DA PÁGINA */}
      <div className="mb-8 border-b border-border pb-4">
        <DashboardHeader
          title="Promoção em Massa"
          description="A secretaria promove alunos aprovados do ano anterior para o ano letivo ativo, com resolução inline das pendências."
          breadcrumbs={[
            { label: "Início", href: "/" },
            { label: "Secretaria", href: "/secretaria" },
            { label: "Rematrícula" },
          ]}
        />
        <div className="mt-4 grid gap-3 rounded-xl border border-amber-100 bg-amber-50/60 p-4 text-sm sm:grid-cols-3">
          <div><span className="block text-xs font-semibold uppercase tracking-wide text-muted-foreground">Origem sugerida</span><strong>{originYear ? `${originYear}/${originYear + 1}` : "A carregar..."}</strong></div>
          <div><span className="block text-xs font-semibold uppercase tracking-wide text-muted-foreground">Destino sugerido</span><strong>{destinationYear ? `${destinationYear}/${destinationYear + 1}` : "A carregar..."}</strong></div>
          <div><span className="block text-xs font-semibold uppercase tracking-wide text-muted-foreground">Critério</span><span className="text-foreground">Notas completas e situação financeira regular</span></div>
        </div>
        <div className="mt-3 rounded-xl border border-sky-200 bg-sky-50 px-4 py-3 text-xs text-sky-900">
          <strong>Nota financeira:</strong> esta operação faz apenas a transição académica em massa. A taxa de rematrícula é calculada e cobrada no Balcão pela classe da turma destino.
        </div>
        <div className="mt-4">
          <button
            type="button"
            onClick={() => router.push(buildPortalHref(escolaParam, "/secretaria/rematricula/janelas"))}
            className="inline-flex items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-2 text-xs font-bold text-amber-700 hover:bg-amber-100"
          >
            <CalendarClock className="h-4 w-4" />
            Gerir janelas de rematrícula online
          </button>
        </div>
      </div>

      <div className="relative mb-6 rounded-xl border border-sky-200 bg-sky-50/60 p-4">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="text-sm font-bold text-foreground">Localizar aluno na escola</p>
            <p className="text-xs text-muted-foreground">Pesquise por nome, processo ou BI. A fila e a turma selecionada não serão alteradas.</p>
          </div>
          <div className="relative w-full sm:max-w-md">
            <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
            <input
              value={globalSearchTerm}
              onChange={(event) => setGlobalSearchTerm(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") event.preventDefault();
              }}
              placeholder="Nome, processo ou BI..."
              className="w-full rounded-xl border-border bg-card py-2 pl-9 pr-9 text-sm focus:border-klasse-gold focus:ring-4 focus:ring-klasse-gold/20"
              aria-label="Localizar aluno na escola"
            />
            {globalSearching && <Loader2 className="absolute right-3 top-2.5 h-4 w-4 animate-spin text-muted-foreground" />}
          </div>
        </div>
        {globalSearchTerm.trim().length >= 2 && !globalSearching && (
          <div className="mt-3 rounded-lg border border-sky-100 bg-card">
            {globalResults.length > 0 ? (
              <ul className="divide-y divide-border" aria-label="Resultados da busca global">
                {globalResults.map((aluno) => (
                  <li key={aluno.id} className="flex flex-col gap-2 px-3 py-3 sm:flex-row sm:items-center sm:justify-between">
                    <div>
                      <p className="text-sm font-semibold text-foreground">{aluno.nome}</p>
                      <p className="text-xs text-muted-foreground">
                        Proc. {aluno.numero_processo || "—"} · {aluno.turma_contexto || "Sem histórico de turma"}: {aluno.turma || "—"}{aluno.ano_letivo ? ` · ${aluno.ano_letivo}` : ""}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setBalcaoStudent({ id: aluno.id, nome: aluno.nome });
                        setGlobalSearchTerm("");
                        setGlobalResults([]);
                      }}
                      className="rounded-lg border border-sky-200 bg-sky-50 px-3 py-2 text-xs font-semibold text-sky-800 hover:bg-sky-100"
                    >
                      Abrir atendimento
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="px-3 py-3 text-sm text-muted-foreground">Nenhum aluno encontrado para esta pesquisa.</p>
            )}
          </div>
        )}
      </div>

      <form onSubmit={handleSubmit} className="space-y-8">
        {/* ZONA 1: ORIGEM E DESTINO */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6 bg-muted p-6 rounded-xl border border-border">
          <div>
            <label className="block text-sm font-semibold text-foreground mb-2">
              Turma de Origem
            </label>
            <select
              value={originTurmaId}
              onChange={(e) => setOriginTurmaId(e.target.value)}
              className="w-full rounded-xl border-border text-sm focus:border-klasse-gold focus:ring-4 focus:ring-klasse-gold/20 transition-all"
              required
            >
              <option value="">Selecione a turma do ano anterior...</option>
              {originOptions.map((t) => (
                <option key={t.id} value={t.id}>{t.nome}{t.turno ? ` · ${t.turno}` : ""}</option>
              ))}
            </select>
          </div>

          <div className="relative">
            {/* Ícone decorativo apontando a direção no Desktop */}
            <div className="absolute -left-6 top-9 hidden md:block text-muted-foreground">
              <ArrowRight className="w-5 h-5" />
            </div>
            
            <label className="block text-sm font-semibold text-foreground mb-2">
              Turma de Destino
            </label>
            <select
              value={destinationTurmaId}
              onChange={(e) => setDestinationTurmaId(e.target.value)}
              disabled={!originTurmaId}
              className="w-full rounded-xl border-border text-sm focus:border-klasse-gold focus:ring-4 focus:ring-klasse-gold/20 disabled:bg-muted disabled:text-muted-foreground transition-all"
              required
            >
              <option value="">Selecione a turma de destino...</option>
              {destinationOptions.map((t) => (
                <option key={t.id} value={t.id}>{t.nome}{t.ano_letivo ? ` · ${t.ano_letivo}` : ""}</option>
              ))}
            </select>
            <p className={`mt-2 text-xs ${destinationOptions.length > 0 ? "text-muted-foreground" : "text-amber-700"}`}>
              {destinationHint}
            </p>
          </div>
        </div>

        {/* ZONA 2: GRELHA DE TRIAGEM */}
        {originTurmaId && alunos.length > 0 && (
          <div className="space-y-4">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
              <h2 className="text-lg font-bold text-foreground font-sora">Triagem de Alunos</h2>
              <div className="flex flex-wrap gap-2 text-xs">
                <button
                  type="button"
                  onClick={() => { setStatusFilter("todos"); setMotivoFilter("todos"); }}
                  className="rounded-full border border-border px-3 py-1 text-muted-foreground hover:bg-muted"
                >
                  Total {totals.total}
                </button>
                <button
                  type="button"
                  onClick={() => { setStatusFilter("aptos"); setMotivoFilter("todos"); }}
                  className="rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 text-emerald-800"
                >
                  Aptos {totals.aptos}
                </button>
                <button
                  type="button"
                  onClick={() => { setStatusFilter("pendentes"); setMotivoFilter("todos"); }}
                  className="rounded-full border border-amber-200 bg-amber-50 px-3 py-1 text-amber-800"
                >
                  Pendentes {totals.pendentes}
                </button>
                <button
                  type="button"
                  onClick={() => { setStatusFilter("pendentes"); setMotivoFilter("inadimplencia"); }}
                  className="rounded-full border border-orange-200 bg-orange-50 px-3 py-1 text-orange-800"
                >
                  Inadimplência {totals.inadimplencia}
                </button>
                <button
                  type="button"
                  onClick={() => { setStatusFilter("pendentes"); setMotivoFilter("reprovacao"); }}
                  className="rounded-full border border-red-200 bg-red-50 px-3 py-1 text-red-800"
                >
                  Reprovação {totals.reprovacao}
                </button>
                <button
                  type="button"
                  onClick={() => { setStatusFilter("pendentes"); setMotivoFilter("notas_incompletas"); }}
                  className="rounded-full border border-border bg-muted px-3 py-1 text-foreground"
                >
                  Notas incompletas {totals.notas_incompletas}
                </button>
              </div>
              
              {/* Filtros */}
              <div className="flex gap-2">
                <div className="relative">
                  <Search className="w-4 h-4 text-muted-foreground absolute left-3 top-2.5" />
                  <input
                    value={searchTerm}
                    onChange={(e) => setSearchTerm(e.target.value)}
                    placeholder="Filtrar alunos desta turma..."
                    className="pl-9 w-48 rounded-xl border-border text-sm focus:border-klasse-gold focus:ring-4 focus:ring-klasse-gold/20"
                  />
                </div>
                <div className="relative">
                  <Filter className="w-4 h-4 text-muted-foreground absolute left-3 top-2.5" />
                  <select
                    value={statusFilter}
                    onChange={(e) => setStatusFilter(e.target.value)}
                    className="pl-9 rounded-xl border-border text-sm focus:border-klasse-gold focus:ring-4 focus:ring-klasse-gold/20"
                  >
                    <option value="todos">Todos</option>
                    <option value="aptos">Aptos a Transitar</option>
                    <option value="pendentes">Com Pendências</option>
                  </select>
                </div>
                <div className="relative">
                  <Filter className="w-4 h-4 text-muted-foreground absolute left-3 top-2.5" />
                  <select
                    value={motivoFilter}
                    onChange={(e) => setMotivoFilter(e.target.value)}
                    className="pl-9 rounded-xl border-border text-sm focus:border-klasse-gold focus:ring-4 focus:ring-klasse-gold/20"
                  >
                    <option value="todos">Todos os motivos</option>
                    <option value="inadimplencia">Inadimplência</option>
                    <option value="reprovacao">Reprovação</option>
                    <option value="notas_incompletas">Notas incompletas</option>
                  </select>
                </div>
              </div>
            </div>

            <div className="border border-border rounded-xl overflow-hidden bg-card">
              <table className="min-w-full text-sm">
                <thead className="bg-muted border-b border-border text-muted-foreground font-semibold">
                  <tr>
                    <th className="py-3 px-4 text-left w-12">
                      <input 
                        type="checkbox" 
                        className="rounded text-klasse-green dark:text-klasse-green-300 focus:ring-klasse-gold"
                        onChange={(e) => {
                          if (e.target.checked) {
                            setSelectedAlunos(filteredAlunos.filter(a => a.pode_transitar).map(a => a.id));
                          } else {
                            setSelectedAlunos([]);
                          }
                        }}
                      />
                    </th>
                    <th className="py-3 px-4 text-left">Nome do Aluno</th>
                    <th className="py-3 px-4 text-center">Status Pedagógico</th>
                    <th className="py-3 px-4 text-center">Status Financeiro</th>
                    <th className="py-3 px-4 text-right">Ação</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {filteredAlunos.map((aluno) => {
                    const isSelected = selectedAlunos.includes(aluno.id);
                    const bloqueioMotivo = aluno.motivos_bloqueio.length > 0
                      ? aluno.motivos_bloqueio.includes("inadimplencia")
                        ? "Dívida em aberto"
                        : "Reprovado"
                      : aluno.pedagogico.status === "INCOMPLETA"
                        ? "Notas incompletas"
                        : ""
                    return (
                      <tr key={aluno.id} className={`hover:bg-muted transition-colors ${!aluno.pode_transitar ? 'opacity-75 bg-muted/50' : ''}`}>
                        <td className="py-3 px-4">
                          <div className="flex items-center gap-2">
                            <input
                              type="checkbox"
                              disabled={!aluno.pode_transitar}
                              checked={isSelected}
                              className="rounded text-klasse-green dark:text-klasse-green-300 focus:ring-klasse-gold disabled:opacity-50"
                              onChange={(e) => {
                                if (e.target.checked) setSelectedAlunos([...selectedAlunos, aluno.id]);
                                else setSelectedAlunos(selectedAlunos.filter((id) => id !== aluno.id));
                              }}
                            />
                            {!aluno.pode_transitar && (
                              <div title={bloqueioMotivo}>
                                <Lock className="w-4 h-4 text-red-600" aria-label="Bloqueado" />
                              </div>
                            )}
                          </div>
                        </td>
                        <td className="py-3 px-4 font-medium text-foreground">
                          <div>{aluno.nome}</div>
                          {!aluno.pode_transitar && bloqueioMotivo && (
                            <div className="text-xs text-red-600 mt-1">{bloqueioMotivo}</div>
                          )}
                        </td>
                        
                        {/* BADGE PEDAGÓGICA */}
                        <td className="py-3 px-4 text-center">
                          {aluno.pedagogico.status === 'CONCLUIDA' ? (
                            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium bg-emerald-100 text-emerald-800">
                              <CheckCircle2 className="w-3.5 h-3.5" /> Aprovado
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium bg-red-100 text-red-800">
                              <XCircle className="w-3.5 h-3.5" /> {aluno.pedagogico.status}
                            </span>
                          )}
                        </td>
                        {/* BADGE FINANCEIRA */}
                        <td className="py-3 px-4 text-center">
                          {aluno.financeiro.em_dia ? (
                            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium bg-emerald-100 text-emerald-800">
                              <CheckCircle2 className="w-3.5 h-3.5" /> Em Dia
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium bg-orange-100 text-orange-800" title={`Dívida: ${aluno.financeiro.saldo_pendente} Kz`}>
                              <AlertCircle className="w-3.5 h-3.5" /> Dívida Pendente
                            </span>
                          )}
                        </td>
                        <td className="py-3 px-4 text-right">
                          {aluno.pode_transitar ? (
                            <button
                              type="button"
                              onClick={() => setBalcaoStudent(aluno)}
                              className="rounded-lg bg-emerald px-3 py-2 text-xs font-semibold text-white hover:brightness-110"
                            >
                              Concluir no atendimento
                            </button>
                          ) : aluno.motivos_bloqueio.includes("inadimplencia") ? (
                            <button
                              type="button"
                              onClick={() => setBalcaoStudent(aluno)}
                              className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-800 hover:bg-amber-100 disabled:opacity-50"
                            >
                              Resolver no Balcão
                            </button>
                          ) : aluno.pedagogico.status === "INCOMPLETA" ? (
                            <div className="flex justify-end gap-2">
                              <button
                                type="button"
                                onClick={() => setNotesStudent(aluno)}
                                className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-800 hover:bg-amber-100"
                              >
                                Lançar notas
                              </button>
                              <button
                                type="button"
                                onClick={() => setBalcaoStudent(aluno)}
                                className="rounded-lg border border-border bg-card px-3 py-2 text-xs font-semibold text-foreground hover:bg-muted"
                              >
                                Balcão
                              </button>
                            </div>
                          ) : aluno.pedagogico.status === "REPROVADA" ? (
                            <button
                              type="button"
                              onClick={() => setBalcaoStudent(aluno)}
                              className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-semibold text-red-800 hover:bg-red-100"
                            >
                              Definir retenção no Balcão
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setBalcaoStudent(aluno)}
                              className="rounded-lg border border-border bg-card px-3 py-2 text-xs font-semibold text-foreground hover:bg-muted"
                            >
                              Abrir no Balcão
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              {filteredAlunos.length === 0 && (
                <div className="py-8 text-center text-muted-foreground">
                  Nenhum aluno encontrado.
                </div>
              )}
            </div>
          </div>
        )}

        {error && (
          <div className="p-4 bg-red-50 border border-red-200 rounded-xl text-red-700 flex items-center gap-3">
            <AlertCircle className="w-5 h-5" />
            <span className="text-sm font-medium">{error}</span>
          </div>
        )}

        {transitionResult && (
          <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900">
            <strong>Transição concluída:</strong> {transitionResult.sucesso} de {transitionResult.total} alunos processados.
            {transitionResult.falhas > 0 && ` ${transitionResult.falhas} ficaram pendentes para revisão.`}
          </div>
        )}

        {/* ZONA 3: BARRA DE AÇÃO FLUTUANTE / FIXA */}
        <div className="flex items-center justify-between pt-6 border-t border-border">
          <div className="text-sm text-muted-foreground">
            <span className="font-bold text-foreground">{selectedAlunos.length}</span> alunos prontos para transitar
          </div>
          <button
            type="submit"
             disabled={loading || selectedAlunos.length === 0 || !destinationTurmaId}
            className="inline-flex items-center gap-2 rounded-xl bg-klasse-green px-6 py-3 text-sm font-semibold text-white shadow-sm hover:brightness-110 focus:outline-none focus:ring-4 focus:ring-klasse-gold/20 disabled:opacity-50 transition-all"
          >
            {loading ? "A Processar..." : "Confirmar Transição"}
            {!loading && <Save className="w-4 h-4" />}
          </button>
        </div>
      </form>
      {notesStudent && (
        <NotesModal
          turmaId={originTurmaId}
          academicYearId={originAcademicYearId}
          alunoId={notesStudent.id}
          alunoNome={notesStudent.nome}
          onClose={() => setNotesStudent(null)}
          onSaved={() => {
            setReloadToken((value) => value + 1);
          }}
        />
      )}
      {balcaoStudent && escolaId && (
        <BalcaoTriagemModal
          escolaId={escolaId}
          aluno={balcaoStudent}
          onClose={() => {
            setBalcaoStudent(null);
            setReloadToken((value) => value + 1);
          }}
        />
      )}
    </div>
  );
}
