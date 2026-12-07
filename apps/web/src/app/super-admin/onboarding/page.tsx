"use client";

import { StudentIntakePreview } from "@/components/super-admin/StudentIntakePreview";
import { OnboardingCommercialTermsCard } from "@/components/super-admin/OnboardingCommercialTermsCard";
import { SchoolContactsCard } from "@/components/super-admin/SchoolContactsCard";
import { readSchoolContacts } from "@/lib/crm/school-contacts";
import { DashboardHeader } from "@/components/dashboard/DashboardHeader";
import { useSuperAdminWorkspace, useWorkspaceGuard } from "@/components/super-admin/workspace-navigation";
import { useSearchParams } from "next/navigation";
import { type ReactNode } from "react";
import SchoolIntakeReview from "@/components/super-admin/SchoolIntakeReview";
import SchoolPortalLinks from "@/components/super-admin/SchoolPortalLinks";
import SchoolMessages from "@/components/super-admin/SchoolMessages";
import {schoolTrackingUrl} from "@/lib/crm/school-links";
import { useEffect, useState, useCallback } from "react";
import { createClient } from "@/lib/supabase/client";
import { 
  BarChart3,
  School, 
  Clock, 
  CheckCircle2, 
  XCircle,
  ChevronRight, 
  Search, 
  Eye,
  ShieldCheck,
  Phone,
  Mail,
  Database,
  Loader2,
  UploadCloud,
  FileText,
  Check,
  X
} from "lucide-react";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/Card";
import { toast } from "sonner";
import { format } from "date-fns";
import { pt } from "date-fns/locale";
import { PLAN_NAMES, type PlanTier } from "@/config/plans";

import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/Input";
import { Select } from "@/components/ui/Select";
import { intakeShifts, onboardingCoursesSchema, type OnboardingCourse } from "@/lib/crm/onboarding-courses";
import { readMissingCourse } from "@/lib/crm/missing-course";

// ─── Tipos ────────────────────────────────────────────────────────────────────
interface OnboardingRequest {
  id: string;
  created_at: string;
  updated_at: string | null;
  status: 'pendente' | 'em_configuracao' | 'activo' | 'cancelado';
  escola_nome: string;
  tracking_token?: string | null;
  escola_nif: string | null;
  escola_provincia: string;
  escola_tel: string;
  escola_email: string;
  director_nome: string;
  ano_letivo: string;
  curso_personalizado?: unknown;
  cursos_curriculares?: unknown;
  estrutura_revisao_obrigatoria?: boolean;
  estrutura_conferida_em?: string | null;
  condicoes_publicadas?: unknown;
  crm_intake_only?: boolean;
  faixa_propina: string | null;
  classes: any;
  turnos: any;
  turmas: any;
  financeiro: any;
  utilizadores: any;
  notas_admin: string | null;
  escola_id: string | null;
}

interface MarketingLead {
  id: string;
  created_at: string;
  nome: string;
  escola: string;
  whatsapp: string;
  email: string;
  score: number;
  respostas_json: any;
  status: string;
  afiliado_codigo?: string;
}

interface OnboardingUpload {
  id: string;
  onboarding_id: string;
  step_code: string;
  file_path: string;
  original_name?: string | null;
  intake_category?: string | null;
  status: "pendente" | "processando" | "aprovado" | "rejeitado";
  rejection_reason: string | null;
  created_by: "escola" | "parceiro";
  criado_por_membro_id?: string | null;
  created_at: string;
  updated_at?: string | null;
  afiliado_membro?: {
    id: string;
    nome: string;
  } | null;
  author_type_label?: string;
  author_display?: string;
  onboarding_requests?: {
    escola_nome?: string | null;
    tracking_token?: string | null;
  } | null;
}

interface OnboardingStep {
  id: string;
  onboarding_id: string;
  step_code: string;
  title: string;
  status: "pendente" | "em_progresso" | "concluido";
  owner_type: "escola" | "parceiro" | "klasse";
  started_at: string | null;
  deadline_at: string | null;
  completed_at: string | null;
}

interface ExistingSchoolOption {
  id: string;
  nome: string | null;
  status: string | null;
  plano: PlanTier | null;
  cidade: string | null;
  estado: string | null;
}

// ─── Helpers Visuais ──────────────────────────────────────────────────────────
const STATUS_META = {
  pendente:       { label: "Pendente",      color: "bg-amber-100 dark:bg-amber-950/30 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-900/60", dot: "bg-amber-50 dark:bg-amber-950/30" },
  em_configuracao: { label: "Configuração",  color: "bg-muted text-foreground border-border",    dot: "bg-muted" },
  activo:         { label: "Activo",        color: "bg-emerald-100 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-900/60", dot: "bg-emerald-50 dark:bg-emerald-950/30" },
  cancelado:      { label: "Cancelado",     color: "bg-muted text-muted-foreground border-border",  dot: "bg-muted" },
};

const LEAD_STATUS_META = {
  'NOVO': { label: "Novo", color: "bg-blue-100 dark:bg-blue-950/30 text-blue-700 dark:text-blue-300 border-blue-200 dark:border-blue-900/60", dot: "bg-blue-50 dark:bg-blue-950/30" },
  'EM_CONTACTO': { label: "Em Contacto", color: "bg-amber-100 dark:bg-amber-950/30 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-900/60", dot: "bg-amber-50 dark:bg-amber-950/30" },
  'CONVERTIDO': { label: "Adesão confirmada", color: "bg-emerald-100 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-900/60", dot: "bg-emerald-50 dark:bg-emerald-950/30" },
  'PERDIDO': { label: "Não avançou", color: "bg-muted text-muted-foreground border-border", dot: "bg-muted" },
};

const PLAN_META: Record<string, { label: string; color: string }> = {
  essencial: { label: "Essencial", color: "bg-muted text-foreground border-border" },
  profissional: { label: "Profissional", color: "bg-amber-100 dark:bg-amber-950/30 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-900/60" },
  premium: { label: "Premium", color: "bg-emerald-100 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-900/60" },
};

const getPlanMeta = (financeiro: any) => {
  const key = String(financeiro?.plano_interesse || "").toLowerCase();
  return PLAN_META[key] || { label: financeiro?.plano_interesse_label || "Sem plano", color: "bg-muted text-muted-foreground border-border" };
};

const getInfluencerCode = (financeiro: any) => {
  const code = financeiro?.influencer_codigo;
  return typeof code === "string" && code.trim() ? code.trim().toUpperCase() : null;
};

const SCHOOL_STATUS_LABELS: Record<string, string> = {
  activa: "Activa",
  active: "Activa",
  activa_trial: "Activa",
  activo: "Activo",
  ativa: "Activa",
  cancelada: "Cancelada",
  cancelado: "Cancelado",
  excluida: "Excluída",
  excluido: "Excluído",
  inactive: "Inactiva",
  inactiva: "Inactiva",
  inativa: "Inactiva",
  inativo: "Inactivo",
  operacional: "Operacional",
  pendente: "Pendente",
  suspensa: "Suspensa",
  suspenso: "Suspenso",
  trial: "Período de teste",
};

const getSchoolStatusLabel = (status: string | null) => {
  if (!status) return "Sem estado";
  const normalized = status.trim().toLowerCase();
  return SCHOOL_STATUS_LABELS[normalized] || "Por definir";
};

// ─── Lead Scoring Helper ──────────────────────────────────────────────────────
const calcEstimativa = (faixa: string | null, totalAlunos: any) => {
  const alunos = parseInt(String(totalAlunos || 0));
  if (!faixa || !alunos) return 0;
  
  const medias = {
    'ate_5k': 2500,
    '5k_15k': 10000,
    '15k_40k': 27500,
    'acima_40k': 50000
  };
  
  return (medias[faixa as keyof typeof medias] || 0) * alunos;
};

const fmtKz = (v: number) => {
  return new Intl.NumberFormat('pt-AO', { style: 'currency', currency: 'AOA' }).format(v).replace('AOA', 'Kz');
};

