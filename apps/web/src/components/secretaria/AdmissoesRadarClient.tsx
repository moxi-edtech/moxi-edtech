// apps/web/src/components/secretaria/AdmissoesRadarClient.tsx
'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { usePathname, useRouter } from 'next/navigation'
import { Archive, Plus } from 'lucide-react'
import { useToast, useConfirm } from '@/components/feedback/FeedbackSystem'
import { admissionStateCopy } from '@/lib/admissoes/admission-state'
import { toContextualPortalPath } from '@/lib/navigation'

type AdmissaoStatus =
  | 'rascunho'
  | 'submetida'
  | 'em_analise'
  | 'pendente'
  | 'documentos_reenviados'
  | 'aprovada'
  | 'aguardando_pagamento'
  | 'aguardando_compensacao'
  | 'rejeitada'
  | 'matriculado'

type RadarCounts = Partial<Record<AdmissaoStatus, number>> & {
  // opcional: se seu backend ainda manda chaves antigas, suportamos sem quebrar.
  NOVOS_ONLINE?: number
  EM_ANALISE?: number
  AGUARDANDO_PAGAMENTO?: number
  CONVERTIDOS?: number
  correcao_solicitada?: number
}

type RadarItem = {
  id: string
  escola_id: string
  status: AdmissaoStatus
  status_raw?: string | null
  created_at: string
  updated_at?: string | null

  // se existir no seu select, perfeito. Se não existir, fica null.
  matriculado_em?: string | null

  nome_candidato?: string | null

  cursos?: { nome?: string | null } | null
  classes?: { nome?: string | null } | null
}

type RadarData = {
  counts?: RadarCounts
  items: RadarItem[]
  next_cursor_open?: string | null
  next_cursor_mat?: string | null
}

type UiColKey = 'submetida' | 'em_analise' | 'aprovada' | 'matriculado'

const COLS: Array<{
  key: UiColKey
  title: string
  status: AdmissaoStatus
  emptyText: string
}> = [
  { key: 'submetida', title: 'Submetidas', status: 'submetida', emptyText: 'Nenhuma candidatura submetida.' },
  { key: 'em_analise', title: 'Análise e documentos', status: 'em_analise', emptyText: 'Nada em análise.' },
  { key: 'aprovada', title: 'Pedidos aprovados', status: 'aprovada', emptyText: 'Nenhuma aprovada.' },
  { key: 'matriculado', title: 'Matriculados (7 dias)', status: 'matriculado', emptyText: 'Nenhum matriculado recente.' },
]

function formatDateShort(iso: string) {
  const d = new Date(iso)
  return d.toLocaleDateString()
}

function withinLastDays(iso: string, days: number) {
  const t = new Date(iso).getTime()
  const now = Date.now()
  const diff = now - t
  return diff >= 0 && diff <= days * 24 * 60 * 60 * 1000
}

function pickCount(data: RadarData | null, status: AdmissaoStatus, fallback: number) {
  const counts = data?.counts
  if (!counts) return fallback

  // prioridade: contagem canônica por status
  if (status === 'em_analise') return Math.max(fallback, (counts.em_analise ?? 0) + (counts.correcao_solicitada ?? 0))
  const canonical = counts[status]
  if (typeof canonical === 'number') return canonical

  // compat: contagens legadas (seu backend ainda manda isso)
  if (status === 'aprovada' && typeof counts.AGUARDANDO_PAGAMENTO === 'number') return counts.AGUARDANDO_PAGAMENTO
  if (status === 'matriculado' && typeof counts.CONVERTIDOS === 'number') return counts.CONVERTIDOS

  return fallback
}

