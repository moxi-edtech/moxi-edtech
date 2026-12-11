"use client";

import { DashboardHeader } from "@/components/dashboard/DashboardHeader";
import { useSuperAdminWorkspace, useWorkspaceGuard } from "@/components/super-admin/workspace-navigation";
import React, { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/Button";
import AuditPageView from "@/components/audit/AuditPageView";
import { isInstitutionalStaffRole, SCHOOL_STAFF_DISPLAY_LABELS } from "@/lib/auth/institutional-staff";
import { useInstitutionalStaffAvailability } from "@/hooks/useInstitutionalStaffAvailability";
import { InstitutionalStaffAvailability } from "@/components/ui/InstitutionalStaffAvailability";
import type { StaffAvailability } from "@/lib/auth/institutional-staff-availability";
import type { Database } from "~types/supabase";
import { UserPlus as UserPlusIcon, TriangleAlert as ExclamationTriangleIcon, CircleCheck as CheckCircleIcon, Eye as EyeIcon, EyeOff as EyeSlashIcon, Info as InformationCircleIcon, ArrowRight as ArrowRightIcon, Building2 as BuildingLibraryIcon, Key as KeyIcon } from "lucide-react";

// Types
interface Escola {
  id: string;
  nome: string;
}

interface FormData {
  nome: string;
  email: string;
  telefone: string;
  tempPassword: string;
  papel: string;
  escolaId: string;
}

interface Message {
  type: "success" | "error";
  text: string;
}

// Constants
const ROLE_MAP: Record<string, Database["public"]["Enums"]["user_role"]> = {
  admin_escola: "admin",
  admin: "admin",
  staff_admin: "admin",
  financeiro: "financeiro",
  secretaria: "secretaria",
  secretaria_financeiro: "secretaria_financeiro",
  admin_financeiro: "admin_financeiro",
  professor: "professor",
  aluno: "aluno",
};

const ROLE_DISPLAY_NAMES: Record<string, string> = {
  admin_escola: SCHOOL_STAFF_DISPLAY_LABELS.admin_escola,
  admin: "Administrador",
  financeiro: "Financeiro",
  secretaria: SCHOOL_STAFF_DISPLAY_LABELS.secretaria,
  secretaria_financeiro: "Secretário + Financeiro",
  admin_financeiro: SCHOOL_STAFF_DISPLAY_LABELS.admin_financeiro,
  diretor_pedagogico: SCHOOL_STAFF_DISPLAY_LABELS.diretor_pedagogico,
  professor: "Professor",
  aluno: "Aluno",
};

const STEP_CONFIG = [
  { number: 1, title: "Informações", icon: UserPlusIcon },
  { number: 2, title: "Escola", icon: BuildingLibraryIcon },
  { number: 3, title: "Senha", icon: KeyIcon },
];

export default function Page() {
  return (
    <>
      <AuditPageView portal="super_admin" acao="PAGE_VIEW" entity="usuario_create" />
      <CriarUsuarioForm />
    </>
  );
}

function CriarUsuarioForm() {
  const router = useRouter();
  const workspace = useSuperAdminWorkspace();
  const [formData, setFormData] = useState<FormData>({
    nome: "",
    email: "",
    telefone: "",
    tempPassword: "",
    papel: "admin_escola",
    escolaId: "",
  });
  const [escolas, setEscolas] = useState<Escola[]>([]);
  const [loading, setLoading] = useState(false);
  const [escolasLoading, setEscolasLoading] = useState(true);
  const [escolasError, setEscolasError] = useState<string | null>(null);
  const [message, setMessage] = useState<Message | null>(null);
  const [showPassword, setShowPassword] = useState(false);
  const [currentStep, setCurrentStep] = useState(1);
  const { status: institutionalStatus, retry: retryInstitutional } = useInstitutionalStaffAvailability(formData.escolaId);
  const institutionalAvailable = institutionalStatus === "available";
  useWorkspaceGuard("new-user", loading, message?.type !== "success" && Boolean(formData.nome.trim() || formData.email.trim()));

  // Fetch escolas with error handling and retry
  const fetchEscolas = useCallback(async () => {
    setEscolasLoading(true);
    setEscolasError(null);
    
    try {
      const res = await fetch('/api/super-admin/escolas/list', {
        method: 'GET',
        headers: { 
          'Accept': 'application/json',
          'Cache-Control': 'no-cache'
        },
      });

      if (!res.ok) {
        throw new Error(`HTTP ${res.status}: ${res.statusText}`);
      }

      const json = await res.json();
      
      if (!json?.ok) {
        throw new Error(json?.error || 'Resposta inválida do servidor');
      }

      const items = (json.items || []) as Array<{ id: string; nome: string | null }>;
      const formattedEscolas = items
        .filter(e => e.id && e.nome)
        .map((e) => ({ 
          id: String(e.id), 
          nome: e.nome ?? 'Sem nome' 
        }));

      setEscolas(formattedEscolas);
      
      if (formattedEscolas.length === 0) {
        setEscolasError('Nenhuma escola cadastrada');
      }
    } catch (error) {
      console.error('Erro ao carregar escolas:', error);
      setEscolasError(
        error instanceof Error 
          ? error.message 
          : 'Erro inesperado ao carregar escolas'
      );
    } finally {
      setEscolasLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchEscolas();
  }, [fetchEscolas]);

  // Handlers
  const handleInputChange = (field: keyof FormData, value: string) => {
    setFormData(prev => ({
      ...prev, [field]: value,
      ...(field === "escolaId" && isInstitutionalStaffRole(prev.papel) ? { papel: "", tempPassword: "" } : {}),
      ...(field === "papel" && isInstitutionalStaffRole(value) ? { tempPassword: "" } : {}),
    }));
    // Clear messages when user starts typing
    if (message) setMessage(null);
  };

  const validateForm = (): string | null => {
    if (!formData.nome.trim()) return "Informe o nome completo";
    if (!formData.email.trim()) return "Informe o email";
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(formData.email)) return "Email inválido";
    if (!formData.escolaId) return "Selecione uma escola";
    if (!Object.prototype.hasOwnProperty.call(ROLE_DISPLAY_NAMES, formData.papel)) return "Seleccione um cargo";
    if (isInstitutionalStaffRole(formData.papel) && !institutionalAvailable) return "Perfil institucional indisponível nesta escola";
    
    if (formData.tempPassword) {
      const passwordError = validatePassword(formData.tempPassword);
      if (passwordError) return `Senha temporária: ${passwordError}`;
    }
    
    return null;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setMessage(null);

    const error = validateForm();
    if (error) {
      setMessage({ type: "error", text: error });
      return;
    }

    setLoading(true);
    
    try {
      const institutional = isInstitutionalStaffRole(formData.papel);
      const roleEnum = ROLE_MAP[formData.papel];
      const payload = {
        nome: formData.nome.trim(),
        email: formData.email.trim().toLowerCase(),
        telefone: formData.telefone.trim(),
        papel: formData.papel,
        escolaId: formData.escolaId,
        roleEnum,
        tempPassword: formData.tempPassword || null,
      };

      const res = await fetch(institutional ? `/api/escolas/${encodeURIComponent(formData.escolaId)}/usuarios/invite` : "/api/super-admin/users/create", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(institutional ? { nome: payload.nome, email: payload.email, telefone: payload.telefone, papel: payload.papel } : payload),
      });

      const json = await res.json();
      
      if (!res.ok || !json.ok) {
        throw new Error(json.error || "Falha ao criar usuário");
      }

      const emailStatus = json.emailStatus;
      const deliveryFailed = emailStatus?.attempted && !emailStatus.ok;
      const temporaryPassword = institutional ? json.senha_temp : json.tempPassword;
      const manualPassword = temporaryPassword ? ` Senha temporária: ${temporaryPassword}.` : "";
      const deliveryMessage = institutional
        ? (emailStatus?.ok === true ? " Credenciais enviadas por e-mail." : " Entrega por e-mail não confirmada. Entregue a credencial de forma segura.")
        : deliveryFailed
        ? " O e-mail não foi enviado. Solicite um novo link ou reenvie o convite."
        : emailStatus?.kind === "recovery"
          ? " Link seguro enviado para definir a senha."
          : emailStatus?.kind === "invite"
            ? " Convite enviado; a senha existente foi mantida."
            : "";
      setMessage({
        type: deliveryFailed || (institutional && emailStatus?.ok !== true) ? "error" : "success",
        text: `Utilizador criado com sucesso.${deliveryMessage}${manualPassword}`,
      });

      workspace?.markChanged();
      // Reset form on success
      setFormData({
        nome: "",
        email: "",
        telefone: "",
        tempPassword: "",
        papel: "admin_escola",
        escolaId: "",
      });
      setCurrentStep(1);

    } catch (error) {
      const message = error instanceof Error ? error.message : "Erro desconhecido";
      setMessage({ type: "error", text: `Erro: ${message}` });
    } finally {
      setLoading(false);
    }
  };

  const nextStep = () => {
    if (currentStep < 3) {
      setCurrentStep(prev => prev + 1);
    }
  };

  const prevStep = () => {
    setCurrentStep(prev => Math.max(1, prev - 1));
  };

  const canProceedToNextStep = (): boolean => {
    switch (currentStep) {
      case 1:
        return formData.nome.trim().length >= 2 && 
               /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(formData.email);
      case 2:
        return !!formData.escolaId && Object.prototype.hasOwnProperty.call(ROLE_DISPLAY_NAMES, formData.papel) && (!isInstitutionalStaffRole(formData.papel) || institutionalAvailable);
      default:
        return true;
    }
  };

  const getSelectedEscolaName = (): string => {
    return escolas.find(e => e.id === formData.escolaId)?.nome || '';
  };

  return (
    <div className="min-w-0">
      <div className="min-w-0">
        {!workspace && <DashboardHeader title="Novo utilizador" />}

        {/* Progress Steps */}
        <div className="mb-8">
          <div className="flex items-center justify-between max-w-md mx-auto">
            {STEP_CONFIG.map(({ number, title, icon: Icon }) => (
              <div key={number} className="flex flex-col items-center flex-1">
                <div
                  className={`w-12 h-12 rounded-full flex items-center justify-center border-2 transition-all ${
                    number === currentStep
                      ? "bg-klasse-green text-white border-klasse-green "
                      : number < currentStep
                      ? "bg-emerald/10 text-klasse-green dark:text-emerald-300 border-green-50 dark:border-green-900/60"
                      : "bg-card text-muted-foreground border-border"
                  }`}
                >
                  {number < currentStep ? (
                    <CheckCircleIcon className="w-6 h-6" />
                  ) : (
                    <Icon className="w-5 h-5" />
                  )}
                </div>
                <span
                  className={`text-xs mt-2 font-medium text-center ${
                    number === currentStep ? "text-klasse-green dark:text-emerald-300 font-semibold" : "text-muted-foreground"
                  }`}
                >
                  {title}
                </span>
              </div>
            ))}
          </div>
          <div className="relative max-w-md mx-auto -mt-7">
            <div className="absolute top-1/2 left-0 right-0 h-1 bg-muted -z-10 rounded-full">
              <div
                className="h-full bg-klasse-green transition-all duration-500 ease-out rounded-full"
                style={{ width: `${((currentStep - 1) / (STEP_CONFIG.length - 1)) * 100}%` }}
              />
            </div>
          </div>
        </div>

        <form
          onSubmit={handleSubmit}
          className="bg-card rounded-xl p-4 sm:p-6 space-y-6 border border-border"
        >
          {/* Step 1: Basic Information */}
          {currentStep === 1 && (
            <Step1 
              formData={formData}
              loading={loading}
              onInputChange={handleInputChange}
            />
          )}

          {/* Step 2: School and Role */}
          {currentStep === 2 && (
            <Step2
              formData={formData}
              loading={loading}
              escolas={escolas}
              escolasLoading={escolasLoading}
              escolasError={escolasError}
              institutionalAvailable={institutionalAvailable}
              institutionalStatus={institutionalStatus}
              onRetryInstitutional={retryInstitutional}
              onInputChange={handleInputChange}
              onRetryEscolas={fetchEscolas}
            />
          )}

          {/* Step 3: Password and Review */}
          {currentStep === 3 && (
            <Step3
              formData={formData}
              loading={loading}
              selectedEscolaName={getSelectedEscolaName()}
              showPassword={showPassword}
              onInputChange={handleInputChange}
              onTogglePassword={() => setShowPassword(!showPassword)}
            />
          )}

          {/* Navigation Buttons */}
          <div className="flex justify-between pt-8 border-t border-border">
            <Button
              type="button"
              onClick={prevStep}
              disabled={currentStep === 1 || loading}
              variant="outline"
              tone="gray"
              className="min-w-[100px]"
            >
              Voltar
            </Button>

            {currentStep < STEP_CONFIG.length ? (
              <Button
                type="button"
                onClick={nextStep}
                disabled={!canProceedToNextStep() || loading}
                tone="teal"
                className="min-w-[120px]"
              >
                <span>Continuar</span>
                <ArrowRightIcon className="w-4 h-4" />
              </Button>
            ) : (
              <Button
                type="submit"
                disabled={loading}
                tone="green"
                size="lg"
                className="min-w-[160px] px-8"
              >
                {loading ? (
                  <>
                    <div className="w-4 h-4 border-2 border-background border-t-transparent rounded-full animate-spin" />
                    <span>Criando...</span>
                  </>
                ) : (
                  <>
                    <UserPlusIcon className="w-5 h-5" />
                    <span>Criar Usuário</span>
                  </>
                )}
              </Button>
            )}
          </div>

          {/* Status Message */}
          {message && (
            <MessageAlert type={message.type} text={message.text} />
          )}
        </form>

        {/* Quick Tips */}
        <QuickTips />
      </div>
    </div>
  );
}