export default function SuperAdminOnboardingPage() {
  const workspace = useSuperAdminWorkspace();
  const searchParams = useSearchParams();
  const rawRequest = workspace?.route ? new URLSearchParams(workspace.route.href.split("?")[1] ?? "").get("request") : searchParams?.get("request");
  const requestedId = rawRequest && /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(rawRequest) ? rawRequest : null;
  const [requests, setRequests] = useState<OnboardingRequest[]>([]);
  const [mLeads, setMLeads] = useState<MarketingLead[]>([]);
  const [uploads, setUploads] = useState<OnboardingUpload[]>([]);
  const [selectedRequestSteps, setSelectedRequestSteps] = useState<OnboardingStep[]>([]);
  const [loadingSelectedSteps, setLoadingSelectedSteps] = useState(false);
  const [loading, setLoading] = useState(true);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [filter, setFilter] = useState('todos');
  const [uploadFilter, setUploadFilter] = useState<'todos' | OnboardingUpload["status"]>('todos');
  const [searchTerm, setSearchTerm] = useState('');
  const [activeTab, setActiveTab] = useState<'candidaturas' | 'leads' | 'uploads' | 'relatorios'>('candidaturas');
  const [allOnboardingSteps, setAllOnboardingSteps] = useState<any[]>([]);
  const [reviewingUpload, setReviewingUpload] = useState(false);
  const [rejectionReason, setRejectionReason] = useState('');

  const supabase = createClient();

  // Provision modal states
  const [provisionModalOpen, setProvisionModalOpen] = useState(false);
  const [provisioning, setProvisioning] = useState(false);
  const [commercialOnly, setCommercialOnly] = useState(false);
  const [confirmedNif, setConfirmedNif] = useState("");
  const [applyFirstPayment, setApplyFirstPayment] = useState(false);
  const [reviewingStructure, setReviewingStructure] = useState(false);
  useWorkspaceGuard("onboarding-provision", provisioning, provisionModalOpen);
  const [provisionTab, setProvisionTab] = useState<'existente' | 'nova'>('existente');
  const [existingSchools, setExistingSchools] = useState<ExistingSchoolOption[]>([]);
  const [loadingSchools, setLoadingSchools] = useState(false);
  const [selectedExistingEscolaId, setSelectedExistingEscolaId] = useState('');

  // Form states for new school creation
  const [newSchoolName, setNewSchoolName] = useState('');
  const [newSchoolNif, setNewSchoolNif] = useState('');
  const [newSchoolEndereco, setNewSchoolEndereco] = useState('');
  const [newSchoolPlano, setNewSchoolPlano] = useState<'essencial' | 'profissional' | 'premium'>('essencial');
  const [newSchoolAdminEmail, setNewSchoolAdminEmail] = useState('');
  const [newSchoolAdminTelefone, setNewSchoolAdminTelefone] = useState('');
  const [newSchoolAdminNome, setNewSchoolAdminNome] = useState('');

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      if (activeTab === 'candidaturas') {
        let query = supabase
          .from('onboarding_requests')
          .select('*')
          .eq('crm_intake_only',false)
          .order('created_at', { ascending: false });

        if (filter !== 'todos') {
          query = query.eq('status', filter);
        }

        const { data, error } = await query;
        if (error) throw error;
        const rows = (data || []) as OnboardingRequest[];
        if (requestedId && filter === "todos" && !rows.some(row => row.id === requestedId)) {
          const { data: requested, error: requestedError } = await supabase.from("onboarding_requests").select("*").eq("id", requestedId).eq("crm_intake_only",false).maybeSingle();
          if (requestedError) throw requestedError;
          if (requested) rows.unshift(requested as OnboardingRequest);
        }
        setRequests(rows);
      } else if (activeTab === 'leads') {
        let query = (supabase as any)
          .from('marketing_leads')
          .select('*')
          .order('created_at', { ascending: false });

        const { data, error } = await query;
        if (error) throw error;
        setMLeads(data as MarketingLead[] || []);
      } else if (activeTab === 'uploads') {
        const response = await fetch('/api/super-admin/onboarding/uploads', { cache: 'no-store' });
        const payload = await response.json();
        if (!response.ok || !payload.ok) {
          throw new Error(payload.error || 'Não foi possível carregar os documentos.');
        }
        setUploads((payload.uploads || []) as OnboardingUpload[]);
      } else if (activeTab === 'relatorios') {
        const { data: allReqs, error: reqsErr } = await supabase
          .from('onboarding_requests')
          .select('*').eq('crm_intake_only',false);
        if (reqsErr) throw reqsErr;
        setRequests(allReqs as OnboardingRequest[] || []);

        const { data: allSteps, error: stepsErr } = await (supabase
          .from('onboarding_steps' as any)
          .select('id, onboarding_id, step_code, title, status, owner_type, started_at, deadline_at, completed_at, created_at') as any);
        if (stepsErr) throw stepsErr;
        setAllOnboardingSteps(allSteps || []);
      }
    } catch (err: any) {
      toast.error("Erro ao carregar dados: " + err.message);
    } finally {
      setLoading(false);
    }
  }, [filter, activeTab, supabase, requestedId]);

  useEffect(() => {
    loadData();
    setSelectedId(activeTab === "candidaturas" && filter === "todos" ? requestedId : null);
  }, [loadData, activeTab, filter, requestedId]);

  useEffect(() => {
    let cancelled = false;
    async function loadSelectedRequestSteps() {
      if (activeTab !== 'candidaturas' || !selectedId) {
        setSelectedRequestSteps([]);
        setLoadingSelectedSteps(false);
        return;
      }

      setSelectedRequestSteps([]);
      setLoadingSelectedSteps(true);
      try {
        const { data, error } = await (supabase
          .from('onboarding_steps' as any)
          .select('id, onboarding_id, step_code, title, status, owner_type, started_at, deadline_at, completed_at')
          .eq('onboarding_id', selectedId)
          .order('created_at', { ascending: true }) as any);

        if (error) throw error;
        if (!cancelled) setSelectedRequestSteps((data || []) as OnboardingStep[]);
      } catch (err: any) {
        if (!cancelled) { toast.error("Não foi possível carregar as etapas de activação."); setSelectedRequestSteps([]); }
      } finally {
        if (!cancelled) setLoadingSelectedSteps(false);
      }
    }

    loadSelectedRequestSteps();
    return () => { cancelled = true; };
  }, [activeTab, selectedId, supabase]);

  const updateStatus = async (id: string, newStatus: string) => {
    try {
      const table = activeTab === 'candidaturas' ? 'onboarding_requests' : 'marketing_leads';
      const current = activeTab === 'candidaturas' ? requests.find(r=>r.id===id) : null;
      if (current && (current.status==="activo"||current.status==="cancelado")) throw Error("O pedido já foi encerrado.");
      if(current && newStatus==="cancelado"&&!window.confirm("Cancelar o pedido? O link deixa de permitir mensagens e documentos."))return;
      let query=(supabase as any).from(table).update({status:newStatus,updated_at:new Date().toISOString()}).eq("id",id);
      if(current)query=current.updated_at?query.eq("updated_at",current.updated_at):query.is("updated_at",null);
      const {data,error}=await query.select("id").maybeSingle();
      if(error)throw error;
      if(!data)throw Error("O pedido mudou. Actualize a lista.");
      toast.success(`Status actualizado para ${newStatus}`);
      loadData();
    } catch (err: any) {
      toast.error("Erro ao actualizar status: " + err.message);
    }
  };

  const reviewUpload = async (uploadId: string, status: 'aprovado' | 'rejeitado') => {
    if (status === 'rejeitado' && !rejectionReason.trim()) {
      toast.error('Informe o motivo da rejeição.');
      return;
    }

    setReviewingUpload(true);
    try {
      const response = await fetch(`/api/super-admin/onboarding/uploads/${uploadId}/review`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          status,
          onboarding_id: uploads.find(u=>u.id===uploadId)?.onboarding_id,
          updated_at: uploads.find(u=>u.id===uploadId)?.updated_at ?? null,
          rejection_reason: status === 'rejeitado' ? rejectionReason.trim() : undefined,
        }),
      });

      const payload = await response.json();
      if (!response.ok || !payload.ok) {
        throw new Error(payload.error || 'Não foi possível rever o documento.');
      }

      toast.success(status === 'aprovado' ? 'Documento aprovado.' : 'Correcção solicitada.');
      setRejectionReason('');
      await loadData();
    } catch (err: any) {
      console.error("Document review failed", err);
      toast.error("Não foi possível rever o documento. Tente novamente.");
    } finally {
      setReviewingUpload(false);
    }
  };

  const fetchSchools = async () => {
    setLoadingSchools(true);
    try {
      const response = await fetch('/api/super-admin/escolas/list?mode=provision-target', {
        cache: 'no-store',
      });
      const payload = await response.json();
      if (!response.ok || !payload.ok) {
        throw new Error(payload.error || 'Erro ao carregar escolas.');
      }

      const schools = (payload.items || []) as ExistingSchoolOption[];
      setExistingSchools(schools);
      setSelectedExistingEscolaId('');
    } catch (err: any) {
      toast.error("Erro ao carregar escolas: " + err.message);
    } finally {
      setLoadingSchools(false);
    }
  };

  async function confirmStructure(id: string, updatedAt: string | null) {
    if (reviewingStructure) return;
    setReviewingStructure(true);
    try {
      const res = await fetch(`/api/super-admin/onboarding/${id}/estrutura`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ updated_at: updatedAt }),
      });
      const saved = await res.json().catch(() => null);
      if (!res.ok || !saved?.estrutura_conferida_em) {
        toast.error(saved?.error || "Não foi possível confirmar a estrutura.");
        if (res.status === 409) await loadData();
        return;
      }
      setRequests(rows => rows.map(row => row.id === id ? { ...row, estrutura_conferida_em: saved.estrutura_conferida_em, updated_at: saved.updated_at } : row));
      toast.success("Estrutura conferida.");
    } catch {
      toast.error("Não foi possível confirmar a estrutura. Tenta novamente.");
    } finally {
      setReviewingStructure(false);
    }
  }

  const handleOpenProvisionModal = (commercial = false) => {
    if (!selectedRequest) return;
    
    setCommercialOnly(commercial);
    setConfirmedNif("");
    setApplyFirstPayment(false);
    setProvisionTab(commercial ? 'existente' : selectedRequest.status === 'activo' ? 'nova' : 'existente');
    // Prefill form states
    setNewSchoolName(selectedRequest.escola_nome || '');
    setNewSchoolNif(selectedRequest.escola_nif || '');
    setNewSchoolEndereco(selectedRequest.escola_provincia || '');
    
    const planKey = String(selectedRequest.financeiro?.plano_interesse || "").toLowerCase();
    const validPlan = ['essencial', 'profissional', 'premium'].includes(planKey) 
      ? (planKey as 'essencial' | 'profissional' | 'premium') 
      : 'essencial';
    setNewSchoolPlano(validPlan);
    
    const director = readSchoolContacts(selectedRequest.utilizadores).find(c=>c.funcao === "direcao");
    setNewSchoolAdminEmail(director?.email || '');
    setNewSchoolAdminTelefone(director?.telefone || selectedRequest.escola_tel || '');
    setNewSchoolAdminNome(director?.nome || selectedRequest.director_nome || '');
    
    // Fetch schools list for the linking tab
    fetchSchools();
    
    setProvisionModalOpen(true);
  };

  const handleLinkAndProvision = async () => {
    if (!selectedRequest) return;
    if (!selectedExistingEscolaId) {
      toast.error("Selecione uma escola para vincular.");
      return;
    }

    setProvisioning(true);
    try {
      const response = await fetch(`/api/super-admin/onboarding/${selectedRequest.id}/provision`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(commercialOnly ? {
          escola_id: selectedExistingEscolaId,
          commercial_only: true,
          confirmed_nif: confirmedNif,
          apply_first_payment: applyFirstPayment,
        } : { escola_id: selectedExistingEscolaId }),
      });

      const resData = await response.json();
      if (!response.ok || !resData.ok) {
        throw new Error(resData.error || "Não foi possível preparar a escola.");
      }

      if (commercialOnly) {
        toast.success("Assinatura e calendário de pagamentos inicializados.");
        setProvisionModalOpen(false);
        workspace?.markChanged();
        await loadData();
        return;
      }
      if (resData.curriculumProvisioning?.ok === false || resData.data?.academic_setup_pending) {
        toast.warning("Escola registada. Configuração académica pendente.");
      } else toast.success("Escola preparada com sucesso.");
      if(resData.logoProvisioning?.ok===false)toast.warning("Logótipo por aplicar. Retome nas informações enviadas pela escola.");
      setProvisionModalOpen(false);
      workspace?.markChanged();
      loadData();
    } catch (err: any) {
      toast.error(err.message);
    } finally {
      setProvisioning(false);
    }
  };

  const handleCreateAndProvision = async () => {
    if (!selectedRequest) return;
    if (!newSchoolName.trim()) {
      toast.error("Nome da escola é obrigatório.");
      return;
    }
    if (!newSchoolAdminEmail.trim()) {
      toast.error("Email do administrador é obrigatório.");
      return;
    }

    setProvisioning(true);
    try {
      const response = await fetch(`/api/super-admin/onboarding/${selectedRequest.id}/create-and-provision`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          nome: newSchoolName,
          nif: newSchoolNif || null,
          endereco: newSchoolEndereco || null,
          plano: newSchoolPlano,
          admin: {
            email: newSchoolAdminEmail,
            telefone: newSchoolAdminTelefone || null,
            nome: newSchoolAdminNome || null,
            papel: 'admin',
          }
        }),
      });

      const resData = await response.json();
      if (!response.ok || !resData.ok) {
        throw new Error(resData.error || "Não foi possível criar e preparar a escola.");
      }

      if (!resData.adminProvisioned) {
        toast.warning("Escola registada. Retome o acesso do administrador.");
        workspace?.markChanged();
        return;
      }
      if (resData.welcomeEmailStatus === "queued") toast.success("Acesso preparado. E-mail registado para envio.");
      else if (resData.credentialsRecoveryRequired) toast.info("Conta confirmada. Consulte o envio na ficha da escola.");
      if (resData.curriculumProvisioning?.ok === false || resData.provision?.academic_setup_pending) toast.warning("Escola registada. Configuração académica pendente.");
      else toast.success("Escola criada e preparada com sucesso.");
      if(resData.logoProvisioning?.ok===false)toast.warning("Logótipo por aplicar. Retome nas informações enviadas pela escola.");
      setProvisionModalOpen(false);
      workspace?.markChanged();
      loadData();
    } catch (err: any) {
      toast.error(err.message);
    } finally {
      setProvisioning(false);
    }
  };

  const filteredRequests = requests.filter(r => 
    r.escola_nome.toLowerCase().includes(searchTerm.toLowerCase()) ||
    r.director_nome?.toLowerCase().includes(searchTerm.toLowerCase())
  );

  const filteredLeads = mLeads.filter(l => 
    l.escola.toLowerCase().includes(searchTerm.toLowerCase()) ||
    l.nome.toLowerCase().includes(searchTerm.toLowerCase())
  );

  const filteredUploads = uploads.filter(upload => {
    const escolaNome = upload.onboarding_requests?.escola_nome?.toLowerCase() || '';
    const token = upload.onboarding_requests?.tracking_token?.toLowerCase() || '';
    const stepCode = upload.step_code.toLowerCase();
    const filePath = upload.file_path.toLowerCase();
    const matchesSearch =
      escolaNome.includes(searchTerm.toLowerCase()) ||
      token.includes(searchTerm.toLowerCase()) ||
      stepCode.includes(searchTerm.toLowerCase()) ||
      filePath.includes(searchTerm.toLowerCase());
    const matchesFilter = uploadFilter === 'todos' || upload.status === uploadFilter;
    return matchesSearch && matchesFilter;
  });

  const selectedRequest = requests.find(r => r.id === selectedId);
  const missingCourse = readMissingCourse(selectedRequest?.curso_personalizado);
  const parsedCourses = onboardingCoursesSchema.safeParse(selectedRequest?.cursos_curriculares ?? []);
  const requestedCourses: OnboardingCourse[] = parsedCourses.success && parsedCourses.data.length
    ? parsedCourses.data
    : missingCourse ? [{ ...missingCourse, preset_id: null }] : [];
  const selectedLead = mLeads.find(l => l.id === selectedId);
  const selectedUpload = uploads.find(u => u.id === selectedId);
  const selectedExistingSchool = existingSchools.find((school) => school.id === selectedExistingEscolaId) || null;
  const pendingSelectedRequestSteps = selectedRequestSteps.filter(step => step.status !== 'concluido');
  const canProvisionSelectedRequest =
    !!selectedRequest &&
    ['pendente', 'em_configuracao', 'activo'].includes(selectedRequest.status) &&
    (!selectedRequest.estrutura_revisao_obrigatoria || !!selectedRequest.estrutura_conferida_em) &&
    selectedRequestSteps.length > 0 &&
    pendingSelectedRequestSteps.length === 0;

  const calculateAvgTimes = () => {
    const completedSteps = allOnboardingSteps.filter(s => s.status === 'concluido' && s.completed_at && (s.started_at || s.created_at));
    const groups: Record<string, { total_time: number; count: number; title: string }> = {};

    completedSteps.forEach(s => {
      const start = new Date(s.started_at || s.created_at).getTime();
      const end = new Date(s.completed_at).getTime();
      const diffHours = (end - start) / (1000 * 60 * 60);
      if (diffHours >= 0) {
        if (!groups[s.step_code]) {
          groups[s.step_code] = { total_time: 0, count: 0, title: s.title };
        }
        groups[s.step_code].total_time += diffHours;
        groups[s.step_code].count += 1;
      }
    });

    return Object.entries(groups).map(([code, g]) => ({
      code,
      title: g.title,
      avg_hours: Math.round(g.total_time / g.count * 10) / 10,
      count: g.count,
    }));
  };

  const calculatePartnerRates = () => {
    const groups: Record<string, { total: number; active: number }> = {};

    requests.forEach(req => {
      const partnerCode = getInfluencerCode(req.financeiro) || "DIRETO";
      if (!groups[partnerCode]) {
        groups[partnerCode] = { total: 0, active: 0 };
      }
      groups[partnerCode].total += 1;
      if (req.status === 'activo') {
        groups[partnerCode].active += 1;
      }
    });

    return Object.entries(groups).map(([partner, g]) => ({
      partner,
      total: g.total,
      active: g.active,
      rate: Math.round((g.active / g.total) * 100),
    })).sort((a, b) => b.rate - a.rate);
  };

  const calculateBottlenecks = () => {
    const pendingSteps = allOnboardingSteps.filter(s => s.status !== 'concluido');
    const counts: Record<string, { pending: number; overdue: number }> = {
      escola: { pending: 0, overdue: 0 },
      parceiro: { pending: 0, overdue: 0 },
      klasse: { pending: 0, overdue: 0 },
    };

    pendingSteps.forEach(s => {
      const owner = s.owner_type.toLowerCase();
      if (counts[owner] !== undefined) {
        counts[owner].pending += 1;
        const isOverdue = s.deadline_at && new Date(s.deadline_at).getTime() < Date.now();
        if (isOverdue) {
          counts[owner].overdue += 1;
        }
      }
    });

    return Object.entries(counts).map(([owner, c]) => ({
      owner: owner === 'escola' ? 'Escola' : owner === 'parceiro' ? 'Parceiro' : 'KLASSE',
      pending: c.pending,
      overdue: c.overdue,
    }));
  };

  return (
    <div className="min-w-0">
      <div hidden={Boolean(workspace && provisionModalOpen)} className="min-w-0 space-y-6">
        
        {/* Header */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          {!workspace && <DashboardHeader title="Activação de escolas" />}
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground w-4 h-4" />
              <input 
                type="text"
                placeholder="Procurar escola ou nome..."
                value={searchTerm}
                onChange={e => setSearchTerm(e.target.value)}
                className="pl-9 pr-4 py-2 bg-card border border-border rounded-xl text-sm focus:ring-4 focus:ring-klasse-gold/20 focus:border-klasse-gold outline-none w-full sm:w-64 transition-all"
              />
            </div>
            {activeTab === 'candidaturas' && (
              <select 
                value={filter}
                onChange={e => setFilter(e.target.value)}
                className="bg-card border border-border rounded-xl text-xs font-bold uppercase tracking-wider px-4 py-2 outline-none focus:ring-4 focus:ring-emerald/5"
              >
                <option value="todos">Todos os estados</option>
                <option value="pendente">Pendentes</option>
                <option value="em_configuracao">Em Configuração</option>
                <option value="activo">Activos</option>
              </select>
            )}
            {activeTab === 'uploads' && (
              <select
                value={uploadFilter}
                onChange={e => setUploadFilter(e.target.value as typeof uploadFilter)}
                className="bg-card border border-border rounded-xl text-xs font-bold uppercase tracking-wider px-4 py-2 outline-none focus:ring-4 focus:ring-emerald/5"
              >
                <option value="todos">Todos os ficheiros</option>
                <option value="pendente">Pendentes</option>
                <option value="processando">Em análise</option>
                <option value="aprovado">Aprovados</option>
                <option value="rejeitado">Rejeitados</option>
              </select>
            )}
          </div>
        </div>

        <Tabs defaultValue="candidaturas" value={activeTab} onValueChange={(value) => setActiveTab(value as 'candidaturas' | 'leads' | 'uploads' | 'relatorios')} className="w-full">
          <TabsList className="grid h-auto w-full grid-cols-2 gap-1 bg-muted p-1 rounded-xl mb-4 lg:grid-cols-4">
            <TabsTrigger value="candidaturas" className="min-h-10 min-w-0 whitespace-normal rounded-xl font-medium text-xs px-2 data-[state=active]:bg-card data-[state=active]:text-foreground shadow-none">
              Candidaturas ({requests.length})
            </TabsTrigger>
            <TabsTrigger value="leads" className="min-h-10 min-w-0 whitespace-normal rounded-xl font-medium text-xs px-2 data-[state=active]:bg-card data-[state=active]:text-foreground shadow-none">
              Pedidos de informação ({mLeads.length})
            </TabsTrigger>
            <TabsTrigger value="uploads" className="min-h-10 min-w-0 whitespace-normal rounded-xl font-medium text-xs px-2 data-[state=active]:bg-card data-[state=active]:text-foreground shadow-none">
              Documentos ({uploads.length})
            </TabsTrigger>
            <TabsTrigger value="relatorios" className="min-h-10 min-w-0 whitespace-normal rounded-xl font-medium text-xs px-2 data-[state=active]:bg-card data-[state=active]:text-foreground shadow-none">
              Relatórios
            </TabsTrigger>
          </TabsList>

          <div className="grid min-w-0 grid-cols-1 lg:grid-cols-3 gap-4">
            
            {/* Lista */}
            <div className={activeTab === 'relatorios' ? "lg:col-span-3 space-y-4" : "lg:col-span-2 space-y-4"}>
              {loading ? (
                <div className="flex flex-col items-center justify-center p-20 bg-card border border-border rounded-xl space-y-4">
                  <Loader2 className="w-8 h-8 animate-spin text-emerald" />
                  <p className="text-sm font-bold text-muted-foreground uppercase tracking-tight">A carregar dados...</p>
                </div>
              ) : (
                <>
                <TabsContent value="candidaturas" className="m-0 space-y-4">
                  {filteredRequests.length === 0 ? (
                    <div className="p-20 text-center bg-card border border-border rounded-xl">
                      <School className="w-12 h-12 mx-auto text-muted-foreground mb-4" />
                      <p className="text-muted-foreground font-medium">Nenhuma candidatura encontrada.</p>
                    </div>
                  ) : (
                    filteredRequests.map(req => {
                      const meta = STATUS_META[req.status] || STATUS_META.pendente;
                      const plan = getPlanMeta(req.financeiro);
                      const influencerCode = getInfluencerCode(req.financeiro);
                      return (
                        <Card 
                          key={req.id} 
                          className={`cursor-pointer transition-all hover:shadow-md border-border rounded-xl overflow-hidden ${selectedId === req.id ? 'ring-2 ring-emerald border-transparent bg-emerald/5' : 'bg-card'}`}
                          onClick={() => setSelectedId(req.id)}
                        >
                          <CardContent className="p-5">
                            <div className="flex items-start justify-between gap-4">
                              <div className="flex items-center gap-4">
                                <div className="w-12 h-12 rounded-xl bg-muted flex items-center justify-center text-xl font-bold text-muted-foreground uppercase">
                                  {req.escola_nome.charAt(0)}
                                </div>
                                <div>
                                  <h3 className="font-bold text-foreground">{req.escola_nome}</h3>
                                  <div className="flex items-center gap-3 mt-1 text-xs text-muted-foreground">
                                    <span className="flex items-center gap-1"><Clock size={12} /> {format(new Date(req.created_at), "dd MMM, HH:mm", { locale: pt })}</span>
                                    <span className="text-muted-foreground">•</span>
                                    <span className="font-bold text-emerald">{fmtKz(calcEstimativa(req.faixa_propina, req.financeiro?.total_alunos))} /mês est.</span>
                                  </div>
                                  <div className="mt-2 flex flex-wrap items-center gap-2">
                                    <Badge className={`${plan.color} border font-bold uppercase text-[9px] px-2.5 py-0.5 rounded-full`}>
                                      Plano: {plan.label}
                                    </Badge>
                                    {influencerCode && (
                                      <Badge className="bg-purple-100 dark:bg-purple-950/30 text-purple-700 dark:text-purple-300 border-purple-200 dark:border-purple-900/60 border font-bold uppercase text-[9px] px-2.5 py-0.5 rounded-full">
                                        Ref: {influencerCode}
                                      </Badge>
                                    )}
                                  </div>
                                </div>
                              </div>
                              <Badge className={`${meta.color} font-bold uppercase text-[9px] px-2.5 py-0.5 rounded-full border`}>
                                <span className={`w-1 h-1 rounded-full ${meta.dot} mr-1.5`} />
                                {meta.label}
                              </Badge>
                            </div>
                          </CardContent>
                        </Card>
                      );
                    })
                  )}
                </TabsContent>

                <TabsContent value="leads" className="m-0 space-y-4">
                  {filteredLeads.length === 0 ? (
                    <div className="p-20 text-center bg-card border border-border rounded-xl">
                      <BarChart3 className="w-12 h-12 mx-auto text-muted-foreground mb-4" />
                      <p className="text-muted-foreground font-medium">Nenhum pedido de informação encontrado.</p>
                    </div>
                  ) : (
                    filteredLeads.map(lead => {
                      const meta = LEAD_STATUS_META[lead.status as keyof typeof LEAD_STATUS_META] || LEAD_STATUS_META.NOVO;
                      const scoreColor = lead.score >= 15 ? 'text-emerald-600 dark:text-emerald-300' : lead.score >= 10 ? 'text-amber-600 dark:text-amber-300' : 'text-rose-600 dark:text-rose-300';
                      return (
                        <Card 
                          key={lead.id} 
                          className={`cursor-pointer transition-all hover:shadow-md border-border rounded-xl overflow-hidden ${selectedId === lead.id ? 'ring-2 ring-emerald border-transparent bg-emerald/5' : 'bg-card'}`}
                          onClick={() => setSelectedId(lead.id)}
                        >
                          <CardContent className="p-5">
                            <div className="flex items-start justify-between gap-4">
                              <div className="flex items-center gap-4">
                                <div className="w-12 h-12 rounded-xl bg-muted flex items-center justify-center text-xl font-bold text-muted-foreground uppercase">
                                  {lead.escola.charAt(0)}
                                </div>
                                <div>
                                  <h3 className="font-bold text-foreground">{lead.escola}</h3>
                                  <div className="flex items-center gap-3 mt-1 text-xs text-muted-foreground">
                                    <span className="flex items-center gap-1"><Clock size={12} /> {format(new Date(lead.created_at), "dd MMM, HH:mm", { locale: pt })}</span>
                                    <span className="text-muted-foreground">•</span>
                                    <span className={`font-semibold ${scoreColor}`}>Pontuação: {lead.score}/20</span>
                                  </div>
                                </div>
                              </div>
                              <Badge className={`${meta.color} font-bold uppercase text-[9px] px-2.5 py-0.5 rounded-full border`}>
                                <span className={`w-1 h-1 rounded-full ${meta.dot} mr-1.5`} />
                                {meta.label}
                              </Badge>
                            </div>
                          </CardContent>
                        </Card>
                      );
                    })
                  )}
                </TabsContent>

                <TabsContent value="uploads" className="m-0 space-y-4">
                  {filteredUploads.length === 0 ? (
                    <div className="p-20 text-center bg-card border border-border rounded-xl">
                      <UploadCloud className="w-12 h-12 mx-auto text-muted-foreground mb-4" />
                      <p className="text-muted-foreground font-medium">Nenhum documento encontrado.</p>
                    </div>
                  ) : (
                    filteredUploads.map(upload => {
                      const escolaNome = upload.onboarding_requests?.escola_nome || 'Escola não identificada';
                      const token = upload.onboarding_requests?.tracking_token || 'Sem código';
                      const uploadMeta = {
                        pendente: { label: 'Pendente', color: 'bg-amber-100 dark:bg-amber-950/30 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-900/60', dot: 'bg-amber-50 dark:bg-amber-950/30' },
                        processando: { label: 'Em análise', color: 'bg-blue-100 dark:bg-blue-950/30 text-blue-700 dark:text-blue-300 border-blue-200 dark:border-blue-900/60', dot: 'bg-blue-50 dark:bg-blue-950/30' },
                        aprovado: { label: 'Aprovado', color: 'bg-emerald-100 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-900/60', dot: 'bg-emerald-50 dark:bg-emerald-950/30' },
                        rejeitado: { label: 'Rejeitado', color: 'bg-rose-100 dark:bg-rose-950/30 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-900/60', dot: 'bg-rose-50 dark:bg-rose-950/30' },
                      }[upload.status];

                      return (
                        <Card
                          key={upload.id}
                          className={`cursor-pointer transition-all hover:shadow-md border-border rounded-xl overflow-hidden ${selectedId === upload.id ? 'ring-2 ring-emerald border-transparent bg-emerald/5' : 'bg-card'}`}
                          onClick={() => {
                            setSelectedId(upload.id);
                            setRejectionReason(upload.rejection_reason || '');
                          }}
                        >
                          <CardContent className="p-5">
                            <div className="flex items-start justify-between gap-4">
                              <div className="flex items-center gap-4 min-w-0">
                                <div className="w-12 h-12 rounded-xl bg-muted flex items-center justify-center text-muted-foreground">
                                  <FileText size={20} />
                                </div>
                                <div className="min-w-0">
                                  <h3 className="font-bold text-foreground truncate">{escolaNome}</h3>
                                  <div className="flex flex-wrap items-center gap-3 mt-1 text-xs text-muted-foreground">
                                    <span className="flex items-center gap-1"><Clock size={12} /> {format(new Date(upload.created_at), "dd MMM, HH:mm", { locale: pt })}</span>
                                    <span className="text-muted-foreground">•</span>
                                    <span className="font-bold uppercase">{upload.step_code}</span>
                                  </div>
                                  <div className="mt-2 flex flex-wrap items-center gap-2">
                                    <Badge className="bg-muted text-foreground border-border border font-bold uppercase text-[9px] px-2.5 py-0.5 rounded-full">
                                      {upload.author_display || (upload.created_by === 'escola' ? 'Enviado pela Escola' : 'Enviado pelo Parceiro')}
                                    </Badge>
                                    <Badge className="bg-muted text-muted-foreground border-border border font-mono text-[9px] px-2.5 py-0.5 rounded-full">
                                      {token}
                                    </Badge>
                                  </div>
                                </div>
                              </div>
                              <Badge className={`${uploadMeta.color} font-bold uppercase text-[9px] px-2.5 py-0.5 rounded-full border`}>
                                <span className={`w-1 h-1 rounded-full ${uploadMeta.dot} mr-1.5`} />
                                {uploadMeta.label}
                              </Badge>
                            </div>
                          </CardContent>
                        </Card>
                      );
                    })
                  )}
                </TabsContent>
                
                <TabsContent value="relatorios" className="m-0 space-y-6">
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
                    {/* Gargalos por Responsável */}
                    <Card className="border-border bg-card rounded-xl p-6 shadow-sm">
                      <CardHeader className="p-0 pb-4">
                        <CardTitle className="text-sm font-bold text-foreground uppercase tracking-wider flex items-center gap-2">
                          <BarChart3 className="text-emerald w-4 h-4" />
                          Gargalos por Responsável
                        </CardTitle>
                        <CardDescription className="text-xs">Etapas pendentes/atrasadas ativas</CardDescription>
                      </CardHeader>
                      <CardContent className="p-0 space-y-4">
                        {calculateBottlenecks().map((b, idx) => (
                          <div key={idx} className="space-y-1">
                            <div className="flex justify-between text-xs font-bold text-muted-foreground">
                              <span>{b.owner}</span>
                              <span>{b.pending} pendentes</span>
                            </div>
                            <div className="h-2 w-full bg-muted rounded-full overflow-hidden">
                              <div 
                                className="h-full bg-emerald rounded-full"
                                style={{ width: `${b.pending ? Math.min(100, (b.pending / (allOnboardingSteps.length || 1)) * 100) : 0}%` }}
                              />
                            </div>
                            {b.overdue > 0 && (
                              <p className="text-xs text-rose-600 dark:text-rose-300 font-bold flex items-center gap-1">
                                ⚠️ {b.overdue} etapa{b.overdue > 1 ? 's' : ''} em atraso
                              </p>
                            )}
                          </div>
                        ))}
                      </CardContent>
                    </Card>

                    {/* Tempo Médio por Etapa */}
                    <Card className="border-border bg-card rounded-xl p-6 shadow-sm md:col-span-2">
                      <CardHeader className="p-0 pb-4">
                        <CardTitle className="text-sm font-bold text-foreground uppercase tracking-wider flex items-center gap-2">
                          <Clock className="text-emerald w-4 h-4" />
                          Tempo Médio de Resolução (Fases Concluídas)
                        </CardTitle>
                        <CardDescription className="text-xs">Duração média entre a criação e conclusão de cada etapa</CardDescription>
                      </CardHeader>
                      <CardContent className="p-0">
                        {calculateAvgTimes().length === 0 ? (
                          <p className="text-xs font-bold text-muted-foreground text-center py-6">Sem dados de etapas concluídas ainda.</p>
                        ) : (
                          <div className="space-y-3">
                            {calculateAvgTimes().map((t, idx) => (
                              <div key={idx} className="flex items-center justify-between text-xs p-2 rounded-xl bg-muted border border-border">
                                <div className="min-w-0">
                                  <p className="font-bold text-foreground truncate">{t.title}</p>
                                  <p className="text-[9px] text-muted-foreground font-mono uppercase">{t.code}</p>
                                </div>
                                <div className="text-right">
                                  <p className="font-semibold text-foreground">{t.avg_hours} horas</p>
                                  <p className="text-[9px] text-muted-foreground">baseado em {t.count} amostra{t.count > 1 ? 's' : ''}</p>
                                </div>
                              </div>
                            ))}
                          </div>
                        )}
                      </CardContent>
                    </Card>
                  </div>

                  {/* Conversão por Parceiro */}
                  <Card className="border-border bg-card rounded-xl p-6 shadow-sm">
                    <CardHeader className="p-0 pb-4">
                      <CardTitle className="text-sm font-bold text-foreground uppercase tracking-wider flex items-center gap-2">
                        <ShieldCheck className="text-emerald w-4 h-4" />
                        Desempenho de Conversão por Parceiro
                      </CardTitle>
                      <CardDescription className="text-xs">Indicados convertidos em escolas ativas</CardDescription>
                    </CardHeader>
                    <CardContent className="p-0">
                      <div className="overflow-x-auto">
                        <table className="w-full text-left border-collapse">
                          <thead>
                            <tr className="border-b border-border text-xs font-bold text-muted-foreground uppercase tracking-wider">
                              <th className="py-3 px-4">Parceiro</th>
                              <th className="py-3 px-4 text-center">Total Indicado</th>
                              <th className="py-3 px-4 text-center">Ativos (Live)</th>
                              <th className="py-3 px-4 text-right">Taxa de Conclusão</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-border text-xs">
                            {calculatePartnerRates().map((pr, idx) => (
                              <tr key={idx} className="hover:bg-muted/50">
                                <td className="py-3 px-4 font-bold text-foreground">{pr.partner}</td>
                                <td className="py-3 px-4 text-center text-muted-foreground font-bold">{pr.total}</td>
                                <td className="py-3 px-4 text-center text-muted-foreground font-bold">{pr.active}</td>
                                <td className="py-3 px-4 text-right">
                                  <span className={`inline-block px-2.5 py-0.5 rounded-full font-semibold text-xs ${
                                    pr.rate >= 75 ? 'bg-emerald-100 dark:bg-emerald-950/30 text-emerald-800 dark:text-emerald-200' :
                                    pr.rate >= 40 ? 'bg-amber-100 dark:bg-amber-950/30 text-amber-800 dark:text-amber-200' :
                                    'bg-muted text-foreground'
                                  }`}>
                                    {pr.rate}%
                                  </span>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </CardContent>
                  </Card>
                </TabsContent>
                </>
              )}
            </div>

            {/* Detalhes do Item Seleccionado */}
            <div className="lg:col-span-1">
              {activeTab === 'candidaturas' && selectedRequest && (
                <Card className="border-border rounded-xl overflow-hidden shadow-sm sticky top-24 bg-card ">
                  <CardHeader className="bg-muted/50 border-b border-border p-6">
                    <div className="flex justify-between items-start">
                      <CardTitle className="text-xl font-bold text-foreground">{selectedRequest.escola_nome}</CardTitle>
                      <button onClick={() => setSelectedId(null)} className="text-muted-foreground hover:text-muted-foreground">×</button>
                    </div>
                    <CardDescription>Dados para a activação</CardDescription>
                  </CardHeader>
                  <CardContent className="p-6 space-y-6">
                    {(() => {
                      const plan = getPlanMeta(selectedRequest.financeiro);
                      const influencerCode = getInfluencerCode(selectedRequest.financeiro);
                      return (
                        <div className="rounded-xl border border-emerald-100 dark:border-emerald-900/60 bg-emerald-50 dark:bg-emerald-950/30 p-4">
                          <h4 className="mb-3 text-xs font-bold text-emerald-700 dark:text-emerald-300 uppercase tracking-tight">Contexto Comercial</h4>
                          <div className="grid grid-cols-2 gap-4">
                            <div>
                              <p className="text-[9px] font-bold text-emerald-600 dark:text-emerald-300 uppercase">Plano Escolhido</p>
                              <p className="text-sm font-semibold text-foreground">{plan.label}</p>
                            </div>
                            <div>
                              <p className="text-[9px] font-bold text-emerald-600 dark:text-emerald-300 uppercase">Influencer</p>
                              <p className="text-sm font-semibold text-foreground">{influencerCode || "Direto"}</p>
                            </div>
                          </div>
                        </div>
                      );
                    })()}
                    
                    {schoolTrackingUrl(selectedRequest.tracking_token,selectedRequest.status)&&<section className="space-y-3 rounded-xl border border-border p-4">
                      <h4 className="text-sm font-semibold text-foreground">Acompanhamento da escola</h4>
                      <SchoolPortalLinks url={schoolTrackingUrl(selectedRequest.tracking_token,selectedRequest.status)!}/>
                    </section>}
                    <SchoolMessages key={selectedRequest.id} id={selectedRequest.id}/>
                    <SchoolIntakeReview key={selectedRequest.id} id={selectedRequest.id} onReviewed={()=>void loadData()}/>

                    {!selectedRequest.crm_intake_only && <OnboardingCommercialTermsCard
                      key={`${selectedRequest.id}:${selectedRequest.updated_at ?? ""}`}
                      id={selectedRequest.id}
                      updatedAt={selectedRequest.updated_at}
                      financeiro={selectedRequest.financeiro}
                      publication={selectedRequest.condicoes_publicadas}
                      disabled={selectedRequest.status === "cancelado"}
                      onSaved={saved => setRequests(rows => rows.map(row => row.id === selectedRequest.id ? { ...row, ...saved } : row))}
                    />}

                    {/* Info Escola */}
                    <div className="space-y-3">
                      <h4 className="text-xs font-bold text-muted-foreground uppercase tracking-tight">Informações Fiscais</h4>
                      <div className="grid grid-cols-2 gap-4">
                        <div>
                          <p className="text-[9px] font-bold text-muted-foreground uppercase">NIF</p>
                          <p className="text-sm font-bold text-foreground font-mono">{selectedRequest.escola_nif || 'Não indicado'}</p>
                        </div>
                        <div>
                          <p className="text-[9px] font-bold text-muted-foreground uppercase">Província</p>
                          <p className="text-sm font-bold text-foreground">{selectedRequest.escola_provincia}</p>
                        </div>
                      </div>
                    </div>

                    {/* Info Director */}
                    <div className="space-y-3">
                      <h4 className="text-xs font-bold text-muted-foreground uppercase tracking-tight">Contacto do Director</h4>
                      <div className="space-y-2">
                        <div className="flex items-center gap-3 text-sm text-muted-foreground">
                          <ShieldCheck size={14} className="text-emerald" />
                          <span className="font-bold">{selectedRequest.director_nome}</span>
                        </div>
                        <div className="flex items-center gap-3 text-sm text-muted-foreground">
                          <Phone size={14} className="text-muted-foreground" />
                          <span>{selectedRequest.escola_tel}</span>
                        </div>
                        <div className="flex items-center gap-3 text-sm text-muted-foreground">
                          <Mail size={14} className="text-muted-foreground" />
                          <span className="truncate">{selectedRequest.escola_email}</span>
                        </div>
                      </div>
                    </div>

                    <SchoolContactsCard key={selectedRequest.id} id={selectedRequest.id} utilizadores={selectedRequest.utilizadores} updatedAt={selectedRequest.updated_at} disabled={selectedRequest.status === "cancelado"} onSaved={saved=>setRequests(old=>old.map(r=>r.id===selectedRequest.id?{...r,...saved}:r))}/>
                    {/* Resumo Académico */}
                    <div className="bg-muted rounded-xl p-4 space-y-3 border border-border">
                      <h4 className="text-xs font-bold text-muted-foreground uppercase tracking-tight">Perfil Académico & Potencial</h4>
                      <div className="grid grid-cols-2 gap-4">
                        <div>
                          <p className="text-[9px] font-bold text-muted-foreground uppercase">Estimativa Alunos</p>
                          <p className="text-sm font-bold text-foreground">{selectedRequest.financeiro?.total_alunos || 0}</p>
                          <p className="text-xs text-muted-foreground">Ano lectivo: {selectedRequest.ano_letivo || "Por indicar"}</p>
                        </div>
                        <div>
                          <p className="text-[9px] font-bold text-muted-foreground uppercase">Faturação Est.</p>
                          <p className="text-sm font-semibold text-klasse-green dark:text-emerald-300">{fmtKz(calcEstimativa(selectedRequest.faixa_propina, selectedRequest.financeiro?.total_alunos))}</p>
                        </div>
                      </div>
                    </div>

                    <div className="rounded-xl border border-border bg-card p-4 space-y-3">
                      <div className="flex items-center justify-between">
                        <h4 className="text-xs font-bold text-muted-foreground uppercase tracking-tight">Preparação da escola</h4>
                        {loadingSelectedSteps ? (
                          <span className="inline-flex items-center gap-1 text-xs font-medium text-muted-foreground">
                            <Loader2 className="w-3 h-3 animate-spin" />
                            A carregar
                          </span>
                        ) : canProvisionSelectedRequest ? (
                          <Badge className="bg-emerald-100 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-900/60 border font-bold uppercase text-[9px] px-2.5 py-0.5 rounded-full">
                            Pronto
                          </Badge>
                        ) : (
                          <Badge className="bg-amber-100 dark:bg-amber-950/30 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-900/60 border font-bold uppercase text-[9px] px-2.5 py-0.5 rounded-full">
                            Pendente
                          </Badge>
                        )}
                      </div>

                      {selectedRequestSteps.length === 0 && !loadingSelectedSteps ? (
                        <div className="rounded-xl border border-amber-200 dark:border-amber-900/60 bg-amber-50 dark:bg-amber-950/30 p-4">
                          <p className="text-xs font-medium text-amber-700 dark:text-amber-300">
                            As etapas de preparação ainda não estão disponíveis.
                          </p>
                        </div>
                      ) : pendingSelectedRequestSteps.length > 0 ? (
                        <div className="space-y-2">
                          <p className="text-xs font-medium text-muted-foreground">
                            Conclua as etapas pendentes para preparar a escola.
                          </p>
                          <div className="flex flex-wrap gap-2">
                            {pendingSelectedRequestSteps.map(step => (
                              <Badge
                                key={step.id}
                                className="bg-amber-50 dark:bg-amber-950/30 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-900/60 border font-bold uppercase text-[9px] px-2.5 py-0.5 rounded-full"
                              >
                                {step.title}
                              </Badge>
                            ))}
                          </div>
                        </div>
                      ) : (
                        <p className="text-xs font-medium text-emerald-700 dark:text-emerald-300">
                          Todas as etapas estão concluídas. A escola está pronta para ser preparada no sistema.
                        </p>
                      )}
                    </div>

                    {requestedCourses.length > 0 && (
                      <section className="space-y-3 rounded-xl border border-border bg-card p-4">
                        <h4 className="text-sm font-bold text-foreground">Currículo enviado pela escola</h4>
                        {requestedCourses.map((course, index) => (
                          <details className="rounded-lg border border-border p-3" key={course.preset_id ?? `${course.nome}-${index}`}>
                            <summary className="cursor-pointer text-sm font-semibold text-foreground">{course.nome} · {course.classes.some(row => row.turmas?.length) ? `${course.classes.reduce((total, row) => total + (row.turmas?.length ?? 0), 0)} turmas` : "Turmas por indicar"}</summary>
                            <ul className="mt-2 space-y-2 text-sm text-muted-foreground">
                              {course.classes.map(row => (
                                <li key={row.classe}>
                                  <p><strong>{row.classe}:</strong> {row.disciplinas.join(", ")}</p>
                                  {!!row.turmas?.length && (
                                    <ul className="mt-1 list-disc space-y-1 pl-5">
                                      {row.turmas.map(group => (
                                        <li key={`${group.turno}-${group.turma}`}>{group.turma} · {intakeShifts[group.turno]} · {group.sala}</li>
                                      ))}
                                    </ul>
                                  )}
                                </li>
                              ))}
                            </ul>
                          </details>
                        ))}
                      </section>
                    )}

                    {selectedRequest.estrutura_revisao_obrigatoria && (
                      <section className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-card p-4">
                        <h4 className="text-sm font-semibold text-foreground">
                          {selectedRequest.estrutura_conferida_em ? "Estrutura conferida" : "Estrutura por conferir"}
                        </h4>
                        {!selectedRequest.estrutura_conferida_em && ["pendente", "em_configuracao"].includes(selectedRequest.status) && (
                          <Button type="button" disabled={reviewingStructure}
                            onClick={() => confirmStructure(selectedRequest.id, selectedRequest.updated_at)}>
                            {reviewingStructure ? "A confirmar…" : "Confirmar estrutura"}
                          </Button>
                        )}
                      </section>
                    )}

                    {/* Acções de Status */}
                    <div className="pt-4 border-t border-border space-y-3">
                      <h4 className="text-xs font-bold text-muted-foreground uppercase tracking-tight">Acções Administrativas</h4>
                      <div className="grid grid-cols-2 gap-2">
                        <Button 
                          variant="outline" 
                          size="sm" 
                          className="rounded-xl text-xs font-bold border-border"
                          onClick={() => updateStatus(selectedRequest.id, 'em_configuracao')}
                          disabled={selectedRequest.status !== 'pendente'}
                        >
                          Iniciar preparação
                        </Button>
                        <Button 
                          variant="outline" 
                          size="sm" 
                          className="rounded-xl text-xs font-bold border-border text-rose-600 dark:text-rose-300 hover:bg-rose-50 dark:hover:bg-rose-950/30"
                          onClick={() => updateStatus(selectedRequest.id, 'cancelado')}
                          disabled={!['pendente','em_configuracao'].includes(selectedRequest.status)}
                        >
                          Cancelar Pedido
                        </Button>
                      </div>
                      
                      <Button 
                        className="w-full bg-emerald hover:bg-emerald/90 text-white rounded-xl font-semibold text-sm gap-2 shadow-sm "
                        onClick={() => handleOpenProvisionModal()}
                        disabled={!canProvisionSelectedRequest}
                      >
                        <Database size={16} />
                        Preparar escola
                      </Button>
                      {!selectedRequest.crm_intake_only && !!selectedRequest.condicoes_publicadas &&
                        ['em_configuracao','activo'].includes(selectedRequest.status) && (
                          <Button variant="outline" className="w-full rounded-xl" onClick={() => handleOpenProvisionModal(true)}>
                            Vincular escola existente e iniciar assinatura
                          </Button>
                      )}
                      {!canProvisionSelectedRequest && (
                        <p className="text-xs font-medium text-amber-700 dark:text-amber-300 leading-relaxed">
                          {selectedRequest.estrutura_revisao_obrigatoria && !selectedRequest.estrutura_conferida_em
                            ? "Confirma a estrutura antes de preparar a escola."
                            : "Conclui as etapas pendentes antes de preparar a escola."}
                        </p>
                      )}
                    </div>
                  </CardContent>
                </Card>
              )}

              {activeTab === 'leads' && selectedLead && (
                <Card className="border-border rounded-xl overflow-hidden shadow-sm sticky top-24 bg-card ">
                  <CardHeader className="bg-muted/50 border-b border-border p-6">
                    <div className="flex justify-between items-start">
                      <CardTitle className="text-xl font-bold text-foreground">{selectedLead.escola}</CardTitle>
                      <button onClick={() => setSelectedId(null)} className="text-muted-foreground hover:text-muted-foreground">×</button>
                    </div>
                    <CardDescription>Dados do pedido de informação</CardDescription>
                  </CardHeader>
                  <CardContent className="p-6 space-y-6">
                    
                    {/* Info Contacto */}
                    <div className="space-y-3">
                      <div className="flex items-center justify-between">
                        <h4 className="text-xs font-bold text-muted-foreground uppercase tracking-tight">Contacto Directo</h4>
                        {selectedLead.afiliado_codigo && (
                          <Badge className="bg-purple-100 dark:bg-purple-950/30 text-purple-700 dark:text-purple-300 border-purple-200 dark:border-purple-900/60 font-bold uppercase text-[9px]">
                            Ref: {selectedLead.afiliado_codigo}
                          </Badge>
                        )}
                      </div>
                      <div className="space-y-2">
                        <div className="flex items-center gap-3 text-sm text-muted-foreground">
                          <CheckCircle2 size={14} className="text-muted-foreground" />
                          <span className="font-bold">{selectedLead.nome}</span>
                        </div>
                        <div className="flex items-center gap-3 text-sm text-muted-foreground">
                          <Phone size={14} className="text-muted-foreground" />
                          <span>{selectedLead.whatsapp}</span>
                        </div>
                        <div className="flex items-center gap-3 text-sm text-muted-foreground">
                          <Mail size={14} className="text-muted-foreground" />
                          <span className="truncate">{selectedLead.email}</span>
                        </div>
                      </div>
                    </div>

                    {/* Resultado Diagnóstico */}
                    <div className="bg-muted rounded-xl p-4 space-y-3 border border-border">
                      <h4 className="text-xs font-bold text-muted-foreground uppercase tracking-tight">Performance no Diagnóstico</h4>
                      <div className="flex items-end justify-between">
                        <div>
                          <p className="text-[9px] font-bold text-muted-foreground uppercase">Pontuação</p>
                          <p className={`text-2xl font-semibold ${selectedLead.score >= 15 ? 'text-emerald-600 dark:text-emerald-300' : 'text-amber-600 dark:text-amber-300'}`}>{selectedLead.score}/20</p>
                        </div>
                        <Badge className={`${selectedLead.score >= 15 ? 'bg-emerald-100 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-900/60' : 'bg-amber-100 dark:bg-amber-950/30 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-900/60'} font-bold uppercase text-[9px] px-2.5 py-0.5 rounded-full border`}>
                          {selectedLead.score >= 15 ? 'Avançado' : selectedLead.score >= 10 ? 'Intermédio' : 'Crítico'}
                        </Badge>
                      </div>
                    </div>

                    {/* Respostas Detalhadas */}
                    <div className="space-y-3">
                      <h4 className="text-xs font-bold text-muted-foreground uppercase tracking-tight">Mapeamento de Dores</h4>
                      <div className="grid gap-2">
                        {selectedLead.respostas_json && Object.entries(selectedLead.respostas_json).map(([key, value]: [string, any]) => (
                          <div key={key} className="flex justify-between items-center p-2 rounded-xl bg-muted border border-border">
                            <span className="text-xs font-bold text-muted-foreground uppercase">{key}</span>
                            <Badge variant="outline" className="text-[9px] font-bold uppercase">{value}/4</Badge>
                          </div>
                        ))}
                      </div>
                    </div>

                    {/* Acções de Follow-up */}
                    <div className="pt-4 border-t border-border space-y-3">
                      <h4 className="text-xs font-bold text-muted-foreground uppercase tracking-tight">Acompanhamento do pedido</h4>
                      <div className="grid grid-cols-2 gap-2">
                        <Button 
                          variant="outline" 
                          size="sm" 
                          className="rounded-xl text-xs font-bold border-border"
                          onClick={() => updateStatus(selectedLead.id, 'EM_CONTACTO')}
                          disabled={selectedLead.status === 'EM_CONTACTO'}
                        >
                          Marcar Contacto
                        </Button>
                        <Button 
                          variant="outline" 
                          size="sm" 
                          className="rounded-xl text-xs font-bold border-border"
                          onClick={() => updateStatus(selectedLead.id, 'PERDIDO')}
                        >
                          Arquivar
                        </Button>
                      </div>
                      
                      <a 
                        href={`https://wa.me/${selectedLead.whatsapp.replace(/\D/g, '')}?text=Olá%20${selectedLead.nome},%20vi%20que%20fez%20o%20diagnóstico%20de%20gestão%20da%20escola%20${selectedLead.escola}.`}
                        target="_blank"
                        rel="noreferrer"
                        className="w-full bg-[#25D366] hover:bg-[#128C7E] text-white rounded-xl font-semibold text-sm gap-2 shadow-sm shadow-green-500/10 h-10 flex items-center justify-center no-underline"
                      >
                        <Phone size={16} />
                        CONTACTAR VIA WHATSAPP
                      </a>
                    </div>
                  </CardContent>
                </Card>
              )}

              {activeTab === 'uploads' && selectedUpload && (
                <Card className="border-border rounded-xl overflow-hidden shadow-sm sticky top-24 bg-card ">
                  <CardHeader className="bg-muted/50 border-b border-border p-6">
                    <div className="flex justify-between items-start">
                      <CardTitle className="text-xl font-bold text-foreground">{selectedUpload.onboarding_requests?.escola_nome || 'Documento de activação'}</CardTitle>
                      <button onClick={() => setSelectedId(null)} className="text-muted-foreground hover:text-muted-foreground">×</button>
                    </div>
                    <CardDescription>Fila de revisão documental</CardDescription>
                  </CardHeader>
                  <CardContent className="p-6 space-y-6">
                    <div className="rounded-xl border border-border bg-muted p-4 space-y-3">
                      <div className="grid grid-cols-2 gap-4 text-sm">
                        <div>
                          <p className="text-[9px] font-bold text-muted-foreground uppercase">Código de acompanhamento</p>
                          <p className="font-mono font-bold text-foreground">{selectedUpload.onboarding_requests?.tracking_token || 'Sem código'}</p>
                        </div>
                        <div>
                          <p className="text-[9px] font-bold text-muted-foreground uppercase">Etapa</p>
                          <p className="font-bold text-foreground uppercase">{selectedUpload.step_code}</p>
                        </div>
                        <div>
                          <p className="text-[9px] font-bold text-muted-foreground uppercase">Origem</p>
                          <p className="font-bold text-foreground">{selectedUpload.author_type_label || (selectedUpload.created_by === 'escola' ? 'Escola' : 'Parceiro')}</p>
                        </div>
                        <div>
                          <p className="text-[9px] font-bold text-muted-foreground uppercase">Quem enviou</p>
                          <p className="font-bold text-foreground">{selectedUpload.author_display || 'Não identificado'}</p>
                        </div>
                        <div>
                          <p className="text-[9px] font-bold text-muted-foreground uppercase">Recebido em</p>
                          <p className="font-bold text-foreground">{format(new Date(selectedUpload.created_at), "dd MMM yyyy, HH:mm", { locale: pt })}</p>
                        </div>
                      </div>
                    </div>

                    <div className="space-y-3">
                      <h4 className="text-xs font-bold text-muted-foreground uppercase tracking-tight">Arquivo</h4>
                      <div className="rounded-xl border border-border bg-card p-4">
                        {selectedUpload.intake_category && <p className="text-xs text-muted-foreground">{({alunos:"Alunos e turmas",bolseiros:"Bolseiros",pagamentos:"Pagamentos e dívidas",horarios:"Horários",estrutura:"Estrutura académica",outros:"Outros"} as Record<string,string>)[selectedUpload.intake_category]}</p>}
                        <p className="text-sm break-all text-foreground">{selectedUpload.original_name || selectedUpload.file_path.split("/").pop()}</p>
                        <a className="mt-2 inline-flex items-center gap-2 rounded-xl border border-border px-3 py-2 text-sm font-medium" href={`/api/super-admin/onboarding/uploads/${selectedUpload.id}/download`}><FileText size={16}/> Descarregar ficheiro</a>
                      </div>
                    </div>

                    {["alunos","bolseiros"].includes(selectedUpload.intake_category ?? "") && <StudentIntakePreview key={selectedUpload.id} uploadId={selectedUpload.id}/>}
                    <div className="space-y-3">
                      <h4 className="text-xs font-bold text-muted-foreground uppercase tracking-tight">Motivo de rejeição</h4>
                      <textarea
                        value={rejectionReason}
                        onChange={e => setRejectionReason(e.target.value)}
                        maxLength={500}
                        placeholder="Indique o que a escola deve corrigir..."
                        className="min-h-[110px] w-full rounded-xl border border-border p-4 text-sm text-foreground outline-none transition-all focus:border-emerald/40 focus:ring-4 focus:ring-emerald/5"
                      />
                    </div>

                    {selectedUpload.rejection_reason && (
                      <div className="rounded-xl border border-rose-100 dark:border-rose-900/60 bg-rose-50 dark:bg-rose-950/30 p-4">
                        <p className="text-xs font-bold text-destructive uppercase tracking-tight mb-1">Última rejeição</p>
                        <p className="text-sm font-medium text-rose-700 dark:text-rose-300">{selectedUpload.rejection_reason}</p>
                      </div>
                    )}

                    <div className="pt-4 border-t border-border space-y-3">
                      <h4 className="text-xs font-bold text-muted-foreground uppercase tracking-tight">Ações de revisão</h4>
                      <div className="grid grid-cols-2 gap-2">
                        <Button
                          onClick={() => reviewUpload(selectedUpload.id, 'aprovado')}
                          disabled={reviewingUpload || ['aprovado','rejeitado'].includes(selectedUpload.status)}
                          className="bg-emerald hover:bg-emerald/90 text-white rounded-xl font-semibold text-xs uppercase tracking-wider gap-2"
                        >
                          {reviewingUpload ? <Loader2 className="w-3 h-3 animate-spin" /> : <Check size={14} />}
                          Aprovar
                        </Button>
                        <Button
                          variant="outline"
                          onClick={() => reviewUpload(selectedUpload.id, 'rejeitado')}
                          disabled={reviewingUpload || ['aprovado','rejeitado'].includes(selectedUpload.status)}
                          className="rounded-xl text-xs font-bold border-rose-200 dark:border-rose-900/60 text-rose-600 dark:text-rose-300 hover:bg-rose-50 dark:hover:bg-rose-950/30 gap-2"
                        >
                          {reviewingUpload ? <Loader2 className="w-3 h-3 animate-spin" /> : <X size={14} />}
                          Rejeitar
                        </Button>
                      </div>
                    </div>
                  </CardContent>
                </Card>
              )}

              {!selectedId && (
                <div className="h-64 flex flex-col items-center justify-center border-2 border-dashed border-border rounded-xl p-8 text-center bg-card/50">
                  <Eye size={32} className="text-muted-foreground mb-2" />
                  <p className="text-xs font-bold text-muted-foreground uppercase tracking-tight">Seleccione um item para ver detalhes</p>
                </div>
              )}
            </div>

          </div>
        </Tabs>
      </div>

      <ProvisionSurface embedded={Boolean(workspace)} open={provisionModalOpen} onOpenChange={(open) => { if (!provisioning) setProvisionModalOpen(open); }}>
        <ProvisionContent embedded={Boolean(workspace)}>
          <div className="space-y-1.5">
            <ProvisionTitle embedded={Boolean(workspace)}>
              <Database className="w-5 h-5 text-emerald" />
              {commercialOnly ? 'Vincular e iniciar assinatura' : 'Preparar escola'}
            </ProvisionTitle>
            <ProvisionDescription embedded={Boolean(workspace)}>
              {commercialOnly ? 'Use as condições comerciais publicadas, sem alterar as etapas académicas ou de implantação.' : 'Associe este pedido a uma escola existente ou crie uma nova escola.'}
            </ProvisionDescription>
          </div>

          {/* Tab selectors */}
          {!commercialOnly && <div className="flex bg-muted p-1 rounded-xl my-4">
            <button
              onClick={() => setProvisionTab('existente')}
              className={`flex-1 py-2 rounded-xl font-bold text-xs uppercase tracking-wider transition-all ${
                provisionTab === 'existente'
                  ? 'bg-card text-emerald shadow-sm'
                  : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              Usar escola existente
            </button>
            <button
              onClick={() => setProvisionTab('nova')}
              className={`flex-1 py-2 rounded-xl font-bold text-xs uppercase tracking-wider transition-all ${
                provisionTab === 'nova'
                  ? 'bg-card text-emerald shadow-sm'
                  : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              Criar nova escola
            </button>
          </div>}

          {provisionTab === 'existente' ? (
            <div className="space-y-4 py-2">
              {loadingSchools ? (
                <div className="flex flex-col items-center justify-center p-8 space-y-2">
                  <Loader2 className="w-6 h-6 animate-spin text-emerald" />
                  <p className="text-xs font-bold text-muted-foreground uppercase tracking-tight">A procurar escolas…</p>
                </div>
              ) : existingSchools.length === 0 ? (
                <div className="text-center py-6">
                  <p className="text-sm font-medium text-muted-foreground">Nenhuma escola disponível encontrada.</p>
                </div>
              ) : (
                <div className="space-y-3">
                  <Select
                    label="Seleccione a escola"
                    id="existing-school-select"
                    value={selectedExistingEscolaId}
                    onChange={(e) => setSelectedExistingEscolaId(e.target.value)}
                    options={[{value:'',label:'Seleccione a escola'}, ...existingSchools.map((school) => ({
                      value: school.id,
                      label: `${school.nome || 'Escola sem nome'} • ${getSchoolStatusLabel(school.status)}`,
                    }))]}
                  />
                  {selectedExistingSchool && (
                    <div className="rounded-xl border border-border bg-muted p-4 space-y-3">
                      <div className="flex items-start justify-between gap-3">
                        <div>
                          <p className="text-xs font-medium tracking-tight text-muted-foreground">Escola seleccionada</p>
                          <p className="text-sm font-semibold text-foreground">{selectedExistingSchool.nome || 'Escola sem nome'}</p>
                        </div>
                        <Badge className="bg-emerald-100 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-900/60 border font-bold uppercase text-[9px] px-2.5 py-0.5 rounded-full">
                          Elegível
                        </Badge>
                      </div>
                      <div className="grid grid-cols-2 gap-3 text-xs">
                        <div>
                          <p className="font-bold uppercase tracking-tight text-muted-foreground">Estado</p>
                          <p className="mt-1 font-semibold text-foreground">{getSchoolStatusLabel(selectedExistingSchool.status)}</p>
                        </div>
                        <div>
                          <p className="font-bold uppercase tracking-tight text-muted-foreground">Plano</p>
                          <p className="mt-1 font-semibold text-foreground">
                            {selectedExistingSchool.plano ? PLAN_NAMES[selectedExistingSchool.plano] : 'Sem plano'}
                          </p>
                        </div>
                        <div className="col-span-2">
                          <p className="font-bold uppercase tracking-tight text-muted-foreground">Localização</p>
                          <p className="mt-1 font-semibold text-foreground">
                            {[selectedExistingSchool.cidade, selectedExistingSchool.estado].filter(Boolean).join(', ') || 'Não indicado'}
                          </p>
                        </div>
                      </div>
                    </div>
                  )}
                  {commercialOnly && (
                    <div className="space-y-3 rounded-xl border border-border p-4">
                      <p className="text-sm font-medium">NIF no pedido: {selectedRequest?.escola_nif || 'Não indicado'}</p>
                      <Input label="Confirme o NIF completo do documento da escola" value={confirmedNif}
                        onChange={e => setConfirmedNif(e.target.value.replace(/\D/g, ''))} inputMode="numeric" />
                      <label className="flex items-start gap-2 text-sm">
                        <input type="checkbox" checked={applyFirstPayment} onChange={e=>setApplyFirstPayment(e.target.checked)} />
                        Confirmo que o pagamento comercial já registado, se existir, corresponde integralmente à primeira mensalidade.
                      </label>
                      <p className="text-xs text-muted-foreground">Não será criado um novo pagamento. O sistema apenas concilia o registo confirmado com o contrato publicado.</p>
                    </div>
                  )}
                  <div className="rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900/60 p-3 mt-4">
                    <p className="text-xs font-medium text-amber-700 dark:text-amber-300 leading-relaxed">
                      <strong>Atenção:</strong> {commercialOnly ? 'A assinatura só será iniciada se a identidade da escola, o contrato e os pagamentos forem compatíveis. Nenhuma etapa académica será concluída.' : 'A lista acima já exclui escolas suspensas, inactivas, canceladas e excluídas. A preparação irá configurar ano lectivo, classes e turmas na escola seleccionada.'}
                    </p>
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div className="space-y-4 py-2 max-h-[50vh] overflow-y-auto pr-1">
              <div className="grid grid-cols-2 gap-4">
                <Input
                  label="Nome da Escola"
                  value={newSchoolName}
                  onChange={(e) => setNewSchoolName(e.target.value)}
                  placeholder="Ex: Escola Klasse"
                  required
                />
                <Input
                  label="NIF"
                  value={newSchoolNif}
                  onChange={(e) => setNewSchoolNif(e.target.value)}
                  placeholder="Ex: 500123456"
                />
              </div>

              <div className="grid grid-cols-2 gap-4">
                <Input
                  label="Endereço / Província"
                  value={newSchoolEndereco}
                  onChange={(e) => setNewSchoolEndereco(e.target.value)}
                  placeholder="Ex: Luanda"
                />
                <Select
                  label="Plano de Subscrição"
                  value={newSchoolPlano}
                  onChange={(e) => setNewSchoolPlano(e.target.value as any)}
                  options={[
                    { value: 'essencial', label: 'Essencial' },
                    { value: 'profissional', label: 'Profissional' },
                    { value: 'premium', label: 'Premium' },
                  ]}
                />
              </div>

              <div className="border-t border-border pt-3">
                <h4 className="text-xs font-semibold text-foreground uppercase tracking-tight mb-3">Administrador Principal</h4>
                <div className="space-y-4">
                  <Input
                    label="Nome do Administrador"
                    value={newSchoolAdminNome}
                    onChange={(e) => setNewSchoolAdminNome(e.target.value)}
                    placeholder="Ex: João da Silva"
                  />
                  <div className="grid grid-cols-2 gap-4">
                    <Input
                      label="Email do Administrador"
                      type="email"
                      value={newSchoolAdminEmail}
                      onChange={(e) => setNewSchoolAdminEmail(e.target.value)}
                      placeholder="Ex: admin@escola.com"
                      required
                    />
                    <Input
                      label="Telefone do Administrador"
                      value={newSchoolAdminTelefone}
                      onChange={(e) => setNewSchoolAdminTelefone(e.target.value)}
                      placeholder="Ex: 923000000"
                    />
                  </div>
                </div>
              </div>
            </div>
          )}

          <div className="flex flex-wrap justify-end gap-2 border-t border-border pt-4 mt-6">
            <Button
              variant="outline"
              onClick={() => setProvisionModalOpen(false)}
              disabled={provisioning}
              className="rounded-xl text-xs font-bold"
            >
              Cancelar
            </Button>
            {provisionTab === 'existente' ? (
              <Button
                onClick={handleLinkAndProvision}
                disabled={provisioning || loadingSchools || !selectedExistingEscolaId || (commercialOnly && !/^[0-9]{9,10}$/.test(confirmedNif))}
                className="bg-emerald hover:bg-emerald/90 text-white rounded-xl font-semibold text-xs uppercase tracking-wider gap-2 animate-none"
              >
                {provisioning && <Loader2 className="w-3 h-3 animate-spin" />}
                {commercialOnly ? 'Vincular e iniciar assinatura' : 'Associar e preparar'}
              </Button>
            ) : (
              <Button
                onClick={handleCreateAndProvision}
                disabled={provisioning}
                className="bg-emerald hover:bg-emerald/90 text-white rounded-xl font-semibold text-xs uppercase tracking-wider gap-2 animate-none"
              >
                {provisioning && <Loader2 className="w-3 h-3 animate-spin" />}
                Criar e preparar
              </Button>
            )}
          </div>
        </ProvisionContent>
      </ProvisionSurface>
    </div>
  );
}

function ProvisionSurface({ embedded, open, onOpenChange, children }: { embedded: boolean; open: boolean; onOpenChange: (open: boolean) => void; children: ReactNode }) {
  return embedded ? (open ? <>{children}</> : null) : <Dialog open={open} onOpenChange={onOpenChange}>{children}</Dialog>;
}
function ProvisionContent({ embedded, children }: { embedded: boolean; children: ReactNode }) {
  const className = "space-y-4 rounded-xl border border-border bg-card p-6";
  return embedded ? <section className={className}>{children}</section> : <DialogContent className={"sm:max-w-[550px] " + className}>{children}</DialogContent>;
}
function ProvisionTitle({ embedded, children }: { embedded: boolean; children: ReactNode }) {
  const className = "text-xl font-semibold text-foreground flex items-center gap-2";
  return embedded ? <h2 className={className}>{children}</h2> : <DialogTitle className={className}>{children}</DialogTitle>;
}
function ProvisionDescription({ embedded, children }: { embedded: boolean; children: ReactNode }) {
  const className = "text-xs text-muted-foreground";
  return embedded ? <p className={className}>{children}</p> : <DialogDescription className={className}>{children}</DialogDescription>;
}
