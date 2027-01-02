'use client'

import { useContext, useCallback, useState, useEffect, useRef } from 'react'
import { ArrowRight, Loader2, CheckCircle2, Wallet, Upload, FileCheck2 } from 'lucide-react'
import { useToast } from '@/components/feedback/FeedbackSystem'
import { PortalSheet } from '@/components/portal/ui/PortalSheet'
import { usePortalDrawerGuard, PortalFrameActiveContext, usePortalDrawerNavigation } from '@/components/portal/ui/PortalDrawerNavigator'
import { Notice } from '@/components/ui/alert'

type RematriculaStatus = {
  ok: boolean
  eligible: boolean
  nextAno?: number
  hasDebt?: boolean
  alreadyDone?: boolean
  status?: string
  code?: string
  reason?: string
  academic?: { decision?: string; destino?: string; disciplinaIdsPendentes?: string[] } | null
  nextWindow?: { ano: number; data_inicio?: string | null; data_fim?: string | null } | null
  rematricula?: {
    payment_required?: boolean
    service?: { id: string; nome: string; valor: number; pricing_origin?: string; tabela_preco_id?: string | null } | null
    services?: Array<{ id: string; codigo: string; nome: string; descricao?: string | null; valor: number }>
    dadosPagamento?: { iban?: string; banco?: string; titular?: string; kwik_chave?: string }
    paymentIntent?: { id: string; status: string; amount: number; reference?: string | null; has_evidence?: boolean; submitted_at?: string | null; mensagem_aluno?: string | null; itens_pagamento?: Array<{ nome?: string; descricao?: string; valor?: number; quantidade?: number }>; rejection_reason?: string | null; receipt_pending?: boolean; receipt_url?: string | null } | null
    destination?: { curso_id: string; classe_id: string; classe_nome: string; classe_numero: number } | null
    reservation?: { matricula_id: string; status?: string | null; ativo: boolean; turma_id?: string | null } | null
  }
}

const money = new Intl.NumberFormat('pt-AO', { style: 'currency', currency: 'AOA', maximumFractionDigits: 0 })
const ALLOWED = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp']

function uploadWithProgress(url: string, formData: FormData, onProgress: (value: number) => void) {
  return new Promise<{ ok?: boolean; error?: string }>((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open('POST', url)
    xhr.upload.onprogress = (event) => { if (event.lengthComputable) onProgress(Math.round((event.loaded / event.total) * 100)) }
    xhr.onload = () => {
      try {
        const json = JSON.parse(xhr.responseText || '{}')
        if (xhr.status >= 200 && xhr.status < 300) resolve(json)
        else reject(new Error(json?.error || 'Falha ao enviar comprovativo'))
      } catch { reject(new Error('Resposta inválida do servidor')) }
    }
    xhr.onerror = () => reject(new Error('Falha de rede ao enviar comprovativo'))
    xhr.send(formData)
  })
}

