"use client";

import { useEffect, useRef, useState } from "react";
import { ChangePasswordDrawer, ChangePasswordMenuItem } from "@/components/auth/ChangePasswordDrawer";
import { createPortal } from "react-dom";
import Image from "next/image";
import { ChevronDown, Menu, Search, Settings } from "lucide-react";
import SignOutButton from "@/components/auth/SignOutButton";
import { CommandPalette } from "@/components/CommandPalette";
import { BalcaoWorkspace } from "@/components/secretaria/BalcaoWorkspace";
import { NotificacoesDropdown } from "@/components/ui/NotificacoesDropdown";
import ThemeToggle from "@/components/ThemeToggle";
import ThemePreferences from "@/components/ThemePreferences";
import DirectorWhatsappPreference from "./DirectorWhatsappPreference";
import LockScreenButton from "@/components/session/LockScreenButton";
import { requestSessionConfig } from "@/components/session/SessionLockProvider";
import { clearExplorerReturnContext } from "@/lib/command-center/explorer-return-context";
import { resolveTopbarSearchMode } from "@/lib/command-center/search-visibility";

function cn(...c: Array<string | false | null | undefined>) {
  return c.filter(Boolean).join(" ");
}

type TopbarProps = {
  portalTitle?: string;
  portalSubtitle?: string;
  userName?: string | null;
  userScope?: string | null;
  poloScope?: string;
  contextLabel?: string;
  escolaNome?: string | null;
  planoNome?: string | null;
  escolaId?: string | null;
  escolaParam?: string | null;
  onOpenReceivings?: () => boolean;
  onOpenNavigation?: () => void;
  academicSearch?: boolean;
  directorWhatsapp?: boolean;
  portal?: "secretaria" | "financeiro" | "admin" | "operacoes" | "professor" | "aluno" | "gestor" | "superadmin";
};

