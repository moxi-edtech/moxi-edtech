"use client"

import Sidebar from "./Sidebar";
import dynamic from "next/dynamic";
import { OperationalResolutionHost } from "@/components/escola/settings/OperationalResolutionHost";
import { ModalShell } from "@/components/ui/ModalShell";
import { BellRing } from "lucide-react";
import { approvalTotal, type ApprovalItem, type ApprovalKind } from "@/lib/portal-actions/queue";
import { buildPortalHref } from "@/lib/navigation";
import { withFiscalSchoolNavigation, type FiscalSchoolNavigation } from "@/lib/fiscal/school-portal";
import PortalActionBanner, { PortalActionRow } from "./PortalActionBanner";
import { AcademicActionContext, useAcademicActionSummary } from "./useAcademicActionSummary";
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
import { sidebarConfig, isAcademicSidebarItemVisible, isOperationsPortalPath, type NavItem, type SidebarRole } from "@/lib/sidebarNav";
import { resolvePortalNavigationRole, resolveDirectionPresentation, preservesDirectionContext, type DirectionScope } from "@/lib/directionNavigation";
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

const DocumentReview = dynamic(() => import("@/components/secretaria/DocumentosAprovacoesQueue"), { ssr: false });
const ApprovalInbox = dynamic(() => import("./ApprovalInbox"), { ssr: false, loading: () => <p role="status" className="p-3 text-sm text-muted-foreground">A carregar aprovações…</p> });
const ProvasReviewModal = dynamic(() => import("@/components/provas/ProvasModal"), { ssr: false });
const ReaberturaWorkspace = dynamic(() => import("@/components/layout/operacoes/NotasReaberturaPanel"), { ssr: false });
const PlanosWorkspace = dynamic(() => import("@/components/layout/operacoes/PlanosAulaReviewPanel"), { ssr: false });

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
  admin: { title: "Direcção Pedagógica", subtitle: "Portal pedagógico" },
  operacoes: { title: "Direcção-Geral", subtitle: "Portal da Direcção-Geral" },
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
  canDirectClass = false,
  showAcademicYearRollover = false,
  identityAdminReadEnabled = false,
  showPreviousAcademicYear = false,
  directionScope = null,
  canPrepareClasses = false,
  directorPresentation,
  fiscalNavigation = null,
}: {
  children: React.ReactNode;
  mobileNav?: React.ReactNode;
  hideSidebarOnMobile?: boolean;
  canManageConnect?: boolean;
  canManageSecretaries?: boolean;
  canDirectClass?: boolean;
  showAcademicYearRollover?: boolean;
  identityAdminReadEnabled?: boolean;
  showPreviousAcademicYear?: boolean;
  directionScope?: DirectionScope | null;
  canPrepareClasses?: boolean;
  fiscalNavigation?: FiscalSchoolNavigation | null;
  directorPresentation?: { items: NavItem[]; activeHref: string; title: string; schoolId: string; userId: string; schoolName: string | null; approvals: boolean; approvalKinds?:Array<"reabertura"|"provas"|"planos">; academicSearch?: boolean };
}) {
  const router = useRouter();
  const pathname = usePathname();
  const pathnameRef = useRef(pathname);
  useEffect(() => {
    pathnameRef.current = pathname;
  }, [pathname]);
  const [currentSearch, setCurrentSearch] = useState("");
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const { userRole } = useUserRoleContext();
  const { escolaId: escolaIdFromSession, escolaSlug } = useEscolaId();
  const [financeBadges, setFinanceBadges] = useState<Record<string, string>>({});
  const [escolaNome, setEscolaNome] = useState<string | null>(null);
  const [planoNome, setPlanoNome] = useState<string | null>(null);
  const [userName, setUserName] = useState<string | null>(null);
  const serverDirectionUserId = directorPresentation?.userId ?? directionScope?.userId ?? null;
  const [userScope, setUserScope] = useState<string | null>(serverDirectionUserId);
  // Remember only positive identity observations. A transient null cannot undo
  // a detected account switch or invalidate a server-authenticated layout.
  const [lastKnownActor, setLastKnownActor] = useState<string | null>(null);
  const [_status, setStatus] = useState<string | null>(null);

  const safePathname = pathname ?? "";

  const escolaIdFromPath = useMemo(() => {
    if (!safePathname) return null;
    const match = safePathname.match(/^\/escola\/([^/]+)(?:\/|$)/);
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

  // Keep the route's existing feature behaviour separate from the visual portal.
  const moduleRole = resolvePortalNavigationRole(safePathname, inferredRole, null, null);
  const legacyPresentation = resolveDirectionPresentation(directionScope, lastKnownActor);
  const { actor: presentationActor, changed: staleDirectionScope } = directorPresentation
    ? resolveDirectionPresentation({ userId: directorPresentation.userId, schoolParam: directorPresentation.schoolId, portal: "admin" }, lastKnownActor)
    : legacyPresentation;
  const navRole = useMemo(
    () => staleDirectionScope ? null : directorPresentation ? "admin" : resolvePortalNavigationRole(safePathname, inferredRole, directionScope, presentationActor),
    [inferredRole, safePathname, directionScope, presentationActor, staleDirectionScope, directorPresentation],
  );

  const aiWidgetContext = useMemo<AiWidgetContext>(
    () => deriveWidgetContext(safePathname),
    [safePathname],
  );

  const navEscolaId = directorPresentation?.schoolId ?? (inferredRole === "professor" ? escolaIdFromPath : escolaIdFromPath || escolaSlug || escolaIdFromSession);
  const showReceivingBadge = !staleDirectionScope && (moduleRole === "secretaria" || moduleRole === "financeiro" || moduleRole === "operacoes") && navRole !== "admin" && !directorPresentation;
  const receivingBadge = useManualReceivingBadge(navEscolaId ?? null,userScope,showReceivingBadge);
  const receivingCount = receivingBadge?.count ?? null;
  const receivingScope = showReceivingBadge && userScope && navEscolaId ? JSON.stringify([userScope,navEscolaId,moduleRole]) : null;
  const [receivingModal, setReceivingModal] = useState<{scope:string;schoolId:string;paymentId?:string} | null>(null);
  const receivingCloseGuard = useRef<(() => boolean) | null>(null);
  const [receivingCloseWarning, setReceivingCloseWarning] = useState(false);
  const activeReceivingModal = receivingModal && receivingModal.scope === receivingScope ? receivingModal : null;
  useEffect(() => { setReceivingModal(null); setReceivingCloseWarning(false); }, [receivingScope]);
  const openReceivingModal = (paymentId?: string, resolvedSchool?: string) => {
    const schoolId = resolvedSchool ?? receivingBadge?.schoolId;
    if (!receivingScope || !schoolId || (resolvedSchool && receivingBadge?.schoolId && receivingBadge.schoolId !== resolvedSchool)) return false;
    setReceivingCloseWarning(false);
    setReceivingModal({scope:receivingScope,schoolId,paymentId});
    return true;
  };
  const closeReceivingModal = () => {
    if (receivingCloseGuard.current?.()) { setReceivingCloseWarning(true); return; }
    setReceivingCloseWarning(false); setReceivingModal(null); resumeInbox();
  };
  const actionPortal = (!directorPresentation || directorPresentation.approvals) && !staleDirectionScope && !safePathname.includes("/print") &&
    (navRole === "admin" || navRole === "operacoes" || navRole === "secretaria" || navRole === "financeiro") ? navRole : null;
  const academic = useAcademicActionSummary(navEscolaId ?? null, userScope, actionPortal);
  const [examScope, setExamScope] = useState<{ scope: string; escolaId: string; requestId?: string } | null>(null);
  const activeExamModal = examScope && examScope.scope === academic.scope && !academic.forbidden && academic.counts?.examAuthorized !== false ? examScope : null;
  useEffect(() => { setExamScope(null); }, [academic.scope]);
  const [academicModal, setAcademicModal] = useState<{ scope: string; kind: "reabertura" | "planos"; requestId?: string; escolaId: string; userId: string } | null>(null);
  const inboxTrigger = useRef<HTMLButtonElement>(null);
  const [inbox, setInbox] = useState<{ scope: string; escolaId: string; userId: string } | null>(null);
  const activeInbox = inbox && inbox.scope === academic.scope ? inbox : null;
  const [inboxReturn, setInboxReturn] = useState<typeof inbox>(null);
  const [documentScope, setDocumentScope] = useState<{ scope: string; escolaId: string; userId: string; requestId: string; page: number } | null>(null);
  const activeDocument = documentScope && documentScope.scope === academic.scope && !academic.forbidden ? documentScope : null;
  useEffect(() => { setDocumentScope(null); }, [academic.scope]);
  useEffect(() => { setInbox(null); setInboxReturn(null); }, [academic.scope]);
  const activeAcademicModal = academicModal && academicModal.scope === academic.scope && !academic.forbidden && academic.counts?.academicAuthorized !== false ? academicModal : null;
  useEffect(() => { setAcademicModal(null); }, [academic.scope]);

  const hasReceivings = Boolean(showReceivingBadge && receivingBadge && receivingScope && receivingCount !== null && receivingCount > 0);
  const reopenCount = academic.counts?.reabertura ?? 0;
  const plansCount = academic.counts?.planos ?? 0;
  const documentCount = academic.counts?.documentos ?? 0;
  const examCount = academic.counts?.provas ?? 0;
  const cashCount = academic.counts?.fechos ?? 0;
  const pendingTotal = approvalTotal({ recebimentos: hasReceivings ? receivingCount : 0, reabertura: reopenCount, planos: plansCount, documentos: documentCount, provas: examCount, fechos: cashCount });
  function openInbox() {
    const school = academic.counts?.escolaId ?? receivingBadge?.schoolId;
    if (!academic.scope || !school || !userScope || activeReceivingModal || activeAcademicModal || activeExamModal || activeDocument) return;
    setInbox({ scope: academic.scope, escolaId: school, userId: userScope });
  }
  function resumeInbox() {
    academic.refresh();
    if (inboxReturn && inboxReturn.scope === academic.scope) setInbox(inboxReturn);
    setInboxReturn(null);
  }
  function openApprovalDomain(kind: ApprovalKind, item?: ApprovalItem) {
    if (directorPresentation && !(directorPresentation.approvalKinds??["reabertura","provas"]).includes(kind as "reabertura"|"provas"|"planos")) return;
    if (!activeInbox || !actionPortal || !navEscolaId) return;
    const scope = activeInbox;
    setInbox(null);
    setInboxReturn(kind === "fechos" || (kind === "documentos" && !item) ? null : scope);
    if (kind === "recebimentos") {
      if (!openReceivingModal(item?.id, scope.escolaId)) { setInbox(scope); setInboxReturn(null); }
    } else if (kind === "reabertura" || kind === "planos") {
      setAcademicModal({ ...scope, kind, requestId: item?.id });
    } else if (kind === "provas") {
      setExamScope({ scope: scope.scope, escolaId: scope.escolaId, requestId: item?.id });
    } else if (kind === "documentos") {
      if (item) setDocumentScope({ ...scope, requestId: item.id, page: item.page ?? 1 });
      else router.push(buildPortalHref(navEscolaId, "/secretaria/documentos?tab=solicitacoes"));
    } else {
      const path = actionPortal === "operacoes" ? "/operacoes/fecho-diario" : "/financeiro/fecho-diario";
      router.push(buildPortalHref(navEscolaId, path + (item?.date ? "?date=" + encodeURIComponent(item.date) : "?view=pendencias")));
    }
  }
  const receivingPath = navRole === "financeiro" ? "/financeiro/recebimentos" : navRole === "operacoes" ? "/operacoes/financeiro/recebimentos" : "/secretaria/recebimentos";
  const displayedEscolaNome = directorPresentation ? directorPresentation.schoolName : navEscolaId ? escolaNome : null;
  const displayedPlanoNome = navEscolaId && !directorPresentation ? planoNome : null;

  const handleSearchSync = useCallback((search: string) => {
    setCurrentSearch(search);
  }, []);

  const showDirectionLinks = preservesDirectionContext(safePathname, directionScope, presentationActor);
  const navItems = useMemo(() => {
    if (!navRole) return [];
    if (directorPresentation) return directorPresentation.items;
    
    let items = (sidebarConfig[navRole] || []).filter(item =>
      (navRole === "superadmin" || item.label !== "KLASSE Connect" || canManageConnect) &&
      (item.href !== "/escola/[escolaId]/operacoes/funcionarios" || canManageSecretaries) &&
      isAcademicSidebarItemVisible(item, showAcademicYearRollover, showPreviousAcademicYear)
    );
    
    if (navRole === "superadmin" && identityAdminReadEnabled) {
      items = items.map(item => item.href === "/super-admin/usuarios"
        ? {href:"/super-admin/identidades",label:"Identidades",icon:"ShieldCheck",children:[
          {href:"/super-admin/identidades",label:"Identidades e acessos"},
          {href:"/super-admin/usuarios",label:"Utilizadores"},
        ]} : item);
    }
    if (navRole === "professor" && canDirectClass) {
      const direction: NavItem = { href: "/escola/[escolaId]/professor/direccao-turma", label: "Direcção de turma", icon: "UsersRound" };
      items = [...items.slice(0, -1), direction, ...items.slice(-1)];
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
          const children = item.children?.filter((child) => (!child.requiresClassPlanning || canPrepareClasses) && (!child.requiresDirectionScope || showDirectionLinks) && isAcademicSidebarItemVisible(child, showAcademicYearRollover, showPreviousAcademicYear)).map((child) => {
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
    return withFiscalSchoolNavigation(items, navRole, navEscolaId, userScope, fiscalNavigation);
  }, [fiscalNavigation, userScope, navRole, navEscolaId, financeBadges, canManageConnect, canManageSecretaries, canDirectClass, canPrepareClasses, showAcademicYearRollover, showPreviousAcademicYear, showReceivingBadge, receivingCount, receivingPath, showDirectionLinks, directorPresentation, identityAdminReadEnabled]);

  // Escola info belongs to the shell, not the page: refetch only when the
  // school/role changes, never on every navigation (pathname is read via ref
  // solely for the suspended-school redirect guard).
  useEffect(() => {
    if (directorPresentation || !navEscolaId || staleDirectionScope) return;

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
        if (escolaStatus === 'suspensa' && userRole !== 'superadmin' && pathnameRef.current !== '/escola/suspensa') {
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
  }, [navEscolaId, navRole, userRole, router, staleDirectionScope, directorPresentation]);

  useEffect(() => {
    let cancelled = false;
    let authVersion = 0;
    let observedUserId: string | null = serverDirectionUserId;
    const supabase = createClient();
    // Clear the actor boundary immediately on SIGNED_OUT/SIGNED_IN,
    // rather than keying sensitive UI by an optional, never-passed prop.
    const { data: { subscription } } = supabase.auth.onAuthStateChange(
      (event, session) => {
        if (cancelled) return;
        const scope = session?.user ? JSON.stringify([session.user.id, session.user.app_metadata?.escola_id ?? null, session.user.app_metadata?.role ?? null]) : null;
        if (setSetupStateAuthScope(scope, event === "USER_UPDATED" || event === "TOKEN_REFRESHED", session?.user.id ?? null)) invalidateFinanceiroTabelasCache();
        if (event === "SIGNED_OUT" || event === "SIGNED_IN" || event === "USER_UPDATED") {
          authVersion += 1;
          const nextUserId = session?.user.id ?? null;
          if (observedUserId !== nextUserId || event === "SIGNED_OUT") {
            setUserName(null);
            setFinanceBadges({});
          }
          const shouldRevalidate = event === "SIGNED_OUT" && observedUserId !== null && serverDirectionUserId !== null;
          observedUserId = nextUserId;
          if (nextUserId) setLastKnownActor(nextUserId);
          setUserScope(session?.user.id ?? null);
          // Real logout is handled by the existing logout flow. A cross-tab
          // signal asks the server to revalidate once, not to hide a valid shell.
          if (shouldRevalidate) router.refresh();
        }
      },
    );
    const load = async () => {
      const requestVersion = authVersion;
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (cancelled || requestVersion !== authVersion) return;
      if (user) {
        observedUserId = user.id;
        setLastKnownActor(user.id);
      }
      if (user || !serverDirectionUserId) setUserScope(user?.id ?? null);
      if (!user) {
        setUserName(null);
        return;
      }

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

    void load().catch(() => {
      if (!cancelled) setUserName(null);
    });
    return () => {
      cancelled = true;
      subscription.unsubscribe();
    };
  }, [router, serverDirectionUserId]);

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
        if (json.cobrancasPendentes > 0) badges["/financeiro/cobrancas"] = String(Math.min(json.cobrancasPendentes, 99));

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


  const topbarLabels = directorPresentation ? { title: directorPresentation.title, subtitle: directorPresentation.title } : navRole === "professor" && canDirectClass ? { title: "Professor", subtitle: "Director de turma" } : navRole ? TOPBAR_LABELS[navRole] : null;
  const isPrintView = safePathname.includes("/print");
  const isWidePage = isWidePortalPage(safePathname);
  // Operations is a portal, not an authorization role. The client-side
  // profile can be normalized differently from the school membership role;
  // never use it to hide the launcher. /api/admin/ai/access remains the
  // authoritative server-side permission and school-feature gate.
  const aiAccessRole = staleDirectionScope ? null : navRole === "admin" ? null : moduleRole === "operacoes" ? "admin" : moduleRole;
  const shouldRenderAiWidget = Boolean(
    navEscolaId &&
    aiAccessRole &&
    AI_WIDGET_ROLES.includes(aiAccessRole)
  );
  const aiWidgetSchoolId = shouldRenderAiWidget && navEscolaId
    ? escolaIdFromSession || navEscolaId
    : null;

  // On an in-place account switch, discard the old server-issued presentation
  // scope. Normal navigation and token refresh never trigger a server refresh.
  useEffect(() => {
    if (staleDirectionScope) router.refresh();
  }, [staleDirectionScope, router]);

  if (staleDirectionScope) {
    return <div className="min-h-screen bg-background grid place-items-center">
      <button type="button" onClick={() => window.location.reload()} className="rounded-xl border border-border bg-card px-4 py-2 text-sm font-medium text-foreground">
        Recarregar sessão
      </button>
    </div>;
  }

  if (isPrintView) {
    return (
      <div className="min-h-screen bg-white">
        <Suspense fallback={null}>
          <AcademicContextSync pathname={directorPresentation ? null : pathname} onSearchSync={handleSearchSync} />
        </Suspense>
        {children}
      </div>
    );
  }
  
  return (
    <div className="min-h-screen bg-background">
      <Suspense fallback={null}>
        <AcademicContextSync pathname={directorPresentation ? null : pathname} onSearchSync={handleSearchSync} />
      </Suspense>
      <div className="flex">
        <div className={(hideSidebarOnMobile || directorPresentation) ? "hidden shrink-0 md:block" : "block shrink-0"}>
          <Sidebar
            items={navItems}
            escolaNome={displayedEscolaNome}
            planoNome={displayedPlanoNome}
            portalTitle={topbarLabels?.title}
            directionContext={navRole === "operacoes"}
            activeHref={directorPresentation?.activeHref}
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
            escolaId={directorPresentation?.schoolId ?? escolaIdFromSession}
            escolaParam={navEscolaId}
            portal={navRole ?? undefined}
            academicSearch={directorPresentation?.academicSearch === true}
            onOpenNavigation={directorPresentation ? () => setMobileMenuOpen(true) : undefined}
            onOpenReceivings={showReceivingBadge ? () => { if (activeInbox || activeAcademicModal || activeExamModal || activeDocument) return false; return openReceivingModal(); } : undefined}
          />
          <Suspense fallback={null}>
            {!directorPresentation && <AcademicContextBanner />}
          </Suspense>
          <MaintenanceBanner />
          <PortalActionBanner hasActions={pendingTotal > 0 && Boolean(actionPortal)}>
            <PortalActionRow icon={BellRing}
              title={`${pendingTotal} ${pendingTotal === 1 ? "decisão por tratar" : "decisões por tratar"}`}
              description="Consulte os pedidos que aguardam a sua intervenção."
              label="Ver aprovações" onOpen={openInbox} triggerRef={inboxTrigger} expanded={Boolean(activeInbox)} />
          </PortalActionBanner>
          <AcademicActionContext.Provider value={academic}>
          {/* Host nos portais com fence de setup e na Direcção (DG/DP); o
              servidor decide via setup/state e, para DG/DP, devolve só a
              projecção académica filtrada — nenhum resolvedor financeiro
              chega ao Director Pedagógico. Sem sync do ano na URL da
              Direcção, sessionId fica null e o servidor resolve o ano
              activo. Professor/aluno nunca. */}
          <OperationalResolutionHost school={navEscolaId ?? null} actor={userScope} sessionId={new URLSearchParams(currentSearch).get(ACADEMIC_YEAR_PARAM)} pathname={safePathname}
            enabled={(navRole === "operacoes" || navRole === "admin" || navRole === "secretaria" || navRole === "financeiro") && !staleDirectionScope} blocked={Boolean(activeInbox || activeReceivingModal || activeAcademicModal || activeExamModal || activeDocument || mobileMenuOpen)}>
          <main className={mobileNav ? "p-4 md:p-6 pb-[calc(88px+env(safe-area-inset-bottom))] md:pb-6" : "p-4 md:p-6"}>
            <div className={`mx-auto w-full min-w-0 ${isWidePage ? "max-w-7xl" : "max-w-6xl"}`} key={inferredRole === "professor" ? JSON.stringify([escolaIdFromPath ?? escolaIdFromSession, userScope]) : undefined}>{inferredRole !== "professor" || userScope ? children : null}</div>
          </main>
          </OperationalResolutionHost>
          </AcademicActionContext.Provider>
        </div>
      </div>
      {directorPresentation && <ModalShell open={mobileMenuOpen} title="Menu" presentation="drawer" onClose={() => setMobileMenuOpen(false)}>
        <Sidebar items={navItems} escolaNome={displayedEscolaNome} portalTitle={topbarLabels?.title}
          activeHref={directorPresentation.activeHref} inDrawer onNavigate={() => setMobileMenuOpen(false)} />
      </ModalShell>}
      <ModalShell open={Boolean(activeReceivingModal)} size="wide" title="Recebimentos" description="Conferência de propinas e serviços." onClose={closeReceivingModal}
        onRestoreFocus={() => inboxTrigger.current?.focus({preventScroll:true})}
        footer={receivingCloseWarning ? <p role="status" className="text-sm text-muted-foreground">Conclua ou cancele a validação aberta antes de fechar.</p> : undefined}>
        {activeReceivingModal && (moduleRole==="secretaria" ? <SecretariaRecebimentosWorkspace key={activeReceivingModal.scope} escolaId={activeReceivingModal.schoolId} initialPaymentId={activeReceivingModal.paymentId} closeGuardRef={receivingCloseGuard}/> : <RecebimentosWorkspace key={activeReceivingModal.scope} escolaId={activeReceivingModal.schoolId} initialPaymentId={activeReceivingModal.paymentId} closeGuardRef={receivingCloseGuard} />)}
      </ModalShell>
      <ModalShell open={Boolean(activeInbox)} size="wide" title="Central de Aprovações" description="Pedidos que aguardam uma decisão da sua responsabilidade." onClose={() => setInbox(null)} onRestoreFocus={() => inboxTrigger.current?.focus({ preventScroll: true })}>
        {activeInbox && actionPortal && <ApprovalInbox key={activeInbox.scope} escolaId={activeInbox.escolaId} userId={activeInbox.userId} portal={actionPortal} onOpen={item => openApprovalDomain(item.kind, item)} onOpenDomain={openApprovalDomain} />}
      </ModalShell>
      <ModalShell open={Boolean(activeAcademicModal)} size="wide"
        title={activeAcademicModal?.kind === "planos" ? "Revisão de planos de aula" : "Reabertura de notas"}
        description={activeAcademicModal?.kind === "planos" ? "Aprovar ou devolver planos submetidos." : "Pedidos de professores a aguardar decisão."}
        onClose={() => { setAcademicModal(null); resumeInbox(); }}
        onRestoreFocus={() => inboxTrigger.current?.focus({ preventScroll: true })}>
        {activeAcademicModal && (activeAcademicModal.kind === "reabertura"
          ? <ReaberturaWorkspace key={activeAcademicModal.scope + ":" + activeAcademicModal.requestId} escolaId={activeAcademicModal.escolaId} userId={activeAcademicModal.userId} requestId={activeAcademicModal.requestId} />
          : <PlanosWorkspace key={activeAcademicModal.scope + ":" + activeAcademicModal.requestId} escolaId={activeAcademicModal.escolaId} userId={activeAcademicModal.userId} requestId={activeAcademicModal.requestId} pendingOnly />)}
      </ModalShell>
      <ModalShell open={Boolean(activeDocument)} size="wide" title="Analisar documento" onClose={() => { setDocumentScope(null); resumeInbox(); }} onRestoreFocus={() => inboxTrigger.current?.focus({ preventScroll: true })}>
        {activeDocument && <DocumentReview key={activeDocument.scope + ":" + activeDocument.requestId} escolaId={activeDocument.escolaId} userId={activeDocument.userId} requestId={activeDocument.requestId} initialPage={activeDocument.page} />}
      </ModalShell>
      {activeExamModal && <ProvasReviewModal key={activeExamModal.scope + ":" + activeExamModal.requestId} escolaId={activeExamModal.escolaId} initialReview requestId={activeExamModal.requestId} onClose={() => { setExamScope(null); resumeInbox(); }} />}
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
