"use client"

import Sidebar from "./Sidebar";
import dynamic from "next/dynamic";
import { ModalShell } from "@/components/ui/ModalShell";
import { BellRing } from "lucide-react";
import { useManualReceivingBadge } from "@/hooks/useManualReceivingBadge";
import { isWidePortalPage } from "@/lib/layout/portal-page";
import Topbar from "./Topbar";
import MaintenanceBanner from "./MaintenanceBanner";
import AiChatWidget, { type AiWidgetContext } from "@/components/ai/AiChatWidget";
import { deriveWidgetContext } from "@/lib/assistant/derive-widget-context";
import { AI_WIDGET_ROLES } from "@/lib/roles/ai-roles";
import { type UserRole } from "@/hooks/useUserRole";
import { useUserRoleContext } from "@/components/auth/UserRoleProvider";
import { useEscolaId } from "@/hooks/useEscolaId";
import { sidebarConfig, isOperationsPortalPath, type NavItem, type SidebarRole } from "@/lib/sidebarNav";
import { useMemo, useState, useEffect, useCallback, useRef, Suspense } from "react";
import { usePathname, useRouter } from "next/navigation";
import { useSearchParams } from "next/navigation";
import { PLAN_NAMES, type PlanTier } from "@/config/plans";
import { createClient } from "@/lib/supabaseClient";
import { setSetupStateAuthScope } from "@/lib/setupStateClient";
import { invalidateFinanceiroTabelasCache } from "@/lib/financeiroTabelasClient";
import { fetchEscolaInfo } from "@/lib/escolaInfoClient";
import AcademicContextBanner from "@/components/academic/AcademicContextBanner";
import { supportsAcademicContext } from "@/lib/academic-year/navigation";
import { ACADEMIC_YEAR_PARAM } from "@/lib/academic-year/context";

const RecebimentosWorkspace = dynamic(() => import("@/components/financeiro/FilaValidacaoPagamentos").then(m => m.FilaValidacaoPagamentos), { ssr: false, loading: () => <div role="status" className="p-4 text-sm text-muted-foreground">A carregar recebimentos…</div> });

const SecretariaRecebimentosWorkspace = dynamic(() => import("@/components/secretaria/PagamentosPendentesWindow"), { ssr: false, loading: () => <div role="status" className="p-4 text-sm text-muted-foreground">A carregar recebimentos…</div> });

