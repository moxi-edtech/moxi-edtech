"use client"

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useReducer,
  useRef,
  useState,
} from "react"
import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Info,
  Loader2,
  RefreshCw,
  WifiOff,
  X,
} from "lucide-react"
import { motion, AnimatePresence, useReducedMotion } from "framer-motion"

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Button } from "@/components/ui/Button"
import { Input } from "@/components/ui/Input"
import { AssistSuggestion } from "@/components/assist/AssistExperience"

// ═════════════════════════════════════════════════════════════════════════════
// TOAST SYSTEM
// ═════════════════════════════════════════════════════════════════════════════

export type ToastVariant = "success" | "error" | "warning" | "info" | "offline" | "syncing"

export type Toast = {
  id: string
  variant: ToastVariant
  title: string
  message?: string
  action?: { label: string; onClick: () => void }
  duration?: number
  icon?: React.ReactNode
  ambient?: boolean
  onDefer?: () => void
}

type ToastAction =
  | { type: "ADD"; toast: Toast }
  | { type: "REMOVE"; id: string }
  | { type: "CLEAR" }

const ToastCtx = createContext<{
  toasts: Toast[]
  toast: (opts: Omit<Toast, "id">) => string
  dismiss: (id: string) => void
  clear: () => void
} | null>(null)

function toastReducer(state: Toast[], action: ToastAction): Toast[] {
  switch (action.type) {
    case "ADD":
      return [...state.filter((t) => t.id !== action.toast.id), action.toast]
    case "REMOVE":
      return state.filter((t) => t.id !== action.id)
    case "CLEAR":
      return []
    default:
      return state
  }
}

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [toasts, dispatch] = useReducer(toastReducer, [])

  const toast = useCallback((opts: Omit<Toast, "id">) => {
    const id = `toast-${Date.now()}-${Math.random().toString(36).slice(2)}`
    dispatch({ type: "ADD", toast: { ...opts, id } })
    return id
  }, [])

  const dismiss = useCallback((id: string) => {
    dispatch({ type: "REMOVE", id })
  }, [])

  const clear = useCallback(() => dispatch({ type: "CLEAR" }), [])

  return (
    <ToastCtx.Provider value={{ toasts, toast, dismiss, clear }}>
      {children}
    </ToastCtx.Provider>
  )
}

/** Nonessential assistance may run in shells without a feedback provider. */
export function useOptionalFeedback() { return useContext(ToastCtx) }

export function useToast() {
  const ctx = useContext(ToastCtx)
  if (!ctx) throw new Error("useToast precisa de FeedbackProvider")

  return {
    ...ctx,
    success: (title: string, message?: string, action?: Toast["action"]) =>
      ctx.toast({ variant: "success", title, message, action }),
    error: (title: string, message?: string, action?: Toast["action"]) =>
      ctx.toast({ variant: "error", title, message, action, duration: 6000 }),
    warning: (title: string, message?: string, action?: Toast["action"]) =>
      ctx.toast({ variant: "warning", title, message, action }),
    offline: () =>
      ctx.toast({
        variant: "offline",
        duration: 0,
        title: "Sem ligação",
        message: "As alterações ficam guardadas e serão enviadas quando a rede voltar.",
        icon: <WifiOff size={16} />,
      }),
    syncing: (label = "A sincronizar...") =>
      ctx.toast({ variant: "syncing", duration: 0, title: label }),
    synced: (label = "Sincronizado.") =>
      ctx.toast({ variant: "success", title: label, duration: 2000 }),
  }
}

// ═════════════════════════════════════════════════════════════════════════════
// CONFIRMATION SYSTEM (Dialog Boxes)
// ═════════════════════════════════════════════════════════════════════════════

export type ConfirmOptions = {
  title: string
  message: string
  details?: string
  confirmLabel?: string
  cancelLabel?: string
  variant?: "default" | "danger"
  inputType?: "text" | "password" | "number"
  placeholder?: string
  defaultValue?: string
}

type ConfirmState = (ConfirmOptions & { resolve: (val: any) => void }) | null

const ConfirmCtx = createContext<(opts: ConfirmOptions) => Promise<any>>(() => Promise.resolve(false))

export function useConfirm() {
  const ctx = useContext(ConfirmCtx)
  if (!ctx) throw new Error("useConfirm precisa de FeedbackProvider")
  return ctx
}