// Step Components
function Step1({ 
  formData, 
  loading, 
  onInputChange 
}: { 
  formData: FormData;
  loading: boolean;
  onInputChange: (field: keyof FormData, value: string) => void;
}) {
  return (
    <div className="space-y-6 animate-fadeIn">
      <StepHeader
        title="Informações Básicas"
        description="Insira os dados fundamentais do usuário"
        icon={UserPlusIcon}
      />

      <div className="grid md:grid-cols-2 gap-6">
        <FormField
          label="Nome Completo *"
          value={formData.nome}
          onChange={(value) => onInputChange('nome', value)}
          disabled={loading}
          placeholder="Ex: João Silva"
          required
        />

        <FormField
          label="Email *"
          type="email"
          value={formData.email}
          onChange={(value) => onInputChange('email', value)}
          disabled={loading}
          placeholder="Ex: joao@escola.com"
          required
        />
      </div>

      <FormField
        label="Telefone"
        value={formData.telefone}
        onChange={(value) => onInputChange('telefone', value)}
        disabled={loading}
        placeholder="Ex: (11) 99999-9999"
      />
    </div>
  );
}

function Step2({
  formData,
  loading,
  escolas,
  escolasLoading,
  escolasError,
  institutionalAvailable,
  institutionalStatus,
  onRetryInstitutional,
  onInputChange,
  onRetryEscolas,
}: {
  formData: FormData;
  loading: boolean;
  escolas: Escola[];
  escolasLoading: boolean;
  escolasError: string | null;
  institutionalAvailable: boolean;
  institutionalStatus: StaffAvailability;
  onRetryInstitutional: () => void;
  onInputChange: (field: keyof FormData, value: string) => void;
  onRetryEscolas: () => void;
}) {
  return (
    <div className="space-y-6 animate-fadeIn">
      <StepHeader
        title="Escola e Função"
        description="Defina a escola e o papel do usuário no sistema"
        icon={BuildingLibraryIcon}
      />

      <div className="grid md:grid-cols-2 gap-6">
        <div className="space-y-2">
          <label className="block text-sm font-medium text-foreground">
            Escola *
          </label>
          <select
            className="w-full border border-border rounded-xl p-3 focus:ring-4 focus:ring-klasse-gold/20 focus:border-klasse-gold transition-all disabled:bg-muted disabled:cursor-not-allowed"
            value={formData.escolaId}
            onChange={(e) => onInputChange('escolaId', e.target.value)}
            disabled={loading || escolasLoading}
            required
          >
            <option value="">
              {escolasLoading ? 'Carregando escolas...' : 'Selecione uma escola...'}
            </option>
            {escolas.map((e) => (
              <option key={e.id} value={e.id}>
                {e.nome}
              </option>
            ))}
          </select>
          
          {!escolasLoading && !escolasError && escolas.length === 0 && (
            <p className="text-sm text-amber-600 dark:text-amber-300 mt-1 flex items-center gap-1">
              <InformationCircleIcon className="w-4 h-4" />
              Nenhuma escola encontrada
            </p>
          )}
          
          {escolasError && (
            <div className="text-sm text-red-600 dark:text-red-300 mt-1 flex items-center gap-2 flex-wrap">
              <span className="inline-flex items-center gap-1">
                <ExclamationTriangleIcon className="w-4 h-4" />
                {escolasError}
              </span>
              <button
                type="button"
                onClick={onRetryEscolas}
                className="text-red-600 dark:text-red-300 underline decoration-dotted hover:text-red-700 dark:hover:text-red-300 text-sm"
              >
                Tentar novamente
              </button>
            </div>
          )}
        </div>

        <div className="space-y-2">
          <label className="block text-sm font-medium text-foreground">
            Papel *
          </label>
          <select
            className="w-full border border-border rounded-xl p-3 focus:ring-2 focus:ring-klasse-gold/20 focus:border-transparent transition-all disabled:bg-muted"
            value={formData.papel}
            onChange={(e) => onInputChange('papel', e.target.value)}
            disabled={loading}
          >
            <option value="" disabled>Seleccione um cargo</option>
            {Object.entries(ROLE_DISPLAY_NAMES).map(([value, label]) => (
              <option key={value} value={value} disabled={isInstitutionalStaffRole(value) && !institutionalAvailable}>
                {label}{isInstitutionalStaffRole(value) && !institutionalAvailable ? (institutionalStatus === "checking" ? " — a verificar" : " — indisponível") : ""}
              </option>
            ))}
          </select>
          <InstitutionalStaffAvailability status={institutionalStatus} retry={onRetryInstitutional} disabled={loading} />
        </div>
      </div>

      <div className="bg-muted border border-border rounded-xl p-4">
        <div className="flex items-center gap-2 mb-2">
          <InformationCircleIcon className="w-5 h-5 text-muted-foreground" />
          <span className="font-medium text-foreground">Credenciais do Portal</span>
        </div>
        <p className="text-foreground text-sm">
          Para alunos, o login oficial é o número de processo com a sigla da escola e é
          gerado na matrícula. Para outros papéis, o acesso é feito com o e-mail informado.
        </p>
      </div>
    </div>
  );
}

