'use client'

import { useState, useEffect, useMemo, useRef } from 'react'
import { 
  Sheet, 
  SheetContent, 
  SheetHeader, 
  SheetTitle, 
  SheetDescription, 
  SheetFooter 
} from '@/components/ui/sheet'
import { Button } from '@/components/ui/Button'
import { Input } from '@/components/ui/Input'
import { Select } from '@/components/ui/Select'
import { Badge } from '@/components/ui/Badge'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { useTurmas } from '@/hooks/useTurmas'
import { useToast } from '@/components/feedback/FeedbackSystem'
import { 
  Check, 
  Loader2, 
  Info, 
  CreditCard, 
  Banknote, 
  GraduationCap, 
  User,
  AlertCircle,
  Upload,
  FileText,
  ShieldCheck,
  Send
} from 'lucide-react'
import { DocumentUpload } from '@/app/(publico)/admissoes/[escolaSlug]/DocumentUpload'
import { AdmissionCalendarResolution, type AdmissionCalendarIssue } from './AdmissionCalendarResolution'
import { AdmissionReceiptRecovery } from './AdmissionReceiptRecovery'
import { readStudentRecord, studentRecordPatch, type StudentRecordForm } from '@/lib/student-records/contract'
import { StudentRecordFields } from '@/components/secretaria/StudentRecordFields'
import { readIntakeContext, intakeContextChanges, intakeContextSchema, type IntakeContextForm } from '@/lib/student-records/intake-context'
import { IntakeContextFields } from '@/components/secretaria/IntakeContextFields'
type Props = {
  isOpen: boolean
  onClose: () => void
  candidaturaId: string | null
  escolaId: string
  onSuccess: (matriculaId: string) => void
  onSaved?: () => void | Promise<void>
  elevated?: boolean
}

type CandidaturaDetail = {
  id: string
  protocolo_publico?: string | null
  nome_candidato: string
  curso_id: string | null
  classe_id: string | null
  turma_preferencial_id: string | null
  ano_letivo: number | null
  status: string
  dados_candidato: {
    campos_extras?: unknown
    intake_context_v1?: unknown
    tipo_documento?: string
    numero_documento?: string
    bi_numero?: string
    data_nascimento?: string
    telefone?: string
    email?: string
    pai_nome?: string
    mae_nome?: string
    responsavel_nome?: string
    responsavel_contato?: string
    encarregado_email?: string
    encarregado_relacao?: string
    documentos?: Record<string, string>
    pagamento?: {
      metodo?: string
      referencia?: string
      amount?: string | number
      parcial?: boolean
      comprovativo_url?: string
    }
  }
}

type TurmaOption = {
  id: string
  nome: string
  turma_codigo: string
  curso_nome: string
  classe_nome: string
  curso_id?: string | null
}

type PaymentMethod = 'CASH' | 'TPA' | 'TRANSFERENCIA'

const PAYMENT_METHOD_OPTIONS: Array<{ value: PaymentMethod; label: string; helper: string }> = [
  { value: 'CASH', label: 'Dinheiro', helper: 'Pagamento no balcão' },
  { value: 'TPA', label: 'TPA', helper: 'Terminal físico' },
  { value: 'TRANSFERENCIA', label: 'Transferência', helper: 'Conta/IBAN' },
]

type ConvertResponse = {
  ok?: boolean
  idempotent?: boolean
  comprovante?: { ok?: boolean; printUrl?: string; error?: string } | null
  recibo?: { ok?: boolean; status?: 'available' | 'pending' | 'error'; print_url?: string; error?: string } | null
  itens_pagamento?: Array<{ nome?: string; descricao?: string; preco?: number; valor?: number; quantidade?: number }>
  valor_total?: number
  error?: string
  details?: string
  code?: string
  matricula_id?: string
  pagamento_id?: string | null
  aluno_id?: string
  numero_matricula?: string
}

const getErrorMessage = (err: unknown, fallback: string) => {
  return err instanceof Error ? err.message : fallback
}

const formatAoa = (value: number | undefined) =>
  new Intl.NumberFormat('pt-AO', { style: 'currency', currency: 'AOA' }).format(Number(value ?? 0))

const displayProtocol = (detail: Pick<CandidaturaDetail, 'id' | 'protocolo_publico'>) =>
  detail.protocolo_publico || `#${detail.id.split('-')[0].toUpperCase()}`