// ═════════════════════════════════════════════════════════════════════════════
// MAIN FEEDBACK PROVIDER
// ═════════════════════════════════════════════════════════════════════════════

export function FeedbackProvider({ children }: { children: React.ReactNode }) {
  const [confirmState, setConfirmState] = useState<ConfirmState>(null)
  const [inputValue, setInputValue] = useState("")

  const confirm = useCallback((opts: ConfirmOptions) => {
    return new Promise((resolve) => {
      setConfirmState({ ...opts, resolve })
      setInputValue(opts.defaultValue ?? "")
    })
  }, [])

  const handleConfirm = () => {
    if (!confirmState) return
    confirmState.resolve(confirmState.inputType ? inputValue : true)
    setConfirmState(null)
  }

  const handleCancel = () => {
    if (!confirmState) return
    confirmState.resolve(confirmState.inputType ? null : false)
    setConfirmState(null)
  }

  return (
    <ToastProvider>
      <ConfirmCtx.Provider value={confirm}>
        <OfflineBanner />
        {children}
        <ToastStack />

        <Dialog open={!!confirmState} onOpenChange={(open) => !open && handleCancel()}>
          <DialogContent overlayClassName="z-[110]" className="z-[110] max-w-md border-border bg-card text-foreground">
            <DialogHeader>
              <DialogTitle className={confirmState?.variant === "danger" ? "text-rose-600 dark:text-rose-300" : ""}>
                {confirmState?.title}
              </DialogTitle>
              <DialogDescription>{confirmState?.message}</DialogDescription>
            </DialogHeader>

            {confirmState?.details && <div role="region" aria-label="Avaliações a criar" tabIndex={0} className="max-h-[36vh] overflow-y-auto rounded-xl border border-border p-3 text-sm leading-relaxed whitespace-pre-line break-words focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-klasse-gold/20">{confirmState.details}</div>}

            {confirmState?.inputType && (
              <div className="py-4">
                <Input
                  label="Confirmação"
                  type={confirmState.inputType}
                  placeholder={confirmState.placeholder}
                  value={inputValue}
                  onChange={(e) => setInputValue(e.target.value)}
                  autoFocus
                  onKeyDown={(e) => e.key === "Enter" && handleConfirm()}
                />
              </div>
            )}

            <DialogFooter className="gap-2 sm:gap-0">
              <Button variant="outline" onClick={handleCancel} className="rounded-xl">
                {confirmState?.cancelLabel ?? "Cancelar"}
              </Button>
              <Button
                variant={confirmState?.variant === "danger" ? "destructive" : "default"}
                onClick={handleConfirm}
                className="rounded-xl"
              >
                {confirmState?.confirmLabel ?? (confirmState?.inputType ? "Confirmar" : "Sim")}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </ConfirmCtx.Provider>
    </ToastProvider>
  )
}

// Aliasing ToastProvider for backward compatibility
export const ToastProviderLegacy = ToastProvider

// ═════════════════════════════════════════════════════════════════════════════
// INTERNAL COMPONENTS
// ═════════════════════════════════════════════════════════════════════════════

const TOAST_CONFIG: Record<
  ToastVariant,
  { bg: string; border: string; icon: React.ReactNode; textColor: string; iconColor: string; barColor: string }
> = {
  success: {
    bg: "bg-card/95",
    border: "border-emerald/30",
    icon: <CheckCircle2 size={18} />,
    textColor: "text-foreground",
    iconColor: "text-emerald",
    barColor: "bg-emerald",
  },
  error: {
    bg: "bg-card/95",
    border: "border-rose-500/30",
    icon: <AlertCircle size={18} />,
    textColor: "text-foreground",
    iconColor: "text-rose-700 dark:text-rose-300",
    barColor: "bg-rose-600",
  },
  warning: {
    bg: "bg-card/95",
    border: "border-amber/30",
    icon: <AlertTriangle size={18} />,
    textColor: "text-foreground",
    iconColor: "text-amber dark:text-amber-300",
    barColor: "bg-amber",
  },
  info: {
    bg: "bg-card/95",
    border: "border-border",
    icon: <Info size={18} />,
    textColor: "text-foreground",
    iconColor: "text-muted-foreground",
    barColor: "bg-muted-foreground",
  },
  offline: {
    bg: "bg-card/95",
    border: "border-border",
    icon: <WifiOff size={18} />,
    textColor: "text-foreground",
    iconColor: "text-muted-foreground",
    barColor: "bg-muted-foreground",
  },
  syncing: {
    bg: "bg-card/95",
    border: "border-border",
    icon: <Loader2 size={18} className="animate-spin" />,
    textColor: "text-foreground",
    iconColor: "text-muted-foreground",
    barColor: "bg-muted-foreground",
  },
}