function Step3({
  formData,
  loading,
  selectedEscolaName,
  showPassword,
  onInputChange,
  onTogglePassword,
}: {
  formData: FormData;
  loading: boolean;
  selectedEscolaName: string;
  showPassword: boolean;
  onInputChange: (field: keyof FormData, value: string) => void;
  onTogglePassword: () => void;
}) {
  return (
    <div className="space-y-6 animate-fadeIn">
      <StepHeader
        title="Senha e Confirmação"
        description="Reveja os dados e confirme o acesso"
        icon={KeyIcon}
      />

      {/* Review Card */}
      <div className="bg-muted border border-border rounded-xl p-6">
        <h3 className="font-semibold text-foreground mb-4 flex items-center gap-2">
          <CheckCircleIcon className="w-5 h-5 text-klasse-green dark:text-emerald-300" />
          Resumo do Usuário
        </h3>
        <div className="grid md:grid-cols-2 gap-4 text-sm">
          <ReviewItem label="Nome" value={formData.nome} />
          <ReviewItem label="Email" value={formData.email} />
          <ReviewItem label="Telefone" value={formData.telefone || "Não informado"} />
          <ReviewItem 
            label="Papel" 
            value={ROLE_DISPLAY_NAMES[formData.papel] || formData.papel} 
          />
          <ReviewItem label="Escola" value={selectedEscolaName} />
        </div>
      </div>

      {isInstitutionalStaffRole(formData.papel) ? (
        <p className="text-sm text-muted-foreground">O KLASSE gera a senha temporária e envia as credenciais. A alteração da senha é obrigatória no primeiro acesso.</p>
      ) : (
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <label className="block text-sm font-medium text-foreground">
            Senha temporária (opcional)
          </label>
          <button
            type="button"
            onClick={onTogglePassword}
            className="text-muted-foreground hover:text-klasse-green dark:text-emerald-300 transition-colors p-1"
            disabled={loading}
          >
            {showPassword ? <EyeSlashIcon className="w-5 h-5" /> : <EyeIcon className="w-5 h-5" />}
          </button>
        </div>
        
        <FormField
          type={showPassword ? "text" : "password"}
          value={formData.tempPassword}
          onChange={(value) => onInputChange('tempPassword', value)}
          disabled={loading}
          placeholder={formData.papel === "aluno" ? "Deixe em branco para gerar automaticamente" : "Deixe em branco para enviar um link seguro"}
        />
        
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <InformationCircleIcon className="w-4 h-4 flex-shrink-0" />
          <span>Mín. 8 caracteres, com maiúscula, minúscula, número e caractere especial</span>
        </div>

        {formData.tempPassword && (
          <div className="mt-4">
            <PasswordStrength password={formData.tempPassword} />
          </div>
        )}
      </div>
      )}
    </div>
  );
}

