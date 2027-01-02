"use client";

import { useSuperAdminWorkspace, useWorkspaceNavigate, useWorkspaceGuard } from "@/components/super-admin/workspace-navigation";
import { DashboardHeader } from "@/components/dashboard/DashboardHeader";
import React, { useState, Suspense } from "react";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/Card";
import AuditPageView from "@/components/audit/AuditPageView";
import {
  UserPlus,
  AlertTriangle,
  CheckCircle2,
  ArrowLeft,
  ArrowRight,
  Sparkles,
  Info,
  ChevronRight,
  Database,
  Mail,
  Phone,
  Layout,
  RefreshCw,
  Loader2
} from "lucide-react";
import { toast } from "sonner";

export default function NovaEscolaPage() {
  return (
    <Suspense fallback={
      <div className="flex flex-col items-center justify-center min-h-[400px] gap-4">
        <Loader2 className="w-8 h-8 animate-spin text-emerald" />
        <p className="text-sm font-bold text-muted-foreground uppercase tracking-tight">A carregar formulário...</p>
      </div>
    }>
      <NovaEscolaContent />
    </Suspense>
  );
}

function NovaEscolaContent() {
  return (
    <>
      <AuditPageView portal="super_admin" acao="PAGE_VIEW" entity="escola_create" />
      <div className="min-w-0">
        <CriarEscolaForm />
      </div>
    </>
  );
}

