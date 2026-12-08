"use client";
import { PORTAL_PAGE_INSET } from "@/lib/layout/portal-page";

import { useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { buildContextualPortalHref } from "@/lib/navigation";
import {
  AlertTriangle,
  ChevronDown,
  ChevronRight,
  Play,
  Wand2,
} from "lucide-react";
import {
  CONFIG_MODULES,
  configModulePath,
  getConfigModules,
  type ConfigModule,
} from "@/lib/config/configModules";
import { CONFIG_MODULE_ICONS } from "./configModuleIcons";
import type { LucideIcon } from "lucide-react";

interface SettingsHubProps {
  escolaId: string;
  onOpenWizard: () => void;
}

type QuickCard = {
  title: string;
  desc: string;
  icon: LucideIcon;
  href?: string;
  action?: () => void;
  highlight?: boolean;
};

// ─── Main component ───────────────────────────────────────────────────────────
export default function SettingsHub({ escolaId, onOpenWizard }: SettingsHubProps) {
  const escolaParam = escolaId;
  const pathname = usePathname();
  const portalHref = (path: string) => buildContextualPortalHref(escolaParam, path, pathname);
  const [dangerOpen, setDangerOpen] = useState(false);

  const hrefFor = (module: ConfigModule) => {
    const href = portalHref(configModulePath(module));
    return module.id === "horarios" ? `${href}?configurar=1` : href;
  };

  // One manifest drives navigation. Quick access is limited to modules that are
  // not already in the full settings grid, so no destination is listed twice.
  const configModules = getConfigModules({ menu: true }).map((module) => ({
    id: module.id,
    label: module.label,
    description: module.description,
    icon: CONFIG_MODULE_ICONS[module.icon],
    href: portalHref(configModulePath(module)),
  }));

  const quickCards: QuickCard[] = [
    {
      title: "Assistente de configuração",
      desc: "Reconfigurar ano letivo e estrutura.",
      icon: Wand2,
      action: onOpenWizard,
      highlight: true,
    },
    ...getConfigModules({ quick: true }).map((module) => ({
      title: module.label,
      desc: module.description,
      icon: CONFIG_MODULE_ICONS[module.icon],
      href: hrefFor(module),
    })),
  ];

  // ─── Render ──────────────────────────────────────────────────────────────────
  return (
    <div className={`${PORTAL_PAGE_INSET} min-h-full space-y-8 bg-background sm:space-y-10`}>

      {/* ── 1. PAGE HEADER ───────────────────────────────────────────────────── */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-6">
        <div>
          <h1 className="text-3xl font-bold text-foreground tracking-tight">
            Configurações
          </h1>
          <p className="text-sm text-muted-foreground mt-1">
            Gestão global da estrutura acadêmica e operacional.
          </p>
        </div>

      </div>

      {/* ── 3. QUICK CARDS ───────────────────────────────────────────────────── */}
      <div>
        <h2 className="text-xs font-bold text-muted-foreground uppercase tracking-widest mb-4">
          Acesso rápido
        </h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {quickCards.map((card, idx) => {
            const inner = (
              <div
                className={`
                  group h-full p-4 rounded-xl border cursor-pointer transition-all
                  hover:-translate-y-0.5 hover:shadow-md flex flex-col gap-3
                  ${card.highlight
                    ? "bg-gradient-to-br from-klasse-gold/10 to-card border-klasse-gold/40 hover:border-klasse-gold"
                    : "bg-card border-border hover:border-border"
                  }
                `}
              >
                <div className="flex items-start justify-between">
                  <div
                    className={`p-2 rounded-xl transition-colors ${
                      card.highlight
                        ? "bg-klasse-gold text-klasse-gold-900"
                        : "bg-muted text-muted-foreground group-hover:bg-muted group-hover:text-foreground/80"
                    }`}
                  >
                    <card.icon size={16} strokeWidth={1.75} />
                  </div>
                  <ChevronRight className="w-4 h-4 text-muted-foreground group-hover:text-muted-foreground transition-colors" />
                </div>

                <div>
                  <h3 className="font-semibold text-sm text-foreground mb-0.5">{card.title}</h3>
                  <p className="text-xs text-muted-foreground leading-relaxed">{card.desc}</p>
                </div>

              </div>
            );

            // Wizard card uses onClick; others use <Link>
            if (card.action) {
              return (
                <button key={idx} type="button" onClick={card.action} className="text-left h-full">
                  {inner}
                </button>
              );
            }

            return (
              <Link key={idx} href={card.href!} className="h-full block">
                {inner}
              </Link>
            );
          })}
        </div>
      </div>

      {/* ── 4. FULL SCREEN MODULES ───────────────────────────────────────────── */}
      <div>
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-xs font-bold text-muted-foreground uppercase tracking-widest">Configurações</h2>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {configModules.map((item) => (
            <Link
              key={item.id}
              href={item.href}
              className="rounded-xl border border-border bg-card p-4 hover:border-klasse-gold/50 hover:shadow-sm transition-all"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-start gap-2">
                  <item.icon className="mt-0.5 w-4 h-4 shrink-0 text-muted-foreground" />
                  <div>
                    <span className="text-sm font-semibold text-foreground">{item.label}</span>
                    <p className="mt-0.5 text-xs text-muted-foreground leading-relaxed">{item.description}</p>
                  </div>
                </div>
                <ChevronRight className="mt-0.5 w-4 h-4 shrink-0 text-muted-foreground" />
              </div>
            </Link>
          ))}
          {CONFIG_MODULES.filter((module) => module.id === "sandbox").map((module) => (
            <Link
              key={module.id}
              href={portalHref(configModulePath(module))}
              className="rounded-xl border border-border bg-muted p-4 hover:bg-muted transition-colors"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-start gap-2">
                  <Play className="mt-0.5 w-4 h-4 shrink-0 text-muted-foreground" />
                  <div>
                    <span className="text-sm font-semibold text-foreground">{module.label}</span>
                    <p className="mt-0.5 text-xs text-muted-foreground leading-relaxed">{module.description}</p>
                  </div>
                </div>
                <ChevronRight className="mt-0.5 w-4 h-4 shrink-0 text-muted-foreground" />
              </div>
            </Link>
          ))}
        </div>
      </div>

      {/* ── 5. DANGER ZONE (collapsible, isolated) ───────────────────────────── */}
      <div className="rounded-2xl border border-rose-200 bg-rose-50/50 overflow-hidden">
        <button
          type="button"
          onClick={() => setDangerOpen((v) => !v)}
          className="w-full flex items-center justify-between px-6 py-4 text-left hover:bg-rose-50 transition-colors"
        >
          <div className="flex items-center gap-3">
            <AlertTriangle className="w-4 h-4 text-rose-500 flex-shrink-0" />
            <div>
              <span className="text-sm font-semibold text-rose-700">Zona de Perigo</span>
              <p className="text-xs text-rose-500/80 mt-0.5">Reset de dados e ações irreversíveis</p>
            </div>
          </div>
          <ChevronDown
            className={`w-4 h-4 text-rose-400 transition-transform duration-200 ${dangerOpen ? "rotate-180" : ""}`}
          />
        </button>

        {dangerOpen && (
          <div className="px-6 pb-6 border-t border-rose-200">
            <div className="pt-4">
              <Link
                href={portalHref("/admin/configuracoes/avancado")}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl border border-rose-300 bg-card text-sm font-semibold text-rose-700 hover:bg-rose-50 transition-colors"
              >
                <AlertTriangle className="w-4 h-4" />
                Acessar configurações avançadas de reset
              </Link>
              <p className="text-xs text-rose-400 mt-3">
                Estas ações são irreversíveis. Certifique-se de ter um backup antes de prosseguir.
              </p>
            </div>
          </div>
        )}
      </div>

    </div>
  );
}