export function AdmissaoConversionSheet({ 
  isOpen, 
  onClose, 
  candidaturaId, 
  escolaId,
  onSuccess,
  onSaved,
  elevated = false,
}: Props) {
  const { success, error: toastError } = useToast()

  const [loading, setLoading] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const idempotencyKeyRef = useRef<string | null>(null)
  const [detail, setDetail] = useState<CandidaturaDetail | null>(null)
  const { turmas, loading: loadingTurmas, error: turmasError } = useTurmas(
    isOpen && detail?.id === candidaturaId ? escolaId : null,
    detail?.ano_letivo,
    detail?.curso_id,
    detail?.classe_id,
  )
  
  // Form State
  const [studentData, setStudentData] = useState({
    nome: '',
    tipo_documento: 'BI',
    numero_documento: '',
    data_nascimento: '',
    telefone: '',
    email: '',
    pai_nome: '',
    mae_nome: ''
  })
  const [guardianData, setGuardianData] = useState({
    nome: '',
    contato: '',
    email: '',
    relacao: ''
  })
  const [studentRecord, setStudentRecord] = useState<StudentRecordForm>(readStudentRecord(null))
  const [initialRecord, setInitialRecord] = useState<StudentRecordForm>(readStudentRecord(null))
  const [intakeContext, setIntakeContext] = useState<IntakeContextForm>(readIntakeContext(null))
  const [initialContext, setInitialContext] = useState<IntakeContextForm>(readIntakeContext(null))
  const [documentos, setDocumentos] = useState<Record<string, string>>({})

  const [academic, setAcademic] = useState({
    turmaId: '',
    cursoId: '',
    classeId: ''
  })
  const [payment, setPayment] = useState({
    metodo: 'CASH' as PaymentMethod,
    referencia: '',
    amount: '',
    parcial: false,
    comprovativo_url: ''
  })
  
  const [priceHint, setPriceHint] = useState<string | null>(null)
  const [nadaAPagar, setNadaAPagar] = useState(false)
  const [loadingPrice, setLoadingPrice] = useState(false)
  const [capacityOverrideOpen, setCapacityOverrideOpen] = useState(false)
  const [capacityOverrideMotivo, setCapacityOverrideMotivo] = useState('')
  const [capacityOverrideError, setCapacityOverrideError] = useState<string | null>(null)
  const [calendarIssue, setCalendarIssue] = useState<{ code: AdmissionCalendarIssue; message: string } | null>(null)
  const [financialIssue, setFinancialIssue] = useState<string | null>(null)

  const reviewTurmaInPlace = () => {
    setCalendarIssue(null)
    setFinancialIssue(null)
    document.getElementById('admission-conversion-turma')?.scrollIntoView({ behavior: 'smooth', block: 'center' })
    document.getElementById('admission-conversion-turma')?.focus()
  }

  useEffect(() => {
    if (!isOpen || !candidaturaId) return
    idempotencyKeyRef.current = `admissao-convert-${candidaturaId}`
  }, [candidaturaId, isOpen])

  // Onboarding State
  const [enrollmentResult, setEnrollmentResult] = useState<{
    matriculaId: string;
    alunoId: string;
    pagamentoId: string | null;
    numeroMatricula: string;
    comprovante?: { ok?: boolean; printUrl?: string; error?: string } | null;
    recibo?: { ok?: boolean; status?: 'available' | 'pending' | 'error'; print_url?: string; error?: string } | null;
    itensPagamento: ConvertResponse['itens_pagamento'];
    valorTotal: number;
  } | null>(null)
  const [credentials, setCredentials] = useState<{
    login: string;
    senha?: string;
    status: string;
  } | null>(null)
  const [generatingAccess, setGeneratingAccess] = useState(false)
  const [portalError, setPortalError] = useState<string | null>(null)
  const [notificationSent, setNotificationSent] = useState(false)
  const [notificationError, setNotificationError] = useState<string | null>(null)

  // 1. Fetch Detail when ID changes
  useEffect(() => {
    if (!candidaturaId || !isOpen) {
      setEnrollmentResult(null)
      setCredentials(null)
      setPortalError(null)
      setNotificationSent(false)
      setNotificationError(null)
      return
    }
    
    setLoading(true)
    setEnrollmentResult(null) // Reset on new ID
    setCredentials(null)
    setNotificationError(null)
    setCalendarIssue(null)
    setFinancialIssue(null)

    fetch(`/api/secretaria/admissoes/lead?id=${candidaturaId}`)
      .then(res => res.json())
      .then(json => {
        if (json.ok && json.item) {
          const item = json.item as CandidaturaDetail
          setDetail(item)
          try {
            setNotificationSent(window.localStorage.getItem(`klasse:matricula:${candidaturaId}:whatsapp`) === 'sent')
          } catch {
            setNotificationSent(false)
          }
          
          setStudentData({
            nome: item.nome_candidato || '',
            tipo_documento: item.dados_candidato?.tipo_documento || 'BI',
            numero_documento: item.dados_candidato?.numero_documento || item.dados_candidato?.bi_numero || '',
            data_nascimento: item.dados_candidato?.data_nascimento || '',
            telefone: item.dados_candidato?.telefone || '',
            email: item.dados_candidato?.email || '',
            pai_nome: item.dados_candidato?.pai_nome || '',
            mae_nome: item.dados_candidato?.mae_nome || ''
          })
          
          setGuardianData({
            nome: item.dados_candidato?.responsavel_nome || '',
            contato: item.dados_candidato?.responsavel_contato || '',
            email: item.dados_candidato?.encarregado_email || '',
            relacao: item.dados_candidato?.encarregado_relacao || ''
          })
          
          setDocumentos(item.dados_candidato?.documentos || {})
          const record = readStudentRecord(item.dados_candidato?.campos_extras)
          setStudentRecord(record)
          setInitialRecord(record)
          const context = readIntakeContext(item.dados_candidato?.intake_context_v1)
          setIntakeContext(context)
          setInitialContext(context)

          setAcademic({
            cursoId: item.curso_id || '',
            classeId: item.classe_id || '',
            turmaId: item.turma_preferencial_id || ''
          })

          // INTELIGÊNCIA FINANCEIRA: Pré-preecher com dados da submissão pública
          if (item.dados_candidato?.pagamento) {
            const p = item.dados_candidato.pagamento;
            const metodo = ['CASH', 'TPA', 'TRANSFERENCIA'].includes(p.metodo ?? '')
              ? p.metodo as PaymentMethod
              : 'TRANSFERENCIA';
            setPayment({
              metodo,
              referencia: p.referencia || '',
              amount: p.amount == null ? '' : String(p.amount),
              parcial: p.parcial || false,
              comprovativo_url: p.comprovativo_url || '',
            })
          }
        }
      })
      .catch(err => console.error('Fetch error:', err))
      .finally(() => setLoading(false))
  }, [candidaturaId, isOpen])

  // 2. Fetch Pricing
  useEffect(() => {
    setNadaAPagar(false)
    if (!academic.turmaId || !detail?.ano_letivo) {
      setPriceHint(null)
      return
    }
    let active = true

    setLoadingPrice(true)
    const params = new URLSearchParams({
      ano: String(detail.ano_letivo),
      turma_id: academic.turmaId,
      escola_id: escolaId
    })

    fetch(`/api/financeiro/orcamento/matricula?${params.toString()}`, { cache: 'no-store' })
      .then(res => res.json())
      .then(json => {
        if (!active) return
        setNadaAPagar(Boolean(json.ok && json.data?.cobra_mensalidades === false && !Number(json.data.valor_matricula)))
        if (json.ok && json.data?.valor_matricula) {
          setPriceHint(String(json.data.valor_matricula))
          if (!payment.parcial) {
            setPayment(p => ({ ...p, amount: String(json.data.valor_matricula) }))
          }
        }
      })
      .catch(err => console.error('Pricing error:', err))
      .finally(() => active && setLoadingPrice(false))
    return () => { active = false }
  }, [academic.turmaId, detail?.ano_letivo, escolaId])

  const handleSaveOnly = async () => {
    if (!candidaturaId) return
    setSubmitting(true)
    try {
      const syncRes = await fetch('/api/secretaria/admissoes/draft', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          escolaId,
          candidaturaId,
          nome_candidato: studentData.nome,
          tipo_documento: studentData.tipo_documento,
          numero_documento: studentData.numero_documento,
          bi_numero: studentData.tipo_documento === 'BI' ? studentData.numero_documento : undefined,
          data_nascimento: studentData.data_nascimento,
          telefone: studentData.telefone,
          email: studentData.email,
          pai_nome: studentData.pai_nome,
          mae_nome: studentData.mae_nome,
          responsavel_nome: guardianData.nome,
          responsavel_contato: guardianData.contato,
          encarregado_email: guardianData.email,
          encarregado_relacao: guardianData.relacao,
          curso_id: academic.cursoId,
          classe_id: academic.classeId,
          turma_preferencial_id: academic.turmaId,
          documentos: documentos,
          student_record_patch: studentRecordPatch(studentRecord, initialRecord),
          intake_context_patch: intakeContextSchema.parse(intakeContextChanges(intakeContext, initialContext)),
          ano_letivo: detail?.ano_letivo
        })
      })

      if (!syncRes.ok) {
        const syncJson = await syncRes.json()
        throw new Error(syncJson.error || 'Erro ao salvar alterações')
      }

      success('Alterações guardadas', 'A candidatura foi atualizada. Pode continuar a revisão neste atendimento.')
      try {
        await onSaved?.()
      } catch {
        // A gravação foi concluída no servidor; a falha de revalidação não a anula.
        toastError('Fila desatualizada', 'As alterações foram guardadas. Use «Atualizar» na fila para ver os dados mais recentes.')
      }
    } catch (err: unknown) {
      toastError('Erro ao Salvar', getErrorMessage(err, 'Erro ao salvar alterações'))
    } finally {
      setSubmitting(false)
    }
  }

  const handleEfetivar = async (override?: { capacidade: boolean; motivo: string }) => {
    if (!candidaturaId || !academic.turmaId) {
      toastError('Dados incompletos', 'Selecione uma turma para continuar.')
      return
    }

    const overrideMotivo = override?.motivo.trim() ?? ''
    if (override?.capacidade && overrideMotivo.length < 10) {
      setCapacityOverrideError('Informe um motivo com pelo menos 10 caracteres.')
      return
    }

    setSubmitting(true)
    try {
      // 1. Sync Draft First (Ensures all edits are saved)
      const syncRes = await fetch('/api/secretaria/admissoes/draft', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          escolaId,
          candidaturaId,
          nome_candidato: studentData.nome,
          tipo_documento: studentData.tipo_documento,
          numero_documento: studentData.numero_documento,
          bi_numero: studentData.tipo_documento === 'BI' ? studentData.numero_documento : undefined,
          data_nascimento: studentData.data_nascimento,
          telefone: studentData.telefone,
          email: studentData.email,
          pai_nome: studentData.pai_nome,
          mae_nome: studentData.mae_nome,
          responsavel_nome: guardianData.nome,
          responsavel_contato: guardianData.contato,
          encarregado_email: guardianData.email,
          encarregado_relacao: guardianData.relacao,
          curso_id: academic.cursoId,
          classe_id: academic.classeId,
          turma_preferencial_id: academic.turmaId,
          documentos: documentos,
          student_record_patch: studentRecordPatch(studentRecord, initialRecord),
          intake_context_patch: intakeContextSchema.parse(intakeContextChanges(intakeContext, initialContext)),
          ano_letivo: detail?.ano_letivo
        })
      })

      if (!syncRes.ok) {
        const syncJson = await syncRes.json()
        throw new Error(syncJson.error || 'Erro ao sincronizar dados do rascunho')
      }

      // 2. Convert to Matricula
      const idempotencyKey = idempotencyKeyRef.current ?? `admissao-convert-${candidaturaId}`;
      idempotencyKeyRef.current = idempotencyKey;

      const res = await fetch('/api/secretaria/admissoes/convert', {
        method: 'POST',
        headers: { 
          'Content-Type': 'application/json',
          'Idempotency-Key': idempotencyKey
        },
        body: JSON.stringify({
          candidatura_id: candidaturaId,
          turma_id: academic.turmaId,
          ...(nadaAPagar ? { metodo_pagamento: 'CASH' } : {
            metodo_pagamento: payment.metodo,
            referencia: payment.referencia,
            comprovativo_url: payment.comprovativo_url,
            amount: Number(payment.amount),
            parcial: payment.parcial,
          }),
          override_capacidade: override?.capacidade ?? false,
          override_motivo: override?.capacidade ? overrideMotivo : undefined,
        })
      })

      const json = await res.json().catch(() => null) as ConvertResponse | null
      if (!res.ok) {
        if (!override?.capacidade && json?.code === 'TURMA_LOTADA_CAPACIDADE') {
          setCapacityOverrideError(json.error ?? 'A turma selecionada está lotada.')
          setCapacityOverrideOpen(true)
          return
        }
        const code = json?.code
        if (code === 'ACADEMIC_CALENDAR_NOT_CONFIGURED' || code === 'ACADEMIC_CALENDAR_YEAR_MISMATCH') {
          setCalendarIssue({
            code,
            message: json?.details || json?.error || 'Reveja o calendário académico da turma.',
          })
          return
        }
        if (code === 'FINANCIAL_ENTRY_DATE_CONFLICT' || code === 'FINANCIAL_START_OUTSIDE_ACADEMIC_CALENDAR') {
          setFinancialIssue(json?.details || json?.error || 'Reveja a turma e o plano financeiro antes de finalizar.')
          return
        }
        throw new Error(json?.error || 'Erro ao converter matrícula')
      }
      if (!json?.matricula_id) {
        throw new Error('Matrícula efetivada sem identificador retornado.')
      }

      success(
        json.idempotent ? 'Matrícula já estava efetivada' : 'Matrícula efetivada',
        json.idempotent
          ? `A operação já tinha sido concluída para ${detail?.nome_candidato ?? 'este aluno'}.`
          : `O aluno ${detail?.nome_candidato} foi matriculado com sucesso.`
      )
      setCapacityOverrideOpen(false)
      setCapacityOverrideMotivo('')
      setCapacityOverrideError(null)
      
      const newAlunoId = json.aluno_id ?? detail?.id ?? '';
      setEnrollmentResult({
        matriculaId: json.matricula_id,
        alunoId: newAlunoId,
        pagamentoId: json.pagamento_id ?? null,
        numeroMatricula: json?.numero_matricula ?? '',
        comprovante: json.comprovante ?? null,
        recibo: json.recibo ?? null,
        itensPagamento: json.itens_pagamento ?? [],
        valorTotal: Number(json.valor_total ?? 0),
      })

      onSuccess(json.matricula_id)
      
      // AUTO-TRIGGER ACCESS GENERATION (Zero Friction)
      if (newAlunoId) {
        handleGerarAcesso(newAlunoId)
      }
    } catch (err: unknown) {
      toastError('Falha na Matrícula', getErrorMessage(err, 'Erro ao converter matrícula'))
    } finally {
      setSubmitting(false)
    }
  }

  const handleGerarAcesso = async (targetId?: string) => {
    const aid = targetId || enrollmentResult?.alunoId
    if (!aid) return

    setGeneratingAccess(true)
    setPortalError(null)
    try {
      const res = await fetch('/api/secretaria/alunos/liberar-acesso', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          alunoIds: [aid],
          escolaId,
          gerarCredenciais: true,
          canal: 'whatsapp'
        })
      })

      const json = await res.json()
      const detalhe = json.detalhes?.[0]
      if (!res.ok || !detalhe || !['activated', 'already_activated'].includes(detalhe.status) || !detalhe.login) {
        throw new Error(detalhe?.error || json.error || 'Falha ao liberar acesso')
      }

      if (detalhe) {
        setCredentials({
          login: detalhe.login || '',
          senha: detalhe.senha,
          status: detalhe.status
        })
        // Only show toast if it wasn't the automatic trigger or if we want extra confirmation
        success(
          detalhe.status === 'already_activated' ? 'Acesso já estava liberado' : 'Acesso Liberado',
          detalhe.senha ? 'As credenciais estão prontas para entregar ao encarregado.' : 'O acesso já existe; não redefinimos a senha neste retry.'
        )
      } else {
        throw new Error('O portal respondeu sem credenciais. Tente novamente.')
      }
    } catch (err: unknown) {
      setPortalError(getErrorMessage(err, 'Falha ao liberar acesso'))
      toastError('Erro ao Liberar Acesso', getErrorMessage(err, 'Falha ao liberar acesso'))
    } finally {
      setGeneratingAccess(false)
    }
  }

  const handleNotifyWhatsApp = () => {
    setNotificationError(null)
    if (!guardianData.contato || !detail) {
      setNotificationError('Não existe contacto válido do encarregado para abrir o WhatsApp.')
      return
    }

    // Normalização do número para Angola (+244)
    let phone = guardianData.contato.replace(/\D/g, '');
    if (phone.length === 9) phone = `244${phone}`;
    else if (phone.length > 9 && !phone.startsWith('244')) phone = `244${phone}`;

    let message = `Olá ${guardianData.nome}! A matrícula de *${studentData.nome}* foi efetivada com sucesso no KLASSE. 🎓\n\nProtocolo: ${displayProtocol(detail)}`;
    
    if (credentials) {
      message += `\n\n*Dados de Acesso ao Portal:*\nLink: ${window.location.origin}/login\nUsuário: ${credentials.login}\nSenha: ${credentials.senha || '********'}`;
    } else {
      message += `\n\nJá pode aceder ao Portal do Aluno para acompanhar as notas e pagamentos.`;
    }

    const url = `https://wa.me/${phone}?text=${encodeURIComponent(message)}`;
    const opened = window.open(url, '_blank', 'noopener,noreferrer');
    if (!opened) {
      setNotificationError('O navegador bloqueou a abertura do WhatsApp. Permita pop-ups e tente novamente.')
      return
    }
    setNotificationSent(true)
    try { window.localStorage.setItem(`klasse:matricula:${candidaturaId}:whatsapp`, 'sent') } catch {}
    success('WhatsApp preparado', 'A mensagem foi aberta para revisão antes do envio.')
  }

  const copyToClipboard = (text: string) => {
    navigator.clipboard.writeText(text)
    success('Copiado', 'Informação copiada para a área de transferência.')
  }

  const removeDocument = async (documentKey: string, path: string) => {
    if (!candidaturaId) throw new Error('Candidatura não carregada.')

    const res = await fetch('/api/secretaria/admissoes/documentos/remove', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        escolaId,
        candidaturaId,
        documentKey,
        path,
      }),
    })
    const json = await res.json().catch(() => null)
    if (!res.ok || !json?.ok) {
      throw new Error(json?.error || 'Erro ao remover documento.')
    }
  }

  const filteredTurmas = useMemo(() => {
    const turmaOptions = turmas as TurmaOption[]
    if (!academic.cursoId) return turmas
    return turmaOptions.filter(t => t.curso_id === academic.cursoId)
  }, [turmas, academic.cursoId])

  const selectedTurma = useMemo(
    () => (turmas as TurmaOption[]).find((turma) => turma.id === academic.turmaId) ?? null,
    [turmas, academic.turmaId]
  )

  const paymentSummary = useMemo(() => {
    if (nadaAPagar) return "Sem valores a pagar"
    const amount = Number(payment.amount)
    if (!Number.isFinite(amount) || amount <= 0) return "Valor pendente de confirmação"
    const formatted = amount.toLocaleString("pt-AO")
    return `${formatted} Kz · ${payment.metodo === "CASH" ? "Dinheiro" : payment.metodo === "TPA" ? "TPA" : "Transferência"}${payment.parcial ? " · parcial" : ""}`
  }, [nadaAPagar, payment.amount, payment.metodo, payment.parcial])

  // Get unique courses from turmas
  const cursosDisponiveis = useMemo(() => {
    const map = new Map<string, { value: string; label: string }>();
    ;(turmas as TurmaOption[]).forEach(t => {
      const cid = t.curso_id;
      if (cid && !map.has(cid)) {
        map.set(cid, { value: cid, label: t.curso_nome || 'Curso' });
      }
    });
    return Array.from(map.values());
  }, [turmas]);

  return (
    <Sheet open={isOpen} onOpenChange={onClose}>
      <SheetContent overlayClassName={elevated ? "z-[90]" : undefined} className={`sm:max-w-[540px] p-0 flex flex-col h-full overflow-hidden border-l border-border bg-card text-foreground shadow-2xl ${elevated ? "z-[90]" : ""}`}>
        <SheetHeader className="shrink-0 border-b border-border bg-card p-5 text-foreground sm:p-6">
          <div className="flex items-center gap-3 mb-2">
            <div className="bg-amber p-2 rounded-xl">
              <Check className="h-5 w-5 text-amber-950" />
            </div>
            <Badge variant="outline" className="border-border text-[10px] uppercase text-muted-foreground">
              Conversão de Admissão
            </Badge>
          </div>
          <SheetTitle className="text-2xl font-bold text-foreground">Efetivar Matrícula</SheetTitle>
          <SheetDescription className="text-muted-foreground">
            {detail?.ano_letivo ? `Ano lectivo do pedido: ${detail.ano_letivo}/${detail.ano_letivo + 1}` : "Escolha a turma para concluir a matrícula."}
          </SheetDescription>
        </SheetHeader>

        <div className="custom-scrollbar flex-1 space-y-5 overflow-y-auto bg-muted/30 p-4 sm:p-6">
          {turmasError && <p role="alert" className="text-sm text-foreground">Não foi possível carregar as turmas deste ano lectivo.</p>}
          {calendarIssue && (
            <AdmissionCalendarResolution
              escolaId={escolaId}
              anoLetivo={detail?.ano_letivo ?? null}
              issue={calendarIssue.code}
              message={calendarIssue.message}
              onReviewTurma={reviewTurmaInPlace}
              onResume={() => setCalendarIssue(null)}
            />
          )}
          {financialIssue && (
            <section role="alert" className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-foreground dark:border-amber-500/40 dark:bg-amber-500/10">
              <p className="font-bold">Rever competência financeira</p>
              <p className="mt-1 text-xs text-muted-foreground">{financialIssue}</p>
              <p className="mt-2 text-xs text-muted-foreground">A candidatura está preservada. Reveja a turma e os valores neste formulário.</p>
              <button type="button" onClick={reviewTurmaInPlace}
                className="mt-3 min-h-10 rounded-lg border border-border bg-card px-3 py-2 text-xs font-semibold text-foreground hover:bg-muted">
                Rever turma e pagamento
              </button>
            </section>
          )}
          {loading ? (
            <div className="flex flex-col items-center justify-center py-20 gap-4">
              <Loader2 className="w-10 h-10 text-amber animate-spin" />
              <p className="text-sm font-bold text-muted-foreground">Carregando dados do candidato...</p>
            </div>
          ) : enrollmentResult ? (
            <div className="flex flex-col items-center justify-center py-10 text-center animate-in fade-in zoom-in-95 duration-500">
              <div className="h-20 w-20 rounded-full bg-green-100 dark:bg-green-500/15 flex items-center justify-center mb-6 shadow-sm">
                <Check className="h-10 w-10 text-green-600" />
              </div>
              <h3 className="text-2xl font-black text-foreground mb-2">Matrícula Efetivada!</h3>
              <p className="text-muted-foreground mb-8 max-w-xs mx-auto">
                A matrícula de <strong className="text-foreground">{studentData.nome}</strong> foi concluída com sucesso.
              </p>

              <div className="mb-6 w-full rounded-2xl border border-border bg-card p-4 text-left shadow-sm">
                <p className="text-xs font-black uppercase tracking-widest text-muted-foreground">Número da matrícula</p>
                <p className="mt-1 text-xl font-black text-foreground">{enrollmentResult.numeroMatricula || 'Gerado no sistema'}</p>
                <p className="mt-4 text-xs font-black uppercase tracking-widest text-muted-foreground">Comprovante de matrícula</p>
                {enrollmentResult.comprovante?.ok && enrollmentResult.comprovante.printUrl ? (
                  <a href={enrollmentResult.comprovante.printUrl} target="_blank" rel="noreferrer" className="mt-2 inline-flex rounded-xl bg-emerald-700 px-4 py-2 text-xs font-black text-white">Abrir comprovante</a>
                ) : (
                  <p className="mt-2 text-xs text-amber-800 dark:text-amber-300">A matrícula está concluída, mas o comprovante ainda não foi emitido. Emita-o pela área de documentos.</p>
                )}
                {enrollmentResult.comprovante?.error && <p className="mt-2 text-[11px] text-amber-700 dark:text-amber-300">Motivo técnico: {enrollmentResult.comprovante.error}</p>}
                {enrollmentResult.pagamentoId && <>
                <p className="mt-4 text-xs font-black uppercase tracking-widest text-muted-foreground">Recibo financeiro</p>
                {enrollmentResult.recibo?.ok && enrollmentResult.recibo.print_url ? (
                  <a href={enrollmentResult.recibo.print_url} target="_blank" rel="noreferrer" className="mt-2 inline-flex rounded-xl bg-foreground px-4 py-2 text-xs font-bold text-background">Abrir recibo</a>
                ) : enrollmentResult.recibo?.status === 'pending' ? (
                  <p className="mt-2 rounded-xl bg-amber-50 dark:bg-amber-500/10 p-3 text-xs text-amber-800 dark:text-amber-300">Pagamento registado. O recibo será disponibilizado após a liquidação.</p>
                ) : (
                  <p className="mt-2 rounded-xl bg-rose-50 dark:bg-rose-500/10 p-3 text-xs text-rose-800 dark:text-rose-300">Não foi possível emitir o recibo automaticamente. Tente novamente pela área de documentos.</p>
                )}
                {enrollmentResult.recibo?.error && <p className="mt-2 text-[11px] text-amber-700 dark:text-amber-300">Motivo técnico: {enrollmentResult.recibo.error}</p>}
                {enrollmentResult.pagamentoId && !enrollmentResult.recibo?.ok && (
                  <AdmissionReceiptRecovery pagamentoId={enrollmentResult.pagamentoId} escolaId={escolaId} />
                )}
                </>}
              </div>

              {enrollmentResult.pagamentoId && <div className="mb-6 w-full rounded-2xl border border-border bg-muted/50 p-4 text-left">
                <div className="flex items-center justify-between gap-3">
                  <p className="text-xs font-black uppercase tracking-widest text-muted-foreground">Itens pagos</p>
                  <span className="text-xs font-black text-foreground">{enrollmentResult.itensPagamento?.length ?? 0} item(ns) · {Math.max((enrollmentResult.itensPagamento?.length ?? 0) - 1, 0)} serviço(s) selecionado(s)</span>
                </div>
                <div className="mt-3 divide-y divide-border">
                  {(enrollmentResult.itensPagamento ?? []).map((item, index) => (
                    <div key={`${item.nome ?? item.descricao ?? 'item'}-${index}`} className="flex items-center justify-between gap-4 py-2 text-sm">
                      <span className="text-muted-foreground">{item.nome ?? item.descricao ?? 'Serviço escolar'}{Number(item.quantidade ?? 1) > 1 ? ` × ${item.quantidade}` : ''}</span>
                      <strong className="text-foreground">{formatAoa(Number(item.preco ?? item.valor ?? 0) * Number(item.quantidade ?? 1))}</strong>
                    </div>
                  ))}
                </div>
                <div className="mt-3 flex items-center justify-between border-t border-border pt-3 text-sm font-black">
                  <span>Total</span><span>{formatAoa(enrollmentResult.valorTotal)}</span>
                </div>
              </div>}

              <div className="mb-6 w-full rounded-2xl border border-border bg-card p-4 text-left shadow-sm">
                <p className="text-xs font-black uppercase tracking-widest text-muted-foreground">Resumo académico e financeiro</p>
                <div className="mt-3 grid gap-3 text-xs sm:grid-cols-2">
                  <div><span className="block text-muted-foreground">Ano letivo</span><strong className="text-foreground">{detail?.ano_letivo ?? "Não informado"}</strong></div>
                  <div><span className="block text-muted-foreground">Turma</span><strong className="text-foreground">{selectedTurma?.nome ?? selectedTurma?.turma_codigo ?? "Não informada"}</strong></div>
                  <div className="sm:col-span-2"><span className="block text-muted-foreground">Pagamento informado</span><strong className="text-foreground">{paymentSummary}</strong></div>
                </div>
              </div>

              <div className="mb-6 w-full rounded-2xl border border-border bg-card p-4 text-left shadow-sm">
                <p className="text-xs font-black uppercase tracking-widest text-muted-foreground">Checklist do atendimento</p>
                <div className="mt-3 space-y-2 text-xs">
                  <div className="flex items-center justify-between gap-3"><span>Matrícula criada</span><span className="font-black text-emerald-700 dark:text-emerald-300">Concluído</span></div>
                  <div className="flex items-center justify-between gap-3"><span>Comprovante de matrícula</span><span className={enrollmentResult.comprovante?.ok ? "font-black text-emerald-700 dark:text-emerald-300" : "font-black text-amber-700 dark:text-amber-300"}>{enrollmentResult.comprovante?.ok ? "Disponível" : "Pendente"}</span></div>
                  <div className="flex items-center justify-between gap-3"><span>Recibo financeiro</span><span className={enrollmentResult.recibo?.ok ? "font-black text-emerald-700 dark:text-emerald-300" : enrollmentResult.recibo?.status === 'error' ? "font-black text-rose-700 dark:text-rose-300" : "font-black text-amber-700 dark:text-amber-300"}>{enrollmentResult.recibo?.ok ? "Disponível" : enrollmentResult.recibo?.status === 'error' ? "Erro" : "Pendente"}</span></div>
                  <div className="flex items-center justify-between gap-3"><span>Portal do aluno</span><span className={credentials ? "font-black text-emerald-700 dark:text-emerald-300" : "font-black text-amber-700 dark:text-amber-300"}>{credentials ? "Liberado" : "Pendente"}</span></div>
                  <div className="flex items-center justify-between gap-3"><span>WhatsApp preparado</span><span className={notificationSent ? "font-black text-emerald-700 dark:text-emerald-300" : "font-black text-amber-700 dark:text-amber-300"}>{notificationSent ? "Concluído" : "Pendente"}</span></div>
                </div>
              </div>

              <div className="w-full space-y-4">
                {/* Ação Principal: Notificar */}
                <Button
                  onClick={handleNotifyWhatsApp}
                  className="min-h-12 w-full rounded-xl bg-[#25D366] px-4 py-3 text-sm font-bold text-black transition hover:brightness-95"
                >
                  <Send className="w-5 h-5 mr-3" />
                  {notificationSent ? 'Abrir WhatsApp novamente' : 'Notificar via WhatsApp'}
                </Button>
                {notificationError && <div className="rounded-xl border border-rose-200 dark:border-rose-500/30 bg-rose-50 dark:bg-rose-500/10 p-3 text-left text-xs text-rose-700 dark:text-rose-300"><p>{notificationError}</p><button type="button" onClick={handleNotifyWhatsApp} className="mt-2 font-black underline">Tentar novamente</button></div>}

                {!credentials ? (
                  <div className="p-6 bg-muted/50 rounded-3xl border border-border space-y-3">
                    <p className="text-[10px] font-black text-muted-foreground uppercase tracking-widest text-left">Onboarding Digital</p>
                    <p className="text-xs text-muted-foreground text-left">
                      {guardianData.email ? 'O e-mail será enviado automaticamente.' : 'Nenhum e-mail detectado. Use o WhatsApp para entregar os acessos.'}
                    </p>
                    <Button
                      onClick={() => handleGerarAcesso()}
                      loading={generatingAccess}
                      tone="gold"
                      variant="outline"
                      className="w-full rounded-xl h-12 font-bold text-xs"
                    >
                      <ShieldCheck className="w-4 h-4 mr-2" />
                      Gerar Acesso ao Portal
                    </Button>
                    {portalError && <div className="rounded-xl border border-rose-200 dark:border-rose-500/30 bg-rose-50 dark:bg-rose-500/10 p-3 text-xs text-rose-700 dark:text-rose-300"><p>{portalError}</p><button type="button" onClick={() => void handleGerarAcesso()} className="mt-2 font-black underline">Tentar novamente</button></div>}
                  </div>
                ) : (
                  <div className="p-6 bg-green-50 dark:bg-green-500/10 rounded-3xl border border-green-100 dark:border-green-500/25 space-y-4">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2 text-green-700 dark:text-green-300 font-bold">
                        <ShieldCheck className="w-5 h-5" />
                        Credenciais Geradas
                      </div>
                      <button 
                        onClick={() => copyToClipboard(`Login: ${credentials.login}\nSenha: ${credentials.senha}`)}
                        className="text-[10px] font-black text-green-600 hover:text-green-800 uppercase"
                      >
                        Copiar Tudo
                      </button>
                    </div>
                    <div className="grid grid-cols-2 gap-4 text-left">
                      <div className="bg-card p-3 rounded-xl border border-green-200/50">
                        <p className="text-[9px] font-bold text-muted-foreground uppercase">Usuário</p>
                        <p className="text-sm font-mono font-bold text-foreground">{credentials.login}</p>
                      </div>
                      <div className="bg-card p-3 rounded-xl border border-green-200/50">
                        <p className="text-[9px] font-bold text-muted-foreground uppercase">Senha</p>
                        <p className="text-sm font-mono font-bold text-foreground">{credentials.senha || '********'}</p>
                      </div>
                    </div>
                  </div>
                )}

                <div className="pt-4 flex flex-col gap-3">
                  <button
                    onClick={onClose}
                    className="text-muted-foreground hover:text-amber font-bold text-sm transition-colors"
                  >
                    Fechar e voltar à candidatura
                  </button>
                </div>
              </div>
            </div>
          ) : detail && (
            <>
              {/* Seção 1: Dados Pessoais do Estudante */}
              <section className="space-y-4">
                <div className="flex items-center gap-2 text-xs font-black uppercase tracking-widest text-muted-foreground">
                  <User className="w-3.5 h-3.5" />
                  Dados Pessoais
                </div>
                <div className="grid gap-4 rounded-xl border border-border bg-card p-4 shadow-sm sm:p-5">
                  <div className="space-y-1.5">
                    <label className="text-xs font-bold text-foreground">Nome Completo</label>
                    <Input 
                      value={studentData.nome}
                      onChange={(e) => setStudentData(prev => ({ ...prev, nome: e.target.value }))}
                      placeholder="Nome do aluno"
                      className="rounded-xl font-bold"
                    />
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <Select 
                      label="Documento"
                      value={studentData.tipo_documento} 
                      onChange={(e) => setStudentData(prev => ({ ...prev, tipo_documento: e.target.value }))}
                      options={[
                        { value: 'BI', label: 'BI' },
                        { value: 'Cédula Pessoal', label: 'Cédula' },
                        { value: 'Passaporte', label: 'Passaporte' },
                        { value: 'Folha de 25 linhas', label: 'Folha 25L' },
                        { value: 'Outro', label: 'Outro' }
                      ]}
                    />
                    <div className="space-y-1.5">
                      <label className="text-xs font-bold text-foreground">Nº Documento</label>
                      <Input 
                        value={studentData.numero_documento}
                        onChange={(e) => setStudentData(prev => ({ ...prev, numero_documento: e.target.value.toUpperCase() }))}
                        placeholder="Número"
                        className="rounded-xl font-mono"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div className="space-y-1.5">
                      <label className="text-xs font-bold text-foreground">Data Nascimento</label>
                      <Input 
                        type="date"
                        value={studentData.data_nascimento}
                        onChange={(e) => setStudentData(prev => ({ ...prev, data_nascimento: e.target.value }))}
                        className="rounded-xl"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <label className="text-xs font-bold text-foreground">Telefone</label>
                      <Input 
                        value={studentData.telefone}
                        onChange={(e) => setStudentData(prev => ({ ...prev, telefone: e.target.value }))}
                        placeholder="+244"
                        className="rounded-xl"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2 border-t border-border">
                    <div className="space-y-1.5">
                      <label className="text-xs font-bold text-foreground">Nome do Pai</label>
                      <Input 
                        value={studentData.pai_nome}
                        onChange={(e) => setStudentData(prev => ({ ...prev, pai_nome: e.target.value }))}
                        placeholder="Nome do pai"
                        className="rounded-xl text-xs"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <label className="text-xs font-bold text-foreground">Nome da Mãe</label>
                      <Input 
                        value={studentData.mae_nome}
                        onChange={(e) => setStudentData(prev => ({ ...prev, mae_nome: e.target.value }))}
                        placeholder="Nome da mãe"
                        className="rounded-xl text-xs"
                      />
                    </div>
                  </div>
                </div>
              </section>

              <section className="space-y-3 rounded-xl border border-border bg-card p-4">
                <h3 className="text-sm font-bold text-foreground">Identificação civil e encarregado</h3>
                <StudentRecordFields value={studentRecord} disabled={submitting}
                  onChange={(key, value) => setStudentRecord(prev => ({ ...prev, [key]: value }))} />
              </section>

              <IntakeContextFields value={intakeContext} disabled={submitting}
                onChange={(key, value) => setIntakeContext(prev => ({ ...prev, [key]: value }))} />

              {/* Seção 2: Dados do Responsável */}
              <section className="space-y-4">
                <div className="flex items-center gap-2 text-xs font-black uppercase tracking-widest text-muted-foreground">
                  <User className="w-3.5 h-3.5" />
                  Responsável / Encarregado
                </div>
                <div className="grid gap-4 rounded-xl border border-border bg-card p-4 shadow-sm sm:p-5">
                  <div className="space-y-1.5">
                    <label className="text-xs font-bold text-foreground">Nome do Encarregado</label>
                    <Input 
                      value={guardianData.nome}
                      onChange={(e) => setGuardianData(prev => ({ ...prev, nome: e.target.value }))}
                      placeholder="Nome completo"
                      className="rounded-xl font-bold"
                    />
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div className="space-y-1.5">
                      <label className="text-xs font-bold text-foreground">Contato</label>
                      <Input 
                        value={guardianData.contato}
                        onChange={(e) => setGuardianData(prev => ({ ...prev, contato: e.target.value }))}
                        placeholder="Telefone"
                        className="rounded-xl"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <label className="text-xs font-bold text-foreground">Relação</label>
                      <Select 
                        value={guardianData.relacao} 
                        onChange={(e) => setGuardianData(prev => ({ ...prev, relacao: e.target.value }))}
                        options={[
                          { value: 'Pai', label: 'Pai' },
                          { value: 'Mãe', label: 'Mãe' },
                          { value: 'Tio/a', label: 'Tio/a' },
                          { value: 'Avô/ó', label: 'Avô/ó' },
                          { value: 'Outro', label: 'Outro' }
                        ]}
                      />
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <label className="text-xs font-bold text-foreground">Email do Encarregado</label>
                    <Input 
                      value={guardianData.email}
                      onChange={(e) => setGuardianData(prev => ({ ...prev, email: e.target.value }))}
                      placeholder="email@exemplo.com"
                      className="rounded-xl"
                    />
                  </div>
                </div>
              </section>

              {/* Seção 3: Documentação */}
              <section className="space-y-4">
                <div className="flex items-center gap-2 text-xs font-black uppercase tracking-widest text-muted-foreground">
                  <FileText className="w-3.5 h-3.5" />
                  Documentação Obrigatória
                </div>
                <div className="grid gap-3">
                  <DocumentUpload
                    label="BI ou Cédula do Aluno"
                    description="Cópia do documento de identidade"
                    escolaId={escolaId}
                    candidaturaId={candidaturaId || 'temp'}
	                    initialPath={documentos.bi_aluno}
	                    onUploadSuccess={(path) => setDocumentos(prev => ({ ...prev, bi_aluno: path }))}
	                    onRemove={async (path) => {
	                      await removeDocument('bi_aluno', path)
	                      setDocumentos(prev => {
	                        const next = { ...prev }
	                        delete next.bi_aluno
	                        return next
	                      })
	                    }}
	                  />
                  <DocumentUpload
                    label="Certificado ou Declaração"
                    description="Certificado de habilitações ou declaração de notas"
                    escolaId={escolaId}
                    candidaturaId={candidaturaId || 'temp'}
	                    initialPath={documentos.notas}
	                    onUploadSuccess={(path) => setDocumentos(prev => ({ ...prev, notas: path }))}
	                    onRemove={async (path) => {
	                      await removeDocument('notas', path)
	                      setDocumentos(prev => {
	                        const next = { ...prev }
	                        delete next.notas
	                        return next
	                      })
	                    }}
	                  />
                  <DocumentUpload
                    label="Atestado Médico"
                    description="Declaração de aptidão física"
                    escolaId={escolaId}
                    candidaturaId={candidaturaId || 'temp'}
	                    initialPath={documentos.atestado_medico}
	                    onUploadSuccess={(path) => setDocumentos(prev => ({ ...prev, atestado_medico: path }))}
	                    onRemove={async (path) => {
	                      await removeDocument('atestado_medico', path)
	                      setDocumentos(prev => {
	                        const next = { ...prev }
	                        delete next.atestado_medico
	                        return next
	                      })
	                    }}
	                  />
                  <DocumentUpload
                    label="Folha de 25 linhas"
                    description="Documento complementar"
                    escolaId={escolaId}
                    candidaturaId={candidaturaId || 'temp'}
	                    initialPath={documentos.folha_25_linhas}
	                    onUploadSuccess={(path) => setDocumentos(prev => ({ ...prev, folha_25_linhas: path }))}
	                    onRemove={async (path) => {
	                      await removeDocument('folha_25_linhas', path)
	                      setDocumentos(prev => {
	                        const next = { ...prev }
	                        delete next.folha_25_linhas
	                        return next
	                      })
	                    }}
	                  />
                  <DocumentUpload
                    label="Outro documento"
                    description="Anexo genérico"
                    escolaId={escolaId}
                    candidaturaId={candidaturaId || 'temp'}
	                    initialPath={documentos.outro_documento}
	                    onUploadSuccess={(path) => setDocumentos(prev => ({ ...prev, outro_documento: path }))}
	                    onRemove={async (path) => {
	                      await removeDocument('outro_documento', path)
	                      setDocumentos(prev => {
	                        const next = { ...prev }
	                        delete next.outro_documento
	                        return next
	                      })
	                    }}
	                  />
                </div>
              </section>

              {/* Seção 3: Fit Acadêmico */}
              <section className="space-y-4">
                <div className="flex items-center gap-2 text-xs font-black uppercase tracking-widest text-muted-foreground">
                  <GraduationCap className="w-3.5 h-3.5" />
                  Ajuste Académico
                </div>
                
                <div className="grid gap-4 rounded-xl border border-border bg-card p-4 shadow-sm sm:p-5">
                  <Select 
                    label="Curso Pretendido"
                    value={academic.cursoId} 
                    onChange={(e) => setAcademic(prev => ({ ...prev, cursoId: e.target.value, turmaId: '' }))}
                    options={[
                      { value: '', label: 'Selecione o curso' },
                      ...cursosDisponiveis
                    ]}
                  />

                  <Select
                    id="admission-conversion-turma"
                    label="Turma Designada"
                    value={academic.turmaId}
                    onChange={(e) => {
                      setAcademic(prev => ({ ...prev, turmaId: e.target.value }))
                      setCalendarIssue(null)
                      setFinancialIssue(null)
                    }}
                    options={[
                      { value: '', label: 'Escolha a turma' },
                      ...filteredTurmas.map(t => ({ value: t.id, label: `${t.nome} (${t.classe_nome})` }))
                    ]}
                  />
                  
                  {filteredTurmas.length === 0 && academic.cursoId && (
                    <p className="text-[10px] text-rose-500 font-bold flex items-center gap-1">
                      <AlertCircle className="w-3 h-3" />
                      Nenhuma turma disponível para este curso.
                    </p>
                  )}
                </div>
              </section>

              {/* Seção 3: Financeiro */}
              {!nadaAPagar && <section className="space-y-4">
                <div className="flex items-center gap-2 text-xs font-black uppercase tracking-widest text-muted-foreground">
                  <CreditCard className="w-3.5 h-3.5" />
                  Pagamento de Matrícula
                </div>

                <div className="grid gap-5 rounded-xl border border-border bg-card p-4 shadow-sm sm:p-5">
                  <div className="flex items-center justify-between p-3 bg-amber-50 dark:bg-amber-500/10 rounded-xl border border-amber-100 dark:border-amber-500/25">
                    <div className="flex items-center gap-2">
                      <Banknote className="w-4 h-4 text-amber-700 dark:text-amber-300" />
                      <span className="text-xs font-bold text-amber-900 dark:text-amber-200">Taxa de Matrícula</span>
                    </div>
                    {loadingPrice ? (
                      <Loader2 className="w-3 h-3 animate-spin text-amber-700 dark:text-amber-300" />
                    ) : (
                      <span className="text-sm font-black text-amber-900 dark:text-amber-200">
                        {priceHint ? `${Number(priceHint).toLocaleString('pt-AO')} Kz` : '—'}
                      </span>
                    )}
                  </div>

                  <div className="space-y-2">
                    <label className="text-xs font-bold text-foreground">Método de Pagamento</label>
                    <div className="grid grid-cols-3 gap-2">
                      {PAYMENT_METHOD_OPTIONS.map(option => (
                        <button
                          key={option.value}
                          type="button"
                          onClick={() => setPayment(p => ({ ...p, metodo: option.value }))}
                          className={`py-3 px-2 rounded-xl text-[10px] font-black border transition-all ${
                            payment.metodo === option.value
                              ? 'border-foreground bg-foreground text-background' 
                              : 'bg-card text-muted-foreground border-border hover:bg-muted'
                          }`}
                        >
                          <span className="block">{option.label}</span>
                          <span className={`mt-1 block text-[9px] font-semibold normal-case ${
                            payment.metodo === option.value ? 'text-background/70' : 'text-muted-foreground'
                          }`}>
                            {option.helper}
                          </span>
                        </button>
                      ))}
                    </div>
                  </div>

                  {payment.metodo !== 'CASH' && (
                    <div className="space-y-1.5">
                      <label className="text-xs font-bold text-foreground">Referência do Comprovativo</label>
                      <Input 
                        value={payment.referencia}
                        onChange={(e) => setPayment(p => ({ ...p, referencia: e.target.value.toUpperCase() }))}
                        placeholder="Ex: MCX-12345"
                        className="rounded-xl font-mono uppercase"
                      />
                    </div>
                  )}

                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <label className="text-xs font-bold text-foreground">Valor Pago</label>
                      <button 
                        onClick={() => setPayment(p => ({ ...p, parcial: !p.parcial }))}
                        className={`text-[10px] font-bold px-2 py-0.5 rounded-lg transition-colors ${
                          payment.parcial ? 'bg-rose-100 dark:bg-rose-500/15 text-rose-700 dark:text-rose-300' : 'text-muted-foreground hover:text-foreground'
                        }`}
                      >
                        {payment.parcial ? 'Pagamento Parcial ON' : 'Definir Parcial?'}
                      </button>
                    </div>
                    <Input 
                      type="number"
                      value={payment.amount}
                      onChange={(e) => setPayment(p => ({ ...p, amount: e.target.value }))}
                      placeholder="0.00"
                      className="rounded-xl text-lg font-black"
                    />
                  </div>

                  {payment.metodo !== 'CASH' && (
                    <div className="pt-2">
                      <p className="text-xs font-bold text-foreground mb-2">Comprovativo de Pagamento</p>
                      <DocumentUpload
                        label="Upload Comprovativo"
                        description="PDF ou Imagem do talão"
                        escolaId={escolaId}
	                        candidaturaId={candidaturaId || 'temp'}
	                        onUploadSuccess={(url) => setPayment(p => ({ ...p, comprovativo_url: url }))}
	                        initialPath={payment.comprovativo_url || null}
	                        onRemove={async (path) => {
	                          await removeDocument('comprovativo_pagamento', path)
	                          setPayment(p => ({ ...p, comprovativo_url: '' }))
	                        }}
	                      />
                    </div>
                  )}
                </div>
              </section>}

              <div className="rounded-xl bg-blue-50 dark:bg-blue-500/10 p-4 flex gap-3 items-start border border-blue-100 dark:border-blue-500/25">
                <Info className="w-4 h-4 text-blue-600 shrink-0 mt-0.5" />
                <p className="text-[10px] font-medium text-blue-700 dark:text-blue-300 leading-relaxed">
                  {nadaAPagar
                    ? 'Não há valores a pagar. Ao efetivar, o aluno fica matriculado na turma escolhida.'
                    : 'Ao efetivar, o aluno fica matriculado na turma escolhida e o pagamento é registado.'}
                </p>
              </div>
            </>
          )}
        </div>

        {!enrollmentResult && (
          <SheetFooter className="shrink-0 gap-3 border-t border-border bg-card p-4 sm:p-6">
            <Button
              variant="outline"
              onClick={handleSaveOnly}
              disabled={submitting}
              className="flex-1 h-14 rounded-2xl border-border text-muted-foreground font-bold"
            >
              Salvar Apenas
            </Button>
            <Button
              onClick={() => void handleEfetivar()}
              disabled={submitting || !academic.turmaId || loadingPrice || (!nadaAPagar && !payment.amount)}
              className="h-12 flex-[2] rounded-xl bg-amber text-amber-950 font-bold transition hover:brightness-95"
              loading={submitting}
            >
              {submitting ? 'Processando...' : 'Efetivar Matrícula Agora'}
            </Button>
          </SheetFooter>
        )}
      </SheetContent>
      {capacityOverrideOpen && (
        <Dialog
          open={capacityOverrideOpen}
          onOpenChange={(open) => {
            if (open || submitting) return
            setCapacityOverrideOpen(false)
            setCapacityOverrideError(null)
          }}
        >
          <DialogContent
            closeButton={false}
            overlayClassName="z-[110]"
            className="z-[110] w-full max-w-md rounded-xl border border-border bg-card p-5 text-foreground shadow-2xl"
          >
            <div className="mb-4 flex items-start gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-amber-100 dark:bg-amber-500/15 text-amber-700 dark:text-amber-300">
                <AlertCircle className="h-5 w-5" />
              </div>
              <div>
                <DialogTitle className="text-base font-bold text-foreground">Turma acima da capacidade</DialogTitle>
                <DialogDescription className="mt-1 text-xs font-medium leading-relaxed text-muted-foreground">
                  Para continuar, informe o motivo da exceção. A autorização e a auditoria serão validadas no banco.
                </DialogDescription>
              </div>
            </div>

            {capacityOverrideError && (
              <div className="mb-4 rounded-xl border border-amber-200 dark:border-amber-500/30 bg-amber-50 dark:bg-amber-500/10 p-3 text-xs font-bold text-amber-800 dark:text-amber-300">
                {capacityOverrideError}
              </div>
            )}

            <label className="mb-1.5 block text-xs font-bold text-foreground">Motivo do override</label>
            <Input
              value={capacityOverrideMotivo}
              onChange={(e) => {
                setCapacityOverrideMotivo(e.target.value)
                setCapacityOverrideError(null)
              }}
              placeholder="Ex: Autorização da direção para transferência de turma"
              className="rounded-xl"
            />

            <div className="mt-6 flex gap-3">
              <Button
                variant="outline"
                onClick={() => {
                  setCapacityOverrideOpen(false)
                  setCapacityOverrideMotivo('')
                  setCapacityOverrideError(null)
                }}
                disabled={submitting}
                className="flex-1"
              >
                Cancelar
              </Button>
              <Button
                onClick={() => void handleEfetivar({ capacidade: true, motivo: capacityOverrideMotivo })}
                disabled={submitting || capacityOverrideMotivo.trim().length < 10}
                loading={submitting}
                className="flex-[2] bg-amber text-amber-950 hover:brightness-95"
              >
                Confirmar override
              </Button>
            </div>
          </DialogContent>
        </Dialog>
      )}
    </Sheet>
  )
}
