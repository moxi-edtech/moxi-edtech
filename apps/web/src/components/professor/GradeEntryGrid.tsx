"use client"

import { flushSync } from "react-dom"
import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from "react"
import { useBalcaoDraftForm } from "@/components/secretaria/command-center/BalcaoDraftState"
import {
  createColumnHelper,
  flexRender,
  getCoreRowModel,
  useReactTable,
} from "@tanstack/react-table"
import { CheckCircle2, Loader2, Clipboard, AlertCircle, TrendingUp, Users, CheckCircle } from "lucide-react"
import { SyncIndicator } from "@/components/feedback/FeedbackSystem"
import { usePortalDrawerGuard, usePortalDrawerNavigation } from "@/components/portal/ui/PortalDrawerNavigator"
import { MotionFeedback } from "@/components/portal/motion/MotionFeedback"
import { calculateGradePreview, gradeCompleteness, missingGradeComponents, requiredGradeComponents, parseStoredGradeInput, type GradeAverageMode } from "@/lib/academico/grade-completeness"

export type StudentGradeRow = {
  id: string
  numero: number
  callNumber?: number | null
  nome: string
  foto?: string | null
  mac1: number | null
  npp1: number | null
  npt1: number | null
  mt1: number | null
  mt_trimestres?: Array<number | null> | null
  is_isento?: boolean
  _status: "synced" | "pending" | "error"
}

type GradeEntryGridProps = {
  initialData: StudentGradeRow[]
  useOfficialRollNumber?: boolean
  title?: string
  subtitle?: string
  debounceMs?: number
  onSave?: (rows: StudentGradeRow[]) => Promise<void> | void
  saveControl?: React.RefObject<(() => Promise<void>) | null>
  onSaveError?: (error: unknown) => void
  highlightId?: string | null
  onDataChange?: (rows: StudentGradeRow[]) => void
  pesoPorTipo?: Record<string, number>
  componentesAtivos?: string[]
  averageMode?: GradeAverageMode
  singleAssessment?: {label: string; key: typeof INPUT_COLUMNS[number]}
  trimestre?: number
  showIsento?: boolean
  studentMode?: boolean
  compact?: boolean
  mobileSequential?: boolean
  onMobileEditStart?: () => void
  confirmedProgressRows?: readonly StudentGradeRow[]
  mobileOffline?: boolean
  showCompleteness?: boolean
  readOnly?: boolean
  notaMaxima?: number
  notaCorte?: number
}

const INPUT_COLUMNS = ["mac1", "npp1", "npt1"] as const
type MobileGradeCell = { studentId: string; column: typeof INPUT_COLUMNS[number] }
type MobileGradeDraft = MobileGradeCell & { value: string; original: string }

const clampNota = (value: string, notaMaxima: number) => {
  const normalized = value.replace(",", ".").trim()
  if (normalized === "") return null
  let parsed = Number(normalized)
  if (!Number.isFinite(parsed)) return null

  // Auto-correct common fast-typing decimal omission:
  // 145 -> 14.5 on a 0-20 scale; 85 -> 8.5 on a 0-10 scale.
  if (parsed > notaMaxima && parsed <= notaMaxima * 10 && Number.isInteger(parsed)) {
    parsed = parsed / 10
  }

  return Math.min(notaMaxima, Math.max(0, Number(parsed.toFixed(1))))
}

// Only show a computed preview once every configured component is present.
export const calculateMT = calculateGradePreview

