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
  ChevronDown,
  Info,
  Loader2,
  RefreshCw,
  WifiOff,
  X,
  Zap,
} from "lucide-react"
import { motion, AnimatePresence, useReducedMotion } from "framer-motion"
import { useRouter } from "next/navigation"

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
    <motion.div data-ambient-assist="" initial={reduceMotion?false:{opacity:0,y:8}} animate={{opacity:1,y:0}} exit={{opacity:0}} transition={{duration:reduceMotion?0:0.18}}
      className="pointer-events-auto relative w-full max-w-sm rounded-xl border border-border bg-card p-4 text-foreground shadow-sm">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <p className="text-xs font-medium text-muted-foreground">KLASSE Assist</p>
          <p role="status" className="text-sm font-semibold break-words">{toast.title}</p>
          {toast.message && <p className="text-xs leading-relaxed text-muted-foreground break-words">{toast.message}</p>}
        </div>
        <button type="button" onClick={defer} aria-label="Adiar sugestão" className="shrink-0 rounded-xl p-1.5 text-muted-foreground hover:bg-muted focus-visible:ring-4 focus-visible:ring-klasse-gold/20"><X size={16}/></button>
      </div>
      <div className="mt-3 flex flex-wrap items-center justify-end gap-3">
        <button type="button" onClick={defer} className="text-xs font-medium text-muted-foreground hover:text-foreground">Mais tarde</button>
        {toast.action && <button type="button" onClick={toast.action.onClick} className="inline-flex items-center gap-1.5 rounded-xl bg-klasse-gold px-3 py-2 text-xs font-semibold text-klasse-gold-900 hover:brightness-95 focus-visible:ring-4 focus-visible:ring-klasse-gold/20">{toast.action.label}<ArrowRight size={16}/></button>}
      </div>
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
      <div className="fixed bottom-8 right-8 z-[9999] flex flex-col gap-3 items-end" aria-label="Notificações">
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

export type AlertSeverity = "critical" | "warning" | "info"

export type OperationalAlert = {
  id: string
  severity: AlertSeverity
  categoria: "financeiro" | "academico" | "sistema" | "documentos"
  titulo: string
  descricao: string
  count?: number
  link?: string
  link_label?: string
  desde?: string
  inlineResolution?: React.ReactNode
}

function AlertCard({ alert, onAction }: { alert: OperationalAlert; onAction?: (alert: OperationalAlert) => void }) {
  const router = useRouter()
  const cfg = {
    critical: {
      border: "border-rose-200 dark:border-rose-900",
      bg: "bg-rose-50 dark:bg-rose-950/30",
      icon: <AlertCircle size={16} className="text-rose-600 dark:text-rose-300 flex-shrink-0 mt-0.5" />,
      badge: "bg-rose-100 dark:bg-rose-900/40 text-rose-700 dark:text-rose-300",
      count: "text-rose-600 dark:text-rose-300",
    },
    warning: {
      border: "border-amber/25",
      bg: "bg-amber/10",
      icon: <AlertTriangle size={16} className="text-amber dark:text-amber-300 flex-shrink-0 mt-0.5" />,
      badge: "bg-amber/20 text-amber dark:text-amber-300",
      count: "text-amber dark:text-amber-300",
    },
    info: {
      border: "border-border",
      bg: "bg-muted",
      icon: <Info size={16} className="text-muted-foreground flex-shrink-0 mt-0.5" />,
      badge: "bg-muted text-muted-foreground",
      count: "text-muted-foreground",
    },
  }[alert.severity]

  return (
    <div className={`flex min-w-0 flex-wrap items-start gap-3 rounded-xl border ${cfg.border} ${cfg.bg} px-4 py-3 shadow-sm transition-all hover:shadow-md group/alert`}>
      {cfg.icon}
      <div className="min-w-0 flex-1 basis-40">
        <div className="flex items-center gap-2 flex-wrap">
          <p className="text-sm font-bold text-foreground leading-tight">{alert.titulo}</p>
          {alert.count !== undefined && (
            <span className={`text-[10px] font-black px-1.5 py-0.5 rounded-full ${cfg.badge}`}>
              {alert.count}
            </span>
          )}
        </div>
        <p className="break-words text-xs text-muted-foreground mt-1 font-medium">{alert.descricao}</p>
        {alert.inlineResolution}
      </div>
      {!alert.inlineResolution && (alert.link || onAction) && (
        <button
          onClick={() => {
            if (onAction) {
              onAction(alert)
              return
            }
            if (alert.link) router.push(alert.link)
          }}
          className={`ml-auto flex max-w-full items-center gap-1.5 text-[10px] font-black uppercase tracking-widest text-foreground
            hover:text-emerald rounded-lg border border-border px-3 py-2 bg-card shadow-sm
            hover:border-emerald/30 transition-all active:scale-95 hover:shadow-md`}
        >
          {alert.link_label ?? "Resolver"} <ArrowRight size={12} />
        </button>
      )}
    </div>
  )
}