// Helper Components
function StepHeader({ 
  title, 
  description, 
  icon: Icon 
}: { 
  title: string;
  description: string;
  icon: React.ComponentType<{ className?: string }>;
}) {
  return (
    <div>
      <h2 className="text-xl font-semibold text-foreground mb-2 flex items-center gap-2">
        <Icon className="w-5 h-5" />
        {title}
      </h2>
      <p className="text-muted-foreground text-sm">
        {description}
      </p>
    </div>
  );
}

function FormField({
  label,
  type = "text",
  value,
  onChange,
  disabled,
  placeholder,
  required,
}: {
  label?: string;
  type?: string;
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  placeholder?: string;
  required?: boolean;
}) {
  return (
    <div className="space-y-2">
      {label && (
        <label className="block text-sm font-medium text-foreground">
          {label}
        </label>
      )}
      <input
        type={type}
        className="w-full border border-border rounded-xl p-3 focus:ring-2 focus:ring-klasse-gold/20 focus:border-transparent transition-all disabled:bg-muted disabled:cursor-not-allowed"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        disabled={disabled}
        placeholder={placeholder}
        required={required}
      />
    </div>
  );
}

function ReviewItem({ 
  label, 
  value, 
  mono = false 
}: { 
  label: string; 
  value: string; 
  mono?: boolean;
}) {
  return (
    <div>
      <span className="text-muted-foreground text-xs uppercase tracking-wide">{label}:</span>
      <p className={`font-medium ${mono ? 'font-mono text-sm' : ''}`}>
        {value}
      </p>
    </div>
  );
}