export function GradeEntryGrid({
  initialData,
  useOfficialRollNumber = false,
  title = "Lançamento de Notas",
  subtitle,
  debounceMs = 800,
  onSave,
  saveControl,
  onSaveError,
  highlightId,
  onDataChange,
  pesoPorTipo,
  componentesAtivos,
  averageMode = "legacy",
  singleAssessment,
  trimestre,
  showIsento = false,
  studentMode = false,
  compact = false,
  mobileSequential = false,
  onMobileEditStart,
  confirmedProgressRows,
  mobileOffline = false,
  readOnly: requestedReadOnly = false,
  notaMaxima = 20,
  notaCorte = 10,
  showCompleteness = false,
}: GradeEntryGridProps) {
  const deferredAverage = averageMode === "deferred"
  const strictRaw = averageMode !== "legacy" || Boolean(singleAssessment)
  const readOnly = requestedReadOnly || (!singleAssessment && !requiredGradeComponents(componentesAtivos))
  const averageLabel = trimestre && trimestre >= 1 && trimestre <= 3 ? `MT${trimestre}` : "MT"
  const [data, setData] = useState<StudentGradeRow[]>(initialData)
  const [savedRows, setSavedRows] = useState<StudentGradeRow[]>(initialData)
  const dataRef = useRef<StudentGradeRow[]>(initialData)
  const [isSaving, setIsSaving] = useState(false)
  const [showPasteModal, setShowPasteModal] = useState(false)
  const [pasteColumn, setPasteColumn] = useState<typeof INPUT_COLUMNS[number]>("mac1")
  const [pasteText, setPasteText] = useState("")
  const [inputError, setInputError] = useState<string | null>(null)
  const [mobileDraft, setMobileDraft] = useState<MobileGradeDraft | null>(null)
  const [lastMobileCell, setLastMobileCell] = useState<MobileGradeCell | null>(null)
  const [mobileError, setMobileError] = useState<string | null>(null)
  const mobileField = useRef<HTMLInputElement>(null)
  const mobileGradeIdentity = useId()
  const mobileOrigin = useRef<HTMLButtonElement | null>(null)
  const gridRef = useRef<HTMLDivElement>(null)
  const lastPendingIndex = useRef(-1)
  const required = useMemo(() => showCompleteness ? requiredGradeComponents(componentesAtivos) : null, [showCompleteness, componentesAtivos])
  const completeness = useMemo(() => gradeCompleteness(data, showCompleteness ? componentesAtivos : undefined), [data, componentesAtivos, showCompleteness])
  const jumpToPending = () => {
    const next = completeness.indices.find(index => index > lastPendingIndex.current) ?? completeness.indices[0]
    if (next === undefined) return
    const target = Array.from(gridRef.current?.querySelectorAll<HTMLElement>('[data-grade-row="' + next + '"]') ?? []).find(element => element.getClientRects().length > 0)
    if (!target) return
    lastPendingIndex.current = next
    target.scrollIntoView({ block: "center" })
    target.focus({ preventScroll: true })
  }
  const navigation = usePortalDrawerNavigation()
  const drawerEmbedded = Boolean(navigation)
  const hasPendingGrades = data.some(row => row._status !== "synced")
  usePortalDrawerGuard(hasPendingGrades || Boolean(mobileDraft && mobileDraft.value !== mobileDraft.original) || (showPasteModal && Boolean(pasteText.trim())), isSaving)

  const gradeInputs = useMemo(() => {
    if (singleAssessment) return [{label:singleAssessment.label,key:singleAssessment.key,tipo:singleAssessment.label}]
    const configured = new Set((componentesAtivos ?? []).map((tipo) => tipo.toUpperCase()))
    const candidates: Array<{ label: string; key: typeof INPUT_COLUMNS[number]; tipo: string }> = [
      { label: "MAC", key: "mac1", tipo: "MAC" },
      { label: "NPP", key: "npp1", tipo: "NPP" },
      { label: "NPT", key: "npt1", tipo: "NPT" },
    ]
    if (!requiredGradeComponents(componentesAtivos)) return []
    return candidates.filter((item) =>
      configured.has(item.tipo) || (item.tipo === "NPT" && configured.has("PT"))
    )
  }, [componentesAtivos, singleAssessment])

  useEffect(() => {
    const first = gradeInputs[0]?.key
    if (first && !gradeInputs.some((item) => item.key === pasteColumn)) {
      setPasteColumn(first)
    }
  }, [gradeInputs, pasteColumn])

  const normalizedGrades = (rows: StudentGradeRow[]) => rows.map(({ id, mac1, npp1, npt1, is_isento }) =>
    ({ id, mac1, npp1, npt1, is_isento: Boolean(is_isento) }));
  useBalcaoDraftForm("grade", normalizedGrades(data), normalizedGrades(savedRows), { submitting: isSaving, enabled: !readOnly });

  const inputRefs = useRef<Record<string, HTMLInputElement | null>>({})
  const pendingIdsRef = useRef<Set<string>>(new Set())
  const inFlight = useRef<Promise<void> | null>(null)
  const saveTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const flushSaveRef = useRef<() => Promise<void>>(async () => undefined)

  useEffect(() => {
    setData(initialData)
    setSavedRows(initialData)
    dataRef.current = initialData
  }, [initialData])

  useEffect(() => {
    dataRef.current = data
  }, [data])

  const onDataChangeRef = useRef(onDataChange)

  useEffect(() => {
    onDataChangeRef.current = onDataChange
  }, [onDataChange])

  useEffect(() => {
    onDataChangeRef.current?.(data)
  }, [data])

  // Estatísticas em tempo real da turma
  const stats = useMemo(() => {
    let totalMT = 0
    let countMT = 0
    let aprovados = 0
    let reprovados = 0
    let lancados = 0

    for (const row of data) {
      const hasAny = deferredAverage ? typeof row.mac1 === "number" : row.mac1 !== null || row.npp1 !== null || row.npt1 !== null
      if (showCompleteness ? required && missingGradeComponents(row, required).length === 0 : hasAny) lancados++

      if (!deferredAverage && row.mt1 !== null && (!showCompleteness || (required && missingGradeComponents(row, required).length === 0))) {
        totalMT += row.mt1
        countMT++
        if (row.mt1 >= notaCorte) aprovados++
        else reprovados++
      }
    }

    const mediaTurma = countMT > 0 ? Number((totalMT / countMT).toFixed(1)) : null
    const percAprovados = countMT > 0 ? Math.round((aprovados / countMT) * 100) : 0

    return {
      total: data.length,
      lancados,
      mediaTurma,
      aprovados,
      reprovados,
      percAprovados,
    }
  }, [data, notaCorte, required, showCompleteness, deferredAverage])

  const flushSave = useCallback((): Promise<void> => {
    if (inFlight.current) return inFlight.current
    if (!onSave || pendingIdsRef.current.size === 0) return Promise.resolve()
    const drain = async () => {
      setIsSaving(true)
      try {
        // Serializar gravações evita que uma resposta antiga chegue depois de
        // uma edição mais recente e sobrescreva a nota nova no writer canónico.
        while (pendingIdsRef.current.size > 0) {
          const ids = new Set(pendingIdsRef.current)
          pendingIdsRef.current.clear()
          const payload = dataRef.current.filter((row) => ids.has(row.id))
          if (payload.length === 0) continue

          try {
            await onSave(payload)
            setSavedRows(previous => previous.map(row => payload.find(next => next.id === row.id) ?? row))
            setData((prev) =>
              prev.map((row) =>
                payload.includes(row)
                  ? {
                      ...row,
                      _status: "synced",
                    }
                  : row
              )
            )
          } catch (error) {
            setData((prev) =>
              prev.map((row) =>
                payload.includes(row)
                  ? {
                      ...row,
                      _status: "error",
                    }
                  : row
              )
            )
            onSaveError?.(error)
            throw error
          }
        }
      } finally {
        inFlight.current = null
        setIsSaving(false)
      }
    }
    inFlight.current = Promise.resolve().then(drain)
    return inFlight.current
  }, [onSave, onSaveError])

  useEffect(() => {
    flushSaveRef.current = flushSave
  }, [flushSave])

  const flushNow = useCallback(() => {
    if (saveTimeoutRef.current) {
      clearTimeout(saveTimeoutRef.current)
      saveTimeoutRef.current = null
    }
    void flushSaveRef.current().catch(() => undefined)
  }, [])

  useEffect(() => {
    if (!saveControl) return
    saveControl.current = async () => {
      for (const row of dataRef.current) {
        if (row._status === "error") pendingIdsRef.current.add(row.id)
      }
      await flushSaveRef.current()
    }
    return () => { saveControl.current = null }
  }, [saveControl])

  const scheduleSave = useCallback(() => {
    if (!onSave) return
    if (saveTimeoutRef.current) clearTimeout(saveTimeoutRef.current)
    saveTimeoutRef.current = setTimeout(() => {
      flushSave().catch(() => null)
    }, debounceMs)
  }, [debounceMs, flushSave, onSave])

  useEffect(() => {
    const timeoutRef = saveTimeoutRef
    const pendingRef = pendingIdsRef
    const flushRef = flushSaveRef
    return () => {
      if (timeoutRef.current) clearTimeout(timeoutRef.current)
      if (!drawerEmbedded && pendingRef.current.size > 0) {
        void flushRef.current().catch(() => undefined)
      }
    }
  }, [drawerEmbedded])

  const updateGrade = useCallback(
    (rowIndex: number, columnId: typeof INPUT_COLUMNS[number], value: string) => {
      if (readOnly || !gradeInputs.some(item=>item.key===columnId)) return
      let numericValue: number|null
      try {numericValue = strictRaw ? parseStoredGradeInput(value,notaMaxima) : clampNota(value, notaMaxima)} catch(error) {setInputError((error as Error).message);return}
      setInputError(null)
      const current = dataRef.current
      const target = current[rowIndex]
      if (!target || target[columnId] === numericValue) return

      const next = current.map((row, index) => {
        if (index !== rowIndex) return row
        const updatedRow = {
          ...row,
          [columnId]: numericValue,
          _status: "pending" as const,
        }
        updatedRow.mt1 = singleAssessment ? null : calculateMT(updatedRow, pesoPorTipo, componentesAtivos, averageMode)
        return updatedRow
      })

      dataRef.current = next
      setData(next)
      pendingIdsRef.current.add(target.id)
      scheduleSave()
    },
    [scheduleSave, pesoPorTipo, componentesAtivos, notaMaxima, averageMode, singleAssessment, strictRaw, readOnly, gradeInputs]
  )

  // Manipulador para colar lote do Excel/Sheets
  const handleBatchPaste = useCallback(
    (startRowIndex: number, columnId: typeof INPUT_COLUMNS[number], rawText: string) => {
      if (readOnly || !gradeInputs.some(item=>item.key===columnId)) return false
      const lines = rawText.split(/\r?\n/).map(line=>line.trim())
      // Empty cells occupy their original pupil's row; do not shift the roster.
      while(lines.length && !lines[lines.length-1]) lines.pop()
      if(!lines.length)return false
      const current = dataRef.current
      let values:(number|null)[]
      try {
        if(startRowIndex+lines.length>current.length)throw new Error("Existem mais notas do que alunos na grelha.")
        values=lines.map(line=>!line?null:strictRaw?parseStoredGradeInput(line,notaMaxima):clampNota(line,notaMaxima))
      } catch(error) {setInputError((error as Error).message);return false}
      setInputError(null)
      const next=current.map((row,index)=>{
        if(row.is_isento||index<startRowIndex||index>=startRowIndex+values.length)return row
        const numericValue=values[index-startRowIndex]
        if(numericValue===null||numericValue===row[columnId])return row
        const updatedRow={...row,[columnId]:numericValue,_status:"pending" as const}
        updatedRow.mt1=singleAssessment?null:calculateMT(updatedRow,pesoPorTipo,componentesAtivos,averageMode)
        pendingIdsRef.current.add(row.id)
        return updatedRow
      })

      dataRef.current = next
      setData(next)
      scheduleSave()
      return true
    },
    [pesoPorTipo, componentesAtivos, scheduleSave, notaMaxima, averageMode, singleAssessment, strictRaw, readOnly, gradeInputs]
  )

  const closePaste = () => {
    if (drawerEmbedded && pasteText.trim() && !window.confirm("Descartar valores ainda não aplicados?")) return
    setPasteText("")
    setShowPasteModal(false)
  }
  const handleApplyPasteModal = () => {
    if (!pasteText.trim()) return
    if (!handleBatchPaste(0, pasteColumn, pasteText)) return
    setPasteText("")
    setShowPasteModal(false)
  }

  const updateIsento = useCallback(
    (rowIndex: number, checked: boolean) => {
      if(readOnly)return
      const current = dataRef.current
      const target = current[rowIndex]
      if (!target) return

      const next = current.map((row, index) => {
        if (index !== rowIndex) return row
        return {
          ...row,
          is_isento: checked,
          mac1: checked ? null : row.mac1,
          npp1: checked ? null : row.npp1,
          npt1: checked ? null : row.npt1,
          mt1: checked ? null : row.mt1,
          _status: "pending" as const,
        }
      })

      dataRef.current = next
      setData(next)
      pendingIdsRef.current.add(target.id)
      scheduleSave()
    },
    [scheduleSave,readOnly]
  )

  const columnHelper = createColumnHelper<StudentGradeRow>()

  const columns = useMemo(
    () => [
      columnHelper.accessor("numero", {
        header: useOfficialRollNumber ? "Chamada" : "Nº",
        size: 40,
        cell: (info) => (
          <span className="font-mono text-muted-foreground text-xs font-bold">{useOfficialRollNumber ? info.row.original.callNumber ?? "—" : info.getValue()}</span>
        ),
      }),
      columnHelper.accessor("nome", {
        header: "Nome do Aluno",
        size: 240,
        cell: (info) => (
          <div className="flex items-center gap-2 text-left">
            <div className="w-6 h-6 rounded-full bg-emerald-100 text-emerald-800 text-[10px] font-black flex items-center justify-center shrink-0">
              {info.getValue().charAt(0)}
            </div>
            <span className="font-bold text-foreground text-xs truncate max-w-[200px]">{info.getValue()}</span>
          </div>
        ),
      }),
      ...(showIsento ? [
        columnHelper.accessor("is_isento", {
          header: "Isento?",
          size: 60,
          cell: (info: any) => (
            <div className="flex justify-center">
              <input
                type="checkbox"
                checked={!!info.getValue()}
                disabled={readOnly}
                onChange={(e) => updateIsento(info.row.index, e.target.checked)}
                className="rounded border-border text-klasse-gold focus:ring-klasse-gold disabled:cursor-not-allowed disabled:opacity-50"
                title="Marcar como isento neste trimestre"
              />
            </div>
          ),
        })
      ] : []),
      columnHelper.accessor("_status", {
        header: "Status",
        size: 70,
        cell: (info) => {
          const status = info.getValue()
          const mapped = status === "pending" ? "syncing" : status === "error" ? "error" : "synced"
          const missing = missingGradeComponents(info.row.original, required)
          return missing.length && status === "synced" ? <span className="text-xs font-semibold text-amber-700 dark:text-amber-300">{missing.length} em falta · guardado</span> : <SyncIndicator status={mapped} compact />
        },
      }),
      columnHelper.group({
        header: "Avaliação",
        columns: [
          ...gradeInputs.map((input, columnIndex) =>
            columnHelper.accessor(input.key, {
              header: input.label,
              size: 80,
              cell: ({ row, getValue }) => (
                <GradeInput
                  inputRef={(el) => {
                    inputRefs.current[`${row.index}-${columnIndex}`] = el
                  }}
                  disabled={!!row.original.is_isento}
                  readOnly={readOnly}
                  strictRaw={strictRaw}
                  notaMaxima={notaMaxima}
                  notaCorte={notaCorte}
                  value={getValue()}
                  missing={missingGradeComponents(row.original, required).some(code => code === input.tipo)}
                  onChange={(val) => updateGrade(row.index, input.key, val)}
                  onBatchPaste={(pasteText) => handleBatchPaste(row.index, input.key, pasteText)}
                  onFlush={flushNow}
                  onNavigate={(deltaRow, deltaCol) => {
                    const next = inputRefs.current[`${row.index + deltaRow}-${columnIndex + deltaCol}`]
                    if (next) {
                      next.focus()
                      next.select()
                    }
                  }}
                />
              ),
            })
          ),
          ...(!singleAssessment ? [columnHelper.accessor("mt1", {
            header: averageLabel,
            size: 80,
            cell: (info) => {
              if (deferredAverage) return <span className="text-xs text-muted-foreground">A calcular</span>
              const val = info.getValue()
              if (val === null) return <span className="text-muted-foreground/60 font-bold">—</span>
              if (showCompleteness && (!required || missingGradeComponents(info.row.original, required).length)) return <span className="inline-flex flex-col text-xs font-semibold text-amber-700 dark:text-amber-300"><span>{val}</span><span>Provisória</span></span>

              let style = "text-foreground bg-muted"
              if (val >= notaMaxima * 0.7) style = "text-emerald-700 bg-emerald-50 border border-emerald-200/80"
              else if (val >= notaCorte) style = "text-amber-800 bg-amber-50 border border-amber-200/80"
              else if (val >= notaCorte * 0.8) style = "text-orange-800 bg-orange-50 border border-orange-200/80"
              else style = "text-rose-700 bg-rose-50 border border-rose-200/80"

              return (
                <span className={`inline-block w-12 py-1 rounded-lg text-xs font-black shadow-2xs ${style}`}>
                  {val}
                </span>
              )
            },
          })] : []),
        ],
      }),
    ],
    [flushNow, gradeInputs, handleBatchPaste, notaCorte, notaMaxima, readOnly, showIsento, updateGrade, updateIsento, required, showCompleteness, averageLabel, deferredAverage, singleAssessment, strictRaw, useOfficialRollNumber]
  )

  const table = useReactTable({
    data,
    columns,
    getCoreRowModel: getCoreRowModel(),
  })

  const activeMobileRow = mobileDraft ? data.find(row => row.id === mobileDraft.studentId && !row.is_isento) : undefined
  const activeMobileColumn = mobileDraft ? gradeInputs.find(item => item.key === mobileDraft.column) : undefined
  const mobileCells = useMemo<MobileGradeCell[]>(() => mobileSequential && !readOnly
    ? data.flatMap(row => row.is_isento ? [] : gradeInputs.map(item => ({ studentId: row.id, column: item.key }))) : [],
    [data, gradeInputs, mobileSequential, readOnly])
  const mobileIndex = mobileDraft
    ? mobileCells.findIndex(cell => cell.studentId === mobileDraft.studentId && cell.column === mobileDraft.column) : -1
  const nextMobileCell = mobileIndex >= 0 ? mobileCells[mobileIndex + 1] : undefined
  const mobileProgress = useMemo(() => {
    const eligible = (confirmedProgressRows ?? savedRows).filter(row => !row.is_isento)
    const progress = gradeCompleteness(eligible, componentesAtivos)
    return { total: eligible.length, complete: progress.known ? eligible.length - progress.incomplete : 0 }
  }, [confirmedProgressRows, savedRows, componentesAtivos])
  const firstIncompleteMobileCell = useMemo(() => {
    if (!mobileSequential || readOnly) return undefined
    for (const row of data) {
      if (row.is_isento) continue
      const item = gradeInputs.find(field => row[field.key] == null)
      if (item) return { studentId: row.id, column: item.key }
    }
  }, [data, gradeInputs, mobileSequential, readOnly])
  const resumeMobileCell = lastMobileCell && mobileCells.some(cell => cell.studentId === lastMobileCell.studentId && cell.column === lastMobileCell.column) ? lastMobileCell : null
  const resumeMobileRow = resumeMobileCell ? data.find(row => row.id === resumeMobileCell.studentId) : null
  const resumeMobileColumn = resumeMobileCell ? gradeInputs.find(item => item.key === resumeMobileCell.column) : null
  const activateMobileCell = (target: MobileGradeCell, origin?: HTMLButtonElement) => {
    const row = dataRef.current.find(item => item.id === target.studentId && !item.is_isento)
    if (readOnly || !row || !gradeInputs.some(item => item.key === target.column)) return
    const value = row[target.column] == null ? "" : String(row[target.column])
    onMobileEditStart?.()
    if (origin) mobileOrigin.current = origin
    // Keep the current DOM input and do not re-focus it when it is already active.
    // The initial mount still happens in the gesture so iOS can open the keyboard.
    flushSync(() => {
      setMobileError(null)
      setMobileDraft({ ...target, value, original: value })
    })
    const input = mobileField.current
    if (input) {
      if (input.ownerDocument.activeElement !== input) input.focus({ preventScroll: true })
      input.setSelectionRange(0, input.value.length)
    }
  }
  const commitMobile = () => {
    if (!mobileDraft || readOnly || !activeMobileRow || !activeMobileColumn) return false
    if (mobileDraft.value === mobileDraft.original) return true
    const rowIndex = dataRef.current.findIndex(row => row.id === mobileDraft.studentId && !row.is_isento)
    if (rowIndex < 0) return false
    try {
      const parsed = parseStoredGradeInput(mobileDraft.value, notaMaxima)
      updateGrade(rowIndex, mobileDraft.column, parsed == null ? "" : String(parsed))
      setMobileError(null)
      setMobileDraft(current => current ? { ...current, original: current.value } : current)
      flushNow()
      return true
    } catch (error) {
      setMobileError((error as Error).message)
      return false
    }
  }
  // A tap on a different grade must not blur the only native input before click.
  const preserveMobileFocus = (event: React.PointerEvent<HTMLButtonElement> | React.MouseEvent<HTMLButtonElement>) => {
    const input = mobileField.current
    if (input && input.ownerDocument.activeElement === input) event.preventDefault()
  }
  const openMobileCell = (target: MobileGradeCell, origin?: HTMLButtonElement) => {
    if (mobileDraft && !commitMobile()) { mobileField.current?.focus(); return }
    activateMobileCell(target, origin)
  }
  const closeMobile = () => {
    const returnTarget = gridRef.current?.querySelector<HTMLButtonElement>('[data-mobile-grade-cell][aria-pressed="true"]') ?? mobileOrigin.current
    flushSync(() => {
      if (mobileDraft) setLastMobileCell({studentId:mobileDraft.studentId,column:mobileDraft.column})
      setMobileDraft(null)
      setMobileError(null)
    })
    returnTarget?.focus({ preventScroll: true })
    returnTarget?.scrollIntoView({ block: "nearest", inline: "nearest" })
  }
  const stepMobile = (target?: MobileGradeCell) => {
    if (!commitMobile()) { mobileField.current?.focus(); return }
    if (target) activateMobileCell(target)
    else closeMobile()
  }
  const activeMobileStudentId = activeMobileRow?.id
  // Stepping changes the active cell without scrolling the page or the drawer.

  const hasSaveError = data.some((row) => row._status === "error")
  const hasPendingSave = data.some((row) => row._status === "pending")
  const savingIndicator = isSaving || hasPendingSave
    ? { label: "A guardar…", icon: <Loader2 className="w-3.5 h-3.5 motion-safe:animate-spin" />, tone: "text-amber-600 bg-amber-50 border-amber-200" }
    : hasSaveError
      ? { label: "Falha ao guardar", icon: <AlertCircle className="w-3.5 h-3.5" />, tone: "text-red-700 bg-red-50 border-red-200" }
      : { label: "Guardado", icon: <CheckCircle2 className="w-3.5 h-3.5" />, tone: "text-emerald-700 bg-emerald-50 border-emerald-200" }

  const compactMobileEditor = mobileSequential && !readOnly && gradeInputs.length > 0
  const classSummary = singleAssessment ? null : !studentMode && deferredAverage ? <div className="rounded-xl border border-border bg-card p-4 text-sm text-muted-foreground"><span className="font-semibold text-foreground">{stats.lancados} / {stats.total} alunos com notas registadas.</span> A média do terceiro trimestre é calculada com as notas dos trimestres anteriores.</div> : !studentMode ? <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div className="rounded-xl border border-border bg-card p-4">
          <div className="flex items-center justify-between text-muted-foreground">
            <span className="text-xs font-medium">{showCompleteness ? "Média dos completos" : "Média da Turma"}</span>
            <TrendingUp size={16} className="text-emerald-600" />
          </div>
          <p className="text-xl font-semibold tabular-nums text-foreground mt-1">
            {stats.mediaTurma !== null ? `${stats.mediaTurma} / ${notaMaxima}` : "—"}
          </p>
        </div>

        <div className="rounded-xl border border-border bg-card p-4">
          <div className="flex items-center justify-between text-muted-foreground">
            <span className="text-xs font-medium">{`Aprovados (≥${notaCorte})`}</span>
            <CheckCircle size={16} className="text-emerald-600" />
          </div>
          <div className="flex items-baseline gap-2 mt-1">
            <span className="text-xl font-semibold tabular-nums text-emerald-700">{stats.aprovados}</span>
            <span className="text-xs font-bold text-muted-foreground">({stats.percAprovados}%)</span>
          </div>
        </div>

        <div className="rounded-xl border border-border bg-card p-4">
          <div className="flex items-center justify-between text-muted-foreground">
            <span className="text-xs font-medium">{`Em risco (<${notaCorte})`}</span>
            <AlertCircle size={16} className="text-rose-500" />
          </div>
          <p className="text-xl font-black text-rose-600 mt-1">
            {stats.reprovados}
          </p>
        </div>

        <div className="rounded-xl border border-border bg-card p-4">
          <div className="flex items-center justify-between text-muted-foreground">
            <span className="text-xs font-medium">{showCompleteness ? "Alunos completos" : "Lançamentos"}</span>
            <Users size={16} className="text-muted-foreground" />
          </div>
          <p className="text-xl font-semibold tabular-nums text-foreground mt-1">
            {stats.lancados} <span className="text-xs font-bold text-muted-foreground">/ {stats.total}</span>
          </p>
        </div>
      </div> : null

  if (studentMode && data[0]) {
    const row = data[0]
    return (
      <div className="rounded-xl border border-border bg-card">
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border px-4 py-3">
          <div>
            <h3 className="text-sm font-semibold text-foreground">{title}</h3>
            {subtitle ? <p className="mt-0.5 text-xs text-muted-foreground">{subtitle}</p> : null}
          </div>
          <MotionFeedback label={savingIndicator.label} icon={savingIndicator.icon} className={savingIndicator.tone} />
        </div>

        <div className="space-y-4 p-4">
          {showIsento ? (
            <label className="flex items-center justify-between gap-4 rounded-xl border border-border bg-muted px-3.5 py-3">
              <div>
                <p className="text-sm font-bold text-foreground">Isento neste trimestre</p>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  Use apenas quando o aluno estiver formalmente isento da avaliação.
                </p>
              </div>
              <input
                type="checkbox"
                checked={!!row.is_isento}
                disabled={readOnly}
                onChange={(event) => updateIsento(0, event.target.checked)}
                className="h-4 w-4 rounded border-border text-klasse-gold focus:ring-klasse-gold disabled:cursor-not-allowed disabled:opacity-50"
              />
            </label>
          ) : null}

          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {gradeInputs.map((item) => (
              <div key={item.key} className="rounded-xl border border-border bg-card p-3">
                <p className="text-xs font-medium text-muted-foreground">
                  {item.label}
                </p>
                <div className="mt-2">
                  <GradeInput
                    inputRef={() => null}
                    disabled={!!row.is_isento}
                    readOnly={readOnly}
                  strictRaw={strictRaw}
                    notaMaxima={notaMaxima}
                    notaCorte={notaCorte}
                    value={row[item.key]}
                    onChange={(value) => updateGrade(0, item.key, value)}
                    onFlush={flushNow}
                    onNavigate={() => null}
                  />
                </div>
              </div>
            ))}

            {!singleAssessment && <div className="rounded-xl border border-border bg-muted p-3">
              <p className="text-xs font-medium text-muted-foreground">
                {averageLabel}
              </p>
              <p className="mt-2 text-xl font-semibold tabular-nums text-foreground">
                {deferredAverage ? "A calcular" : row.mt1 ?? "—"}
                {!deferredAverage && row.mt1 !== null ? <span className="ml-1 text-xs font-bold text-muted-foreground">/ {notaMaxima}</span> : null}
              </p>
            </div>}
          </div>

          <p className="text-xs text-muted-foreground">
            {readOnly
              ? "Ano letivo anterior: consulta apenas."
              : "As alterações são guardadas automaticamente."}
          </p>
        </div>
      </div>
    )
  }

  return (
    <div ref={gridRef} className="space-y-4">
      {inputError && <p role="alert" className="rounded-xl border border-red-200 p-3 text-sm text-red-700">{inputError}</p>}
      {!singleAssessment && !requiredGradeComponents(componentesAtivos) && <p role="status" className="rounded-xl border border-border p-3 text-sm">Componentes de avaliação indisponíveis. Actualize a pauta.</p>}
      {/* BARRA DE ESTATÍSTICAS EM TEMPO REAL DA TURMA */}
      {compactMobileEditor ? <div className="hidden md:block">{classSummary}</div> : classSummary}

      {showCompleteness && <div className={`${compactMobileEditor && completeness.known ? "hidden md:flex" : "flex"} flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-card px-3 py-2.5`} aria-live="polite">
        <div className="min-w-0">
          <p className="text-sm font-semibold text-foreground">{!completeness.known ? "Componentes por confirmar" : completeness.missing ? completeness.missing + " notas em falta · " + completeness.incomplete + " alunos" : "Todos os componentes preenchidos"}</p>
          {completeness.known && completeness.missing > 0 && <p className="text-xs text-muted-foreground">{Object.entries(completeness.byComponent).map(([code, count]) => code + ": " + count).join(" · ")} · médias incompletas são provisórias.</p>}
        </div>
        {completeness.missing > 0 && <button type="button" onClick={jumpToPending} className="inline-flex items-center gap-2 rounded-xl border border-border bg-card px-3 py-2 text-xs font-semibold text-foreground hover:bg-muted"><AlertCircle size={16} className="text-amber-700 dark:text-amber-300" /> Próxima pendência</button>}
      </div>}

      {/* CONTAINER DA GRELHA PRINCIPAL */}
      <div className={`bg-card rounded-xl border border-border shadow-sm ${compactMobileEditor ? "md:overflow-hidden" : "overflow-hidden"}`}>
        {/* HEADER DA GRELHA */}
        <div className="rounded-t-xl p-3 md:p-4 border-b border-border bg-muted/80 flex flex-wrap justify-between items-center gap-2 md:gap-3">
          <div>
            <h3 className="text-sm font-semibold text-foreground uppercase tracking-tight">{title}</h3>
            {subtitle ? <p className="text-xs font-medium text-muted-foreground">{subtitle}</p> : null}
          </div>

          <div className="flex items-center gap-2">
            {!studentMode && !readOnly ? <button
              type="button"
              onClick={() => setShowPasteModal(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-border bg-card hover:bg-muted text-foreground text-xs font-bold shadow-2xs transition-all active:scale-95 cursor-pointer"
            >
              <Clipboard size={14} className="text-emerald-600" />
              <span>Colar Coluna do Excel</span>
            </button> : null}

            <span className={compactMobileEditor ? "hidden md:inline-flex" : "inline-flex"}><MotionFeedback label={savingIndicator.label} icon={savingIndicator.icon} className={savingIndicator.tone} /></span>
          </div>
        </div>

        {/* MODAL DE COLAR DO EXCEL */}
        {showPasteModal && (
          <div className={drawerEmbedded ? "border-b border-border bg-muted/40 p-3" : "fixed inset-0 z-50 flex items-center justify-center bg-klasse-dark/60 backdrop-blur-xs p-4"}>
            <div role={drawerEmbedded ? "region" : undefined} aria-label={drawerEmbedded ? "Colar coluna do Excel" : undefined} className={drawerEmbedded ? "w-full min-w-0 space-y-4 rounded-xl border border-border bg-card p-3" : "w-full max-w-lg rounded-2xl bg-card p-6 shadow-2xl space-y-4 border border-border animate-in fade-in zoom-in-95 duration-200"}>
              <div className="flex items-center justify-between border-b border-border pb-3">
                <div className="flex items-center gap-2">
                  <Clipboard className="text-emerald-600" size={20} />
                  <h3 className="text-base font-black text-foreground">Colar Coluna do Excel / Sheets</h3>
                </div>
                <button
                  onClick={closePaste}
                  className="text-muted-foreground hover:text-muted-foreground text-sm font-bold"
                >
                  ✕
                </button>
              </div>

              <div className="space-y-3">
                <div>
                  <label className="block text-xs font-black uppercase text-muted-foreground mb-1">Selecione o Componente</label>
                  <select
                    value={pasteColumn}
                    onChange={(e) => setPasteColumn(e.target.value as any)}
                    className="w-full rounded-xl border border-border px-3 py-2 text-xs font-bold text-foreground"
                  >
                    {gradeInputs.map((item) => (
                      <option key={item.key} value={item.key}>{item.label}</option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-black uppercase text-muted-foreground mb-1">Cole aqui os valores (1 por linha)</label>
                  <textarea
                    rows={6}
                    value={pasteText}
                    onChange={(e) => setPasteText(e.target.value)}
                    placeholder="Cole as notas copiadas do Excel (ex: 14.5, 12, 16.0)..."
                    className="w-full rounded-xl border border-border p-3 text-xs font-mono text-foreground outline-none focus:border-klasse-gold focus:ring-4 focus:ring-klasse-gold/20"
                  />
                  <p className="text-[10px] text-muted-foreground mt-1">
                    {strictRaw ? `Introduza notas de 0 a ${notaMaxima}, com até duas casas decimais. Células vazias mantêm a nota existente.` : notaMaxima === 20 ? 'Valores como "145" serão corrigidos automaticamente para 14,5 (escala de 0 a 20).' : `A escala desta turma é de 0 a ${notaMaxima}.`}
                  </p>
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={closePaste}
                  className="px-4 py-2 rounded-xl text-xs font-bold text-muted-foreground bg-muted hover:bg-muted-foreground/20"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  onClick={handleApplyPasteModal}
                  disabled={!pasteText.trim()}
                  className="klasse-portal-cta px-4 py-2 rounded-xl text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50"
                >
                  Preencher Grelha
                </button>
              </div>
            </div>
          </div>
        )}

        {/* VISÃO MOBILE DE CARDS */}
        <div className={compact ? "block" : "block md:hidden"}>
          {compactMobileEditor && (
            <div className="klasse-academic-mobile sticky top-0 z-10 space-y-2 border-b border-border bg-card px-3 py-2 md:hidden">
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-semibold text-foreground">{mobileProgress.complete} de {mobileProgress.total} alunos completos</span>
                {mobileOffline ? <span className="text-xs text-muted-foreground">Sem ligação</span> : <MotionFeedback
                  label={savingIndicator.label}
                  icon={savingIndicator.icon} className={savingIndicator.tone} />}
              </div>
              <div role="progressbar" aria-label="Alunos com notas guardadas" aria-valuemin={0}
                aria-valuemax={mobileProgress.total || 1} aria-valuenow={mobileProgress.complete}
                aria-valuetext={`${mobileProgress.complete} de ${mobileProgress.total} alunos completos`}
                className="h-1.5 overflow-hidden rounded-full bg-muted">
                <div className="h-full rounded-full bg-klasse-green motion-safe:transition-[width] motion-safe:duration-200"
                  style={{ width: `${mobileProgress.total ? 100 * mobileProgress.complete / mobileProgress.total : 0}%` }} />
              </div>
              {activeMobileRow && activeMobileColumn && mobileDraft ? (
                <section aria-label="Editor de nota" className="space-y-1 rounded-xl border border-border bg-background p-2">
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <p id={mobileGradeIdentity} className="h-10 overflow-y-auto break-words text-sm font-semibold leading-5" aria-live="polite" aria-atomic="true">{activeMobileRow.nome} · {activeMobileColumn.label}</p>
                    </div>
                    <button type="button" onPointerDown={preserveMobileFocus} onMouseDown={preserveMobileFocus} onClick={()=>stepMobile()}
                      className="min-h-11 shrink-0 px-2 text-xs font-semibold text-muted-foreground">Ver turma</button>
                  </div>
                  <div role="group" aria-label="Notas do aluno" className="grid gap-1"
                    style={{gridTemplateColumns:`repeat(${Math.min(3,gradeInputs.length + (singleAssessment ? 0 : 1))},minmax(0,1fr))`}}>
                    {gradeInputs.map(item => (
                      <button key={item.key} type="button"
                        aria-label={`Editar ${item.label} de ${activeMobileRow.nome}`}
                        aria-describedby={`${mobileGradeIdentity}-${item.key}`}
                        aria-pressed={mobileDraft.column === item.key}
                        onPointerDown={preserveMobileFocus} onMouseDown={preserveMobileFocus}
                        onClick={()=>stepMobile({studentId:activeMobileRow.id,column:item.key})}
                        className="flex min-h-11 min-w-0 items-center justify-between gap-1 rounded-lg border border-border bg-card px-2 text-xs font-semibold aria-pressed:border-primary aria-pressed:bg-primary/10">
                        <span className="text-muted-foreground">{item.label}</span>
                        <span id={`${mobileGradeIdentity}-${item.key}`} className="tabular-nums">{activeMobileRow[item.key] ?? "—"}</span>
                      </button>
                    ))}
                    {!singleAssessment && (
                      <div className="flex min-h-11 min-w-0 items-center justify-between gap-1 rounded-lg border border-border bg-muted px-2 text-xs font-semibold">
                        <span className="text-muted-foreground">{averageLabel}</span>
                        <span className="tabular-nums">{deferredAverage ? "A calcular" : activeMobileRow.mt1 ?? "—"}</span>
                        {!deferredAverage && showCompleteness && activeMobileRow.mt1 !== null && (!required || missingGradeComponents(activeMobileRow, required).length > 0) && (
                          <abbr title="Média provisória" aria-label="Média provisória" className="shrink-0 text-[10px] text-amber-700 no-underline dark:text-amber-300">Prov.</abbr>
                        )}
                      </div>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    <input ref={mobileField} type="text" inputMode="decimal" value={mobileDraft.value}
                      aria-label="Nota em edição" aria-describedby={mobileGradeIdentity} aria-invalid={Boolean(mobileError)}
                      enterKeyHint={nextMobileCell ? "next" : "done"}
                      onChange={event=>{setMobileError(null);setMobileDraft({...mobileDraft,value:event.target.value})}}
                      onBlur={()=>{commitMobile()}}
                      onPaste={event=>{
                        const value=event.clipboardData.getData("text")
                        if (!value.includes("\n") && !value.includes("\t")) return
                        event.preventDefault()
                        if (!commitMobile()) return
                        const rowIndex=dataRef.current.findIndex(row=>row.id===mobileDraft.studentId)
                        if (rowIndex<0) return
                        handleBatchPaste(rowIndex,mobileDraft.column,value)
                        activateMobileCell(mobileDraft)
                      }}
                      onKeyDown={event=>{
                        if(event.key==="Escape"){event.preventDefault();event.stopPropagation();closeMobile()}
                        if(event.key==="Enter"&&!event.nativeEvent.isComposing){event.preventDefault();stepMobile(nextMobileCell)}
                      }}
                      className="min-h-12 min-w-0 flex-1 rounded-xl border border-border bg-card px-3 text-lg font-semibold outline-none focus:ring-2 focus:ring-ring"
                    />
                    <button type="button" onPointerDown={preserveMobileFocus} onMouseDown={preserveMobileFocus} onClick={()=>stepMobile(nextMobileCell)}
                      className="min-h-12 shrink-0 rounded-xl bg-primary px-4 text-sm font-semibold text-primary-foreground">{nextMobileCell ? "Seguinte" : "Guardar"}</button>
                  </div>
                  {mobileError && <p role="alert" className="text-sm text-destructive">{mobileError}</p>}
                </section>
              ) : resumeMobileCell && resumeMobileRow && resumeMobileColumn ? (
                <button type="button" onClick={event=>openMobileCell(resumeMobileCell,event.currentTarget)}
                  className="min-h-11 rounded-xl border border-border px-3 text-left text-sm font-semibold">
                  Retomar {resumeMobileRow.nome} · {resumeMobileColumn.label}
                </button>
              ) : firstIncompleteMobileCell && (
                <button type="button" onClick={event=>openMobileCell(firstIncompleteMobileCell,event.currentTarget)}
                  className="min-h-11 rounded-xl border border-border px-3 text-sm font-semibold">Próximo por completar</button>
              )}
            </div>
          )}
          <div data-mobile-grade-roster className={compactMobileEditor && activeMobileStudentId ? "invisible divide-y divide-border md:visible" : "divide-y divide-border"}>
            {table.getRowModel().rows.map((row) => {
              const isHighlighted = highlightId && row.original.id === highlightId
              return (
                <div
                  key={row.id}
                  data-grade-row={row.index}
                  data-mobile-row-active={activeMobileStudentId === row.original.id ? "true" : undefined}
                  tabIndex={-1}
                  className={`${compactMobileEditor ? "px-3 py-2.5 md:p-4" : "p-4"} ${isHighlighted ? "bg-emerald-50/60" : "bg-card"} ${compactMobileEditor && !activeMobileStudentId && resumeMobileRow?.id === row.original.id ? "ring-1 ring-inset ring-primary md:ring-0" : ""}`}
                >
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-muted-foreground text-xs font-bold">{useOfficialRollNumber ? `Chamada ${row.original.callNumber ?? "—"}` : `Nº ${row.original.numero}`}</span>
                      <p className="text-sm font-bold text-foreground">{row.original.nome}</p>
                    </div>
                    {row.original._status === "synced" && missingGradeComponents(row.original, required).length > 0 ? <span className="text-xs font-semibold text-amber-700 dark:text-amber-300">Incompleto · guardado</span> : <SyncIndicator
                      status={row.original._status === "pending" ? "syncing" : row.original._status}
                      compact
                    />}
                  </div>

                  {showIsento && (
                    <label className="mt-3 flex items-center gap-2 text-xs font-semibold text-muted-foreground">
                      <input
                        type="checkbox"
                        checked={!!row.original.is_isento}
                        disabled={readOnly}
                        onChange={(e) => updateIsento(row.index, e.target.checked)}
                        className="rounded border-border text-klasse-gold focus:ring-klasse-gold disabled:cursor-not-allowed disabled:opacity-50"
                      />
                      Isento neste trimestre
                    </label>
                  )}

                  <div className={compactMobileEditor ? `mt-2 grid ${gradeInputs.length === 2 && !singleAssessment ? "grid-cols-3" : "grid-cols-2"} gap-2 md:mt-4 md:grid-cols-2 md:gap-3` : "mt-4 grid grid-cols-2 gap-3"}>
                    {gradeInputs.map((item) => (
                      <div key={item.label} className={compactMobileEditor ? "min-w-0 rounded-lg border border-border bg-muted px-1.5 py-1 md:rounded-xl md:p-2.5" : "rounded-xl border border-border bg-muted p-2.5"}>
                        <p className="text-[10px] font-black uppercase text-muted-foreground">{item.label}</p>
                        {mobileSequential && <button type="button"
                          data-mobile-grade-cell
                          aria-label={`Editar ${item.label} de ${row.original.nome}`}
                          aria-pressed={mobileDraft?.studentId === row.original.id && mobileDraft?.column === item.key}
                          disabled={readOnly || row.original.is_isento}
                          onPointerDown={preserveMobileFocus} onMouseDown={preserveMobileFocus}
                          onClick={event=>openMobileCell({studentId:row.original.id,column:item.key},event.currentTarget)}
                          className="mt-1.5 min-h-11 w-full rounded-lg border border-border bg-card px-2 text-base font-semibold aria-pressed:ring-2 aria-pressed:ring-primary motion-safe:transition-colors md:hidden"
                        >{row.original.is_isento ? "Isento" : row.original[item.key] ?? "—"}</button>}
                        <div className={mobileSequential ? "mt-1.5 hidden md:block" : "mt-1.5"}>
                          <GradeInput
                            inputRef={() => null}
                            disabled={!!row.original.is_isento}
                            readOnly={readOnly}
                  strictRaw={strictRaw}
                            notaMaxima={notaMaxima}
                            notaCorte={notaCorte}
                            value={row.original[item.key]}
                            missing={missingGradeComponents(row.original, required).some(code => code === item.tipo)}
                            onChange={(val) => updateGrade(row.index, item.key, val)}
                            onBatchPaste={(pText) => handleBatchPaste(row.index, item.key, pText)}
                            onFlush={flushNow}
                            onNavigate={() => null}
                          />
                        </div>
                      </div>
                    ))}
                    {!singleAssessment && <div className={compactMobileEditor ? "min-w-0 rounded-lg border border-border bg-card px-1.5 py-1 text-center md:rounded-xl md:p-2.5" : "rounded-xl border border-border bg-card p-2.5 text-center"}>
                      <p className="text-[10px] font-black uppercase text-muted-foreground">{averageLabel}</p>
                      <div className="mt-1.5 text-base font-black text-foreground">
                        {deferredAverage ? "A calcular" : row.original.mt1 ?? "—"}
                      </div>
                      {!deferredAverage && showCompleteness && row.original.mt1 !== null && (!required || missingGradeComponents(row.original, required).length > 0) && <p className="text-xs font-semibold text-amber-700 dark:text-amber-300">Provisória</p>}
                    </div>}
                  </div>
                </div>
              )
            })}
          </div>
        </div>

        {compactMobileEditor && !singleAssessment && (
          <details className="border-t border-border px-3 md:hidden">
            <summary className="cursor-pointer py-3 text-sm font-semibold">Resumo da turma</summary>
            <div className="pb-3">{classSummary}</div>
          </details>
        )}

        {/* TABELA DESKTOP COM NAVEGAÇÃO E CORES VIVAS */}
        <div className={compact ? "hidden" : "hidden md:block overflow-x-auto"}>
          <table className="w-full text-sm text-left border-collapse">
            <thead className="bg-muted/80 text-muted-foreground font-black uppercase text-[11px] tracking-wider border-b border-border">
              {table.getHeaderGroups().map((headerGroup) => (
                <tr key={headerGroup.id}>
                  {headerGroup.headers.map((header) => (
                    <th
                      key={header.id}
                      colSpan={header.colSpan}
                      className="px-3 py-3 border-r border-border last:border-r-0 text-center"
                      style={{ width: header.getSize() }}
                    >
                      {flexRender(header.column.columnDef.header, header.getContext())}
                    </th>
                  ))}
                </tr>
              ))}
            </thead>
            <tbody className="divide-y divide-border">
              {table.getRowModel().rows.map((row) => (
                <tr
                  key={row.id}
                  data-grade-row={row.index}
                  tabIndex={-1}
                  className={`hover:bg-muted/80 transition-colors ${
                    highlightId && row.original.id === highlightId ? "bg-emerald-50/60" : ""
                  }`}
                >
                  {row.getVisibleCells().map((cell) => (
                    <td key={cell.id} className="px-3 py-2 border-r border-border last:border-r-0 text-center">
                      {flexRender(cell.column.columnDef.cell, cell.getContext())}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      {showCompleteness && completeness.missing > 0 && <button type="button" onClick={jumpToPending} className="inline-flex items-center gap-2 rounded-xl border border-border bg-card px-3 py-2 text-sm font-semibold text-foreground hover:bg-muted"><AlertCircle size={16} className="text-amber-700 dark:text-amber-300" /> Próxima pendência</button>}
    </div>
  )
}

const GradeInput = ({
  value,
  onChange,
  onBatchPaste,
  inputRef,
  onNavigate,
  onFlush,
  disabled = false,
  readOnly = false,
  strictRaw = false,
  notaMaxima = 20,
  notaCorte = 10,
  missing = false,
}: {
  value: number | null
  onChange: (v: string) => void
  onBatchPaste?: (pasteText: string) => void
  inputRef: (el: HTMLInputElement | null) => void
  onNavigate: (deltaRow: number, deltaCol: number) => void
  onFlush?: () => void
  disabled?: boolean
  readOnly?: boolean
  notaMaxima?: number
  notaCorte?: number
  missing?: boolean
  strictRaw?: boolean
}) => {
  const [draft, setDraft] = useState(value === null ? "" : String(value))
  const [invalid, setInvalid] = useState<string | null>(null)
  const isFocusedRef = useRef(false)

  useEffect(() => {
    if (isFocusedRef.current || invalid) return
    if (value === null && draft !== "") return
    setDraft(value === null ? "" : String(value))
  }, [value, draft, invalid])

  const commitValue = (rawValue?: string) => {
    try {
      const normalized = strictRaw ? parseStoredGradeInput(rawValue ?? draft,notaMaxima) : clampNota(rawValue ?? draft,notaMaxima)
      const nextDraft = normalized === null ? "" : String(normalized)
      setInvalid(null);setDraft(nextDraft);onChange(nextDraft)
    } catch(error) {setInvalid((error as Error).message)}
  }

  // Estilização por faixa de nota pedagógica (0 a 20)
  let gradeStyle = "bg-muted text-foreground border-border"
  if (disabled) {
    gradeStyle = "bg-muted text-muted-foreground border-dashed text-[10px]"
  } else if (readOnly) {
    gradeStyle = "bg-muted text-foreground border-border"
  } else if (missing) {
    gradeStyle = "bg-amber-50 text-amber-800 border-amber-400 dark:bg-amber-950/30 dark:text-amber-300"
  } else if (value !== null) {
    if (value >= notaMaxima * 0.7) gradeStyle = "bg-emerald-50 text-emerald-800 border-emerald-300 font-black"
    else if (value >= notaCorte) gradeStyle = "bg-amber-50 text-amber-800 border-amber-300 font-extrabold"
    else if (value >= notaCorte * 0.8) gradeStyle = "bg-orange-50 text-orange-800 border-orange-300 font-extrabold"
    else gradeStyle = "bg-rose-50 text-rose-700 border-rose-300 font-extrabold"
  }

  return (
    <input
      ref={inputRef}
      type="text"
      inputMode="decimal"
      value={disabled ? "ISENTO" : draft}
      disabled={disabled || readOnly}
      onFocus={() => {
        isFocusedRef.current = true
      }}
      onBlur={(e) => {
        isFocusedRef.current = false
        if (disabled || readOnly) return
        const raw = e.currentTarget.value
        commitValue(raw)
        onFlush?.()
      }}
      onChange={(e) => {
        if (disabled || readOnly) return
        setInvalid(null);setDraft(e.target.value)
      }}
      onPaste={(e) => {
        if (disabled || readOnly || !onBatchPaste) return
        const pasteData = e.clipboardData.getData("text")
        if (pasteData && (pasteData.includes("\n") || pasteData.includes("\t"))) {
          e.preventDefault()
          onBatchPaste(pasteData)
        }
      }}
      onKeyDown={(e) => {
        if (["ArrowDown", "ArrowUp", "ArrowLeft", "ArrowRight", "Enter"].includes(e.key)) {
          e.preventDefault()
        }
        if (e.key === "ArrowDown" || e.key === "Enter") {
          if (!disabled && !readOnly) commitValue((e.currentTarget as HTMLInputElement).value)
          onNavigate(1, 0)
        }
        if (e.key === "ArrowUp") {
          if (!disabled && !readOnly) commitValue((e.currentTarget as HTMLInputElement).value)
          onNavigate(-1, 0)
        }
        if (e.key === "ArrowLeft") {
          if (!disabled && !readOnly) commitValue((e.currentTarget as HTMLInputElement).value)
          onNavigate(0, -1)
        }
        if (e.key === "ArrowRight") {
          if (!disabled && !readOnly) commitValue((e.currentTarget as HTMLInputElement).value)
          onNavigate(0, 1)
        }
      }}
      className={`w-full h-11 md:h-8 text-center rounded-xl border text-xs font-extrabold outline-none focus:ring-4 focus:ring-klasse-gold/20 focus:border-klasse-gold transition-all shadow-2xs ${invalid ? "border-red-600 bg-red-50 text-red-800" : gradeStyle}`}
      aria-invalid={Boolean(invalid)}
      title={invalid??undefined}
      aria-label={invalid??(missing ? "Nota obrigatória em falta" : undefined)}
      placeholder={disabled ? "" : missing ? "Em falta" : "-"}
    />
  )
}
