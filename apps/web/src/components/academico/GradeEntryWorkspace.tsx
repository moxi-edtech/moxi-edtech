"use client"
import { parseGradeAverageMode, requiredGradeComponents, gradeComponentFields, type GradeAverageMode } from "@/lib/academico/grade-completeness"
import { PORTAL_PAGE_INSET } from "@/lib/layout/portal-page";

import { useEffect, useMemo, useRef, useState, Suspense, type RefObject } from "react"
import { useSearchParams } from "next/navigation"
import { GradeEntryGrid, calculateMT, type StudentGradeRow } from "@/components/professor/GradeEntryGrid"
import { DashboardHeader } from "@/components/layout/DashboardHeader"
import { formatTurmaDisplayName } from "@/utils/formatters"
import { ACADEMIC_YEAR_PARAM } from "@/lib/academic-year/context"
import { loadAllGradeTurmas } from "@/lib/secretaria/grade-class-picker"
import { saveGradesInChunks, type GradeNote } from "@/lib/secretaria/grade-save"
import { savePedagogicalGrades, type GradeBaseline, type GradeRetry } from "@/lib/academico/pedagogical-grade-save"

type TurmaItem = {
  id: string
  turma_nome?: string | null
  nome?: string | null
  turno?: string | null
  curso_nome?: string | null
}

type DisciplinaItem = {
  id: string
  disciplina?: { id?: string | null; nome?: string | null } | null
  meta?: { periodos_ativos?: number[] | null } | null
}

const gradeEntryUnavailableCopy:Record<string,string>={
  technical_curriculum_unresolved:"Confirme o currículo técnico publicado desta turma antes de lançar notas.",
  technical_grid_unavailable:"A grelha de notas do ensino técnico-profissional ainda não está disponível nesta área.",
  regime_unresolved:"Confirme o currículo publicado desta turma antes de lançar notas.",
  qualitative_grid_unavailable:"Esta turma usa avaliação qualitativa. A grelha numérica não se aplica.",
}
type PeriodoItem = {
  id: string
  numero: number
}

type PautaDetalhadaRow = {
  aluno_id: string
  matricula_id?:string
  versions?:GradeBaseline['versions']
  nome: string
  foto?: string | null
  numero_chamada?: number | null
  mac?: number | null
  npp?: number | null
  npt?: number | null
  mt?: number | null
  is_isento?: boolean
}

export type IndividualGradeScope={schoolId:string;yearId:string;turmaId:string;alunoId:string;matriculaId:string};
type GradeWorkspaceProps={schoolId?:string;individual?:IndividualGradeScope;embedded?:boolean;onSaved?:()=>void;beforeCloseRef?:RefObject<(() => Promise<void>)|null>};
export default function GradeEntryWorkspace({schoolId,individual,embedded,onSaved,beforeCloseRef}:GradeWorkspaceProps={}) {
  return (
    <Suspense fallback={
      <div className={`${PORTAL_PAGE_INSET} space-y-6`}>
        <div className="animate-pulse bg-muted-foreground/15 h-10 w-48 rounded mb-6" />
        <div className="grid md:grid-cols-3 gap-3">
          <div className="h-10 bg-muted rounded" />
          <div className="h-10 bg-muted rounded" />
          <div className="h-10 bg-muted rounded" />
        </div>
      </div>
    }>
      <SecretariaNotasContent schoolId={schoolId} individual={individual} embedded={embedded} onSaved={onSaved} beforeCloseRef={beforeCloseRef}/>
    </Suspense>
  )
}