function MessageAlert({ type, text }: Message) {
  return (
    <div
      className={`p-4 rounded-xl border flex items-center gap-3 animate-fadeIn ${
        type === "success"
          ? "bg-green-50 dark:bg-green-950/30 text-green-800 dark:text-green-200 border-green-200 dark:border-green-900/60"
          : "bg-red-50 dark:bg-red-950/30 text-red-800 dark:text-red-200 border-red-200 dark:border-red-900/60"
      }`}
    >
      {type === "success" ? (
        <CheckCircleIcon className="w-5 h-5 flex-shrink-0" />
      ) : (
        <ExclamationTriangleIcon className="w-5 h-5 flex-shrink-0" />
      )}
      <span className="text-sm">{text}</span>
    </div>
  );
}

function QuickTips() {
  return (
    <div className="mt-8 bg-muted border border-border rounded-xl p-6">
      <h3 className="font-semibold text-foreground mb-3 flex items-center gap-2">
        <InformationCircleIcon className="w-5 h-5" />
        Dicas Rápidas
      </h3>
      <ul className="text-foreground text-sm space-y-2">
        <li>• Alunos usam número de processo como login no portal</li>
        <li>• Se não definir senha, o sistema gerará uma automaticamente</li>
        <li>• O usuário receberá instruções de acesso por email</li>
        <li>• Você pode editar essas informações posteriormente</li>
      </ul>
    </div>
  );
}