function CriarEscolaForm() {
  const workspace = useSuperAdminWorkspace();
  const navigate = useWorkspaceNavigate();

  const [formData, setFormData] = useState({
    nome: "",
    nif: "",
    endereco: "",
    plano: "essencial",
    adminEmail: "",
    adminTelefone: "",
    adminNome: "",
    adminPapel: "admin",
  });

  const [loading, setLoading] = useState(false);
  
  const [msg, setMsg] = useState<null | { type: "ok" | "err"; text: string }>(null);
  const [creationResult, setCreationResult] = useState<any>(null);
  const [currentStep, setCurrentStep] = useState(1);
  useWorkspaceGuard("new-school", loading, !creationResult && (currentStep > 1 || Boolean(formData.nome.trim())));

  const handleInputChange = (field: string, value: string) => {
    setFormData(prev => ({ ...prev, [field]: value }));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (currentStep < 2) {
      setCurrentStep(2);
      return;
    }

    setMsg(null);
    setCreationResult(null);

    try {
      setLoading(true);

      const operationKey = `klasse.school-provisioning.${formData.nif}`;
      const operationId = localStorage.getItem(operationKey) || crypto.randomUUID();
      localStorage.setItem(operationKey, operationId);
      const res = await fetch("/api/escolas/create", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          operation_id: operationId,
          nome: formData.nome.trim(),
          nif: formData.nif || null,
          endereco: formData.endereco || null,
          plano: formData.plano,
          admin: {
            email: formData.adminEmail.trim(),
            telefone: formData.adminTelefone || null,
            nome: formData.adminNome.trim(),
            papel: formData.adminPapel,
          },
        }),
      });

      const data = await res.json();

      if (!res.ok || !data.ok) {
        if (data.escolaId) {
          workspace?.markChanged();
          setCreationResult(data);
          setCurrentStep(3);
          return;
        }
        throw new Error(data.error || "Erro desconhecido ao criar escola.");
      }

      localStorage.removeItem(operationKey);
      setCreationResult(data);
      workspace?.markChanged();
      setMsg({
        type: "ok",
        text: `Escola "${formData.nome}" criada com sucesso!`,
      });
      setCurrentStep(3);
    } catch (err: any) {
      setMsg({ type: "err", text: err.message || String(err) });
      toast.error(err.message);
    } finally {
      setLoading(false);
    }
  };

  const isNifValid = formData.nif.length === 0 || /^[0-9]{9,10}$/.test(formData.nif);

  return (
    <div className="min-w-0 space-y-6 ">
      
      {!workspace && <DashboardHeader title="Nova escola" />}

      {/* Progress Steps */}
      <div className="relative flex items-center justify-between max-w-md mx-auto mb-6">
        {[1, 2, 3].map((step) => (
          <div key={step} className="flex flex-col items-center z-10">
            <div
              className={`w-10 h-10 rounded-xl flex items-center justify-center border-2 font-bold transition-all ${
                step === currentStep
                  ? "bg-emerald text-white border-emerald shadow-sm "
                  : step < currentStep
                  ? "bg-emerald/10 text-klasse-green dark:text-emerald-300 border-emerald-50 dark:border-emerald-900/60"
                  : "bg-card text-muted-foreground border-border"
              }`}
            >
              {step < currentStep ? <CheckCircle2 size={20} /> : step}
            </div>
            <span className={`text-xs mt-2 font-semibold uppercase tracking-tight ${step === currentStep ? "text-emerald" : "text-muted-foreground"}`}>
              {step === 1 && "Instituição"}
              {step === 2 && "Administrador"}
              {step === 3 && "Resultado"}
            </span>
          </div>
        ))}
        <div className="absolute top-5 left-0 right-0 h-0.5 bg-muted -z-0" />
      </div>

      <form onSubmit={handleSubmit} className="space-y-6">
        
        {/* Step 1: School Information */}
        {currentStep === 1 && (
          <div className="space-y-6 ">
            
            <div className="flex items-center justify-between gap-3 rounded-xl border border-border p-4">
              <div>
                <h3 className="text-sm font-semibold">Escola com pedido de onboarding?</h3>
                <p className="text-xs text-muted-foreground">Continue a configuração no pedido existente.</p>
              </div>
              <Button type="button" variant="outline" onClick={() => navigate('/super-admin/onboarding')}>Ver pedidos <ArrowRight size={16} /></Button>
            </div>

            <Card className="rounded-xl border-border shadow-sm overflow-hidden">
              <CardHeader className="bg-muted/50 border-b border-border">
                <CardTitle className="text-lg font-bold flex items-center gap-2">
                  <Layout size={18} className="text-emerald" /> Informações da Escola
                </CardTitle>
              </CardHeader>
              <CardContent className="p-6 space-y-4">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="space-y-1.5">
                    <label className="text-xs font-bold text-muted-foreground uppercase tracking-tight px-1">Nome da Escola *</label>
                    <input
                      className="w-full border border-border rounded-xl p-3 text-sm focus:ring-4 focus:ring-emerald/5 focus:border-emerald outline-none transition-all"
                      placeholder="Ex: Colégio Horizonte"
                      value={formData.nome}
                      onChange={(e) => handleInputChange('nome', e.target.value)}
                      required
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label className="text-xs font-bold text-muted-foreground uppercase tracking-tight px-1">NIF *</label>
                    <input
                      className={`w-full border rounded-xl p-3 text-sm focus:ring-4 focus:ring-emerald/5 outline-none transition-all ${!isNifValid ? 'border-rose-300 dark:border-rose-900/60' : 'border-border focus:border-emerald'}`}
                      placeholder="NIF completo"
                      value={formData.nif}
                      onChange={(e) => handleInputChange('nif', e.target.value.replace(/\D/g, ''))}
                      inputMode="numeric"
                      required
                    />
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-bold text-muted-foreground uppercase tracking-tight px-1">Endereço</label>
                  <input
                    className="w-full border border-border rounded-xl p-3 text-sm focus:ring-4 focus:ring-emerald/5 focus:border-emerald outline-none transition-all"
                    placeholder="Ex: Luanda, Viana..."
                    value={formData.endereco}
                    onChange={(e) => handleInputChange('endereco', e.target.value)}
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-bold text-muted-foreground uppercase tracking-tight px-1">Plano Base</label>
                  <select
                    className="w-full border border-border rounded-xl p-3 text-sm focus:ring-4 focus:ring-emerald/5 focus:border-emerald outline-none transition-all appearance-none bg-card"
                    value={formData.plano}
                    onChange={(e) => handleInputChange("plano", e.target.value)}
                  >
                    <option value="essencial">Essencial</option>
                    <option value="profissional">Profissional</option>
                    <option value="premium">Premium</option>
                  </select>
                </div>
              </CardContent>
            </Card>

            <div className="flex justify-end">
              <Button 
                type="button" 
                onClick={() => setCurrentStep(2)}
                disabled={!formData.nome || !isNifValid || formData.nif.length < 9}
                className="bg-emerald text-white px-8 rounded-xl font-bold gap-2"
              >
                Próximo Passo <ChevronRight size={16} />
              </Button>
            </div>
          </div>
        )}

        {/* Step 2: Administrator Information */}
        {currentStep === 2 && (
          <div className="space-y-6 ">
            <Card className="rounded-xl border-border shadow-sm overflow-hidden">
              <CardHeader className="bg-muted/50 border-b border-border">
                <CardTitle className="text-lg font-bold flex items-center gap-2">
                  <UserPlus size={18} className="text-amber" /> Administrador Principal
                </CardTitle>
              </CardHeader>
              <CardContent className="p-6 space-y-4">
                <div className="bg-muted border border-border rounded-xl p-4 flex gap-3 text-foreground text-xs font-medium leading-relaxed">
                  <Info size={16} className="shrink-0" />
                  Este utilizador terá acesso total e será responsável por configurar a escola.
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-bold text-muted-foreground uppercase tracking-tight px-1">Nome Completo *</label>
                  <input
                    className="w-full border border-border rounded-xl p-3 text-sm focus:ring-4 focus:ring-emerald/5 focus:border-emerald outline-none transition-all"
                    placeholder="Nome do gestor principal"
                    value={formData.adminNome}
                    onChange={(e) => handleInputChange('adminNome', e.target.value)}
                    required
                  />
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="space-y-1.5">
                    <label className="text-xs font-bold text-muted-foreground uppercase tracking-tight px-1">Email do Administrador *</label>
                    <input
                      type="email"
                      className="w-full border border-border rounded-xl p-3 text-sm focus:ring-4 focus:ring-emerald/5 focus:border-emerald outline-none transition-all"
                      placeholder="email@escola.com"
                      value={formData.adminEmail}
                      onChange={(e) => handleInputChange('adminEmail', e.target.value)}
                      required
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label className="text-xs font-bold text-muted-foreground uppercase tracking-tight px-1">Telefone do Administrador</label>
                    <input
                      className="w-full border border-border rounded-xl p-3 text-sm focus:ring-4 focus:ring-emerald/5 focus:border-emerald outline-none transition-all"
                      placeholder="9XXXXXXXX"
                      value={formData.adminTelefone}
                      onChange={(e) => handleInputChange('adminTelefone', e.target.value.replace(/\D/g, ''))}
                      inputMode="numeric"
                    />
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-bold text-muted-foreground uppercase tracking-tight px-1">Papel Inicial</label>
                  <select
                    className="w-full border border-border rounded-xl p-3 text-sm focus:ring-4 focus:ring-emerald/5 focus:border-emerald outline-none transition-all appearance-none bg-card"
                    value={formData.adminPapel}
                    onChange={(e) => handleInputChange('adminPapel', e.target.value)}
                  >
                    <option value="admin">Administrador</option>
                    <option value="admin_financeiro">Administrador + Financeiro</option>
                  </select>
                </div>
              </CardContent>
            </Card>

            <div className="flex items-center justify-between">
              <Button type="button" variant="outline" onClick={() => setCurrentStep(1)} className="rounded-xl font-bold border-border">
                <ArrowLeft size={16} className="mr-2" /> Voltar
              </Button>
              <Button 
                type="submit" 
                disabled={loading || !formData.adminNome || !formData.adminEmail}
                className="bg-emerald text-white px-10 rounded-xl font-bold gap-2 shadow-sm "
              >
                {loading ? <RefreshCw size={16} className="animate-spin" /> : <Database size={16} />}
                Criar Instância
              </Button>
            </div>
          </div>
        )}

        {/* Step 3: Success Confirmation */}
        {currentStep === 3 && creationResult && !creationResult.ok && (
          <Card className="rounded-xl border-border">
            <CardContent className="p-6 space-y-4">
              <h2 className="text-lg font-semibold">Escola registada. Acesso pendente.</h2>
              <p className="text-sm text-muted-foreground">{creationResult.adminError || "Confirme o administrador na gestão da escola."}</p>
              <Button type="button" onClick={() => setCurrentStep(2)}>Retomar acesso <ArrowRight size={16} /></Button>
              <Button type="button" variant="outline" onClick={() => navigate('/super-admin/escolas')}>Ver escolas</Button>
            </CardContent>
          </Card>
        )}
        {currentStep === 3 && creationResult?.ok && (
          <div className="space-y-6 ">
            <div className="bg-emerald-50 dark:bg-emerald-950/30 border-2 border-emerald-100 dark:border-emerald-900/60 rounded-xl p-5 sm:p-8 text-center space-y-4">
              <div className="w-20 h-20 bg-emerald-100 dark:bg-emerald-950/30 rounded-full flex items-center justify-center mx-auto">
                <CheckCircle2 size={40} className="text-klasse-green dark:text-emerald-300" />
              </div>
              <h2 className="text-2xl font-semibold text-emerald-900 dark:text-emerald-200 font-sora">Escola Criada!</h2>
              <p className="text-emerald-700 dark:text-emerald-300 font-medium">O ambiente para <strong className="text-emerald-900 dark:text-emerald-200">{formData.nome}</strong> está pronto.</p>
            </div>

            <Card className="rounded-xl border-border shadow-sm overflow-hidden bg-card">
              <CardContent className="p-8 space-y-6">
                <div>
                  <h4 className="text-xs font-bold text-muted-foreground uppercase tracking-tight mb-4">Acesso do administrador</h4>
                  <div className="grid md:grid-cols-2 gap-6 bg-muted p-6 rounded-xl border border-border">
                    <div className="space-y-1">
                      <p className="text-xs font-bold text-muted-foreground uppercase">Utilizador / Email</p>
                      <p className="font-bold text-foreground break-all">{creationResult.adminEmail}</p>
                    </div>
                    <div className="space-y-1">
                      <p className="text-xs font-bold text-muted-foreground uppercase">Primeiro acesso</p>
                      <p className="text-sm font-medium">{creationResult.adminProvisioned ? "O administrador define a própria senha através da recuperação de acesso." : "Acesso do administrador por concluir."}</p>
                      <p className="text-xs text-muted-foreground">{creationResult.welcomeEmailStatus === "queued" ? "E-mail registado para envio. Consulte o estado na ficha da escola." : "Consulte o estado do acesso na ficha da escola."}</p>
                    </div>
                  </div>
                </div>

                <div className="flex flex-col md:flex-row gap-3">
                  <Button
                    className="flex-1 bg-emerald text-white rounded-xl font-bold py-6 shadow-sm "
                    onClick={() => navigate(`/super-admin/configuracoes?section=academico&schoolId=${creationResult.escolaId}`)}
                  >
                    Definir perfil da escola <ArrowRight size={18} className="ml-2" />
                  </Button>
                  <Button
                    variant="outline"
                    className="flex-1 border-border rounded-xl font-bold text-muted-foreground py-6"
                    onClick={() => navigate(`/super-admin/escolas/${creationResult.escolaId}`)}
                  >
                    Abrir ficha da escola
                  </Button>
                  <Button
                    variant="outline"
                    className="flex-1 border-border rounded-xl font-bold text-muted-foreground py-6"
                    onClick={() => navigate('/super-admin/escolas')}
                  >
                    Voltar p/ Lista
                  </Button>
                </div>
              </CardContent>
            </Card>
          </div>
        )}

      </form>
    </div>
  );
}
