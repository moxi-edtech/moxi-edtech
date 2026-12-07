"use client";

import { useEffect, useState } from "react";
import { useParams, usePathname } from "next/navigation";
import Link from "next/link";
import { AlertTriangle, ArrowRight, CalendarDays, GraduationCap, Users, Wallet, Workflow, Settings2 } from "lucide-react";
import { toast } from "sonner";
import { useEscolaId } from "@/hooks/useEscolaId";
import { buildContextualPortalHref } from "@/lib/navigation";
import { fetchSetupState, invalidateSetupStateCache, getOperationalBlockerAction, setupProgressFromBadges, type OperationalReadiness } from "@/lib/setupStateClient";
import AuthRequiredNotice from "@/components/escola/settings/AuthRequiredNotice";
import ConfigSystemShell from "@/components/escola/settings/ConfigSystemShell";
import { buildConfigMenuItems } from "../_shared/menuItems";

type State = NonNullable<Awaited<ReturnType<typeof fetchSetupState>>["data"]>;
type Blocker = NonNullable<OperationalReadiness["blockers"]>[number];
type Impact = { counts?: { alunos_afetados?: number; turmas_afetadas?: number; professores_afetados?: number } };

const modules = [
  { key: "calendario", label: "Calendário académico", icon: CalendarDays },
  { key: "avaliacao", label: "Avaliação e notas", icon: GraduationCap },
  { key: "turmas", label: "Turmas e currículo", icon: Users },
  { key: "financeiro", label: "Financeiro", icon: Wallet },
  { key: "fluxos", label: "Fluxos de aprovação", icon: Workflow },
  { key: "avancado", label: "Avançado", icon: Settings2 },
] as const;

export function SistemaStatusContent({ embedded = false }: { embedded?: boolean }) {
  const params = useParams() as { id?: string };
  const { escolaSlug } = useEscolaId();
  const escolaParam = escolaSlug || params?.id;
  const pathname = usePathname();
  if (!escolaParam) return <p className="text-sm text-muted-foreground">A identificar a escola...</p>;
  return <SchoolStatus key={escolaParam} escolaParam={escolaParam} pathname={pathname} embedded={embedded} />;
}