/**
 * Variante compacta (usada em operações): alinha o radar com o cartão
 * "Estado Académico" — uma linha só, ícone pequeno em caixa cinza, rótulo em
 * caixa alta e as contagens como pills suaves. A lista de alertas abre por baixo.
 *
 * Existe como componente próprio para o caminho por omissão ficar intacto: quem
 * não pede `variant="compact"` continua a receber o radar de sempre.
 */
function RadarCompacto({
  role,
  critical,
  warnings,
  infos,
  loading,
  onAction,
  collapsed,
  onToggle,
}: {
  role: "secretaria" | "admin"
  critical: OperationalAlert[]
  warnings: OperationalAlert[]
  infos: OperationalAlert[]
  loading: boolean
  onAction?: (alert: OperationalAlert) => void
  collapsed: boolean
  onToggle: () => void
}) {
  const total = critical.length + warnings.length + infos.length
  const limpo = !loading && total === 0

  const subline = loading
    ? "A verificar…"
    : critical.length > 0
      ? `${critical.length} pendência${critical.length > 1 ? "s" : ""} crítica${critical.length > 1 ? "s" : ""}`
      : warnings.length > 0
        ? `${warnings.length} alerta${warnings.length > 1 ? "s" : ""} por resolver`
        : infos.length > 0
          ? `${infos.length} informaç${infos.length > 1 ? "ões" : "ão"}`
          : "Sem pendências no radar"

  return (
    <div className="min-w-0 rounded-xl border border-border bg-card p-3 shadow-sm sm:p-4">
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-3">
        <div className="flex min-w-0 items-center gap-3">
          <div
            className={`rounded-xl border p-2 ${
              limpo
                ? "border-emerald-100 bg-emerald-50 text-emerald-600"
                : "border-border bg-muted text-muted-foreground"
            }`}
          >
            {limpo ? <CheckCircle2 className="h-4 w-4" /> : <Zap className="h-4 w-4" />}
          </div>
          <div>
            <p className="text-[10px] font-black uppercase tracking-widest text-muted-foreground">
              {role === "admin" ? "Cockpit de Gestão" : "Radar Operacional"}
            </p>
            <p className="text-xs font-bold text-foreground mt-0.5">{subline}</p>
          </div>
        </div>

        {total > 0 && (
          <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2 text-xs">
            {critical.length > 0 && (
              <div className="flex items-center gap-1.5">
                <AlertCircle className="h-3.5 w-3.5 text-muted-foreground" />
                <span className="font-medium text-muted-foreground">Crítico:</span>
                <span className="rounded-full border border-rose-100/50 bg-rose-50 dark:bg-rose-950/30 px-2 py-0.5 text-[9px] font-black uppercase tracking-wider text-rose-700 dark:text-rose-300">
                  {critical.length}
                </span>
              </div>
            )}
            {warnings.length > 0 && (
              <div className="flex items-center gap-1.5">
                <AlertTriangle className="h-3.5 w-3.5 text-muted-foreground" />
                <span className="font-medium text-muted-foreground">Alerta:</span>
                <span className="rounded-full border border-amber-100/50 bg-amber-50 px-2 py-0.5 text-[9px] font-black uppercase tracking-wider text-amber-700">
                  {warnings.length}
                </span>
              </div>
            )}
            {infos.length > 0 && (
              <div className="flex items-center gap-1.5">
                <Info className="h-3.5 w-3.5 text-muted-foreground" />
                <span className="font-medium text-muted-foreground">Info:</span>
                <span className="rounded-full border border-border bg-muted px-2 py-0.5 text-[9px] font-black uppercase tracking-wider text-muted-foreground">
                  {infos.length}
                </span>
              </div>
            )}
            <button
              type="button"
              aria-expanded={!collapsed}
              onClick={onToggle}
              className="inline-flex items-center gap-1 text-xs font-medium text-muted-foreground transition-colors hover:text-muted-foreground"
            >
              {collapsed ? "Ver alertas" : "Ocultar"}
              <ChevronDown
                className={`h-3.5 w-3.5 transition-transform ${collapsed ? "" : "rotate-180"}`}
              />
            </button>
          </div>
        )}
      </div>

      {loading ? (
        <div className="mt-4 flex items-center gap-2 border-t border-border pt-4 text-xs font-medium text-muted-foreground">
          <Loader2 size={14} className="animate-spin" /> A mapear o radar…
        </div>
      ) : !collapsed && total > 0 ? (
        <div className="mt-4 space-y-3 border-t border-border pt-4">
          {[...critical, ...warnings, ...infos].map((alert) => (
            <AlertCard key={alert.id} alert={alert} onAction={onAction} />
          ))}
        </div>
      ) : null}
    </div>
  )
}

