"use client";

import { useMemo } from "react";
import { 
  Check, 
  Users, 
  ShieldCheck, 
  ArrowRight, 
  School,
  Banknote,
  FileText
} from "lucide-react";
import Link from "next/link";
import { motion } from "framer-motion";
import { useEscolaId } from "@/hooks/useEscolaId";
import { buildPortalHref } from "@/lib/navigation";

type SetupStatus = {
  anoLetivoOk: boolean;
  periodosOk: boolean;
  avaliacaoFrequenciaOk: boolean;
  curriculoOk: boolean;
  turmasOk: boolean;
  setupComplete: boolean;
  validationUnavailable?: boolean;
};

type Props = {
  setupStatus: SetupStatus;
  stats: {
    alunos: number;
    professores: number;
    turmas: number;
  };
  missingPricingCount: number | null;
  portalBase?: "admin" | "operacoes";
};

export default function PostWizardChecklist({
  setupStatus,
  stats,
  missingPricingCount,
  portalBase = "admin",
}: Props) {
  const { escolaSlug, escolaId } = useEscolaId();
  // Garante que não usamos a string "null" como ID
  const escolaParam = (escolaSlug && escolaSlug !== "null") ? escolaSlug : (escolaId !== "null" ? (escolaId || null) : null);

  const portalHref = (path: string) => buildPortalHref(escolaParam, `/${portalBase}/${path}`);
  const onboardingHref = buildPortalHref(escolaParam, "/configuracoes/onboarding");

  const steps = useMemo(() => {
    if (!escolaParam) return [];

    const missingAcademicItems = [
      !setupStatus.anoLetivoOk ? "ano letivo" : null,
      !setupStatus.periodosOk ? "trimestres" : null,
      !setupStatus.avaliacaoFrequenciaOk ? "avaliação e frequência" : null,
      !setupStatus.curriculoOk ? "currículo publicado" : null,
      !setupStatus.turmasOk ? "turmas" : null,
    ].filter(Boolean);
    const academicDescription = missingAcademicItems.length
      ? `Por concluir: ${missingAcademicItems.join(", ")}.`
      : "Ano letivo, períodos, currículo e turmas prontos.";

    if (portalBase === "operacoes") {
      return [
        {
          id: "academico",
          title: "Base Académica",
          description: academicDescription,
          completed: setupStatus.setupComplete,
          current: !setupStatus.setupComplete,
          href: onboardingHref,
          icon: School,
        },
        {
          id: "financeiro",
          title: "Preçário & Cobrança",
          description: "Verifique propinas e vencimentos. A cobrança inicial tem validação própria.",
          completed: missingPricingCount === 0,
          current: missingPricingCount !== null && missingPricingCount > 0,
          href: buildPortalHref(escolaParam, portalBase === "operacoes" ? "/operacoes/financeiro/tabelas-mensalidade" : "/financeiro/tabelas-mensalidade"),
          icon: Banknote,
        },
        {
          id: "professores",
          title: "Equipa Docente",
          description: "Professores alocados para lançar a rotina.",
          completed: stats.professores > 0,
          current: setupStatus.setupComplete && stats.professores === 0,
          href: portalHref("professores"),
          icon: ShieldCheck,
        },
        {
          id: "alunos",
          title: "Matrículas Activas",
          description: "A escola já entrou em operação com alunos activos.",
          completed: stats.alunos > 0,
          current: setupStatus.setupComplete && stats.alunos === 0,
          href: portalHref("matriculas"),
          icon: Users,
        },
        {
          id: "recebimentos",
          title: "Recebimentos",
          description: "Operação preparada para registrar e acompanhar cobranças.",
          completed: stats.alunos > 0 && missingPricingCount === 0,
          current: stats.alunos > 0 && missingPricingCount === 0,
          href: buildPortalHref(escolaParam, "/operacoes/recebimentos"),
          icon: FileText,
        },
      ];
    }

    return [
      {
        id: "academico",
        title: "Estrutura Académica",
        description: academicDescription,
        completed: setupStatus.setupComplete,
        current: !setupStatus.setupComplete,
        href: onboardingHref,
        icon: School,
      },
      {
        id: "financeiro",
        title: "Preçário",
        description: "Definir valores de propinas e vencimentos.",
        completed: missingPricingCount === 0 && setupStatus.setupComplete,
        current: setupStatus.setupComplete && missingPricingCount !== null && missingPricingCount > 0,
        href: buildPortalHref(escolaParam, portalBase === "operacoes" ? "/operacoes/financeiro/tabelas-mensalidade" : "/financeiro/tabelas-mensalidade"),
        icon: Banknote,
      },
      {
        id: "professores",
        title: "Equipa Docente",
        description: "Convidar professores para o portal.",
        completed: stats.professores > 0,
        current: setupStatus.setupComplete && stats.professores === 0,
        href: portalHref("professores"),
        icon: ShieldCheck,
      },
      {
        id: "alunos",
        title: "Primeiros Alunos",
        description: "Importar lista ou abrir inscrições.",
        completed: stats.alunos > 0,
        current: setupStatus.setupComplete && stats.professores > 0 && stats.alunos === 0,
        href: portalHref("alunos"),
        icon: Users,
      },
      {
        id: "fiscal",
        title: "Configuração Fiscal",
        description: "Regime de IVA e dados para facturação.",
        completed: false, 
        current: stats.alunos > 0,
        href: portalHref("configuracoes/identidade"),
        icon: FileText,
      }
    ];
  }, [missingPricingCount, onboardingHref, portalBase, portalHref, escolaParam, setupStatus, stats]);

  const totalSteps = steps.length;
  const completedSteps = steps.filter(s => s.completed).length;
  const progressPct = totalSteps > 0 ? Math.round((completedSteps / totalSteps) * 100) : 0;

  if (!escolaParam || totalSteps === 0) return null;

  if (setupStatus.validationUnavailable) {
    return (
      <section className="rounded-xl border border-border bg-card p-4">
        <h3 className="text-sm font-bold uppercase tracking-wider text-foreground">Ativação da Escola</h3>
        <p className="mt-1 text-xs text-muted-foreground">
          Não foi possível verificar a Base Académica agora. Atualize o painel para tentar novamente.
        </p>
      </section>
    );
  }

  if (completedSteps === totalSteps) return null;

  return (
    <section className="space-y-4 animate-in fade-in duration-500">
      <div className="flex items-center justify-between">
        <div>
          <h3 className="text-sm font-bold text-foreground uppercase tracking-wider">
            Ativação da Escola
          </h3>
          <p className="text-xs text-muted-foreground mt-0.5">
            Conclua estas etapas para operar a 100%.
          </p>
        </div>
        <div className="text-right">
          <span className="text-lg font-black text-brand-900">{progressPct}%</span>
          <div className="w-24 h-1.5 bg-muted rounded-full mt-1 overflow-hidden border border-border">
            <motion.div 
              initial={{ width: 0 }}
              animate={{ width: `${progressPct}%` }}
              className="h-full bg-emerald"
            />
          </div>
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-1">
        {steps.map((step) => (
          <Link 
            key={step.id} 
            href={step.href}
            className={`
              group relative flex items-center gap-4 rounded-xl border p-4 shadow-sm transition-all hover:shadow-md
              ${step.completed 
                ? 'bg-muted/50 border-border opacity-75' 
                : step.current
                ? 'bg-card border-brand-200 ring-1 ring-brand-100'
                : 'bg-card border-border opacity-60 hover:opacity-100'
              }
            `}
          >
            <div className={`
              w-10 h-10 flex items-center justify-center shrink-0 rounded-lg transition-colors
              ${step.completed 
                ? 'bg-emerald/10 text-emerald'
                : step.current
                ? 'bg-amber/15 text-amber group-hover:bg-emerald group-hover:text-white'
                : 'bg-muted text-muted-foreground border border-border/50'
              }
            `}>
              {step.completed ? <Check className="w-5 h-5" /> : <step.icon className="w-5 h-5" />}
            </div>
            
            <div className="flex-1 min-w-0">
              <h4 className={`text-sm font-bold truncate ${step.completed ? 'text-muted-foreground line-through' : 'text-foreground'}`}>
                {step.title}
              </h4>
              <p className="text-[11px] text-muted-foreground truncate leading-tight mt-0.5">
                {step.description}
              </p>
            </div>

            {step.current && (
              <div className="flex h-7 w-7 items-center justify-center rounded-full bg-emerald text-white shadow-sm transition-transform group-hover:translate-x-0.5">
                <ArrowRight className="w-3.5 h-3.5" />
              </div>
            )}
          </Link>
        ))}
      </div>
    </section>
  );
}
