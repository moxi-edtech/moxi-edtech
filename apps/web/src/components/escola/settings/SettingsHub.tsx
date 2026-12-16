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
  Search,
  Wand2,
} from "lucide-react";
import {
  CONFIG_MODULES,
  configModulePath,
  getConfigModules,
  type ConfigModule,
  type ConfigModuleArea,
} from "@/lib/config/configModules";
import { CONFIG_MODULE_ICONS } from "./configModuleIcons";
import { SURFACE_ROLES, type ModulePendencyState } from "@/lib/config/hubStateConsolidation";
import type { LucideIcon } from "lucide-react";

interface SettingsHubProps {
  escolaId: string;
  onOpenWizard?: () => void;
  /** Server-projected module destinations for the pedagogical portal. */
  moduleLinks?: Record<string, string>;
  /** Canonical pendency state per module, same snapshot as Estado da escola. */
  moduleStates?: Record<string, ModulePendencyState>;
}

type QuickCard = {
  title: string;
  desc: string;
  icon: LucideIcon;
  href?: string;
  action?: () => void;
  highlight?: boolean;
};

const MODULE_GROUP_ORDER = ["estado", "academico", "financeiro", "operacao", "conta"] as const;
type ModuleGroupKey = (typeof MODULE_GROUP_ORDER)[number];

const MODULE_GROUP_LABELS: Record<ModuleGroupKey, string> = {
  estado: "Visão geral",
  academico: "Acadêmico",
  financeiro: "Financeiro",
  operacao: "Operação e avançado",
  conta: "Conta e comunicação",
};

function moduleGroupKey(area: ConfigModuleArea): ModuleGroupKey {
  if (area === "operacao" || area === "avancado") return "operacao";
  if (area === "comunicacao" || area === "conta") return "conta";
  if (area === "financeiro") return "financeiro";
  if (area === "academico") return "academico";
  return "estado";
}

function matchesQuery(module: { label: string; description: string }, query: string) {
  if (!query) return true;
  return `${module.label} ${module.description}`.toLowerCase().includes(query);
}