function ScopedTopbar({
  portalTitle = "Portal",
  portalSubtitle = "MoxiNexa",
  userName,
  userScope,
  poloScope = "-",
  contextLabel: _contextLabel = "Dashboard",
  escolaNome: _escolaNome,
  planoNome: _planoNome,
  escolaId,
  portal,
  onOpenReceivings,
  onOpenNavigation,
  academicSearch = false,
  directorWhatsapp = false,
}: TopbarProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [passwordOpen, setPasswordOpen] = useState(false);
  const accountMenuRef = useRef<HTMLButtonElement>(null);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [restoreExplorerOnOpen, setRestoreExplorerOnOpen] = useState(false);
  const [selectedSearchStudent, setSelectedSearchStudent] = useState<{
    id: string;
    label: string;
    schoolId: string;
  } | null>(null);

  // A scope switch unmounts this keyed instance. The React states are
  // initialised afresh, rather than synchronously reset in an effect.
  useEffect(() => () => clearExplorerReturnContext(), []);

  // The student and teacher portals do not yet support theme selection.
  const showThemeControls = portal !== "aluno" && portal !== "professor";
  // Professor searches are contextual; do not mount the global keyboard listener.
  const searchMode = resolveTopbarSearchMode(portal, academicSearch);
  const showCommandCenter = searchMode !== "off";
  const academicPortal = portal === "aluno" || portal === "professor";

  const userInitial =
    (userName || portalSubtitle || "U")
      .trim()
      .charAt(0)
      .toUpperCase() || "U";

  return (
    <>

      <header className={cn("sticky top-0 z-30 border-b border-border", academicPortal ? "klasse-academic-topbar bg-card" : "bg-background/80 backdrop-blur")}>
        <div className={cn("flex min-h-16 items-center px-3 sm:px-4", academicPortal ? "gap-1.5 sm:gap-4" : "gap-3 sm:gap-4")}>
          {onOpenNavigation && <button type="button" onClick={onOpenNavigation}
            aria-label="Abrir menu" className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-border bg-card md:hidden">
            <Menu className="h-5 w-5" aria-hidden="true" />
          </button>}
          {academicPortal && (
            <div className="flex min-w-0 items-center gap-2 md:hidden">
              <Image src="/logo-klasse-ui.png" alt="KLASSE" width={32} height={32} className="h-8 w-8 shrink-0 object-contain" />
              <div className="hidden min-w-0 min-[430px]:block">
                <p className="text-sm font-bold leading-tight tracking-tight text-primary">KLASSE</p>
                {_escolaNome && <p title={_escolaNome} className="max-w-[110px] truncate text-[11px] leading-4 text-muted-foreground">{_escolaNome}</p>}
              </div>
            </div>
          )}
          {showCommandCenter && (
            <>
              <div className="hidden min-w-0 md:block md:w-[clamp(230px,27vw,420px)]">
                <button
                  type="button"
                  onClick={() => {
                    setRestoreExplorerOnOpen(false);
                    setPaletteOpen(true);
                  }}
                  className="group relative flex w-full max-w-sm items-center gap-2 rounded-xl border border-border bg-card px-3 py-2 text-sm text-muted-foreground shadow-sm transition-all hover:border-border hover:bg-muted focus:outline-none focus:ring-4 focus:ring-amber/10"
                >
                  <Search className="h-4 w-4 text-muted-foreground group-hover:text-muted-foreground" aria-hidden />
                  <span className="flex-1 text-left">Pesquisar ou digitar acção...</span>
                  <kbd className="pointer-events-none hidden h-5 select-none items-center gap-1 rounded border border-border bg-muted px-1.5 font-mono text-[10px] font-medium text-muted-foreground opacity-100 sm:flex">
                    <span className="text-xs">⌘</span>K
                  </kbd>
                </button>
              </div>

              <div className="md:hidden">
                <button
                  type="button"
                  onClick={() => {
                    setRestoreExplorerOnOpen(false);
                    setPaletteOpen(true);
                  }}
                  className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-border bg-card text-foreground transition hover:bg-muted hover:text-foreground focus:outline-none focus:ring-4 focus:ring-amber/20"
                  aria-label="Pesquisar ou abrir Command Center"
                >
                  <Search className="h-5 w-5" aria-hidden />
                </button>
              </div>

              <CommandPalette
                escolaId={escolaId}
                portal={portal}
                academicOnly={searchMode === "academic"}
                open={paletteOpen}
                onOpenChange={(next) => {
                  setPaletteOpen(next);
                  if (!next) setRestoreExplorerOnOpen(false);
                }}
                hideTrigger
                restoreExplorerOnOpen={restoreExplorerOnOpen}
                onStudentSelect={(student) => {
                  if (escolaId) setSelectedSearchStudent({ ...student, schoolId: escolaId });
                }}
              />
            </>
          )}

          <div className={cn("ml-auto flex shrink-0 items-center", academicPortal ? "gap-1 sm:gap-2" : "gap-2")}>
            {showThemeControls && <ThemeToggle className="hidden sm:inline-flex" />}
            <NotificacoesDropdown onOpenReceivings={onOpenReceivings} />
            <LockScreenButton
              iconOnly
              className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-border bg-card text-foreground transition hover:bg-muted hover:text-foreground focus:outline-none focus:ring-4 focus:ring-amber/20"
            />

            <div className="relative">
              <button
                ref={accountMenuRef}
                type="button"
                aria-expanded={menuOpen}
                onClick={() => setMenuOpen((prev) => !prev)}
                className={cn(
                  "flex h-10 items-center gap-2 rounded-xl border border-border bg-card",
                  academicPortal ? "px-2 sm:px-3" : "px-3",
                  "hover:bg-muted focus:outline-none focus:ring-4 focus:ring-amber/20",
                )}
                aria-label={userName ? `Conta de ${userName} - ${portalTitle}` : `Menu do usuário - ${portalTitle}`}
              >
                <div className="flex h-7 w-7 items-center justify-center rounded-full bg-emerald/15 ring-1 ring-emerald/25">
                  <span className="text-[11px] font-bold text-emerald-900">{userInitial}</span>
                </div>
                <div className="max-w-[9rem] text-left leading-4 sm:max-w-[12rem]">
                  <div className="truncate text-sm font-semibold text-foreground">{userName || portalTitle}</div>
                  <div className="truncate text-xs text-muted-foreground">{userName ? portalSubtitle : portalTitle}</div>
                </div>
                <ChevronDown className="h-4 w-4 text-muted-foreground" />
              </button>

              {menuOpen && (
                <div className="absolute right-0 mt-2 w-64 space-y-0.5 rounded-xl border border-border bg-popover p-2 text-popover-foreground shadow-lg">
                  {userName && (
                    <div className="border-b border-border px-2 pb-2 pt-1">
                      <div className="truncate text-sm font-semibold text-foreground">{userName}</div>
                      <div className="text-xs text-muted-foreground">Sessão activa neste dispositivo</div>
                    </div>
                  )}
                  <ChangePasswordMenuItem onClick={() => { setMenuOpen(false); setPasswordOpen(true); }} />
                  <LockScreenButton className="flex w-full items-center justify-start gap-2 rounded-md px-2 py-1.5 text-sm text-foreground transition hover:bg-muted" />

                  <button
                    onClick={() => {
                      requestSessionConfig();
                      setMenuOpen(false);
                    }}
                    className="flex w-full items-center justify-start gap-2 rounded-md px-2 py-1.5 text-sm text-foreground transition hover:bg-muted"
                  >
                    <Settings className="h-4 w-4 text-muted-foreground" />
                    Preferências de Sessão
                  </button>

                  {directorWhatsapp && escolaId && userScope && <DirectorWhatsappPreference key={escolaId+userScope} schoolId={escolaId} />}
                  {showThemeControls && (
                    <>
                      <div className="my-2 border-t border-border" />
                      <ThemePreferences />
                      <div className="my-2 border-t border-border" />
                    </>
                  )}

                  <SignOutButton
                    label="Não é você? Trocar de conta"
                    confirmMessage={userName ? `Está na conta de ${userName}. Trocar de conta encerra esta sessão neste dispositivo. Continuar?` : "Trocar de conta encerra esta sessão neste dispositivo. Continuar?"}
                    className="w-full justify-start gap-2 py-1.5 text-foreground hover:bg-muted"
                    variant="ghost"
                  />
                  <SignOutButton
                    label="Sair"
                    className="w-full justify-start gap-2 py-1.5 text-foreground hover:bg-muted"
                    variant="ghost"
                  />
                </div>
              )}
            </div>
          </div>
        </div>
      </header>
      {passwordOpen && <ChangePasswordDrawer onClose={() => setPasswordOpen(false)} onRestoreFocus={() => accountMenuRef.current?.focus()} />}

      {typeof document !== "undefined" && userScope && escolaId && selectedSearchStudent?.schoolId === escolaId && (searchMode === "academic" || (searchMode === "legacy" && (portal === "operacoes" || portal === "secretaria"))) ? createPortal(
        <BalcaoWorkspace
          key={`${userScope}:${escolaId}:${poloScope}:${selectedSearchStudent.id}`}
          userScope={userScope}
          poloScope={poloScope}
          academicOnly={searchMode === "academic"}
          open
          escolaId={escolaId}
          aluno={selectedSearchStudent}
          onClose={() => {
            setSelectedSearchStudent(null);
            // UX-00: reabrir explorador se havia contexto guardado ao sair para o Balcão
            setRestoreExplorerOnOpen(searchMode !== "academic");
            setPaletteOpen(true);
          }}
        />,
        document.body,
      ) : null}
    </>
  );
}


/** Isolation boundary for a logged-in operator and a school/polo. Unlike an
 * effect-driven reset, remounting guarantees no earlier student's UI state
 * survives a tenant/role change before the first paint. */
export default function Topbar(props: TopbarProps) {
  const scope = [props.userScope ?? "-", props.escolaId ?? "-", props.poloScope ?? "-", props.portal ?? "-", props.academicSearch ? "academic" : "legacy"].join(":");
  return <ScopedTopbar key={scope} {...props} />;
}