function SecretariaNotasContent({schoolId,individual,embedded,onSaved,beforeCloseRef}:GradeWorkspaceProps) {
  const pedagogical=Boolean(schoolId)
  const entryUrl=(mode:string,params:Record<string,string>)=>'/api/secretaria/notas?'+new URLSearchParams({mode,school_id:schoolId!,...params}).toString()
  const searchParams = useSearchParams()
  const requestedAcademicYearId = individual?.yearId ?? searchParams?.get(ACADEMIC_YEAR_PARAM) ?? null
  const [academicYearId, setAcademicYearId] = useState<string | null>(null)
  const initialTurmaId = individual?.turmaId ?? searchParams?.get("turmaId") ?? ""
  const initialDisciplinaId = individual ? "" : searchParams?.get("disciplinaId") ?? ""
  const requestedTrimestre = Number(searchParams?.get("trimestre"))
  const [academicMode, setAcademicMode] = useState<"CURRENT" | "HISTORICAL_READ" | null>(null)
  const [academicContextError, setAcademicContextError] = useState<string | null>(null)
  const [turmas, setTurmas] = useState<TurmaItem[]>([])
  const [turmasError, setTurmasError] = useState<string | null>(null)
  const [pautaError, setPautaError] = useState<string | null>(null)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [disciplinas, setDisciplinas] = useState<DisciplinaItem[]>([])
  const [periodos, setPeriodos] = useState<PeriodoItem[]>([])
  const [periodoNumero, setPeriodoNumero] = useState<number>(1)
  const [turmaId, setTurmaId] = useState(initialTurmaId)
  const entryKey=schoolId+":"+academicYearId+":"+turmaId
  const [entryState,setEntryState]=useState<{key:string;block:string|null}|null>(null)
  const currentEntry=entryState?.key===entryKey?entryState:null
  const entryUnavailable=currentEntry?.block??null
  const [disciplinaId, setDisciplinaId] = useState(initialDisciplinaId)
  const [turmaDisciplinaId, setTurmaDisciplinaId] = useState<string | null>(null)
  const [disciplinaNome, setDisciplinaNome] = useState<string | null>(null)
  const [pauta, setPauta] = useState<StudentGradeRow[]>([])
  const [pautaPesoPorTipo, setPautaPesoPorTipo] = useState<Record<string, number>>({})
  const [pautaComponentes, setPautaComponentes] = useState<string[]>([])
  const [pautaAverageMode, setPautaAverageMode] = useState<GradeAverageMode>("legacy")
  const [pautaNotaMaxima, setPautaNotaMaxima] = useState<number | null>(20)
  const [pautaNotaCorte, setPautaNotaCorte] = useState<number | null>(10)
  const [pautaEscala, setPautaEscala] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [offset,setOffset]=useState(0)
  const [hasMore,setHasMore]=useState(false)
  const [readOnly,setReadOnly]=useState(true)
  const [switching,setSwitching]=useState(false)
  const [codes,setCodes]=useState<Partial<Record<'MAC'|'NPP'|'NPT',string>>>({})
  const baselines=useRef(new Map<string,GradeBaseline>())
  const retries=useRef(new Map<'MAC'|'NPP'|'NPT',GradeRetry>())
  const saveControl=useRef<(()=>Promise<void>)|null>(null)
  const changing=useRef(false)
  const individualMatriculaId=individual?.matriculaId;
  const individualAlunoId=individual?.alunoId;
  useEffect(()=>{
    if(!beforeCloseRef)return;
    beforeCloseRef.current=async()=>{
      if(changing.current)throw new Error("Aguarde a gravação antes de fechar.");
      await saveControl.current?.();
    };
    return()=>{beforeCloseRef.current=null;};
  },[beforeCloseRef]);
  const scope=JSON.stringify([schoolId,academicYearId,turmaId,disciplinaId,turmaDisciplinaId,periodoNumero,offset,individualMatriculaId,individualAlunoId])
  const scopeRef=useRef(scope);scopeRef.current=scope
  const selectSafely=async(action:()=>void)=>{
    if(!pedagogical){action();return}
    if(changing.current)return
    changing.current=true;setSwitching(true)
    try{await saveControl.current?.();action()}catch(e){setSaveError(e instanceof Error?e.message:'Confirme a gravação antes de mudar a pauta.')}finally{changing.current=false;setSwitching(false)}
  }

  useEffect(() => {
    setTurmaId(initialTurmaId)
    setDisciplinaId(initialDisciplinaId)
    setTurmaDisciplinaId(null)
    setDisciplinaNome(null)
    setPauta([])
    setPautaPesoPorTipo({})
    setPautaComponentes([])
    setPautaNotaMaxima(20)
    setPautaNotaCorte(10)
    setPautaEscala(null)
  }, [academicYearId, initialDisciplinaId, initialTurmaId])

  // A direct visit to /secretaria/notas has no academic year URL param:
  // resolve the school's active session instead of displaying an empty page.
  useEffect(() => {
    let active = true
    setAcademicYearId(null)
    setAcademicMode(null)
    setAcademicContextError(null)
    const suffix = requestedAcademicYearId
      ? "?" + ACADEMIC_YEAR_PARAM + "=" + encodeURIComponent(requestedAcademicYearId)
      : ""

    void fetch("/api/academic-context" + suffix, { cache: "no-store" })
      .then((response) => response.json().then((payload) => ({ response, payload })))
      .then(({ response, payload }) => {
        if (!active) return
        if (!response.ok || !payload?.ok || typeof payload.context?.anoLetivoId !== "string") {
          setAcademicContextError(payload?.error || "Não foi possível identificar o ano letivo.")
          return
        }
        if(pedagogical&&(payload.context.escolaId!==schoolId||payload.context.mode!=='CURRENT')){setAcademicContextError('Seleccione o ano lectivo activo desta escola.');return}
        setAcademicYearId(payload.context.anoLetivoId)
        setAcademicMode(payload.context.mode === "CURRENT" ? "CURRENT" : "HISTORICAL_READ")
      })
      .catch(() => {
        if (active) setAcademicContextError("Não foi possível identificar o ano letivo.")
      })
    return () => { active = false }
  }, [requestedAcademicYearId,schoolId,pedagogical])

  useEffect(() => {
    let active = true
    setTurmas([])
    setTurmasError(null)
    if (!academicYearId || individualMatriculaId) return () => { active = false }

    const load = async () => {
      try {
        const all = pedagogical ? await loadAllGradeTurmas(fetch, academicYearId,entryUrl('classes',{})) : await loadAllGradeTurmas(fetch, academicYearId)
        if (active) setTurmas(all)
      } catch (error) {
        if (active) setTurmasError(error instanceof Error ? error.message : "Falha ao carregar turmas.")
      }
    }
    void load()
    return () => { active = false }
  }, [academicYearId,schoolId,pedagogical,individualMatriculaId])

  useEffect(() => {
    if (!turmaId || (pedagogical&&!academicYearId)) {
      setDisciplinas([])
      setDisciplinaId("")
      setTurmaDisciplinaId(null)
      setPeriodos([])
      return
    }

    let active = true
    if(pedagogical){setEntryState(null);setPautaError(null);setDisciplinas([]);setPeriodos([])}
    const load = async () => {
      const res = await fetch(pedagogical?entryUrl('subjects',{ano_letivo_id:academicYearId!,turma_id:turmaId}):`/api/secretaria/turmas/${turmaId}/disciplinas`, { cache: "no-store" })
      const json = await res.json().catch(() => ({}))
      if (!active) return
      if (res.ok && json.ok) {
        if(pedagogical){
          const reason=json.entry_unavailable
          const block=typeof reason==="string"?(Object.prototype.hasOwnProperty.call(gradeEntryUnavailableCopy,reason)?gradeEntryUnavailableCopy[reason]:"Esta turma ainda não está disponível para lançamento."):null
          setEntryState({key:entryKey,block})
          if(block){setDisciplinaId("");setTurmaDisciplinaId(null);setPauta([]);setHasMore(false);return}
        }
        setDisciplinas(json.items || [])
        setPeriodos(json.periodos || [])
        const firstNumero = json.periodos?.[0]?.numero
        const selectedNumero = (json.periodos ?? []).some(
          (periodo: PeriodoItem) => !individualMatriculaId && periodo.numero === requestedTrimestre,
        ) ? requestedTrimestre : firstNumero
        if (typeof selectedNumero === "number") {
          setPeriodoNumero(selectedNumero)
        }
        // The selected assignment is derived in a separate effect so URL/deep-link
        // discipline changes cannot retain a stale turma_disciplina_id.
      } else {
        setDisciplinas([])
        setPeriodos([])
        if(pedagogical)setPautaError(json.error||'Não foi possível carregar as disciplinas.')
      }
    }
    void load().catch(()=>{if(active){setDisciplinas([]);setPeriodos([]);setPautaError('Não foi possível carregar as disciplinas.')}})
    return () => {
      active = false
    }
  }, [turmaId, requestedTrimestre,academicYearId,schoolId,pedagogical,individualMatriculaId,entryKey])

  const disciplinasFiltradas = useMemo(() => {
    return disciplinas.filter((disciplina) => {
      const periodosAtivos = disciplina.meta?.periodos_ativos
      if (!periodosAtivos || periodosAtivos.length === 0) return true
      return periodosAtivos.includes(periodoNumero)
    })
  }, [disciplinas, periodoNumero])

  useEffect(() => {
    if(pedagogical&&!currentEntry)return
    if (!disciplinaId) {
      if(individualMatriculaId){
        const first=disciplinasFiltradas.find(item=>item.disciplina?.id)?.disciplina?.id;
        if(first){setDisciplinaId(first);return;}
      }
      setTurmaDisciplinaId(null)
      setDisciplinaNome(null)
      return
    }
    const selected = disciplinasFiltradas.find((disc) => disc.disciplina?.id === disciplinaId)
    setTurmaDisciplinaId(selected?.id ?? null)
    setDisciplinaNome(selected?.disciplina?.nome ?? null)
    if (!selected) setDisciplinaId("")
  }, [disciplinaId, disciplinasFiltradas,individualMatriculaId,pedagogical,currentEntry])

  useEffect(() => {
    if (!academicYearId || !turmaId || !disciplinaId || !turmaDisciplinaId || (pedagogical&&(!currentEntry||entryUnavailable))) {
      setLoading(false)
      setPauta([])
      setPautaPesoPorTipo({})
      setPautaComponentes([])
      setPautaNotaMaxima(20)
      setPautaNotaCorte(10)
      setPautaEscala(null)
      return
    }
    let active = true
    setPautaError(null)
    if(pedagogical){setPauta([]);setReadOnly(true);setHasMore(false);setCodes({});baselines.current.clear();retries.current.clear()}
    const load = async () => {
      setLoading(true)
      try {
        const params = new URLSearchParams({
          disciplinaId,
          trimestre: String(periodoNumero),
          anoLetivoId: academicYearId,
          turmaDisciplinaId,
        })
        const res = await fetch(pedagogical?entryUrl('roster',{ano_letivo_id:academicYearId,turma_id:turmaId,disciplina_id:disciplinaId,turma_disciplina_id:turmaDisciplinaId,trimestre:String(periodoNumero),offset:String(offset),...(individualMatriculaId?{matricula_id:individualMatriculaId}:{})}):`/api/secretaria/turmas/${turmaId}/pauta-grid?${params.toString()}`, {
          cache: "no-store",
        })
        const json = await res.json().catch(() => ({}))
        if (!active) return
        if (res.ok && json.ok && Array.isArray(json.items)) {
          const rows:StudentGradeRow[]=(json.items as PautaDetalhadaRow[]).map((row, index) => ({
              id: row.aluno_id,
              numero: row.numero_chamada ?? offset+index+1,
              nome: row.nome,
              foto: row.foto ?? null,
              mac1: row.mac ?? null,
              npp1: row.npp ?? null,
              npt1: row.npt ?? null,
              mt1: row.mt ?? null,
              is_isento: !!row.is_isento,
              _status: "synced",
            }))
          if(pedagogical){
            const items=json.items as PautaDetalhadaRow[];
            const meta=json.meta;
            if(individualMatriculaId&&(rows.length!==1||items[0]?.matricula_id!==individualMatriculaId||items[0]?.aluno_id!==individualAlunoId||json.has_more!==false))throw new Error("Não foi possível confirmar este aluno na pauta.");
            if(rows.length>50||items.some(r=>!r.matricula_id||!r.versions||typeof r.versions!=='object')||!meta?.codes||typeof meta.codes!=='object'||!Array.isArray(meta.componentes_ativos)||!meta.componentes_ativos.length||meta.componentes_ativos.some((k:string)=>!['MAC','NPP','NPT'].includes(k)||typeof meta.codes[k]!=='string')||typeof meta.read_only!=='boolean')throw new Error('Contrato da pauta inválido.');
            for(const row of rows)row.mt1=row.is_isento?null:calculateMT(row,meta.peso_por_tipo,meta.componentes_ativos,parseGradeAverageMode(meta.media_modo));
            baselines.current=new Map(rows.map((row,index)=>[row.id,{row:{...row},matriculaId:items[index].matricula_id!,versions:items[index].versions!}]));
            setCodes(meta.codes);setReadOnly(meta.read_only);setHasMore(json.has_more===true);
          }
          setPauta(rows)
          setPautaPesoPorTipo((json.meta?.peso_por_tipo as Record<string, number>) ?? {})
          setPautaComponentes(Array.isArray(json.meta?.componentes_ativos) ? json.meta.componentes_ativos : [])
          setPautaAverageMode(parseGradeAverageMode(json.meta?.media_modo))
          setPautaNotaMaxima(typeof json.meta?.nota_maxima === "number" ? json.meta.nota_maxima : null)
          setPautaNotaCorte(typeof json.meta?.nota_corte === "number" ? json.meta.nota_corte : null)
          setPautaEscala(typeof json.meta?.escala === "string" ? json.meta.escala : null)
        } else {
          setPautaError(json.error || "Não foi possível carregar a pauta.")
          setPauta([])
          setPautaPesoPorTipo({})
          setPautaComponentes([])
          setPautaNotaMaxima(20)
          setPautaNotaCorte(10)
          setPautaEscala(null)
        }
      } catch (error) {
        if (active) setPautaError(error instanceof Error ? error.message : "Falha ao carregar pauta.")
      } finally {
        if (active) setLoading(false)
      }
    }

    void load()
    return () => {
      active = false
    }
  }, [academicYearId, turmaId, disciplinaId, turmaDisciplinaId, periodoNumero,offset,schoolId,pedagogical,individualMatriculaId,individualAlunoId,currentEntry,entryUnavailable])

  const handleSaveBatch = async (rows: StudentGradeRow[]) => {
    setSaveError(null)
    if (!academicYearId || !turmaId || !disciplinaId || !turmaDisciplinaId) {if(pedagogical)throw new Error('Contexto da pauta indisponível.');return}
    if (academicMode !== "CURRENT") {
      throw new Error("Este ano letivo está disponível apenas para consulta.")
    }
    if (pautaNotaMaxima === null) {
      throw new Error("Esta turma usa uma escala não numérica.")
    }

    if(pedagogical){
      if(individualAlunoId&&rows.some(row=>row.id!==individualAlunoId))throw new Error("A nota não pertence ao aluno selecionado.");
      if(readOnly)throw new Error('Período fechado para lançamento.');
      await savePedagogicalGrades(fetch,{escola_id:schoolId!,ano_letivo_id:academicYearId,turma_id:turmaId,disciplina_id:disciplinaId,turma_disciplina_id:turmaDisciplinaId,trimestre:periodoNumero},rows,codes,baselines.current,retries.current,()=>scopeRef.current===scope);
      if(scopeRef.current===scope)onSaved?.();
      return
    }

    const configured = requiredGradeComponents(pautaComponentes)
    if (!configured) throw new Error("Componentes de avaliação indisponíveis. Actualize a pauta.")
    const payloads = configured.map(tipo=>({tipo,campo:gradeComponentFields[tipo]}))

    const postNotas = async (params: {
      tipo: string
      isIsento: boolean
      notas: GradeNote[]
    }) => {
      await saveGradesInChunks(
        fetch,
        {
          turma_id: turmaId,
          ano_letivo_id: academicYearId,
          disciplina_id: disciplinaId,
          turma_disciplina_id: turmaDisciplinaId,
          trimestre: periodoNumero,
          tipo_avaliacao: params.tipo,
          is_isento: params.isIsento,
        },
        params.notas,
        () => crypto.randomUUID(),
      )
    }

    const isentos = rows.filter((row) => row.is_isento)
    for (const { tipo } of payloads) {
      await postNotas({
        tipo,
        isIsento: true,
        notas: isentos.map((row) => ({ aluno_id: row.id, valor: 0 })),
      })
    }

    const activeRows = rows.filter((row) => !row.is_isento)
    for (const { tipo, campo } of payloads) {
      await postNotas({
        tipo,
        isIsento: false,
        notas: activeRows.flatMap((row) => {
          const valor = row[campo]
          return typeof valor === "number" && Number.isFinite(valor)
            ? [{ aluno_id: row.id, valor }]
            : []
        }),
      })
    }

    setPauta((prev) =>
      prev.map((row) => {
        const updated = rows.find((candidate) => candidate.id === row.id)
        return updated ? { ...row, ...updated, _status: "synced" } : row
      }),
    )
  }

  return (
    <div className={embedded?"min-w-0 space-y-4":`${PORTAL_PAGE_INSET} space-y-6`}>
      {!embedded&&<div>
        <DashboardHeader
          title="Lançamento de Notas"
          description={pedagogical?"Seleccione a turma, disciplina e trimestre para lançar notas.":"Pauta reativa da secretaria."}
          breadcrumbs={[
            { label: "Início", href: "/" },
            { label: pedagogical?"Direcção Pedagógica":"Secretaria", href: pedagogical?"/escola/"+schoolId+"/admin/dashboard":"/secretaria" },
            { label: "Notas" },
          ]}
        />
      </div>}

      {academicContextError ? (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-900">
          {academicContextError}
        </div>
      ) : null}
      {turmasError ? (
        <div role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-900">{turmasError}</div>
      ) : null}
      {pautaError ? (
        <div role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-900">{pautaError}</div>
      ) : null}
      {saveError ? (
        <div role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-900">{saveError}</div>
      ) : null}
      {academicMode === "HISTORICAL_READ" ? (
        <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          Ano letivo em consulta histórica. As notas podem ser consultadas, mas não alteradas.
        </div>
      ) : null}
      {pautaEscala && pautaNotaMaxima === null ? (
        <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          Esta turma usa uma escala não numérica. O lançamento quantitativo está indisponível.
        </div>
      ) : null}

      <div className={individual?"grid gap-3":"grid md:grid-cols-2 gap-3 items-center"}>
        {!individual&&<select
          aria-label="Turma"
          value={turmaId}
          disabled={switching||!academicYearId || Boolean(academicContextError) || Boolean(turmasError)}
          onChange={(event) => {const value=event.target.value;void selectSafely(()=>{
            setOffset(0);setTurmaId(value)
            setDisciplinaId("")
            setTurmaDisciplinaId(null)
            setDisciplinaNome(null)
            setPauta([])
          })}}
          className="border rounded p-2"
        >
          <option value="">Selecione a turma</option>
          {turmas.map(turma=><option key={turma.id} value={turma.id}>{formatTurmaDisplayName(turma)}</option>)}
        </select>}
        {!entryUnavailable&&<select
          aria-label="Disciplina"
          value={disciplinaId}
          onChange={(event) => {const value=event.target.value;void selectSafely(()=>{setOffset(0);setDisciplinaId(value);if(pedagogical){setTurmaDisciplinaId(null);setPauta([])}})}}
          className="border rounded p-2"
          disabled={!turmaId||switching||(pedagogical&&!currentEntry)}
        >
          <option value="">Selecione a disciplina</option>
          {disciplinasFiltradas.map((disciplina) => (
            <option key={disciplina.id} value={disciplina.disciplina?.id ?? ""}>
              {disciplina.disciplina?.nome ?? "Disciplina"}
            </option>
          ))}
        </select>}
      </div>

      {!entryUnavailable&&<div className="grid md:grid-cols-[1fr] gap-3 items-center">
        <select
          aria-label="Trimestre"
          value={periodoNumero}
          onChange={(event) => {const value=Number(event.target.value);void selectSafely(()=>{setOffset(0);setPeriodoNumero(value);if(pedagogical)setPauta([])})}}
          className="border rounded p-2"
          disabled={switching||!turmaId || periodos.length === 0}
        >
          {periodos.length === 0 && <option value={periodoNumero}>Sem períodos</option>}
          {periodos.map((periodo) => (
            <option key={periodo.id} value={periodo.numero}>
              {`Trimestre ${periodo.numero}`}
            </option>
          ))}
        </select>
      </div>}

      {pedagogical&&pauta.length>0&&readOnly&&<p className="rounded-xl border border-border bg-card p-3 text-sm text-muted-foreground">Período em consulta. O lançamento está indisponível nesta janela.</p>}
      {!entryUnavailable&&pedagogical&&(offset>0||hasMore)&&<div className="flex flex-wrap items-center gap-3 text-sm"><button type="button" className="rounded-xl border border-border px-3 py-2 disabled:opacity-50" disabled={switching||loading||offset===0} onClick={()=>void selectSafely(()=>{setPauta([]);setOffset(v=>Math.max(0,v-50))})}>Anterior</button><span role="status">{loading ? `A carregar página ${offset/50+1}…` : pautaError ? `Página ${offset/50+1}` : `Alunos ${offset+1} a ${offset+pauta.length}${hasMore ? " · há mais alunos" : ""}`}</span><button type="button" className="rounded-xl border border-border px-3 py-2 disabled:opacity-50" disabled={switching||loading||!hasMore} onClick={()=>void selectSafely(()=>{setPauta([]);setOffset(v=>v+50)})}>Próximos alunos</button></div>}
      {entryUnavailable ? (
        <p role="status" className="rounded-xl border border-border bg-card p-4 text-sm text-muted-foreground">{entryUnavailable}</p>
      ) : pautaError ? null : loading ? (
        <div className="rounded border bg-card p-4 text-sm text-muted-foreground">Carregando pauta...</div>
      ) : pauta.length === 0 ? (
        <div className="rounded border bg-card p-4 text-sm text-muted-foreground">
          {turmaId&&disciplinaId&&turmaDisciplinaId?"Não há alunos nesta pauta.":individual?"Seleccione a disciplina e o trimestre para lançar a nota.":"Seleccione a turma e a disciplina para carregar os alunos."}
        </div>
      ) : (
        <GradeEntryGrid
          key={pedagogical?scope:'secretaria'}
          saveControl={pedagogical?saveControl:undefined}
          initialData={pauta}
          subtitle={`${disciplinaNome ?? "Disciplina"} • Trimestre ${periodoNumero}`}
          onSave={handleSaveBatch}
          onSaveError={(error) => setSaveError(error instanceof Error ? error.message : "Não foi possível guardar as notas.")}
          showIsento={!pedagogical}
          componentesAtivos={pautaComponentes}
          averageMode={pautaAverageMode}
          trimestre={periodoNumero}
          pesoPorTipo={pautaPesoPorTipo}
          notaMaxima={pautaNotaMaxima ?? 20}
          notaCorte={pautaNotaCorte ?? 10}
          readOnly={academicMode !== "CURRENT" || pautaNotaMaxima === null || (pedagogical&&(readOnly||switching))}
        />
      )}
    </div>
  )
}