function ToastItem({ toast, onDismiss }: { toast: Toast; onDismiss: () => void }) {
  const cfg = TOAST_CONFIG[toast.variant]
  const duration = toast.duration ?? 4000
  const reduceMotion = useReducedMotion()

  useEffect(() => {
    if (duration === 0) return
    const timer = setTimeout(onDismiss, duration)
    return () => clearTimeout(timer)
  }, [duration, onDismiss])

  const defer = () => { toast.onDefer?.(); onDismiss(); };
  if (toast.ambient) return (
    <motion.div data-ambient-assist="" initial={reduceMotion?false:{opacity:0,y:8}} animate={{opacity:1,y:0}} exit={{opacity:0}} transition={{duration:reduceMotion?0:0.18}}>
      <AssistSuggestion
        title={toast.title}
        detail={toast.message}
        actionLabel={toast.action?.label}
        onAction={toast.action?.onClick}
        onDefer={defer}
      />
    </motion.div>
  )
  return (
    <motion.div
      layout
      initial={{ opacity: 0, y: 50, scale: 0.8 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, scale: 0.5, transition: { duration: 0.2 } }}
      className={`group relative flex items-start gap-4 rounded-[1.25rem] border ${cfg.border} ${cfg.bg} p-4 shadow-2xl backdrop-blur-xl min-w-[320px] max-w-md overflow-hidden`}
    >
      <div className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${cfg.iconColor} bg-muted`}>
        {toast.icon ?? cfg.icon}
      </div>

      <div className="flex-1 min-w-0 pr-4 pt-0.5">
        <p className={`text-sm font-black tracking-tight ${cfg.textColor}`}>{toast.title}</p>
        {toast.message && (
          <p className="mt-1 text-xs font-medium leading-relaxed text-muted-foreground">{toast.message}</p>
        )}
        {toast.action && (
          <button
            onClick={toast.action.onClick}
            className="mt-3 inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-foreground transition-colors hover:text-emerald"
          >
            {toast.action.label} <ArrowRight size={12} />
          </button>
        )}
      </div>

      <button
        onClick={onDismiss}
        className="shrink-0 rounded-lg p-1 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
        aria-label="Fechar"
      >
        <X size={16} />
      </button>

      {/* Progress Bar */}
      {duration > 0 && (
        <motion.div
          initial={{ width: "100%" }}
          animate={{ width: "0%" }}
          transition={{ duration: duration / 1000, ease: "linear" }}
          className={`absolute bottom-0 left-0 h-1 ${cfg.barColor} opacity-20`}
        />
      )}
    </motion.div>
  )
}

function ToastStack() {
  const ctx = useContext(ToastCtx)
  if (!ctx) return null
  const { toasts, dismiss } = ctx

  return (
    <>
      <div className="fixed bottom-8 right-8 max-lg:[body:has([data-balcao-barra-pagamento])_&]:bottom-36 z-[9999] flex flex-col gap-3 items-end" aria-label="Notificações">
        <AnimatePresence mode="popLayout">
          {toasts.filter(t=>!t.ambient).map(t=><ToastItem key={t.id} toast={t} onDismiss={()=>dismiss(t.id)}/>)}
        </AnimatePresence>
      </div>
      <div className="pointer-events-none fixed inset-x-3 bottom-[calc(5.5rem+env(safe-area-inset-bottom))] z-40 flex justify-end sm:left-auto sm:right-6 sm:w-96" aria-label="Assistência contextual">
        <AnimatePresence>
          {!toasts.some(t=>!t.ambient)&&toasts.filter(t=>t.ambient).slice(-1).map(t=><ToastItem key={t.id} toast={t} onDismiss={()=>dismiss(t.id)}/>)}
        </AnimatePresence>
      </div>
    </>
  )
}

export type SyncStatus = "idle" | "syncing" | "synced" | "error" | "offline"

export function SyncIndicator({
  status,
  label,
  compact = false,
}: {
  status: SyncStatus
  label?: string
  compact?: boolean
}) {
  if (status === "idle") return null

  const config = {
    syncing: {
      icon: <Loader2 size={11} className="animate-spin" />,
      color: "text-muted-foreground",
      text: "A guardar…",
    },
    synced: {
      icon: <CheckCircle2 size={11} />,
      color: "text-emerald",
      text: "Guardado",
    },
    error: {
      icon: <AlertCircle size={11} />,
      color: "text-rose-600 dark:text-rose-300",
      text: "Falhou",
    },
    offline: {
      icon: <WifiOff size={11} />,
      color: "text-amber dark:text-amber-300",
      text: "Offline",
    },
  }[status]

  if (compact) {
    return <span className={config.color} title={label ?? config.text}>{config.icon}</span>
  }

  return (
    <span className={`inline-flex items-center gap-1 text-[10px] font-semibold ${config.color}`}>
      {config.icon}
      {label ?? config.text}
    </span>
  )
}

export function FieldError({ message }: { message?: string }) {
  if (!message) return null
  return (
    <p className="flex items-center gap-1 text-xs text-rose-600 dark:text-rose-300 mt-1 font-medium">
      <AlertCircle size={11} className="flex-shrink-0" />
      {message}
    </p>
  )
}

export function OfflineBanner() {
  const [offline, setOffline] = useState(false)

  useEffect(() => {
    const onOffline = () => setOffline(true)
    const onOnline = () => setOffline(false)
    window.addEventListener("offline", onOffline)
    window.addEventListener("online", onOnline)
    setOffline(!navigator.onLine)
    return () => {
      window.removeEventListener("offline", onOffline)
      window.removeEventListener("online", onOnline)
    }
  }, [])

  if (!offline) return null

  return (
    <div
      className="fixed top-0 inset-x-0 z-[300] bg-amber text-amber-950 text-xs font-semibold
      flex items-center justify-center gap-2 py-2 px-4 animate-in slide-in-from-top duration-200"
    >
      <WifiOff size={13} />
      Sem ligação à internet — as alterações serão guardadas quando a rede voltar
    </div>
  )
}

export type NotaStatus = "lancada" | "pendente" | "bloqueada"
export type FaltaRisco = "ok" | "atencao" | "critico"

export type DisciplinaBoletim = {
  id: string
  nome: string
  nota_t1?: number | null
  nota_t2?: number | null
  nota_t3?: number | null
  nota_final?: number | null
  faltas: number
  faltas_max: number
  status: NotaStatus
}

function FaltasIndicador({ faltas, max }: { faltas: number; max: number }) {
  if (max <= 0) {
    return (
      <div className="rounded-lg px-2.5 py-1.5 bg-muted">
        <div className="flex items-center justify-between">
          <span className="text-[10px] font-bold text-muted-foreground">Sem dados de faltas</span>
          <span className="text-[10px] text-muted-foreground">0/0</span>
        </div>
      </div>
    )
  }

  const restantes = max - faltas
  const risco: FaltaRisco = restantes <= 0 ? "critico" : restantes <= 3 ? "atencao" : "ok"

  const cfg = {
    ok: { color: "text-emerald", bg: "bg-emerald/10", bar: "bg-emerald" },
    atencao: { color: "text-amber dark:text-amber-300", bg: "bg-amber/10", bar: "bg-amber" },
    critico: { color: "text-rose-600 dark:text-rose-300", bg: "bg-rose-50 dark:bg-rose-950/30", bar: "bg-rose-500" },
  }[risco]

  const pct = Math.min(Math.round((faltas / max) * 100), 100)

  return (
    <div className={`rounded-lg px-2.5 py-1.5 ${cfg.bg}`}>
      <div className="flex items-center justify-between mb-1">
        <span className={`text-[10px] font-bold ${cfg.color}`}>
          {risco === "critico"
            ? "Limite atingido"
            : risco === "atencao"
              ? `${restantes} falta${restantes !== 1 ? "s" : ""} restante${restantes !== 1 ? "s" : ""}`
              : `${faltas} falta${faltas !== 1 ? "s" : ""}`}
        </span>
        <span className={`text-[10px] ${cfg.color} opacity-70`}>
          {faltas}/{max}
        </span>
      </div>
      <div className="h-1 w-full bg-card/60 rounded-full overflow-hidden">
        <div className={`h-full rounded-full transition-all ${cfg.bar}`} style={{ width: `${pct}%` }} />
      </div>
    </div>
  )
}

function DisciplinaRow({
  d,
  trimestre,
}: {
  d: DisciplinaBoletim
  trimestre: 1 | 2 | 3 | "final"
}) {
  const nota =
    trimestre === "final"
      ? d.nota_final
      : trimestre === 1
        ? d.nota_t1
        : trimestre === 2
          ? d.nota_t2
          : d.nota_t3

  const notaColor =
    nota === null || nota === undefined
      ? "text-muted-foreground"
      : nota >= 10
        ? "text-emerald font-black"
        : nota >= 8
          ? "text-amber dark:text-amber-300 font-bold"
          : "text-rose-600 dark:text-rose-300 font-bold"

  return (
    <div className="flex items-center gap-3 py-3 border-b border-border last:border-0">
      <div className="flex-1 min-w-0">
        <p className="text-sm font-semibold text-foreground truncate">{d.nome}</p>
        <div className="mt-1.5">
          <FaltasIndicador faltas={d.faltas} max={d.faltas_max} />
        </div>
      </div>
      <div className="flex-shrink-0 text-right">
        {nota !== null && nota !== undefined ? (
          <span className={`text-lg ${notaColor}`}>{nota}</span>
        ) : (
          <span className="text-sm text-muted-foreground font-medium">—</span>
        )}
        {d.status === "pendente" && (
          <p className="mt-0.5 text-[9px] font-bold uppercase text-amber dark:text-amber-300">Pendente</p>
        )}
        {d.status === "bloqueada" && (
          <p className="text-[9px] text-rose-500 font-bold uppercase mt-0.5">Bloqueada</p>
        )}
      </div>
    </div>
  )
}

export function BoletimAluno({
  disciplinas,
  trimestre = 1,
  nomeAluno,
}: {
  disciplinas: DisciplinaBoletim[]
  trimestre?: 1 | 2 | 3 | "final"
  nomeAluno?: string
}) {
  const [tab, setTab] = useState<1 | 2 | 3 | "final">(trimestre)

  const tabs: Array<{ id: 1 | 2 | 3 | "final"; label: string }> = [
    { id: 1, label: "1º Trim." },
    { id: 2, label: "2º Trim." },
    { id: 3, label: "3º Trim." },
    { id: "final", label: "Final" },
  ]

  const aprovadas = disciplinas.filter((d) => {
    const n =
      tab === "final"
        ? d.nota_final
        : tab === 1
          ? d.nota_t1
          : tab === 2
            ? d.nota_t2
            : d.nota_t3
    return n !== null && n !== undefined && n >= 10
  }).length
  const reprovadas = disciplinas.filter((d) => {
    const n =
      tab === "final"
        ? d.nota_final
        : tab === 1
          ? d.nota_t1
          : tab === 2
            ? d.nota_t2
            : d.nota_t3
    return n !== null && n !== undefined && n < 10
  }).length

  return (
    <div className="overflow-hidden rounded-xl border border-border bg-card shadow-sm">
      <div className="bg-emerald px-5 py-4">
        <div className="flex items-center justify-between">
          <div>
            <p className="text-xs text-white/60 font-medium uppercase tracking-wide">Boletim</p>
            <p className="text-base font-black text-white mt-0.5">{nomeAluno ?? "Aluno"}</p>
          </div>
          <div className="flex items-center gap-3">
            {aprovadas > 0 && (
              <div className="text-center">
                <p className="text-lg font-black text-white">{aprovadas}</p>
                <p className="text-[9px] text-white/60 font-bold uppercase">Aprov.</p>
              </div>
            )}
            {reprovadas > 0 && (
              <div className="text-center">
                <p className="text-lg font-black text-rose-300">{reprovadas}</p>
                <p className="text-[9px] text-rose-300/70 font-bold uppercase">Reprov.</p>
              </div>
            )}
          </div>
        </div>

        <div className="flex items-center gap-1 mt-4 bg-muted-foreground/20 rounded-xl p-1">
          {tabs.map((t) => (
            <button
              key={t.id}
              onClick={() => setTab(t.id)}
              className={`flex-1 py-1.5 rounded-lg text-[11px] font-bold transition-all
                ${tab === t.id ? "bg-card text-foreground" : "text-white/70 hover:text-white"}`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      <div className="px-5">
        {disciplinas.map((d) => (
          <DisciplinaRow key={d.id} d={d} trimestre={tab} />
        ))}
      </div>
    </div>
  )
}

export function Skeleton({
  className = "",
  style,
}: {
  className?: string
  style?: React.CSSProperties
}) {
  return <div className={`animate-pulse rounded-lg bg-muted ${className}`} style={style} />
}

export function TableSkeleton({ rows = 5, cols = 4 }: { rows?: number; cols?: number }) {
  return (
    <div className="space-y-0 divide-y divide-border">
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="flex items-center gap-4 px-6 py-4">
          <Skeleton className="h-4 w-4 rounded" />
          {Array.from({ length: cols }).map((_, j) => (
            <Skeleton
              key={j}
              className="h-4"
              style={{ width: `${[40, 20, 15, 25][j % 4]}%` }}
            />
          ))}
        </div>
      ))}
    </div>
  )
}

export function StatCardsSkeleton({ count = 4 }: { count?: number }) {
  return (
    <div className="grid gap-4" style={{ gridTemplateColumns: `repeat(${count}, minmax(0, 1fr))` }}>
      {Array.from({ length: count }).map((_, i) => (
        <div key={i} className="space-y-3 rounded-xl border border-border bg-card p-5 shadow-sm">
          <Skeleton className="h-10 w-10 rounded-xl" />
          <Skeleton className="h-7 w-16" />
          <Skeleton className="h-3 w-20" />
        </div>
      ))}
    </div>
  )
}

export function OperationProgress({
  label,
  current,
  total,
  status = "running",
}: {
  label: string
  current: number
  total: number
  status?: "running" | "done" | "error"
}) {
  const pct = total > 0 ? Math.round((current / total) * 100) : 0

  const cfg = {
    running: { bar: "bg-amber", icon: <Loader2 size={14} className="animate-spin text-amber dark:text-amber-300" /> },
    done: { bar: "bg-emerald", icon: <CheckCircle2 size={14} className="text-emerald" /> },
    error: { bar: "bg-rose-500", icon: <AlertCircle size={14} className="text-rose-600 dark:text-rose-300" /> },
  }[status]

  return (
    <div className="rounded-xl border border-border bg-card px-5 py-4 space-y-3">
      <div className="flex items-center gap-2">
        {cfg.icon}
        <p className="text-sm font-semibold text-foreground">{label}</p>
        <span className="ml-auto text-xs font-bold text-muted-foreground">
          {current}/{total}
        </span>
      </div>
      <div className="h-2 w-full bg-muted rounded-full overflow-hidden">
        <div
          className={`h-full rounded-full transition-all duration-500 ${cfg.bar}`}
          style={{ width: `${pct}%` }}
        />
      </div>
      {status === "running" && (
        <p className="text-[11px] text-muted-foreground">A processar… pode navegar noutras abas.</p>
      )}
    </div>
  )
}

export function EmptyState({
  icon,
  title,
  description,
  action,
}: {
  icon?: React.ReactNode
  title: string
  description?: string
  action?: { label: string; onClick: () => void }
}) {
  return (
    <div className="flex flex-col items-center justify-center py-16 px-6 text-center">
      {icon && (
        <div className="mb-4 rounded-lg bg-muted p-4 text-muted-foreground">
          {icon}
        </div>
      )}
      <p className="text-sm font-bold text-foreground">{title}</p>
      {description && (
        <p className="text-xs text-muted-foreground mt-1 max-w-xs">{description}</p>
      )}
      {action && (
        <button
          onClick={action.onClick}
          className="mt-4 rounded-xl bg-amber px-5 py-2 text-sm font-bold text-white
            hover:brightness-95 transition-all active:scale-95"
        >
          {action.label}
        </button>
      )}
    </div>
  )
}

export function ErrorState({
  title = "Não foi possível carregar",
  description,
  onRetry,
}: {
  title?: string
  description?: string
  onRetry?: () => void
}) {
  return (
    <div className="flex flex-col items-center justify-center py-12 px-6 text-center">
      <div className="mb-4 rounded-lg bg-rose-50 dark:bg-rose-950/30 p-4 text-rose-400">
        <AlertCircle size={24} />
      </div>
      <p className="text-sm font-bold text-foreground">{title}</p>
      {description && (
        <p className="text-xs text-muted-foreground mt-1 max-w-xs">{description}</p>
      )}
      {onRetry && (
        <button
          onClick={onRetry}
          className="mt-4 flex items-center gap-2 rounded-xl border border-border
            px-4 py-2 text-sm font-semibold text-muted-foreground hover:bg-muted transition-colors"
        >
          <RefreshCw size={13} /> Tentar novamente
        </button>
      )}
    </div>
  )
}