function AcademicContextSync({
  pathname,
  onSearchSync,
}: {
  pathname: string | null;
  onSearchSync: (search: string) => void;
}) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const currentSearch = searchParams?.toString() ?? "";

  useEffect(() => {
    onSearchSync(currentSearch);
  }, [currentSearch, onSearchSync]);

  useEffect(() => {
    if (!pathname || !supportsAcademicContext(pathname) || searchParams?.has(ACADEMIC_YEAR_PARAM)) return;
    let cancelled = false;
    fetch("/api/academic-context", { cache: "no-store" })
      .then((response) => response.json())
      .then((json) => {
        if (cancelled || !json?.ok || !json.context?.anoLetivoId) return;
        const params = new URLSearchParams(currentSearch);
        params.set(ACADEMIC_YEAR_PARAM, String(json.context.anoLetivoId));
        router.replace(`${pathname}?${params.toString()}`);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [currentSearch, pathname, router, searchParams]);

  return null;
}


const TOPBAR_LABELS: Record<SidebarRole, { title: string; subtitle: string }> = {
  superadmin: { title: "Super Admin", subtitle: "Painel central" },
  admin: { title: "Direção", subtitle: "Portal do Diretor Geral" },
  operacoes: { title: "Operações", subtitle: "Portal operacional" },
  secretaria: { title: "Secretaria", subtitle: "Portal da secretaria" },
  financeiro: { title: "Financeiro", subtitle: "Portal financeiro" },
  aluno: { title: "Aluno", subtitle: "Portal do aluno" },
  professor: { title: "Professor", subtitle: "Portal do professor" },
  gestor: { title: "Gestor", subtitle: "Portal do gestor" },
};

export default function AppShell({
  children,
  mobileNav,
  hideSidebarOnMobile = false,
  canManageConnect = false,
  canManageSecretaries = false,
  showAcademicYearRollover = false,
  identityAdminReadEnabled = false,
}: {
  children: React.ReactNode;
  mobileNav?: React.ReactNode;
  hideSidebarOnMobile?: boolean;
  canManageConnect?: boolean;
  canManageSecretaries?: boolean;
  showAcademicYearRollover?: boolean;
  identityAdminReadEnabled?: boolean;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const [currentSearch, setCurrentSearch] = useState("");
  const { userRole } = useUserRoleContext();
  const { escolaId: escolaIdFromSession, escolaSlug } = useEscolaId();
  const [financeBadges, setFinanceBadges] = useState<Record<string, string>>({});
  const [escolaNome, setEscolaNome] = useState<string | null>(null);
  const [planoNome, setPlanoNome] = useState<string | null>(null);
  const [userName, setUserName] = useState<string | null>(null);
  const [userScope, setUserScope] = useState<string | null>(null);
  const [_status, setStatus] = useState<string | null>(null);

  const safePathname = pathname ?? "";

  const escolaIdFromPath = useMemo(() => {
    if (!safePathname) return null;
    const match = safePathname.match(/\/escola\/([^\/]+)\/(admin|operacoes|secretaria|financeiro|professor|aluno|professores|alunos|horarios)/);
    return match?.[1] ?? null;
  }, [safePathname]);

  const inferredRole = useMemo<UserRole | null>(() => {
    if (safePathname.startsWith("/super-admin")) return "superadmin";
    if (safePathname.startsWith("/admin")) return "admin";
    if (isOperationsPortalPath(safePathname)) return "admin";
    if (safePathname.startsWith("/secretaria")) return "secretaria";
    if (safePathname.startsWith("/financeiro")) return "financeiro";
    if (safePathname.startsWith("/professor")) return "professor";
    if (safePathname.startsWith("/aluno")) return "aluno";

    if (safePathname.includes("/escola/")) {
      if (isOperationsPortalPath(safePathname)) return "admin";
      if (safePathname.includes("/admin")) return "admin";
      if (safePathname.includes("/secretaria")) return "secretaria";
      if (safePathname.includes("/financeiro")) return "financeiro";
      if (safePathname.includes("/horarios")) return "secretaria";
      if (safePathname.includes("/professores")) return "admin";
      if (safePathname.includes("/alunos")) return "admin";
      if (safePathname.includes("/professor")) return "professor";
      if (safePathname.includes("/aluno")) return "aluno";
    }

    return userRole;
  }, [userRole, safePathname]);

  const navRole = useMemo<SidebarRole | null>(() => {
    if (isOperationsPortalPath(safePathname)) return "operacoes";
    // The academic rollover wizard still lives under the legacy admin path,
    // but it belongs to the Operations Academic menu. Keeping the operations
    // role here preserves the full submenu while navigating that wizard.
    if (
      safePathname.startsWith("/admin/operacoes-academicas") ||
      safePathname.includes("/admin/operacoes-academicas/") ||
      safePathname.includes("/escola/") && safePathname.includes("/admin/operacoes-academicas")
    ) {
      return "operacoes";
    }
    return inferredRole;
  }, [inferredRole, safePathname]);

  const aiWidgetContext = useMemo<AiWidgetContext>(
    () => deriveWidgetContext(safePathname),
    [safePathname],
  );

  const navEscolaId = inferredRole === "professor" ? escolaIdFromPath : escolaIdFromPath || escolaSlug || escolaIdFromSession;
  const showReceivingBadge = navRole === "secretaria" || navRole === "financeiro" || navRole === "operacoes";
  const receivingBadge = useManualReceivingBadge(navEscolaId ?? null,userScope,showReceivingBadge);
  const receivingCount = receivingBadge?.count ?? null;
  const receivingScope = showReceivingBadge && userScope && navEscolaId ? JSON.stringify([userScope,navEscolaId,navRole]) : null;
  const [receivingModal, setReceivingModal] = useState<{scope:string;schoolId:string} | null>(null);
  const receivingCloseGuard = useRef<(() => boolean) | null>(null);
  const receivingTrigger = useRef<HTMLButtonElement>(null);
  const [receivingCloseWarning, setReceivingCloseWarning] = useState(false);
  const activeReceivingModal = receivingModal && receivingModal.scope === receivingScope ? receivingModal : null;
  useEffect(() => { setReceivingModal(null); setReceivingCloseWarning(false); }, [receivingScope]);
  const openReceivingModal = () => {
    if (!receivingScope || !receivingBadge?.schoolId) return false;
    setReceivingCloseWarning(false);
    setReceivingModal({scope:receivingScope,schoolId:receivingBadge.schoolId});
    return true;
  };
  const closeReceivingModal = () => {
    if (receivingCloseGuard.current?.()) { setReceivingCloseWarning(true); return; }
    setReceivingCloseWarning(false); setReceivingModal(null);
  };
  const receivingPath = navRole === "financeiro" ? "/financeiro/pagamentos" : navRole === "operacoes" ? "/operacoes/financeiro/recebimentos" : "/secretaria/recebimentos";
  const displayedEscolaNome = navEscolaId ? escolaNome : null;
  const displayedPlanoNome = navEscolaId ? planoNome : null;

  const handleSearchSync = useCallback((search: string) => {
    setCurrentSearch(search);
  }, []);

  const navItems = useMemo(() => {
    if (!navRole) return [];
    
    let items = (sidebarConfig[navRole] || []).filter(item =>
      (navRole === "superadmin" || item.label !== "KLASSE Connect" || canManageConnect) &&
      (item.href !== "/escola/[escolaId]/operacoes/funcionarios" || canManageSecretaries) &&
      (!item.whenAcademicYearRollover || showAcademicYearRollover)
    );
    
    if (navRole === "superadmin" && identityAdminReadEnabled) {
      items = items.map(item => item.href === "/super-admin/usuarios"
        ? {href:"/super-admin/identidades",label:"Identidades",icon:"ShieldCheck",children:[
          {href:"/super-admin/identidades",label:"Identidades e acessos"},
          {href:"/super-admin/usuarios",label:"Utilizadores"},
        ]} : item);
    }

    if (
      navRole === "admin" ||
      navRole === "operacoes" ||
      navRole === "secretaria" ||
      navRole === "financeiro" ||
      navRole === "professor" ||
      navRole === "aluno"
    ) {
      items = items
        .map((item) => {
          const children = item.children?.filter((child) => !child.whenAcademicYearRollover || showAcademicYearRollover).map((child) => {
            let href = child.href;
            if (href.includes("[escolaId]")) {
              if (!navEscolaId) return null;
              href = href.replace("[escolaId]", navEscolaId);
            }
            if (href.includes("[id]")) {
              if (!navEscolaId) return null;
              href = href.replace("[id]", navEscolaId);
            }
            return { ...child, href };
          }).filter(Boolean);
          if (item.href.includes("[escolaId]")) {
            if (!navEscolaId) return null;
            return {
              ...item,
              href: item.href.replace("[escolaId]", navEscolaId),
              activePrefixes: item.activePrefixes?.map((prefix) =>
                prefix.replace("[escolaId]", navEscolaId)
              ),
              children,
            };
          }
          if (children) {
            return { ...item, children };
          }
          return item;
        })
        .filter(Boolean) as NavItem[];
    }
    
    if (navRole === "financeiro" && Object.keys(financeBadges).length) {
      items = items.map((item) => {
          // Normalizar o href para bater com as chaves dos badges que vêm da API (que são curtas)
          const shortHref = item.href.replace(/\/escola\/[^\/]+/, "");
          return { ...item, badge: financeBadges[shortHref] || item.badge };
      });
    }
    
    if(showReceivingBadge && receivingCount!==null && receivingCount>0){
      const badge=receivingCount>99?"99+":String(receivingCount);
      const matches=(href:string)=>href.replace(/^\/escola\/[^/]+/,"")===receivingPath;
      items=items.map(item=>{
        const childMatch=item.children?.some(child=>matches(child.href));
        return {...item,badge:matches(item.href)||childMatch?badge:item.badge,
          children:item.children?.map(child=>matches(child.href)?{...child,badge}:child)};
      });
    }
    // A sidebar muda de módulo, não o contexto histórico da operação.
    // Links de arquivo/documentos transportam o ano explicitamente no destino.
    return items;
  }, [navRole, navEscolaId, financeBadges, canManageConnect, canManageSecretaries, showAcademicYearRollover, showReceivingBadge, receivingCount, receivingPath, identityAdminReadEnabled]);

  useEffect(() => {
    if (!navEscolaId) return;

    let cancelled = false;

    const load = async () => {
      try {
        const info = await fetchEscolaInfo(navEscolaId);
        if (cancelled) return;

        if (!info.nome) {
          setEscolaNome(null);
          setPlanoNome(null);
          setStatus(null);
          return;
        }

        const escolaStatus = info.status || null;
        setEscolaNome(info.nome || null);
        setPlanoNome(info.plano ? PLAN_NAMES[info.plano as PlanTier] : null);
        setStatus(escolaStatus);

        // Redirecionar se suspensa (e não for superadmin)
        if (escolaStatus === 'suspensa' && userRole !== 'superadmin' && pathname !== '/escola/suspensa') {
          router.push('/escola/suspensa');
        }
      } catch {
        if (!cancelled) {
          setEscolaNome(null);
          setPlanoNome(null);
        }
      }
    };

    load();
    return () => {
      cancelled = true;
    };
  }, [navEscolaId, navRole, userRole, pathname, router]);

  useEffect(() => {
    let cancelled = false;
    let authVersion = 0;
    const supabase = createClient();
    // Clear the actor boundary immediately on SIGNED_OUT/SIGNED_IN,
    // rather than keying sensitive UI by an optional, never-passed prop.
    const { data: { subscription } } = supabase.auth.onAuthStateChange(
      (event, session) => {
        if (cancelled) return;
        const scope = session?.user ? JSON.stringify([session.user.id, session.user.app_metadata?.escola_id ?? null, session.user.app_metadata?.role ?? null]) : null;
        if (setSetupStateAuthScope(scope, event === "USER_UPDATED")) invalidateFinanceiroTabelasCache();
        if (event === "SIGNED_OUT" || event === "SIGNED_IN" || event === "USER_UPDATED") {
          authVersion += 1;
          setUserScope(session?.user.id ?? null);
          if (event === "SIGNED_OUT") setUserName(null);
        }
      },
    );
    const load = async () => {
      const requestVersion = authVersion;
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (cancelled || requestVersion !== authVersion) return;
      setUserScope(user?.id ?? null);
      if (!user) {
        setUserName(null);
        return;
      }
      if (!cancelled) setUserScope(user.id);

      const { data: profile } = await supabase
        .from("profiles")
        .select("nome, email")
        .eq("user_id", user.id)
        .maybeSingle();

      const resolvedName =
        profile?.nome ||
        (user.user_metadata as { full_name?: string } | null)?.full_name ||
        user.email ||
        null;

      if (!cancelled && requestVersion === authVersion) {
        setUserName(resolvedName ? String(resolvedName) : null);
      }
    };

    void load();
    return () => {
      cancelled = true;
      subscription.unsubscribe();
    };
  }, []);

  useEffect(() => {
    if (navRole !== "financeiro") return;

    let cancelled = false;

    const load = async () => {
      try {
        const res = await fetch("/api/financeiro/sidebar-badges", { cache: "no-store" });
        const json = await res.json().catch(() => null);

        if (cancelled) return;

        if (!res.ok || !json?.ok) {
          setFinanceBadges({});
          return;
        }

        const badges: Record<string, string> = {};
        if (json.candidaturasPendentes > 0) badges["/financeiro/candidaturas"] = String(Math.min(json.candidaturasPendentes, 99));
        if (json.cobrancasPendentes > 0) badges["/financeiro/radar"] = String(Math.min(json.cobrancasPendentes, 99));

        setFinanceBadges(badges);
      } catch {
        if (!cancelled) setFinanceBadges({});
      }
    };

    load();

    return () => {
      cancelled = true;
    };
  }, [navRole]);


  const topbarLabels = navRole ? TOPBAR_LABELS[navRole] : null;
  const isPrintView = safePathname.includes("/print");
  const isWidePage = isWidePortalPage(safePathname);
  // Operations is a portal, not an authorization role. The client-side
  // profile can be normalized differently from the school membership role;
  // never use it to hide the launcher. /api/admin/ai/access remains the
  // authoritative server-side permission and school-feature gate.
  const aiAccessRole = navRole === "operacoes" ? "admin" : navRole;
  const shouldRenderAiWidget = Boolean(
    navEscolaId &&
    aiAccessRole &&
    AI_WIDGET_ROLES.includes(aiAccessRole)
  );
  const aiWidgetSchoolId = shouldRenderAiWidget && navEscolaId
    ? escolaIdFromSession || navEscolaId
    : null;

  if (isPrintView) {
    return (
      <div className="min-h-screen bg-white">
        <Suspense fallback={null}>
          <AcademicContextSync pathname={pathname} onSearchSync={handleSearchSync} />
        </Suspense>
        {children}
      </div>
    );
  }
  
  return (
    <div className="min-h-screen bg-background">
      <Suspense fallback={null}>
        <AcademicContextSync pathname={pathname} onSearchSync={handleSearchSync} />
      </Suspense>
      <div className="flex">
        <div className={hideSidebarOnMobile ? "hidden shrink-0 md:block" : "block shrink-0"}>
          <Sidebar
            items={navItems}
            escolaNome={displayedEscolaNome}
            planoNome={displayedPlanoNome}
            portalTitle={topbarLabels?.title}
          />
        </div>
        <div className="flex-1 min-w-0">
          <Topbar
            portalTitle={topbarLabels?.title}
            portalSubtitle={topbarLabels?.subtitle}
            userName={userName}
            userScope={userScope}
            poloScope={new URLSearchParams(currentSearch).get("polo_id") ?? "-"}
            contextLabel="Dashboard"
            escolaNome={displayedEscolaNome}
            planoNome={displayedPlanoNome}
            escolaId={escolaIdFromSession}
            escolaParam={navEscolaId}
            portal={navRole ?? undefined}
            onOpenReceivings={showReceivingBadge ? openReceivingModal : undefined}
          />
          <Suspense fallback={null}>
            <AcademicContextBanner />
          </Suspense>
          <MaintenanceBanner />
          {showReceivingBadge && receivingBadge && receivingScope && receivingCount!==null && receivingCount>0 && <div className="mx-4 mt-3 flex flex-wrap items-center gap-3 rounded-xl border border-klasse-gold/40 bg-card px-4 py-3 md:mx-6" role="status" aria-live="polite">
            <BellRing className="h-5 w-5 shrink-0 text-klasse-green" aria-hidden />
            <div className="min-w-0 flex-1"><p className="text-sm font-semibold text-primary">{receivingCount} {receivingCount===1?"comprovativo por validar":"comprovativos por validar"}</p><p className="text-xs text-muted-foreground">Recebimentos de propinas e serviços.</p></div>
            <button ref={receivingTrigger} type="button" aria-haspopup="dialog" aria-expanded={Boolean(activeReceivingModal)} onClick={openReceivingModal} className="inline-flex min-h-11 items-center rounded-xl bg-klasse-gold px-4 text-sm font-semibold text-klasse-gold-900">Ver recebimentos</button>
          </div>}
          <main className={mobileNav ? "p-4 md:p-6 pb-[calc(88px+env(safe-area-inset-bottom))] md:pb-6" : "p-4 md:p-6"}>
            <div className={`mx-auto w-full min-w-0 ${isWidePage ? "max-w-7xl" : "max-w-6xl"}`} key={inferredRole === "professor" ? JSON.stringify([escolaIdFromPath ?? escolaIdFromSession, userScope]) : undefined}>{inferredRole !== "professor" || userScope ? children : null}</div>
          </main>
        </div>
      </div>
      <ModalShell open={Boolean(activeReceivingModal)} size="wide" title="Recebimentos" description="Conferência de propinas e serviços." onClose={closeReceivingModal}
        onRestoreFocus={() => receivingTrigger.current?.focus({preventScroll:true})}
        footer={receivingCloseWarning ? <p role="status" className="text-sm text-muted-foreground">Conclua ou cancele a validação aberta antes de fechar.</p> : undefined}>
        {activeReceivingModal && (navRole==="secretaria" ? <SecretariaRecebimentosWorkspace key={activeReceivingModal.scope} escolaId={activeReceivingModal.schoolId} closeGuardRef={receivingCloseGuard}/> : <RecebimentosWorkspace key={activeReceivingModal.scope} escolaId={activeReceivingModal.schoolId} closeGuardRef={receivingCloseGuard} />)}
      </ModalShell>
      {mobileNav ? <div className="md:hidden">{mobileNav}</div> : null}
      {aiWidgetSchoolId && navEscolaId && (
        <AiChatWidget
          schoolId={aiWidgetSchoolId}
          schoolParam={navEscolaId}
          hasMobileNav={!!mobileNav}
          context={aiWidgetContext}
        />
      )}
    </div>
  );
}