export function RadarOperacional({
  alerts,
  loading = false,
  role = "secretaria",
  onAction,
  variant = "default",
}: {
  alerts: OperationalAlert[]
  loading?: boolean
  role?: "secretaria" | "admin"
  onAction?: (alert: OperationalAlert) => void
  variant?: "default" | "compact"
}) {
  const [collapsed, setCollapsed] = useState(false)
  const critical = alerts.filter((a) => a.severity === "critical")
  const warnings = alerts.filter((a) => a.severity === "warning")
  const infos = alerts.filter((a) => a.severity === "info")

  if (variant === "compact") {
    return (
      <RadarCompacto
        role={role}
        critical={critical}
        warnings={warnings}
        infos={infos}
        loading={loading}
        onAction={onAction}
        collapsed={collapsed}
        onToggle={() => setCollapsed((c) => !c)}
      />
    )
  }

  if (loading) {
    return (
      <div className="rounded-xl border border-border bg-card p-6 shadow-sm">
        <div className="flex items-center gap-3 text-sm font-bold text-muted-foreground uppercase tracking-widest">
          <Loader2 size={16} className="animate-spin text-emerald" /> Mapeando Cockpit…
        </div>
      </div>
    )
  }

  if (alerts.length === 0) {
    return (
      <div
        className="flex items-center gap-4 rounded-xl border border-emerald-100 bg-card px-6 py-4 shadow-sm"
      >
        <div className="rounded-lg bg-emerald-50 p-2.5 text-emerald-600">
          <CheckCircle2 size={20} />
        </div>
        <div>
          <p className="text-sm font-bold text-foreground">Céu Limpo</p>
          <p className="text-xs text-muted-foreground mt-0.5 font-medium">Zero pendências críticas no radar actual.</p>
        </div>
      </div>
    )
  }

  return (
    <div className="overflow-hidden rounded-xl border border-border bg-card shadow-sm transition-all hover:border-ring hover:shadow-md">
      <button
        onClick={() => setCollapsed((c) => !c)}
        className="w-full flex items-center justify-between px-6 py-5 hover:bg-muted transition-colors"
      >
        <div className="flex items-center gap-4">
          <div className="relative">
            <div className="rounded-lg bg-amber-50 p-2.5">
              <Zap size={20} className="text-amber-500" />
            </div>
            {critical.length > 0 && (
              <span className="absolute -top-1 -right-1 h-3 w-3 rounded-full bg-rose-500 border-2 border-white animate-pulse" />
            )}
          </div>
          <div className="text-left">
            <span className="text-sm font-black text-foreground uppercase tracking-tight">
              {role === "admin" ? "Cockpit de Gestão" : "Radar Operacional"}
            </span>
            <div className="flex items-center gap-2 mt-1">
              {critical.length > 0 && (
                <span className="text-[9px] font-black px-1.5 py-0.5 rounded bg-rose-100 dark:bg-rose-900/40 text-rose-700 dark:text-rose-300 uppercase">
                  {critical.length} Crítico
                </span>
              )}
              {warnings.length > 0 && (
                <span className="text-[9px] font-black px-1.5 py-0.5 rounded bg-amber-100 text-amber-700 uppercase">
                  {warnings.length} Alerta
                </span>
              )}
            </div>
          </div>
        </div>
        <div className="flex items-center gap-3">
          <span className="text-[10px] font-black text-muted-foreground uppercase tracking-widest hidden sm:inline">Monitorização Live</span>
          <ChevronDown
            size={18}
            className={`text-muted-foreground transition-transform duration-300 ${collapsed ? "" : "rotate-180"}`}
          />
        </div>
      </button>

      {!collapsed && (
        <motion.div 
          initial={{ height: 0, opacity: 0 }}
          animate={{ height: "auto", opacity: 1 }}
          exit={{ height: 0, opacity: 0 }}
          className="space-y-3 border-t border-border bg-muted/30 px-6 pb-6"
        >
          <div className="pt-4 space-y-3">
            {[...critical, ...warnings, ...infos].map((alert) => (
              <AlertCard key={alert.id} alert={alert} onAction={onAction} />
            ))}
          </div>
        </motion.div>
      )}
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
