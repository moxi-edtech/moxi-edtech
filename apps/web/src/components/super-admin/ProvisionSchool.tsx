"use client";

import { useCallback, useEffect, useState, type ReactNode } from "react";
import { Database, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/Input";
import { Select } from "@/components/ui/Select";
import { PLAN_NAMES, type PlanTier } from "@/config/plans";
import { initialAdministratorContact, type SchoolContact } from "@/lib/crm/school-contacts";
import { useSuperAdminWorkspace, useWorkspaceGuard } from "./workspace-navigation";

export type ProvisionRequest = {
  id: string;
  status: string;
  escola_id?: string | null;
  escola_nome?: string | null;
  escola_nif?: string | null;
  escola_provincia?: string | null;
  financeiro?: unknown;
  contactos?: SchoolContact[];
};

interface ExistingSchoolOption {
  id: string;
  nome: string | null;
  status: string | null;
  plano: PlanTier | null;
  cidade: string | null;
  estado: string | null;
}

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

const requestedPlan = (financeiro: unknown): PlanTier => {
  const plan = String((financeiro as { plano_interesse?: unknown } | null)?.plano_interesse ?? "").toLowerCase();
  return plan === "profissional" || plan === "premium" ? plan : "essencial";
};

/** Único formulário de "Preparar escola", usado na ficha do CRM e na activação de escolas. */
export default function ProvisionSchool({ request, commercialOnly = false, embedded = false, onClose, onDone, onBusy }: {
  request: ProvisionRequest; commercialOnly?: boolean; embedded?: boolean;
  onClose: () => void; onDone: () => void; onBusy?: (busy: boolean) => void;
}) {
  const workspace = useSuperAdminWorkspace();
  const director = initialAdministratorContact(request.contactos ?? []);
  // Pedido já ligado a uma escola: só essa escola pode ser preparada.
  const linkedSchoolId = request.status !== "activo" ? request.escola_id ?? "" : "";
  const [provisioning, setProvisioning] = useState(false);
  const [confirmedNif, setConfirmedNif] = useState("");
  const [applyFirstPayment, setApplyFirstPayment] = useState(false);
  useWorkspaceGuard("onboarding-provision", provisioning, true);
  useEffect(() => { onBusy?.(provisioning); return () => onBusy?.(false); }, [onBusy, provisioning]);
  const [provisionTab, setProvisionTab] = useState<'existente' | 'nova'>(commercialOnly || linkedSchoolId ? 'existente' : 'nova');
  const [existingSchools, setExistingSchools] = useState<ExistingSchoolOption[]>([]);
  const [loadingSchools, setLoadingSchools] = useState(true);
  const [selectedExistingEscolaId, setSelectedExistingEscolaId] = useState(linkedSchoolId);

  // Form states for new school creation
  const [newSchoolName, setNewSchoolName] = useState(request.escola_nome || '');
  const [newSchoolNif, setNewSchoolNif] = useState(request.escola_nif || '');
  const [newSchoolEndereco, setNewSchoolEndereco] = useState(request.escola_provincia || '');
  const [newSchoolPlano, setNewSchoolPlano] = useState<PlanTier>(requestedPlan(request.financeiro));
  const [newSchoolAdminEmail, setNewSchoolAdminEmail] = useState(director?.email || '');
  const [newSchoolAdminTelefone, setNewSchoolAdminTelefone] = useState(director?.telefone || '');
  const [newSchoolAdminNome, setNewSchoolAdminNome] = useState(director?.nome || '');

  const fetchSchools = useCallback(async () => {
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
    } catch (err: any) {
      toast.error("Erro ao carregar escolas: " + err.message);
    } finally {
      setLoadingSchools(false);
    }
  }, []);
  useEffect(() => { void fetchSchools(); }, [fetchSchools]);

  const handleLinkAndProvision = async () => {
    if (!selectedExistingEscolaId) {
      toast.error("Selecione uma escola para vincular.");
      return;
    }

    setProvisioning(true);
    try {
      const response = await fetch(`/api/super-admin/onboarding/${request.id}/provision`, {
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
        workspace?.markChanged();
        onDone();
        return;
      }
      if (resData.curriculumProvisioning?.ok === false || resData.data?.academic_setup_pending) {
        toast.warning("Escola registada. Configuração académica pendente.");
      } else toast.success("Escola preparada com sucesso.");
      if(resData.logoProvisioning?.ok===false)toast.warning("Logótipo por aplicar. Retome nas informações enviadas pela escola.");
      workspace?.markChanged();
      onDone();
    } catch (err: any) {
      toast.error(err.message);
    } finally {
      setProvisioning(false);
    }
  };

  const handleCreateAndProvision = async () => {
    if (!newSchoolName.trim()) {
      toast.error("Nome da escola é obrigatório.");
      return;
    }
    if (!newSchoolAdminNome.trim()) {
      toast.error("Nome do administrador é obrigatório.");
      return;
    }
    if (!newSchoolAdminEmail.trim()) {
      toast.error("Email do administrador é obrigatório.");
      return;
    }

    setProvisioning(true);
    try {
      const response = await fetch(`/api/super-admin/onboarding/${request.id}/create-and-provision`, {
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
      workspace?.markChanged();
      onDone();
    } catch (err: any) {
      toast.error(err.message);
    } finally {
      setProvisioning(false);
    }
  };

  const selectedExistingSchool = existingSchools.find((school) => school.id === selectedExistingEscolaId) || null;

  return (
      <ProvisionSurface embedded={embedded} onOpenChange={(open) => { if (!open && !provisioning) onClose(); }}>
        <ProvisionContent embedded={embedded}>
          <div className="space-y-1.5">
            <ProvisionTitle embedded={embedded}>
              <Database className="w-5 h-5 text-emerald" />
              {commercialOnly ? 'Vincular e iniciar assinatura' : 'Preparar escola'}
            </ProvisionTitle>
            <ProvisionDescription embedded={embedded}>
              {commercialOnly ? 'Use as condições comerciais publicadas, sem alterar as etapas académicas ou de implantação.' : 'Associe este pedido a uma escola existente ou crie uma nova escola.'}
            </ProvisionDescription>
          </div>

          {/* Tab selectors */}
          {!commercialOnly && !linkedSchoolId && <div className="flex bg-muted p-1 rounded-xl my-4">
            <button type="button"
              onClick={() => setProvisionTab('existente')}
              className={`flex-1 py-2 rounded-xl font-bold text-xs uppercase tracking-wider transition-all ${
                provisionTab === 'existente'
                  ? 'bg-card text-emerald shadow-sm'
                  : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              Usar escola existente
            </button>
            <button type="button"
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
                    disabled={Boolean(linkedSchoolId) || provisioning}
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
                      <p className="text-sm font-medium">NIF no pedido: {request.escola_nif || 'Não indicado'}</p>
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
              onClick={onClose}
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
  );
}

function ProvisionSurface({ embedded, onOpenChange, children }: { embedded: boolean; onOpenChange: (open: boolean) => void; children: ReactNode }) {
  return embedded ? <>{children}</> : <Dialog open onOpenChange={onOpenChange}>{children}</Dialog>;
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