// ─── Main component ───────────────────────────────────────────────────────────
export default function SettingsHub({ escolaId, onOpenWizard, moduleStates, moduleLinks }: SettingsHubProps) {
  const escolaParam = escolaId;
  const pathname = usePathname();
  const portalHref = (path: string) => buildContextualPortalHref(escolaParam, path, pathname);
  const [dangerOpen, setDangerOpen] = useState(false);
  const [query, setQuery] = useState("");

  const hrefFor = (module: ConfigModule) => {
    const href = moduleLinks?.[module.id] ?? portalHref(configModulePath(module));
    return module.id === "horarios" ? `${href}?configurar=1` : href;
  };

  // One manifest drives navigation. Quick access is limited to modules that are
  // not already in the full settings grid, so no destination is listed twice.
  const scoped = (module: ConfigModule) => moduleLinks === undefined || Object.prototype.hasOwnProperty.call(moduleLinks,module.id);
  const configModules = getConfigModules({ menu: true }).filter(scoped).map((module) => ({
    id: module.id,
    label: module.label,
    description: module.description,
    area: module.area,
    icon: CONFIG_MODULE_ICONS[module.icon],
    href: hrefFor(module),
  }));

  const quickCards: QuickCard[] = [
    ...(moduleLinks===undefined&&onOpenWizard?[{
      title: "Assistente de configuração",
      desc: "Reconfigurar ano letivo e estrutura.",
      icon: Wand2,
      action: onOpenWizard,
      highlight: true,
    }]:[]),
    ...getConfigModules({ quick: true }).filter(scoped).map((module) => ({
      title: module.label,
      desc: module.description,
      icon: CONFIG_MODULE_ICONS[module.icon],
      href: hrefFor(module),
    })),
  ];

  const normalizedQuery = query.trim().toLowerCase();
  const filteredModules = configModules.filter((module) =>
    matchesQuery({ ...module, description: `${module.description} ${moduleStates?.[module.id]?.label ?? ""}` }, normalizedQuery));
  const sandboxModule = CONFIG_MODULES.find((module) => module.id === "sandbox");
  const showSandbox = Boolean(moduleLinks===undefined && sandboxModule && matchesQuery(sandboxModule, normalizedQuery));
  const moduleGroups = MODULE_GROUP_ORDER.map((key) => ({
    key,
    label: MODULE_GROUP_LABELS[key],
    items: filteredModules.filter((module) => moduleGroupKey(module.area) === key),
  })).filter((group) => group.items.length > 0 || (group.key === "operacao" && showSandbox));

  // ─── Render ──────────────────────────────────────────────────────────────────
  return (
    <div className={`${PORTAL_PAGE_INSET} min-h-full space-y-8 bg-background sm:space-y-10`}>

      {/* ── 1. QUICK CARDS ───────────────────────────────────────────────────── */}
      {quickCards.length>0&&<div>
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
      </div>}

      {/* ── 3. FULL SCREEN MODULES ───────────────────────────────────────────── */}
      <div className="space-y-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-xs font-bold text-muted-foreground uppercase tracking-widest">Todos os módulos</h2>
            <p className="mt-1 text-xs text-muted-foreground">{SURFACE_ROLES.hub.purpose} Sugestões opcionais não bloqueiam; o Estado diagnostica e o Assist resolve no lugar.</p>
          </div>
          <div className="relative w-full sm:max-w-xs">
            <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
            <input
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Procurar configuração"
              aria-label="Procurar configuração"
              className="min-h-11 w-full rounded-xl border border-border bg-card py-2 pl-9 pr-3 text-sm text-foreground placeholder:text-muted-foreground focus:border-klasse-gold/60 focus:outline-none focus-visible:ring-4 focus-visible:ring-klasse-gold/30"
            />
          </div>
        </div>
        {moduleGroups.map((group) => (
          <div key={group.key} className="space-y-2">
            <h3 className="text-[11px] font-bold uppercase tracking-widest text-muted-foreground">{group.label}</h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {group.items.map((item) => (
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
                        {moduleStates?.[item.id] && moduleStates[item.id].status !== "sem-diagnostico" && (
                          <span className={`mt-2 inline-flex rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                            moduleStates[item.id].status === "pendente"
                              ? "bg-amber-100 text-amber-900 dark:bg-amber-500/15 dark:text-amber-200"
                              : moduleStates[item.id].status === "pronta"
                                ? "bg-emerald/10 text-foreground"
                                : "bg-muted text-muted-foreground"
                          }`}>
                            {moduleStates[item.id].label}
                          </span>
                        )}
                      </div>
                    </div>
                    <ChevronRight className="mt-0.5 w-4 h-4 shrink-0 text-muted-foreground" />
                  </div>
                </Link>
              ))}
              {group.key === "operacao" && showSandbox && sandboxModule && (
                <Link
                  href={portalHref(configModulePath(sandboxModule))}
                  className="rounded-xl border border-border bg-muted p-4 hover:bg-muted transition-colors"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-start gap-2">
                      <Play className="mt-0.5 w-4 h-4 shrink-0 text-muted-foreground" />
                      <div>
                        <span className="text-sm font-semibold text-foreground">{sandboxModule.label}</span>
                        <p className="mt-0.5 text-xs text-muted-foreground leading-relaxed">{sandboxModule.description}</p>
                      </div>
                    </div>
                    <ChevronRight className="mt-0.5 w-4 h-4 shrink-0 text-muted-foreground" />
                  </div>
                </Link>
              )}
            </div>
          </div>
        ))}
        {filteredModules.length === 0 && !showSandbox && (
          <p className="rounded-xl border border-border bg-card p-4 text-sm text-muted-foreground">
            Nenhuma configuração encontrada.
          </p>
        )}
      </div>

      {/* ── 5. DANGER ZONE (collapsible, isolated) ───────────────────────────── */}
      {moduleLinks===undefined&&<div className="rounded-2xl border border-rose-200 bg-rose-50/50 overflow-hidden">
        <button
          type="button"
          onClick={() => setDangerOpen((v) => !v)}
          className="min-h-11 w-full flex items-center justify-between px-6 py-4 text-left hover:bg-rose-50 transition-colors focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-klasse-gold/30"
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
      </div>}

    </div>
  );
}