// Password Strength Component (Improved)
function passwordRules(password: string) {
  return [
    { ok: password.length >= 8, msg: 'Pelo menos 8 caracteres' },
    { ok: /[A-Z]/.test(password), msg: '1 letra maiúscula' },
    { ok: /[a-z]/.test(password), msg: '1 letra minúscula' },
    { ok: /\d/.test(password), msg: '1 número' },
    { ok: /[^A-Za-z0-9]/.test(password), msg: '1 caractere especial' },
  ];
}

function validatePassword(password: string): string | null {
  const failedRule = passwordRules(password).find(rule => !rule.ok);
  return failedRule?.msg || null;
}

function PasswordStrength({ password }: { password: string }) {
  const rules = passwordRules(password);
  const score = rules.filter(rule => rule.ok).length;
  
  const strengthConfig = {
    0: { label: 'Muito fraca', color: 'bg-red-50 dark:bg-red-950/30' },
    1: { label: 'Muito fraca', color: 'bg-red-50 dark:bg-red-950/30' },
    2: { label: 'Fraca', color: 'bg-amber-50 dark:bg-amber-950/30' },
    3: { label: 'Média', color: 'bg-yellow-50 dark:bg-yellow-950/30' },
    4: { label: 'Forte', color: 'bg-green-50 dark:bg-green-950/30' },
    5: { label: 'Excelente', color: 'bg-klasse-green' },
  };

  const { label, color } = strengthConfig[score as keyof typeof strengthConfig] || strengthConfig[0];

  return (
    <div className="bg-card border border-border rounded-xl p-4">
      <div className="flex items-center justify-between text-sm mb-3">
        <span className="text-foreground font-medium">Força da senha:</span>
        <span className="font-semibold text-foreground">{label}</span>
      </div>
      
      <div className="flex gap-1 mb-4" aria-hidden>
        {[0, 1, 2, 3, 4].map((index) => (
          <div
            key={index}
            className={`h-2 flex-1 rounded-full transition-all duration-300 ${
              index < score ? color : 'bg-muted'
            }`}
          />
        ))}
      </div>
      
      <ul className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-sm">
        {rules.map((rule, index) => (
          <li
            key={index}
            className={`flex items-center gap-2 ${
              rule.ok ? 'text-green-600 dark:text-green-300' : 'text-muted-foreground'
            }`}
          >
            <div
              className={`w-2 h-2 rounded-full transition-colors ${
                rule.ok ? 'bg-green-50 dark:bg-green-950/30' : 'bg-muted'
              }`}
            />
            {rule.msg}
          </li>
        ))}
      </ul>
    </div>
  );
}