export default function AdmissoesRadarClient({ escolaId }: { escolaId: string }) {
  const router = useRouter()
  const pathname = usePathname()
  const { success, error: toastError } = useToast()
  const confirm = useConfirm()
  const slugFromPath = useMemo(() => {
    const match = pathname?.match(/^\/escola\/([^/]+)/)
    return match?.[1] ?? null
  }, [pathname])
  const withSlug = useCallback(
    (suffix: string) => {
      const contextualSuffix = toContextualPortalPath(suffix, pathname)
      return slugFromPath ? `/escola/${slugFromPath}${contextualSuffix}` : contextualSuffix
    },
    [pathname, slugFromPath]
  )

  const [data, setData] = useState<RadarData | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [actionLoadingId, setActionLoadingId] = useState<string | null>(null)
  const [nextCursorOpen, setNextCursorOpen] = useState<string | null>(null)
  const [nextCursorMat, setNextCursorMat] = useState<string | null>(null)
  const [loadingMoreOpen, setLoadingMoreOpen] = useState(false)
  const [loadingMoreMat, setLoadingMoreMat] = useState(false)

  const reload = useCallback(() => {
    window.location.reload()
  }, [])

  const approve = useCallback(
    async (item: RadarItem) => {
      router.push(withSlug(`/secretaria/admissoes/nova?candidaturaId=${item.id}`))
    },
    [router, withSlug]
  )

  const archive = useCallback(
    async (item: RadarItem) => {
      const ok = await confirm({
        title: "Arquivar candidatura",
        message: `Deseja mover a candidatura de ${item.nome_candidato || 'este candidato'} para o arquivo?`,
        confirmLabel: "Arquivar",
      })

      if (!ok) return

      const motivo = await confirm({
        title: "Motivo do arquivamento",
        message: "Deseja indicar um motivo para o arquivamento? (Opcional)",
        inputType: "text",
        placeholder: "Ex: Candidato desistiu do processo",
        confirmLabel: "Concluir arquivamento",
      })

      setActionLoadingId(item.id)
      try {
        const res = await fetch('/api/secretaria/admissoes/archive', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ candidatura_id: item.id, motivo: motivo || undefined }),
        })
        const json = await res.json().catch(() => null)
        if (!res.ok || !json?.ok) throw new Error(json?.error || 'Falha ao arquivar')
        
        success("Candidatura arquivada", "O registo foi movido para o arquivo com sucesso.")
        reload()
      } catch (err: unknown) {
        toastError("Erro ao arquivar", "Não conseguimos arquivar esta candidatura no momento. Por favor, tente novamente.")
      } finally {
        setActionLoadingId(null)
      }
    },
    [confirm, reload, success, toastError]
  )

  const reject = useCallback(
    async (item: RadarItem) => {
      const motivo = await confirm({
        title: "Rejeitar candidatura",
        message: `Por favor, indique o motivo da rejeição da candidatura de ${item.nome_candidato || 'este candidato'}.`,
        inputType: "text",
        placeholder: "Ex: Falta de documentação obrigatória",
        confirmLabel: "Rejeitar candidatura",
        variant: "danger"
      })

      if (!motivo || motivo.trim().length < 3) {
        if (motivo !== null) {
          toastError("Motivo necessário", "Por favor, indique um motivo válido com pelo menos 3 caracteres.")
        }
        return
      }

      setActionLoadingId(item.id)
      try {
        const res = await fetch('/api/secretaria/admissoes/reject', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ candidatura_id: item.id, motivo: motivo.trim() }),
        })
        const json = await res.json().catch(() => null)
        if (!res.ok) throw new Error(json?.details || json?.error || 'Falha ao rejeitar')
        
        success("Candidatura rejeitada", "A candidatura foi marcada como rejeitada e o registo foi actualizado.")
        reload()
      } catch (err: unknown) {
        toastError("Erro na rejeição", "Houve um erro técnico ao tentar rejeitar a candidatura. Por favor, tente novamente.")
      } finally {
        setActionLoadingId(null)
      }
    },
    [confirm, reload, success, toastError]
  )

  const fetchData = useCallback(
    async (options?: { cursorOpen?: string | null; cursorMat?: string | null; append?: boolean }) => {
      const ctrl = new AbortController()

      if (options?.append) {
        if (options.cursorOpen) setLoadingMoreOpen(true)
        if (options.cursorMat) setLoadingMoreMat(true)
      } else {
        setLoading(true)
      }

      setError(null)

      try {
        const params = new URLSearchParams({ escolaId })
        params.set('limit', '30')
        if (options?.cursorOpen) params.set('cursor_open', options.cursorOpen)
        if (options?.cursorMat) params.set('cursor_mat', options.cursorMat)

        const res = await fetch(`/api/secretaria/admissoes/radar?${params.toString()}`, {
          signal: ctrl.signal,
          headers: { Accept: 'application/json' },
        })

        if (!res.ok) {
          const body = await res.json().catch(() => null)
          const msg = body?.error ?? 'Falha ao carregar radar.'
          throw new Error(msg)
        }

        const json = (await res.json()) as RadarData
        setNextCursorOpen(json.next_cursor_open ?? null)
        setNextCursorMat(json.next_cursor_mat ?? null)
        if (options?.append) {
          setData((prev) => ({
            counts: prev?.counts ?? json.counts ?? {},
            items: [...(prev?.items ?? []), ...(json.items ?? [])],
          }))
        } else {
          setData({ counts: json.counts ?? {}, items: Array.isArray(json.items) ? json.items : [] })
        }
      } catch (e: unknown) {
        if (typeof e === 'object' && e && 'name' in e && e.name === 'AbortError') return
        setError(e instanceof Error ? e.message : 'Erro inesperado.')
      } finally {
        setLoading(false)
        setLoadingMoreOpen(false)
        setLoadingMoreMat(false)
      }

      return () => ctrl.abort()
    },
    [escolaId]
  )

  useEffect(() => {
    fetchData({ append: false })
  }, [fetchData])

  const columns = useMemo(() => {
    const items = data?.items ?? []

    const submitted = items.filter(i => i.status === 'submetida')
    const inReview = items.filter(i => ['em_analise', 'pendente', 'documentos_reenviados'].includes(i.status))
    const approved = items.filter(i => ['aprovada', 'aguardando_pagamento', 'aguardando_compensacao'].includes(i.status))

    const matriculatedRecent = items
      .filter(i => i.status === 'matriculado')
      .filter(i => {
        const stamp = i.matriculado_em ?? i.updated_at ?? i.created_at
        return withinLastDays(stamp, 7)
      })

    const byStatus: Record<UiColKey, RadarItem[]> = {
      submetida: submitted,
      em_analise: inReview,
      aprovada: approved,
      matriculado: matriculatedRecent,
    }

    return byStatus
  }, [data])

  const loadMoreOpen = async () => {
    if (!nextCursorOpen || loadingMoreOpen) return
    await fetchData({ cursorOpen: nextCursorOpen, append: true })
  }

  const loadMoreMat = async () => {
    if (!nextCursorMat || loadingMoreMat) return
    await fetchData({ cursorMat: nextCursorMat, append: true })
  }

  if (loading) {
    return (
      <div className="space-y-4">
        <div className="h-8 w-64 rounded-xl bg-muted" />
        <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
          {Array.from({ length: 4 }).map((_, idx) => (
            <div key={idx} className="rounded-xl bg-muted p-4">
              <div className="h-5 w-40 rounded bg-card/70" />
              <div className="mt-3 space-y-2">
                <div className="h-14 rounded-xl bg-card/70" />
                <div className="h-14 rounded-xl bg-card/70" />
              </div>
            </div>
          ))}
        </div>
      </div>
    )
  }

  if (error) {
    return (
      <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">
        <div className="font-semibold">Erro ao carregar Radar</div>
        <div className="mt-1">{error}</div>
        <button
          type="button"
          onClick={() => window.location.reload()}
          className="mt-3 inline-flex items-center rounded-xl bg-red-600 px-3 py-2 text-white hover:brightness-95"
        >
          Tentar novamente
        </button>
      </div>
    )
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold text-foreground">Radar de Admissões</h1>
          <p className="text-sm text-muted-foreground">Acompanhe o funil por status e priorize a secretaria.</p>
        </div>

        <button
          type="button"
          onClick={() => router.push(withSlug('/secretaria/admissoes/nova'))}
          className="inline-flex items-center gap-2 rounded-xl bg-amber px-4 py-2 text-white hover:brightness-95"
        >
          <Plus className="h-4 w-4" />
          <span>Nova Admissão</span>
        </button>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
        {COLS.map(col => {
          const items = columns[col.key] ?? []
          const count = pickCount(
            data,
            col.status,
            items.length // fallback honesto
          )

          return (
            <div key={col.key} className="rounded-xl bg-klasse-dark p-4">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold text-white">{col.title}</h2>
                <span className="rounded-full bg-muted-foreground/20 px-2 py-1 text-xs text-amber ring-1 ring-amber/25">
                  {count}
                </span>
              </div>

              <div className="mt-3 space-y-2">
                {items.map(item => {
                  const nome = item.nome_candidato?.trim() || 'Sem nome'
                  const curso = item.cursos?.nome?.trim() || '—'
                  const classe = item.classes?.nome?.trim() || '—'
                  const dt = formatDateShort(item.created_at)
                  const busy = actionLoadingId === item.id
                  const rawStatus = (item.status_raw || '').toLowerCase()
                  const currentStatus = item.status || rawStatus
                  const canArchive = ['submetida', 'em_analise', 'aprovada', 'aguardando_pagamento', 'aguardando_compensacao'].includes(currentStatus)
                  const canOpenEnrollment = ['aprovada', 'aguardando_pagamento', 'aguardando_compensacao'].includes(currentStatus)

                  return (
                    <div
                      key={item.id}
                      role="button"
                      tabIndex={0}
                      onClick={() => router.push(withSlug(`/secretaria/admissoes/nova?candidaturaId=${item.id}`))}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter' || event.key === ' ') {
                          event.preventDefault()
                          router.push(withSlug(`/secretaria/admissoes/nova?candidaturaId=${item.id}`))
                        }
                      }}
                      className="w-full rounded-xl bg-muted-foreground/20 p-3 text-left ring-1 ring-klasse-gold/10 hover:ring-amber/25"
                    >
                      <div className="text-sm font-semibold text-white">{nome}</div>
                      <div className="mt-0.5 text-xs text-muted-foreground">
                        {curso} • {classe}
                      </div>
                      <div className="mt-1 text-[11px] text-muted-foreground">{dt}</div>
                      <p className="mt-1 text-xs font-semibold text-foreground">{admissionStateCopy(item.status).label}</p>
                      {item.status !== 'matriculado' && (
                        <div className="mt-2 flex flex-wrap gap-2">
                          {(item.status === 'submetida' || item.status === 'em_analise') && (
                            <>
                            <button
                              type="button"
                              onClick={(event) => {
                                event.stopPropagation()
                                void approve(item)
                              }}
                                disabled={busy}
                                className="rounded-lg bg-amber px-2.5 py-1 text-[11px] font-semibold text-white hover:brightness-95 disabled:opacity-60"
                              >
                                Continuar
                              </button>
                            <button
                              type="button"
                              onClick={(event) => {
                                event.stopPropagation()
                                void reject(item)
                              }}
                                disabled={busy}
                                className="rounded-lg border border-border px-2.5 py-1 text-[11px] font-semibold text-white/80 hover:border-red-400 hover:text-red-300 disabled:opacity-60"
                              >
                                Rejeitar
                              </button>
                            </>
                          )}
                          {canOpenEnrollment && (
                            <button
                              type="button"
                              onClick={(event) => {
                                event.stopPropagation()
                                router.push(withSlug(`/secretaria/admissoes/nova?candidaturaId=${item.id}`))
                              }}
                              className="rounded-lg bg-emerald px-2.5 py-1 text-[11px] font-semibold text-white hover:brightness-95"
                            >
                              {currentStatus === 'aguardando_compensacao' ? 'Validar/Matricular' : currentStatus === 'aguardando_pagamento' ? 'Registar/Matricular' : 'Matricular'}
                            </button>
                          )}
                          {canArchive && (
                            <button
                              type="button"
                              onClick={(event) => {
                                event.stopPropagation()
                                void archive(item)
                              }}
                              disabled={busy}
                              className="rounded-lg border border-border px-2.5 py-1 text-[11px] font-semibold text-white/80 hover:border-klasse-gold/40 hover:text-white disabled:opacity-60"
                            >
                              <span className="inline-flex items-center gap-1">
                                <Archive className="h-3 w-3" />
                                Arquivar
                              </span>
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  )
                })}

                {items.length === 0 && (
                  <div className="rounded-xl bg-klasse-dark p-3 text-xs text-white/75 ring-1 ring-border/20">
                    {col.emptyText}
                  </div>
                )}
              </div>
              {col.key !== 'matriculado' && nextCursorOpen && (
                <button
                  type="button"
                  onClick={(event) => {
                    event.stopPropagation()
                    void loadMoreOpen()
                  }}
                  disabled={loadingMoreOpen}
                  className="mt-3 w-full rounded-xl border border-klasse-gold/15 px-3 py-2 text-xs font-semibold text-muted-foreground hover:border-amber/40 hover:text-white disabled:opacity-60"
                >
                  {loadingMoreOpen ? 'Carregando...' : 'Carregar mais'}
                </button>
              )}
              {col.key === 'matriculado' && nextCursorMat && (
                <button
                  type="button"
                  onClick={(event) => {
                    event.stopPropagation()
                    void loadMoreMat()
                  }}
                  disabled={loadingMoreMat}
                  className="mt-3 w-full rounded-xl border border-klasse-gold/15 px-3 py-2 text-xs font-semibold text-muted-foreground hover:border-amber/40 hover:text-white disabled:opacity-60"
                >
                  {loadingMoreMat ? 'Carregando...' : 'Carregar mais'}
                </button>
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}