export function RematriculaBanner({ embedded = false, onFinance }: { embedded?: boolean; onFinance?: () => void } = {}) {
  const { success, error } = useToast()
  const [reviewing, setReviewing] = useState(false)
  const [status, setStatus] = useState<RematriculaStatus | null>(null)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [statusError, setStatusError] = useState<string | null>(null)
  const [open, setOpen] = useState(embedded)
  const [selectedServices, setSelectedServices] = useState<string[]>([])
  const [starting, setStarting] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [uploadProgress, setUploadProgress] = useState(0)
  const [flowError, setFlowError] = useState<string | null>(null)
  const [evidenceMessage, setEvidenceMessage] = useState('')

  const frameActive = useContext(PortalFrameActiveContext);
  const navigation = usePortalDrawerNavigation()
  const submitting = useRef(false)
  const sequence = useRef(0)
  const dirty = open && Boolean(selectedServices.length || evidenceMessage.trim())
  usePortalDrawerGuard(dirty, starting || uploading)
  const finance = onFinance ?? (() => window.location.assign('/aluno/financeiro'))
  const closeForm = () => {
    if (submitting.current || (dirty && !window.confirm('Descartar alterações à rematrícula?'))) return
    setSelectedServices([])
    setEvidenceMessage('')
    setReviewing(false)
    setOpen(false)
  }

  const fetchStatus = useCallback(async () => {
    const version = ++sequence.current
    setStatusError(null)
    try {
      const res = await fetch('/api/aluno/rematricula/status', { cache: 'no-store' })
      const json = await res.json().catch(() => null)
      if (!res.ok || !json?.ok) throw new Error(json?.error || json?.reason || 'Não foi possível verificar a rematrícula.')
      if (version === sequence.current) setStatus(json)
    } catch (err: unknown) {
      if (version !== sequence.current) return
      setStatusError(err instanceof Error ? err.message : 'Não foi possível verificar a rematrícula.')
    } finally {
      if (version === sequence.current) setLoading(false)
    }
  }, [])

  useEffect(() => {
    void fetchStatus()
  }, [fetchStatus])

  useEffect(() => {
    if (!frameActive) return
    const refreshWhenVisible = () => {
      if (document.visibilityState === 'visible') void fetchStatus()
    }
    window.addEventListener('focus', refreshWhenVisible)
    document.addEventListener('visibilitychange', refreshWhenVisible)
    return () => {
      window.removeEventListener('focus', refreshWhenVisible)
      document.removeEventListener('visibilitychange', refreshWhenVisible)
    }
  }, [fetchStatus, frameActive])

  useEffect(() => {
    const payment = status?.rematricula?.paymentIntent
    const shouldRefresh = Boolean(status?.hasDebt || (payment && payment.status !== 'settled'))
    if (!frameActive || !shouldRefresh) return
    const timer = window.setInterval(() => { if (!document.hidden) void fetchStatus() }, 30000)
    return () => window.clearInterval(timer)
  }, [fetchStatus, frameActive, status?.hasDebt, status?.rematricula?.paymentIntent])

  const handleConfirm = async () => {
    if (status?.hasDebt) {
      finance()
      return
    }

    setFlowError(null)
    setOpen(true)
  }

  const selectedTotal = (status?.rematricula?.service?.valor ?? 0) + (status?.rematricula?.services ?? [])
    .filter((service) => selectedServices.includes(service.id))
    .reduce((total, service) => total + service.valor, 0)

  const startPayment = async () => {
    if (submitting.current) return
    submitting.current = true
    setStarting(true)
    try {
      setBusy(true)
      const res = await fetch('/api/aluno/rematricula/iniciar', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ servicos_ids: status?.rematricula?.payment_required === false ? [] : selectedServices }),
      })
      const json = await res.json().catch(() => null)
      if (!res.ok || !json?.ok) throw new Error(json?.error || 'Falha ao iniciar rematrícula')
      setOpen(json.payment_required !== false)
      setReviewing(false)
      success('Rematrícula iniciada', json.payment_required === false ? 'Pedido enviado à secretaria. Não é necessário pagar.' : 'Confira os dados de pagamento e envie o comprovativo desta transação.')
      setSelectedServices([])
      navigation?.notifyChanged("/api/aluno/rematricula/status", "/api/aluno/financeiro", "/api/aluno/documentos/catalogo")
      await fetchStatus()
    } catch (err: unknown) {
      const message = err instanceof Error
        ? err.message
        : 'Ocorreu um problema ao processar a sua rematrícula. Por favor, tente novamente em instantes.'
      setFlowError(message)
      error(
        'Não foi possível completar o pedido',
        `${message} Se o problema persistir, contacte a secretaria.`,
      )
    } finally {
      submitting.current = false
      setBusy(false)
      setStarting(false)
    }
  }

  const submitEvidence = async (file: File) => {
    setFlowError(null)
    if (!ALLOWED.includes(file.type)) return setFlowError('Tipo inválido. Envie PDF, JPG, PNG ou WEBP.')
    if (file.size > 5 * 1024 * 1024) return setFlowError('Arquivo muito grande. Limite de 5MB.')
    const intentId = status?.rematricula?.paymentIntent?.id
    if (!intentId) return setFlowError('Inicie a rematrícula antes de enviar o comprovativo.')
    const formData = new FormData()
    formData.append('intentId', intentId)
    formData.append('file', file)
    if (evidenceMessage.trim()) formData.append('mensagem', evidenceMessage.trim())
    if (submitting.current) return
    submitting.current = true
    setUploading(true)
    setUploadProgress(0)
    try {
      const json = await uploadWithProgress('/api/aluno/documentos/comprovativo', formData, setUploadProgress)
      if (!json?.ok) throw new Error(json?.error || 'Falha ao enviar comprovativo')
      navigation?.notifyChanged("/api/aluno/rematricula/status", "/api/aluno/financeiro", "/api/aluno/documentos/catalogo")
      setEvidenceMessage('')
      success('Comprovativo enviado', 'A secretaria irá validar o pagamento e liberar o recibo financeiro.')
      await fetchStatus()
    } catch (error) {
      setFlowError(error instanceof Error ? error.message : 'Não foi possível enviar o comprovativo.')
    } finally {
      submitting.current = false
      setUploading(false)
    }
  }

  if (loading) return <div className="mb-6 h-28 animate-pulse rounded-3xl border border-border bg-card" aria-label="A verificar rematrícula" />
  if (statusError && !status) return <div className="mb-6 rounded-3xl border border-rose-200 bg-rose-50 p-5 text-sm text-rose-800"><p className="font-black">Não foi possível verificar a rematrícula.</p><p className="mt-1">{statusError}</p><button type="button" onClick={() => void fetchStatus()} className="mt-3 rounded-xl bg-rose-700 px-4 py-2 text-xs font-black text-primary-foreground">Tentar novamente</button></div>
  if (!status || (!status.eligible && !status.alreadyDone && ![
    'CURRENT_ACADEMIC_YEAR_UNAVAILABLE',
    'ACTIVE_ACADEMIC_YEAR_UNAVAILABLE',
    'SERVICE_NOT_CONFIGURED',
    'SCHOOL_PROFILE_REQUIRED',
    'DESTINATION_CLASS_NOT_CONFIGURED',
    'REMATRICULA_WINDOW_CLOSED',
    'ACADEMIC_PROMOTION_PENDING',
    'ACADEMIC_REVIEW_REQUIRED',
    'ACADEMIC_CONDITIONAL_BLOCKED',
    'ACADEMIC_ATTENDANCE_REVIEW_REQUIRED',
    'ACADEMIC_DISCIPLINARY_REVIEW_REQUIRED',
    'ACADEMIC_NOT_APPROVED',
    'ACADEMIC_CYCLE_COMPLETED',
    'REMATRICULA_DEBT_REQUIRED',
  ].includes(status.code || ''))) return null

  if (!status.eligible && !status.alreadyDone) {
    if (status.code === 'ACADEMIC_PROMOTION_PENDING') {
      return <Notice className="mb-6" eyebrow="Vida escolar · Rematrícula" tone="attention" title="Rematrícula ainda não disponível" description={status.reason || 'As notas e o resultado académico precisam estar fechados antes da rematrícula.'} detail={<>Aguarda a escola concluir as notas e confirmar a aprovação.{(status.academic?.disciplinaIdsPendentes?.length ?? 0) > 0 && <span className="ml-2">Disciplinas pendentes: {status.academic?.disciplinaIdsPendentes?.length}.</span>}</>} action={<button type="button" onClick={() => void fetchStatus()} className="rounded-xl border border-primary px-4 text-sm font-semibold text-primary">Atualizar estado</button>} />
    }

    if (status.code === 'ACADEMIC_REVIEW_REQUIRED') {
      return <Notice className="mb-6" eyebrow="Vida escolar · Rematrícula" tone="neutral" title="Recurso académico pendente" description={status.reason || 'O RAA ainda não autorizou a efetivação da rematrícula.'} detail={<>Acompanha o recurso com a secretaria.{(status.academic?.disciplinaIdsPendentes?.length ?? 0) > 0 && <span className="ml-2">Disciplinas pendentes: {status.academic?.disciplinaIdsPendentes?.length}.</span>}</>} action={<button type="button" onClick={() => void fetchStatus()} className="rounded-xl border border-primary px-4 text-sm font-semibold text-primary">Atualizar estado</button>} />
    }

    if (status.code === 'ACADEMIC_CONDITIONAL_BLOCKED') {
      return <Notice className="mb-6" eyebrow="Vida escolar · Rematrícula" tone="attention" title="Inscrição condicional ainda não efetivável" description={status.reason || 'O RAA reconhece a progressão condicional, mas ainda existe uma etapa académica obrigatória.'} detail={<>Conclui o recurso ou exame indicado pelo RAA.{(status.academic?.disciplinaIdsPendentes?.length ?? 0) > 0 && <span className="ml-2">Disciplinas pendentes: {status.academic?.disciplinaIdsPendentes?.length}.</span>}</>} action={<button type="button" onClick={() => void fetchStatus()} className="rounded-xl border border-primary px-4 text-sm font-semibold text-primary">Atualizar estado</button>} />
    }

    if (status.code === 'ACADEMIC_ATTENDANCE_REVIEW_REQUIRED') {
      return <Notice className="mb-6" eyebrow="Vida escolar · Rematrícula" tone="attention" title="Retenção por faltas em validação" description={status.reason || 'A regra escolar precisa ser validada antes da nova matrícula na mesma classe.'} detail={<>Contacta a secretaria para rever a frequência.{(status.academic?.disciplinaIdsPendentes?.length ?? 0) > 0 && <span className="ml-2">Disciplinas pendentes: {status.academic?.disciplinaIdsPendentes?.length}.</span>}</>} action={<button type="button" onClick={() => void fetchStatus()} className="rounded-xl border border-primary px-4 text-sm font-semibold text-primary">Atualizar estado</button>} />
    }

    if (status.code === 'ACADEMIC_DISCIPLINARY_REVIEW_REQUIRED') {
      return <Notice className="mb-6" eyebrow="Vida escolar · Rematrícula" tone="critical" title="Decisão administrativa necessária" description={status.reason || 'A retenção por indisciplina não permite rematrícula automática.'} detail={<>Aguarda a decisão da secretaria ou direção.{(status.academic?.disciplinaIdsPendentes?.length ?? 0) > 0 && <span className="ml-2">Disciplinas pendentes: {status.academic?.disciplinaIdsPendentes?.length}.</span>}</>} action={<button type="button" onClick={() => void fetchStatus()} className="rounded-xl border border-primary px-4 text-sm font-semibold text-primary">Atualizar estado</button>} />
    }

    if (status.code === 'ACADEMIC_NOT_APPROVED') {
      return <Notice className="mb-6" eyebrow="Vida escolar · Rematrícula" tone="critical" title="Resultado académico não autoriza rematrícula" description={status.reason || 'A decisão RAA vigente não autoriza progressão para a etapa seguinte.'} detail={<>Contacta a secretaria se o resultado estiver incorreto.{(status.academic?.disciplinaIdsPendentes?.length ?? 0) > 0 && <span className="ml-2">Disciplinas pendentes: {status.academic?.disciplinaIdsPendentes?.length}.</span>}</>} action={<button type="button" onClick={() => void fetchStatus()} className="rounded-xl border border-primary px-4 text-sm font-semibold text-primary">Atualizar estado</button>} />
    }

    if (status.code === 'ACADEMIC_CYCLE_COMPLETED') {
      return <Notice className="mb-6" eyebrow="Vida escolar · Rematrícula" tone="neutral" title="Ciclo académico concluído" description={status.reason || 'Não existe uma classe seguinte para rematrícula.'} detail={<>Consulta os documentos finais ou contacta a secretaria.{(status.academic?.disciplinaIdsPendentes?.length ?? 0) > 0 && <span className="ml-2">Disciplinas pendentes: {status.academic?.disciplinaIdsPendentes?.length}.</span>}</>}  />
    }

    if (status.code === 'REMATRICULA_DEBT_REQUIRED') {
      return <Notice className="mb-6" eyebrow="Vida escolar · Rematrícula" tone="attention" title="Regularização financeira necessária" description={status.reason || 'Regulariza os saldos vencidos antes de rematricular.'} detail={<>A rematrícula permanece bloqueada enquanto houver saldo vencido.{(status.academic?.disciplinaIdsPendentes?.length ?? 0) > 0 && <span className="ml-2">Disciplinas pendentes: {status.academic?.disciplinaIdsPendentes?.length}.</span>}</>} action={<button type="button" onClick={finance} className="rounded-xl bg-primary px-4 text-sm font-semibold text-primary-foreground">Abrir financeiro</button>} />
    }

    const title = status.code === 'SERVICE_NOT_CONFIGURED'
      ? 'Taxa da classe destino ainda não configurada'
      : status.code === 'DESTINATION_CLASS_NOT_CONFIGURED'
        ? 'Classe destino ainda não configurada'
      : status.code === 'ACTIVE_ACADEMIC_YEAR_UNAVAILABLE' || status.code === 'CURRENT_ACADEMIC_YEAR_UNAVAILABLE'
        ? 'Ano letivo ainda não configurado'
        : 'Janela de rematrícula ainda não aberta'
    return <Notice className="mb-6" eyebrow="Vida escolar · Rematrícula" tone="neutral" title={title} description={status.reason || 'A rematrícula estará disponível quando a escola concluir a configuração necessária.'} detail={status.nextWindow?.data_inicio ? `Próximo período previsto: ${new Intl.DateTimeFormat('pt-AO', { dateStyle: 'medium' }).format(new Date(status.nextWindow.data_inicio))}` : undefined} action={<button type="button" onClick={() => void fetchStatus()} className="rounded-xl border border-primary px-4 text-sm font-semibold text-primary">Atualizar estado</button>} />
  }
  const paymentIntent = status.rematricula?.paymentIntent
  const hasPendingPayment = Boolean(paymentIntent && paymentIntent.status !== 'settled')
  const isConfirmed = Boolean(
    status.alreadyDone
      && !hasPendingPayment
      && ['aprovada', 'matriculado', 'matriculada', 'concluido', 'concluida'].includes(status.status || ''),
  )

  const rejectedEvidence = Boolean(paymentIntent && ['failed', 'rejected', 'cancelled', 'canceled'].includes(paymentIntent.status));
  const pendingEvidence = Boolean(paymentIntent?.has_evidence && !rejectedEvidence && paymentIntent?.status !== 'settled');
  const headline = isConfirmed
    ? 'Rematrícula confirmada'
    : rejectedEvidence
      ? 'Comprovativo não confirmado'
      : pendingEvidence
        ? 'Comprovativo recebido e em análise'
      : paymentIntent
        ? 'Pagamento da rematrícula disponível'
        : status.alreadyDone
          ? 'O teu pedido de rematrícula já foi iniciado'
          : status.hasDebt
            ? 'Regulariza as mensalidades vencidas para continuar'
            : status.rematricula?.reservation
              ? 'A tua vaga está pré-reservada'
              : 'Já podes fazer a rematrícula';
  const explanation = isConfirmed
    ? 'A tua rematrícula foi confirmada pela escola.'
    : rejectedEvidence
      ? (paymentIntent?.rejection_reason || 'A secretaria não confirmou o comprovativo.') + ' Podes reenviar o comprovativo no mesmo pedido.'
      : pendingEvidence
        ? 'A secretaria está a analisar o comprovativo. Não precisas de pagar novamente.'
      : paymentIntent
        ? `O pedido de pagamento de ${money.format(paymentIntent.amount)} está disponível. Usa a mesma transação para enviar o comprovativo.`
        : status.hasDebt
          ? 'É necessário regularizar as mensalidades vencidas antes de continuar.'
          : `Confirma a continuidade no ano letivo ${status.nextAno ?? 'seguinte'}.`;
  const freeRenewal = status.rematricula?.payment_required === false
  const freeRequestPending = freeRenewal && status.alreadyDone && !paymentIntent && !isConfirmed
  const nextAction = isConfirmed || freeRequestPending ? null : (
    <button type="button" onClick={handleConfirm} disabled={busy}
      className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-primary px-5 py-3 text-sm font-semibold text-primary-foreground hover:brightness-95 disabled:cursor-not-allowed disabled:opacity-60 motion-reduce:transition-none">
      {busy ? <Loader2 aria-hidden="true" className="h-4 w-4 animate-spin motion-reduce:animate-none" /> : status.hasDebt ? <Wallet aria-hidden="true" className="h-4 w-4" /> : <ArrowRight aria-hidden="true" className="h-4 w-4" />}
      {status.hasDebt ? 'Abrir financeiro' : rejectedEvidence ? 'Reenviar comprovativo' : pendingEvidence ? 'Ver estado do pedido' : paymentIntent ? 'Continuar pedido' : 'Fazer rematrícula'}
    </button>
  );
  return (
    <div className="mb-6">
      <Notice
        eyebrow={status.nextAno ? `Vida escolar · Rematrícula ${status.nextAno}` : 'Vida escolar · Rematrícula'}
        icon={isConfirmed ? <CheckCircle2 className="h-4 w-4" /> : <FileCheck2 className="h-4 w-4" />}
        title={headline}
        description={explanation}
        tone={status.hasDebt ? 'attention' : isConfirmed ? 'success' : 'neutral'}
        action={nextAction}
        detail={status.rematricula?.destination || status.rematricula?.service ? (
          <div className="flex flex-wrap gap-x-5 gap-y-1">
            {status.rematricula?.destination && <span>Classe: {status.rematricula.destination.classe_nome}</span>}
            {status.rematricula?.service && <span>Taxa: {money.format(status.rematricula.service.valor)}</span>}
          </div>
        ) : undefined}
      >
        {status.academic?.decision === 'retido' && <p className="text-sm leading-6 text-muted-foreground">A repetição da mesma classe foi autorizada pelo RAA. A classe de destino deve corresponder à matrícula de origem.</p>}
        {status.academic?.decision === 'inscricao_condicional' && <p className="text-sm leading-6 text-muted-foreground">A progressão condicional foi autorizada pelo RAA. As disciplinas pendentes continuam a exigir acompanhamento.</p>}
        {statusError && <div role="status" className="mt-3 flex flex-wrap items-center gap-3 text-sm text-muted-foreground"><span>Não foi possível atualizar o estado.</span><button type="button" onClick={() => void fetchStatus()} className="min-h-11 font-semibold text-primary underline">Tentar novamente</button></div>}
      </Notice>
      <PortalSheet inline={embedded} open={open && !isConfirmed && !freeRequestPending && !status.hasDebt} busy={starting || uploading} onClose={reviewing ? () => setReviewing(false) : closeForm}
        title={reviewing && !paymentIntent ? 'Iniciar rematrícula' : 'Rematrícula'} description={`Confira o pedido para ${status.nextAno ?? 'o próximo ano lectivo'}.`} size="expanded">
            {paymentIntent ? (
              <div className="mt-5 space-y-4">
                <div className={`rounded-2xl border p-4 ${paymentIntent.has_evidence ? 'border-amber-200 bg-amber-50' : 'border-emerald-200 bg-emerald-50'}`}><p className={`text-xs font-black uppercase tracking-widest ${paymentIntent.has_evidence ? 'text-amber-700' : 'text-emerald-700'}`}>{rejectedEvidence ? 'Comprovativo não confirmado' : paymentIntent.status === 'settled' ? 'Pagamento confirmado' : pendingEvidence ? 'Comprovativo recebido · em análise' : 'Pagamento disponível · aguarda comprovativo'}</p><p className="mt-1 text-sm text-foreground">Referência: <strong>{paymentIntent.reference || 'Rematrícula'}</strong></p><p className="mt-1 text-2xl font-black text-foreground">{money.format(paymentIntent.amount)}</p></div>
                {(paymentIntent.itens_pagamento?.length ?? 0) > 0 && <div className="rounded-2xl border border-border bg-card p-4"><p className="text-sm font-black text-foreground">Detalhamento do valor</p><div className="mt-2 space-y-2">{paymentIntent.itens_pagamento?.map((item, index) => <div key={`${item.nome ?? 'item'}-${index}`} className="flex items-start justify-between gap-3 text-sm text-muted-foreground"><span>{item.nome || item.descricao || 'Item da rematrícula'}{item.quantidade && item.quantidade > 1 ? ` · ${item.quantidade}x` : ''}</span><strong className="text-foreground">{money.format(Number(item.valor ?? 0) * Number(item.quantidade ?? 1))}</strong></div>)}</div><div className="mt-3 flex justify-between border-t border-border pt-3 text-sm font-black text-foreground"><span>Total</span><span>{money.format(paymentIntent.amount)}</span></div></div>}
                {paymentIntent.status === 'settled' && paymentIntent.receipt_url ? <a href={paymentIntent.receipt_url} target="_blank" rel="noreferrer" className="inline-flex w-full items-center justify-center gap-2 rounded-2xl bg-emerald px-4 py-3 text-sm font-black text-primary-foreground"><FileCheck2 size={17} /> Abrir recibo financeiro</a> : paymentIntent.status === 'settled' ? <div className="rounded-2xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-900"><p className="font-black">Pagamento confirmado.</p><p className="mt-1">O recibo financeiro está a ser emitido. Atualize o estado em alguns instantes.</p><button type="button" onClick={() => void fetchStatus()} className="mt-3 rounded-xl bg-card px-3 py-2 text-xs font-black text-emerald-800 shadow-sm">Atualizar estado</button></div> : paymentIntent.has_evidence && !['failed', 'rejected', 'cancelled', 'canceled'].includes(paymentIntent.status) ? <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900"><p className="font-black">Comprovativo recebido · em análise pela secretaria</p><p className="mt-1">O pagamento ainda não está confirmado. A secretaria precisa validar o documento e o valor. Não envie outro comprovativo enquanto este estiver em análise.</p><button type="button" onClick={() => void fetchStatus()} className="mt-3 rounded-xl bg-card px-3 py-2 text-xs font-black text-amber-800 shadow-sm">Atualizar estado</button></div> : !['draft', 'pending', 'failed'].includes(paymentIntent.status) ? <div className="rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-900"><p className="font-black">Pagamento não confirmado</p><p className="mt-1">{paymentIntent.rejection_reason || 'A secretaria não confirmou esta transação.'} Contacte a secretaria.</p><button type="button" onClick={() => void fetchStatus()} className="mt-3 rounded-xl bg-card px-3 py-2 text-xs font-black text-rose-800 shadow-sm">Atualizar estado</button></div> : <>
                  <div className="rounded-2xl bg-muted p-4 text-sm text-foreground"><p className="font-black text-foreground">Como pagar</p><p className="mt-2">Banco: {status.rematricula?.dadosPagamento?.banco || 'Consulte a secretaria'}</p><p>IBAN: {status.rematricula?.dadosPagamento?.iban || 'Indisponível'}</p><p>Referência: {paymentIntent.reference || 'Rematrícula'}</p></div>
                  {paymentIntent.status === 'failed' && <p role="status">{paymentIntent.rejection_reason || 'Comprovativo rejeitado.'} Envie a correcção neste pedido.</p>}
                  <textarea value={evidenceMessage} onChange={(event) => setEvidenceMessage(event.target.value)} disabled={uploading} rows={2} maxLength={500} placeholder="Mensagem para a secretaria (opcional)" className="w-full rounded-2xl border border-border bg-muted p-3 text-sm" />
                  <label className="flex cursor-pointer flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-emerald-200 bg-emerald-50/40 p-6 text-center"><Upload className="text-emerald" /><span className="text-sm font-black text-foreground">Enviar comprovativo</span><span className="text-xs text-muted-foreground">PDF, JPG, PNG ou WEBP · máximo 5MB</span><input type="file" className="sr-only" accept=".pdf,image/jpeg,image/png,image/webp" disabled={uploading} onChange={(event) => { const file = event.target.files?.[0]; if (file) void submitEvidence(file) }} />{uploading && <span className="text-xs font-bold text-emerald">Enviando… {uploadProgress}%</span>}</label>
                  <p className="text-center text-xs text-muted-foreground">Depois do envio, a secretaria recebe o documento para validar o valor e a referência. O estado ficará “em análise” até à decisão.</p>
                </>}
                {flowError && <div className="rounded-xl bg-rose-50 p-3 text-xs font-bold text-rose-700"><p>{flowError}</p><button type="button" onClick={() => void fetchStatus()} className="mt-2 rounded-lg bg-card px-3 py-2 text-xs font-black text-rose-800">Atualizar estado</button></div>}
              </div>
            ) : freeRenewal ? (
              <div className="space-y-4">
                <p className="text-sm text-foreground">Confirma a rematrícula para {status.nextAno ?? 'o próximo ano lectivo'}. Não é necessário pagar.</p>
                <button type="button" onClick={() => void startPayment()} disabled={starting}
                  className="min-h-11 rounded-xl bg-klasse-gold px-4 text-sm font-semibold text-white hover:brightness-95 disabled:opacity-50">
                  {starting ? 'A enviar…' : 'Pedir rematrícula'}
                </button>
                {flowError && <p role="alert" className="text-sm text-rose-700">{flowError}</p>}
              </div>
            ) : reviewing ? (
              <div className="space-y-4">
                <p role="status" className="text-sm">Confirma a rematrícula para {status.nextAno ?? 'o próximo ano lectivo'} pelo total de <strong>{money.format(selectedTotal)}</strong>?</p>
                <button type="button" onClick={() => void startPayment()} disabled={starting || !status.rematricula?.service}
                  className="min-h-11 rounded-xl bg-klasse-gold px-4 text-sm font-semibold text-white hover:brightness-95 disabled:opacity-50">
                  {starting ? 'A iniciar…' : 'Confirmar e iniciar pagamento'}
                </button>
                <button type="button" onClick={() => setReviewing(false)} disabled={starting}
                  className="min-h-11 rounded-xl border border-border px-4 text-sm font-semibold">Rever serviços</button>
                {flowError && <p role="alert" className="text-sm text-rose-700">{flowError}</p>}
              </div>
            ) : (
              <div className="mt-5 space-y-4">
                <div className="rounded-2xl border border-border bg-muted p-4"><p className="text-sm font-black text-foreground">Serviço obrigatório</p><div className="mt-2 flex items-center justify-between text-sm"><span>{status.rematricula?.service?.nome || 'Rematrícula'}</span><strong>{money.format(status.rematricula?.service?.valor || 0)}</strong></div></div>
                {(status.rematricula?.services ?? []).length > 0 && <div><p className="text-sm font-black text-foreground">Serviços adicionais (opcionais)</p><div className="mt-2 space-y-2">{(status.rematricula?.services ?? []).map((service) => <label key={service.id} className={`flex cursor-pointer items-start gap-3 rounded-2xl border p-3 ${selectedServices.includes(service.id) ? 'border-amber bg-amber-50' : 'border-border'}`}><input type="checkbox" checked={selectedServices.includes(service.id)} onChange={() => setSelectedServices((current) => current.includes(service.id) ? current.filter((id) => id !== service.id) : [...current, service.id])} className="mt-1 h-4 w-4" /><span className="flex-1 text-sm"><strong className="block text-foreground">{service.nome}</strong><small className="block text-muted-foreground">{service.descricao || service.codigo}</small></span><strong className="text-sm text-emerald">{money.format(service.valor)}</strong></label>)}</div></div>}
                <div className="flex items-center justify-between border-t border-border pt-4 text-base font-black"><span>Total da transação</span><span>{money.format(selectedTotal)}</span></div>
                <button type="button" onClick={() => setReviewing(true)} disabled={starting || !status.rematricula?.service} className="flex w-full items-center justify-center gap-2 rounded-2xl bg-amber-500 px-4 py-3 text-sm font-black text-primary-foreground disabled:opacity-50">{starting ? <Loader2 className="animate-spin" size={17} /> : <ArrowRight size={17} />} Continuar para pagamento</button>
                {flowError && <p className="rounded-xl bg-rose-50 p-3 text-xs font-bold text-rose-700">{flowError}</p>}
              </div>
            )}
      </PortalSheet>
    </div>
  )
}