function SchoolStatus({ escolaParam, pathname, embedded }: { escolaParam: string; pathname: string | null; embedded: boolean }) {
  const [state, setState] = useState<State | null>(null);
  const [impact, setImpact] = useState<Impact | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<"auth" | "load" | null>(null);
  const [revision, setRevision] = useState(0);
  const [resolving, setResolving] = useState<"teachers" | "horarios" | null>(null);
  const href = (path: string) => buildContextualPortalHref(escolaParam, path, pathname);
  const base = href("/admin/configuracoes");

  useEffect(() => {
    let active = true;
    const abort = new AbortController();
    setLoading(true);
    setError(null);
    setState(null);
    setImpact(null);
    async function load() {
      try {
        const result = await fetchSetupState(escolaParam);
        if (!active) return;
        if (!result.ok || !result.data) {
          setError(result.error === "UNAUTHORIZED" ? "auth" : "load");
          return;
        }
        setState(result.data);
        // The modal never displayed impact. Only the full page needs it.
        if (!embedded) {
          try {
            const response = await fetch(`/api/escola/${encodeURIComponent(escolaParam)}/admin/setup/impact`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({}),
              signal: abort.signal,
            });
            const json = await response.json().catch(() => null);
            if (active && response.ok && json?.ok) setImpact(json.data);
            if (active && response.status === 401) {
              setState(null);
              setError("auth");
            }
          } catch {
            // Impact is supplementary; never replace a valid readiness result.
          }
        }
      } catch {
        if (active) setError("load");
      } finally {
        if (active) setLoading(false);
      }
    }
    void load();
    return () => { active = false; abort.abort(); };
  }, [escolaParam, embedded, revision]);

  function refresh() {
    invalidateSetupStateCache(escolaParam);
    setRevision(value => value + 1);
  }

  async function resolve(action: "teachers" | "horarios") {
    if (resolving) return;
    setResolving(action);
    try {
      const response = await fetch(`/api/escola/${encodeURIComponent(escolaParam)}/admin/setup/auto-resolve`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
      });
      const json = await response.json().catch(() => null);
      if (!response.ok || !json?.ok) {
        toast.error("Não foi possível concluir a operação.");
        return;
      }
      toast.success("Operação concluída. A actualizar o estado.");
      refresh();
    } catch {
      toast.error("Não foi possível concluir a operação.");
    } finally {
      setResolving(null);
    }
  }

  const readiness = state?.operational_readiness;
  const summary = readiness?.summary;
  const ready = readiness?.ok === true && summary?.operational_ok === true;
  const progress = state ? state.completion_percent ?? setupProgressFromBadges(state.badges) : null;
  // Keep setup and operational blockers, preferring the richer operational record
  // when both identify the same code.
  const blockers = new Map<string, Blocker>();
  for (const blocker of [...(state?.blockers ?? []), ...(readiness?.blockers ?? [])]) {
    blockers.set(("code" in blocker && typeof blocker.code === "string" && blocker.code) || (blocker.title ?? "") + ":" + (blocker.detail ?? ""), blocker);
  }
  const pending = [...blockers.values()];
  const badges = {
    calendario: Boolean(state?.badges?.ano_letivo_ok && state?.badges?.periodos_ok),
    avaliacao: state?.badges?.avaliacao_ok === true,
    turmas: state?.badges?.turmas_ok === true && state?.badges?.curriculo_published_ok === true,
    financeiro: summary?.financeiro_ok === true,
  };
  const body = loading ? <p role="status" className="text-sm text-muted-foreground">A carregar o estado da escola...</p>
    : error === "auth" ? <AuthRequiredNotice compact nextPath={href("/admin/configuracoes/sistema")} description="Inicie sessão novamente para continuar." />
    : error || !state ? <div className="space-y-3"><p role="alert" className="text-sm text-foreground">Não foi possível consultar o estado da escola.</p><button type="button" onClick={refresh} className="rounded-xl bg-klasse-gold px-4 py-2 text-sm font-semibold text-white">Tentar novamente</button></div>
    : <div className="space-y-5">
        <section className="rounded-xl border border-border bg-card p-5 space-y-2">
          <h2 className="text-lg font-semibold text-foreground">{ready ? "Escola operacional" : readiness?.ok === true ? "Operação por concluir" : "Estado operacional indisponível"}</h2>
          <p className="text-sm text-muted-foreground">Configuração académica: {progress}%</p>
          <div className="h-2 overflow-hidden rounded-full bg-muted" role="progressbar" aria-label="Configuração académica" aria-valuenow={progress ?? 0} aria-valuemin={0} aria-valuemax={100}>
            <div className="h-full rounded-full bg-klasse-green" style={{ width: `${progress ?? 0}%` }} />
          </div>
        </section>
        {state.next_action?.href && !ready && <Link href={href(state.next_action.href)} className="inline-flex items-center gap-2 rounded-xl border border-border px-4 py-2 text-sm font-medium">{state.next_action.label ?? "Continuar configuração"}<ArrowRight size={16} /></Link>}
        {pending.length > 0 && <section className="space-y-3">
          <h3 className="flex items-center gap-2 text-sm font-semibold"><AlertTriangle size={16} className="text-amber-600" /> Pendências</h3>
          {pending.map((blocker, index) => {
            const action = getOperationalBlockerAction(escolaParam, blocker, pathname);
            // Preserve the existing automatic actions only for their previously exposed codes.
            const existingAuto = state.blockers?.some(item => "code" in item && item.code === blocker.code);
            const auto = existingAuto && blocker.code === "TEACHER_ASSIGNMENT_INCONSISTENCY" ? "teachers" : existingAuto && blocker.code === "HORARIOS_PUBLISH_MISSING" ? "horarios" : null;
            const link = action?.kind === "link" && action.href !== href("/admin/configuracoes/sistema")
              ? action : action?.kind === "auto"
                ? { href: href(action.action === "teachers" ? "/admin/professores" : "/horarios"), label: action.action === "teachers" ? "Gerir professores" : "Gerir horários" }
                : null;
            return <div key={blocker.code ? blocker.code + ":" + index : index} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border p-3">
              <div className="min-w-0 flex-1"><p className="text-sm font-medium">{blocker.title}</p>{blocker.detail && <p className="text-sm text-muted-foreground">{blocker.detail}</p>}</div>
              {link && <Link href={link.href} className="inline-flex items-center gap-2 rounded-xl border border-border px-3 py-2 text-sm font-medium">{link.label}<ArrowRight size={16} /></Link>}
              {auto && <button type="button" disabled={resolving !== null} onClick={() => void resolve(auto)} className="rounded-xl border border-border px-3 py-2 text-sm font-medium disabled:opacity-50">{resolving === auto ? "A processar..." : auto === "teachers" ? "Auto-atribuir professores" : "Auto-gerar horários"}</button>}
            </div>;
          })}
        </section>}
        <section className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {modules.map(mod => {
            const done = mod.key in badges ? badges[mod.key as keyof typeof badges] : undefined;
            return <Link key={mod.key} href={`${base}/${mod.key}`} className="flex items-center gap-3 rounded-xl border border-border p-4 hover:border-klasse-gold/50">
              <mod.icon size={20} className="text-slate-400" /><div className="flex-1"><p className="text-sm font-medium">{mod.label}</p>{done !== undefined && <p className="text-xs text-muted-foreground">{done ? "Configurado" : "Por configurar"}</p>}</div><ArrowRight size={16} className="text-slate-400" />
            </Link>;
          })}
        </section>
      </div>;

  if (embedded) return body;
  return <ConfigSystemShell escolaId={escolaParam} title="Configurações do sistema" subtitle="Estado da configuração e da operação escolar." menuItems={buildConfigMenuItems(base)} showInternalMenu={false} nextHref={`${base}/calendario`} testHref={`${base}/sandbox`} saveDisabled
    impact={{ alunos: impact?.counts?.alunos_afetados, turmas: impact?.counts?.turmas_afetadas, professores: impact?.counts?.professores_afetados }}>
    {body}
  </ConfigSystemShell>;
}
