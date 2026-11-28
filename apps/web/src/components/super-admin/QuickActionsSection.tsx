"use client";

import { useWorkspaceNavigate } from "@/components/super-admin/workspace-navigation";
import { useMemo, useState, type ComponentType } from "react";
import { ArrowRightLeft, Check, Coins, Eye, Filter, Plus, Settings, Shield, Users, Wallet } from "lucide-react";
import WorkspaceStep from "@/components/super-admin/WorkspaceStep";
import AcaoRapidaCard from "@/components/shared/AcaoRapidaCard";

type RiskLevel = "low" | "medium" | "high";
type ActionGroup = "Operação" | "Administração" | "Debug";

interface QuickAction {
  id: string;
  label: string;
  icon: ComponentType<{ className?: string }>;
  href?: string;
  onClick?: () => void;
  description: string;
  group: ActionGroup;
  risk_level: RiskLevel;
  requires_confirm: boolean;
  audit_tag: string;
  disabledReason?: string;
  badge?: string;
}

const GROUP_ORDER: ActionGroup[] = ["Operação", "Administração", "Debug"];

function getRuntimeEnv(): "dev" | "staging" | "prod" {
  const publicEnv = (process.env.NEXT_PUBLIC_APP_ENV ?? "").toLowerCase();
  if (["dev", "development", "local"].includes(publicEnv)) return "dev";
  if (["stage", "staging", "preview", "homolog"].includes(publicEnv)) return "staging";
  if (process.env.NODE_ENV !== "production") return "dev";
  return "prod";
}

function getDebugPolicy(env: "dev" | "staging" | "prod"): "enabled" | "degraded" | "hidden" {
  const featureFlag = (process.env.NEXT_PUBLIC_ENABLE_SUPERADMIN_DEBUG ?? "").toLowerCase();
  const hideFlag = (process.env.NEXT_PUBLIC_SUPERADMIN_DEBUG_MODE ?? "").toLowerCase() === "hide";

  if (hideFlag || featureFlag === "off" || featureFlag === "false" || featureFlag === "0") {
    return "hidden";
  }

  if (env === "prod") return "degraded";
  return "enabled";
}

