"use client";

import Link from "next/link";
import { createContext, useContext, useEffect, type ComponentProps } from "react";
import { useRouter } from "next/navigation";

export const workspaceTitles = {
  "/super-admin/diagnostics/falhas": "Falhas de processamento",
  "/super-admin/analise/rede": "Acompanhamento das escolas",
  "/super-admin/analise/pagamentos": "Subscrições e receita SaaS",
  "/super-admin/analise/comercial": "Gestão comercial",
  "/super-admin/analise/marketing": "Divulgação",
  "/super-admin/analise/actividade": "Actividade recente",
  "/super-admin/analise/academico": "Rematrículas em reconciliação",
  "/super-admin/analise/infra": "Recursos da base de dados",
  "/super-admin/analise/utilizacao": "Utilização do produto",
  "/super-admin/ferramentas": "Ferramentas",
  "/super-admin/escolas": "Gerir escolas",
  "/super-admin/escolas/nova": "Nova escola",
  "/super-admin/onboarding": "Activação de escolas",
  "/super-admin/cobrancas": "Cobranças",
  "/super-admin/usuarios": "Utilizadores",
  "/super-admin/usuarios/activos": "Utilizadores activos",
  "/super-admin/usuarios/novo": "Novo utilizador",
  "/super-admin/health": "Saúde e alertas",
  "/super-admin/diagnostics": "Diagnósticos",
  "/super-admin/crm": "CRM",
  "/super-admin/parceiros": "Histórico de parceiros",
  "/super-admin/marketing": "Marketing",
  "/super-admin/comissoes": "Comissões",
  "/super-admin/subscricoes": "Subscrições",
  "/super-admin/operacoes-alunos": "Operações de alunos",
  "/super-admin/centros-formacao": "Centros de formação",
  "/super-admin/centros-formacao/novo": "Novo centro",
  "/super-admin/comunicacao": "Comunicação",
  "/super-admin/debug/email-preview": "Pré-visualização de email",
} as const;

export type WorkspaceRoute = { href: string; path: string; title: string; schoolId?: string };
export function resolveWorkspaceRoute(href: string): WorkspaceRoute | null {
  if (!href.startsWith("/super-admin/") || href.includes("\\")) return null;
  let url: URL;
  try { url = new URL(href, "https://workspace.invalid"); } catch { return null; }
  if (url.origin !== "https://workspace.invalid") return null;
  const path = url.pathname.replace(/\/$/, "");
  if (Object.prototype.hasOwnProperty.call(workspaceTitles, path)) {
    return { href: path + url.search, path, title: workspaceTitles[path as keyof typeof workspaceTitles] };
  }
  const match = path.match(/^\/super-admin\/escolas\/([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})(?:\/edit)?$/i);
  if (match) return { href: path + url.search, path, title: "Gerir escola", schoolId: match[1] };
  return null;
}

export type WorkspaceNavigation = {
  open: (href: string) => boolean;
  back: () => void;
  markChanged: () => void;
  setGuard: (key: string, state: "busy" | "dirty" | null) => void;
  revision: number;
  route?: WorkspaceRoute;
};

export const SuperAdminWorkspaceContext = createContext<WorkspaceNavigation | null>(null);
export const useSuperAdminWorkspace = () => useContext(SuperAdminWorkspaceContext);

export const SettingsGuardContext = createContext<WorkspaceNavigation["setGuard"] | null>(null);

export function useWorkspaceGuard(key: string, busy: boolean, dirty = false) {
  const workspace = useSuperAdminWorkspace();
  const settingsGuard = useContext(SettingsGuardContext);
  const setGuard = settingsGuard ?? workspace?.setGuard;
  const scopedKey = (workspace?.route?.href ?? "dashboard") + ":" + key;
  useEffect(() => {
    if (!setGuard) return;
    setGuard(scopedKey, busy ? "busy" : dirty ? "dirty" : null);
    return () => setGuard(scopedKey, null);
  }, [setGuard, scopedKey, busy, dirty]);
}

export function useWorkspaceNavigate() {
  const router = useRouter();
  const workspace = useSuperAdminWorkspace();
  return (href: string) => {
    if (!workspace?.open(href)) router.push(href);
  };
}

export function WorkspaceLink({ href, onClick, ...props }: ComponentProps<typeof Link>) {
  const workspace = useSuperAdminWorkspace();
  return <Link {...props} href={href} prefetch={workspace ? false : props.prefetch} onClick={(event) => {
    onClick?.(event);
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey || props.target === "_blank") return;
    if (typeof href === "string" && workspace?.open(href)) event.preventDefault();
  }} />;
}