export default function QuickActionsSection() {
  const navigate = useWorkspaceNavigate();
  const [pendingAction, setPendingAction] = useState<QuickAction | null>(null);
  const env = getRuntimeEnv();
  const debugPolicy = getDebugPolicy(env);

  const actions = useMemo<QuickAction[]>(() => {
    const base: QuickAction[] = [
      {
        id: "op-cobrancas-risco",
        label: "Cobranças em Risco",
        icon: Wallet,
        href: "/super-admin/cobrancas?status=em_risco",
        description: "Recuperação de receita em risco imediato.",
        group: "Operação",
        risk_level: "high",
        requires_confirm: false,
        audit_tag: "super_admin.ops.cobrancas_risco",
        badge: "Crítico",
      },
      {
        id: "op-comissoes-parceiros",
        label: "Faturamento Parceiros",
        icon: Coins,
        href: "/super-admin/comissoes",
        description: "Aprovar, bloquear e liquidar faturamento do funil comercial.",
        group: "Operação",
        risk_level: "medium",
        requires_confirm: false,
        audit_tag: "super_admin.ops.partner_commissions",
        badge: "CRM",
      },
      {
        id: "op-planos-precos",
        label: "Planos e Preços",
        icon: Wallet,
        href: "/super-admin/planos",
        description: "Preços, descontos, promoções e trial dos planos SaaS.",
        group: "Operação",
        risk_level: "medium",
        requires_confirm: false,
        audit_tag: "super_admin.ops.plan_pricing",
        badge: "Novo",
      },
      {
        id: "op-onboarding-pendente",
        label: "Onboarding Pendente",
        icon: Filter,
        href: "/super-admin/escolas?onboarding=in_progress",
        description: "Desbloqueio de escolas sem onboarding concluído.",
        group: "Operação",
        risk_level: "medium",
        requires_confirm: false,
        audit_tag: "super_admin.ops.onboarding_backlog",
      },
      {
        id: "op-admins-invalidos",
        label: "Admins sem Acesso",
        icon: Shield,
        href: "/super-admin/escolas?focus=admins_access",
        description: "Correção de acessos administrativos inválidos.",
        group: "Operação",
        risk_level: "high",
        requires_confirm: false,
        audit_tag: "super_admin.ops.admin_access_repair",
      },
      {
        id: "op-reclassificar-aluno",
        label: "Reclassificar Aluno",
        icon: ArrowRightLeft,
        href: "/super-admin/operacoes-alunos",
        description: "Mover aluno entre turmas e alinhar mensalidades com auditoria.",
        group: "Operação",
        risk_level: "high",
        requires_confirm: false,
        audit_tag: "super_admin.ops.student_reclassification",
      },
      {
        id: "gov-criar-escola",
        label: "Criar Escola",
        icon: Plus,
        href: "/super-admin/escolas/nova",
        description: "Provisionar nova unidade no sistema.",
        group: "Administração",
        risk_level: "medium",
        requires_confirm: false,
        audit_tag: "super_admin.gov.create_school",
      },
      {
        id: "gov-criar-utilizador",
        label: "Novo Utilizador",
        icon: Users,
        href: "/super-admin/usuarios/novo",
        description: "Criar acesso institucional rastreável.",
        group: "Administração",
        risk_level: "low",
        requires_confirm: false,
        audit_tag: "super_admin.gov.create_user",
      },
      {
        id: "gov-auditoria",
        label: "Auditar Global",
        icon: Settings,
        href: "/super-admin/diagnostics",
        description: "Validar integridade de configuração global.",
        group: "Administração",
        risk_level: "medium",
        requires_confirm: true,
        audit_tag: "super_admin.gov.audit_configs",
      },
      {
        id: "dbg-email-preview",
        label: "Debug Email",
        icon: Eye,
        href: "/super-admin/debug/email-preview",
        description: "Revisar payload de e-mails automáticos.",
        group: "Debug",
        risk_level: "low",
        requires_confirm: false,
        audit_tag: "super_admin.debug.email_preview",
      },
      {
        id: "dbg-admin-seed",
        label: "Seed de Dados",
        icon: Check,
        href: "/admin-seed",
        description: "Executar carga de dados para QA.",
        group: "Debug",
        risk_level: "high",
        requires_confirm: true,
        audit_tag: "super_admin.debug.seed_data",
      },
    ];

    if (debugPolicy === "enabled") return base;

    if (debugPolicy === "hidden") {
      return base.filter((action) => action.group !== "Debug");
    }

    return base.map((action) => {
      if (action.group !== "Debug") return action;
      return { ...action, disabledReason: "Disponível apenas em dev/staging." };
    });
  }, [debugPolicy]);

  const groupedActions = GROUP_ORDER.map((group) => ({
    group,
    items: actions.filter((action) => action.group === group),
  })).filter((entry) => entry.items.length > 0);

  const executeAction = (action: QuickAction) => {
    if (action.disabledReason) return;
    window.dispatchEvent(
      new CustomEvent("super-admin:quick-action", {
        detail: { audit_tag: action.audit_tag, risk_level: action.risk_level, group: action.group },
      }),
    );

    if (action.requires_confirm) {
      setPendingAction(action);
      return;
    }

    if (action.href) {
      navigate(action.href);
      return;
    }

    action.onClick?.();
  };

  const confirmPending = () => {
    if (!pendingAction) return;
    const action = pendingAction;
    setPendingAction(null);

    if (action.href) {
      navigate(action.href);
      return;
    }

    action.onClick?.();
  };

  return (
    <section className="space-y-4">
      <div hidden={Boolean(pendingAction)} className="space-y-4">
        {groupedActions.map(({ group, items }) => (
          <section key={group} className="space-y-2">
            <h3 className="text-sm font-semibold text-foreground">{group === "Debug" ? "Diagnóstico" : group}</h3>
            <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
              {items.map(action => <AcaoRapidaCard key={action.id} dashboardCompact icon={<action.icon />} label={action.label} disabled={Boolean(action.disabledReason)} disabledReason={action.disabledReason} onClick={() => executeAction(action)} dialogOpen={false} />)}
            </div>
          </section>
        ))}
      </div>
      {pendingAction && <WorkspaceStep title="Confirmar acção" onClose={() => setPendingAction(null)}>
        <p className="text-sm font-medium text-foreground">{pendingAction.label}</p>
        <p className="text-sm text-muted-foreground">{pendingAction.description}</p>
        {pendingAction.risk_level === "high" && <p role="alert" className="text-sm text-destructive">Esta acção é sensível. Confirme antes de prosseguir.</p>}
        <div className="flex flex-wrap justify-end gap-2">
          <button type="button" onClick={() => setPendingAction(null)} className="rounded-xl border border-border px-3 py-2 text-sm">Cancelar</button>
          <button type="button" onClick={confirmPending} className="rounded-xl bg-klasse-gold px-3 py-2 text-sm font-medium text-klasse-gold-900">Confirmar</button>
        </div>
      </WorkspaceStep>}
    </section>
  );
}
