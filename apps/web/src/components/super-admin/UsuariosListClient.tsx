"use client";

/**
 * UsuariosListClient — Super Admin Portal
 * Design: Clean Enterprise — clareza, confiança institucional, legibilidade B2B.
 * Tokens KLASSE: superfícies semânticas light/dark.
 */

import { DashboardHeader } from "@/components/dashboard/DashboardHeader";
import { useSuperAdminWorkspace, useWorkspaceGuard } from "@/components/super-admin/workspace-navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { WorkspaceLink as Link } from "@/components/super-admin/workspace-navigation";
import { Check, Filter, Mail, Pencil, Plus, Search, Shield, Trash2, X, Eye, ChevronLeft, ChevronRight } from "lucide-react";
import { AuthorityRoleSummary } from "@/components/identity-admin/AuthorityProfileModal";
import { GlobalProfileEditor } from "@/components/identity-admin/GlobalProfileEditor";
import {isFormationRole} from "@/lib/institutional-access/super-admin-profile";
import { parseIdentityGrants, identityStates, type IdentityGrantRow } from "@/lib/institutional-access/identity-admin";
import { Button } from "@/components/ui/Button";
import { useToast, useConfirm } from "@/components/feedback/FeedbackSystem";

// ─── Tipos ────────────────────────────────────────────────────────────────────

type Usuario = {
  id: string;
  nome: string | null;
  email: string;
  telefone: string | null;
  role: string;
  escola_nome: string | null;
  papel_escola: string | null;
  escola_id: string | null;
  ativo?: boolean | null;
  status?: string | null;
  last_access?: string | null;
  last_access_ip?: string | null;
  last_access_location?: string | null;
};

type Escola = { id: string; nome: string };

// ─── Tokens & Mapas (Light/Dark) ────────────────────────────────────────────

const ROLE_META: Record<string, { bg: string; border: string; text: string; dot: string; label: string }> = {
  super_admin:  { bg: "bg-emerald/10", border: "border-emerald/30", text: "text-foreground", dot: "bg-emerald", label: "Super Admin"  },
  global_admin: { bg: "bg-amber/10", border: "border-amber/30", text: "text-foreground", dot: "bg-amber", label: "Global Admin" },
  admin:        { bg: "bg-muted",  border: "border-border", text: "text-foreground", dot: "bg-muted-foreground", label: "Admin"        },
  admin_escola: { bg: "bg-muted",  border: "border-border", text: "text-foreground", dot: "bg-muted-foreground", label: "Admin"        },
  staff_admin:  { bg: "bg-muted",  border: "border-border", text: "text-foreground", dot: "bg-muted-foreground", label: "Admin"        },
  secretaria:   { bg: "bg-blue-50",    border: "border-blue-200",  text: "text-blue-700", dot: "bg-blue-500",  label: "Secretaria"   },
  financeiro:   { bg: "bg-emerald-50", border: "border-emerald-200", text: "text-emerald-700", dot: "bg-emerald-500", label: "Financeiro" },
  secretaria_financeiro: { bg: "bg-indigo-50", border: "border-indigo-200", text: "text-indigo-700", dot: "bg-indigo-500", label: "Sec. + Fin" },
  admin_financeiro: { bg: "bg-indigo-50", border: "border-indigo-200", text: "text-indigo-700", dot: "bg-indigo-500", label: "Admin + Fin" },
  formacao_admin: { bg: "bg-emerald-50", border: "border-emerald-200", text: "text-emerald-700", dot: "bg-emerald-500", label: "Centro Admin" },
  formacao_secretaria: { bg: "bg-cyan-50", border: "border-cyan-200", text: "text-cyan-700", dot: "bg-cyan-500", label: "Centro Sec." },
  formacao_financeiro: { bg: "bg-teal-50", border: "border-teal-200", text: "text-teal-700", dot: "bg-teal-500", label: "Centro Fin." },
  formador: { bg: "bg-violet-50", border: "border-violet-200", text: "text-violet-700", dot: "bg-violet-500", label: "Formador" },
  user:         { bg: "bg-card",      border: "border-border", text: "text-muted-foreground", dot: "bg-border", label: "User"         },
};

const PAPEL_LABEL: Record<string, string> = {
  admin_escola:           "Director(a)",
  admin:                  "Administrador(a)",
  staff_admin:            "Coordenador(a)",
  financeiro:             "Financeiro",
  secretaria:             "Secretário(a)",
  secretaria_financeiro:  "Sec. + Financeiro",
  admin_financeiro:       "Admin + Financeiro",
  professor:              "Professor(a)",
  formacao_admin:         "Administrador(a) do centro",
  formacao_secretaria:    "Secretaria do centro",
  formacao_financeiro:    "Financeiro do centro",
  formador:               "Formador(a)",
};

const PAPEL_OPTIONS = [
  "admin_escola",
  "admin",
  "staff_admin",
  "secretaria",
  "financeiro",
  "secretaria_financeiro",
  "admin_financeiro",
  "professor",
  "formacao_admin",
  "formacao_secretaria",
  "formacao_financeiro",
  "formador",
];

const mapPapelToRole = (papel?: string | null) => {
  if (!papel) return "";
  return papel;
};

// ─── Helpers Visuais ──────────────────────────────────────────────────────────

function RoleBadge({ role }: { role: string }) {
  const m = ROLE_META[role] ?? ROLE_META["user"];
  return (
    <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium tracking-tight ${m.bg} ${m.border} border ${m.text}`}>
      <span className={`w-1.5 h-1.5 rounded-full flex-shrink-0 ${m.dot}`} />
      {m.label}
    </span>
  );
}

function SkeletonRow() {
  return (
    <tr className="border-b border-border">
      {Array.from({ length: 5 }).map((_, j) => (
        <td key={j} className="py-4 px-6">
          <div className="h-3 rounded-full bg-border animate-pulse" style={{ width: `${40 + (j * 15) % 40}%` }} />
        </td>
      ))}
    </tr>
  );
}

// Input reutilizável (Focado nos tokens KLASSE Light)
const inputCls = `w-full px-3 py-2 rounded-xl text-sm font-geist bg-card border border-border
  text-foreground placeholder:text-muted-foreground transition-all shadow-sm
  focus:outline-none focus:ring-4 focus:ring-ring/20 focus:border-ring`;

// ─── Password Helpers ─────────────────────────────────────────────────────────

const passwordRules = (pwd: string) => [
  { ok: pwd.length >= 8,          msg: "8+ chars"     },
  { ok: new TextEncoder().encode(pwd).length <= 72, msg: "Máximo de 72 bytes" },
  { ok: /[A-Z]/.test(pwd),        msg: "Maiúscula"    },
  { ok: /[a-z]/.test(pwd),        msg: "Minúscula"    },
  { ok: /\d/.test(pwd),           msg: "Número"       },
  { ok: /[^A-Za-z0-9]/.test(pwd), msg: "Especial"     },
];

function generateStrongPassword(len = 16) {
  const groups = ["ABCDEFGHIJKLMNOPQRSTUVWXYZ", "abcdefghijklmnopqrstuvwxyz", "0123456789", "!@#$%^&*"];
  const all = groups.join("");
  const pickIndex = (max: number) => {
    const bytes = new Uint8Array(1);
    const limit = 256 - (256 % max);
    do { crypto.getRandomValues(bytes); } while (bytes[0]! >= limit);
    return bytes[0]! % max;
  };
  const chars = groups.map(group => group[pickIndex(group.length)]!);
  while (chars.length < len) chars.push(all[pickIndex(all.length)]!);
  for (let i = chars.length - 1; i > 0; i--) {
    const j = pickIndex(i + 1);
    [chars[i], chars[j]] = [chars[j]!, chars[i]!];
  }
  return chars.join("");
}

function formatLastAccess(value?: string | null) {
  if (!value) return "Nunca";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Nunca";
  return new Intl.DateTimeFormat("pt-AO", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
}

// ─── Export ───────────────────────────────────────────────────────────────────

export function SuperAdminUsuariosListClient({identityAdminEnabled=false}:{identityAdminEnabled?:boolean}={}) {
  return <ListaUsuarios identityAdminEnabled={identityAdminEnabled} />;
}

// ─── Componente Principal ─────────────────────────────────────────────────────

function ListaUsuarios({identityAdminEnabled}:{identityAdminEnabled:boolean}) {
  const workspace = useSuperAdminWorkspace();
  const revision = workspace?.revision ?? 0;
  const { success, error: notifyError } = useToast();
  const confirm = useConfirm();
  const [usuarios, setUsuarios]   = useState<Usuario[]>([]);
  const [escolas,  setEscolas]    = useState<Escola[]>([]);
  const [loading,  setLoading]    = useState(true);
  const [erro,     setErro]       = useState<string | null>(null);
  
  // UI States
  const [searchTerm, setSearchTerm] = useState("");
  const [authorityPage,setAuthorityPage]=useState(1);
  const [editor,setEditor]=useState<{user:Usuario;member?:string}|null>(null);
  const [grants,setGrants]=useState<IdentityGrantRow[]>([]);
  const [managedUsers,setManagedUsers]=useState<string[]>([]);
  const [grantsFor,setGrantsFor]=useState("");
  const [grantsError,setGrantsError]=useState(false);
  const [editingId, setEditingId]   = useState<string | null>(null);
  const [editForm,  setEditForm]    = useState<Partial<Usuario>>({});
  const [saving,    setSaving]      = useState<string | null>(null);

  // Reset password modal
  const [resetUser,         setResetUser]         = useState<Usuario | null>(null);
  const [resetPassword,     setResetPassword]     = useState("");
  const [resetMustChange,   setResetMustChange]   = useState(true);
  const [resetError,        setResetError]        = useState<string | null>(null);
  const [resetLoading,      setResetLoading]      = useState(false);
  const [resetSaved, setResetSaved] = useState(false);
  const resetInFlight = useRef(false);
  const closeReset = () => { setResetUser(null); setResetPassword(""); setResetError(null); setResetSaved(false); setResetMustChange(true); };

  useWorkspaceGuard("users-reset", resetLoading || Boolean(saving), Boolean((resetUser && resetPassword) || editingId));

  // ── Fetch ──────────────────────────────────────────────────────────────────
  useEffect(() => {
    (async () => {
      try {
        setLoading(true); 
        setErro(null);
        
        // Simulação API
        const [usersRes, escolasRes] = await Promise.all([
          fetch("/api/super-admin/users/list", { cache: "no-store" }),
          fetch("/api/super-admin/escolas/list", { cache: "no-store" }),
        ]);
        
        if (!usersRes.ok || !escolasRes.ok) throw new Error("Falha na comunicação com os servidores KLASSE.");

        const usersJson   = await usersRes.json();
        const escolasJson = await escolasRes.json();

        const escolasArr = (escolasJson.items || []) as Escola[];
        const nameMap    = new Map(escolasArr.map(e => [String(e.id), e.nome]));

        const filtered = ((usersJson.items || []) as Usuario[])
          .filter(u => u.papel_escola !== "aluno" && u.status !== "excluido")
          .filter(u => u.papel_escola !== "formando" && u.role !== "formando")
          .map(u => ({
            ...u,
            escola_nome: u.escola_nome ?? (u.escola_id ? nameMap.get(String(u.escola_id)) ?? null : null),
          }));

        setUsuarios(filtered);
        setEscolas(escolasArr);
      } catch (e) {
        setErro(e instanceof Error ? e.message : "Erro crítico de sistema.");
      } finally {
        setLoading(false);
      }
    })();
  }, [revision]);

  // ── Handlers ────────────────────────────────────────────────────────────────
  const handleEdit = (u: Usuario) => {
    if (saving) return;
    setErro(null);
    setEditingId(u.id);
    setEditForm({ 
      nome: u.nome, email: u.email, telefone: u.telefone,
      role: u.escola_id ? (u.papel_escola ?? u.role) : u.role,
      escola_id: u.escola_id,
      papel_escola: u.papel_escola,
    });
  };

  const handleSave = async (uid: string) => {
    if (saving) return;
    const original = usuarios.find(u => u.id === uid);
    if (!original || editingId !== uid) return;
    try {
      setSaving(uid);
      setErro(null);
      if (identityAdminEnabled && !isFormationRole(original.role) && !isFormationRole(original.papel_escola)) {
        throw new Error("Utilize a gestão institucional para alterar este perfil.");
      }
      const updates: Partial<Usuario> = {};
      if (editForm.nome !== undefined && editForm.nome !== original.nome) updates.nome = editForm.nome;
      if (editForm.email !== undefined && editForm.email.trim().toLowerCase() !== original.email.trim().toLowerCase()) updates.email = editForm.email.trim().toLowerCase();
      if (editForm.telefone !== undefined && editForm.telefone !== original.telefone) updates.telefone = editForm.telefone;
      const nextSchool = editForm.escola_id || null;
      const nextPapel = editForm.papel_escola || null;
      if (nextSchool !== original.escola_id) {
        updates.escola_id = nextSchool;
        if (nextSchool) updates.papel_escola = nextPapel || editForm.role || null;
      } else if (nextSchool && nextPapel !== original.papel_escola) {
        updates.papel_escola = nextPapel;
      }
      if (!nextSchool && editForm.role !== undefined && editForm.role !== original.role) updates.role = editForm.role;
      if (!Object.keys(updates).length) {
        setEditingId(null);
        success("Nenhuma alteração necessária.");
        return;
      }
      const res = await fetch("/api/super-admin/users/update", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId: uid, updates }),
        cache: "no-store",
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || json?.ok !== true) throw new Error(json?.error || "Não foi possível confirmar a gravação. Tente novamente.");

      setEditingId(null);
      // Refresh from the canonical reader; never replace the stored record with the draft.
      if (workspace) workspace.markChanged();
      else {
        const response = await fetch("/api/super-admin/users/list", { cache: "no-store" });
        const result = await response.json().catch(() => null);
        if (!response.ok || !Array.isArray(result?.items)) {
          notifyError("Alteração guardada, mas a lista não foi actualizada. Actualize a página.");
          return;
        }
        const saved = (result.items as Usuario[]).find(u => u.id === uid);
        if (!saved) {
          notifyError("Alteração guardada, mas o utilizador não foi encontrado na lista. Actualize a página.");
          return;
        }
        setUsuarios(prev => prev.map(u => u.id === uid ? {
          ...saved, escola_nome: saved.escola_nome ?? escolas.find(e => e.id === saved.escola_id)?.nome ?? null,
        } : u));
      }
      success("Utilizador actualizado", "As alterações foram guardadas.");
    } catch (e) {
      const message = e instanceof Error ? e.message : "Erro ao guardar.";
      setErro(message);
      notifyError(message);
    } finally { setSaving(null); }
  };

  const handleDelete = async (uid: string, email: string) => {
    const ok = await confirm({
      title: "Revogar acesso",
      message: `Tem certeza que deseja revogar o acesso de ${email}? O utilizador será desconectado e não poderá mais entrar no sistema.`,
      confirmLabel: "Revogar acesso",
      variant: "danger",
    });
    if (!ok) return;

    try {
      setSaving(uid);
      const res = await fetch("/api/super-admin/users/delete", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId: uid }),
      });
      if (!res.ok) throw new Error("Falha ao revogar.");
      setUsuarios(prev => prev.filter(u => u.id !== uid));
      workspace?.markChanged();
      success("Acesso revogado", "O utilizador foi removido do sistema com sucesso.");
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Erro ao eliminar.");
    } finally { setSaving(null); }
  };

  const handleResetPassword = async () => {
    if (!resetUser || resetInFlight.current || resetSaved) return;
    const failed = passwordRules(resetPassword).find(r => !r.ok);
    if (failed) { setResetError(`Protocolo falhou: Necessita de ${failed.msg.toLowerCase()}.`); return; }
    
    resetInFlight.current = true;
    try {
      setResetLoading(true); setResetError(null);
      const res = await fetch("/api/super-admin/users/reset-password", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId: resetUser.id, escolaId: resetUser.escola_id, password: resetPassword, mustChange: resetMustChange }),
      });
      const result = await res.json().catch(() => null);
      if (!res.ok || result?.ok !== true) throw new Error(result?.error || "Não foi possível definir a senha.");
      setResetSaved(true);
      workspace?.markChanged();
    } catch (e) {
      setResetError(e instanceof Error ? e.message : "Erro de sistema.");
    } finally { resetInFlight.current = false; setResetLoading(false); }
  };

  const handleResendInvite = async (u: Usuario) => {
    if (saving) return;
    try {
      setErro(null);
      setSaving(u.id);
      const res = await fetch("/api/super-admin/users/resend-invite", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId: u.id, mode: "recovery" }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || json?.ok !== true || json?.emailStatus?.ok !== true) {
        throw new Error(json?.error || "Falha ao solicitar o link.");
      }
      success(`Link solicitado para ${u.email}.`, "Pedido aceite pelo serviço de autenticação. A entrega ainda não está confirmada.");
    } catch (e) {
      const message = e instanceof Error ? e.message : "Erro ao solicitar o link.";
      setErro(message);
      notifyError(message);
    } finally {
      setSaving(null);
    }
  };

  const filteredUsers=useMemo(()=>usuarios.filter(u=>u.email.toLowerCase().includes(searchTerm.toLowerCase())||(u.nome&&u.nome.toLowerCase().includes(searchTerm.toLowerCase()))),[usuarios,searchTerm]);
  useEffect(()=>{if(identityAdminEnabled&&authorityPage>Math.max(1,Math.ceil(filteredUsers.length/25)))setAuthorityPage(Math.max(1,Math.ceil(filteredUsers.length/25)));},[identityAdminEnabled,authorityPage,filteredUsers.length]);
  const visibleUsers=identityAdminEnabled?filteredUsers.slice((authorityPage-1)*25,authorityPage*25):filteredUsers;
  const userBatch=identityAdminEnabled&&!loading?visibleUsers.map(u=>u.id).join(","):"";
  useEffect(()=>{
    setGrants([]);setManagedUsers([]);setGrantsFor("");setGrantsError(false);
    if(!userBatch)return;
    const controller=new AbortController();
    fetch("/api/super-admin/users/list?"+new URLSearchParams({authorityUsers:userBatch}),{cache:"no-store",signal:controller.signal}).then(async res=>{
      if(!res.ok)throw Error("unavailable");
      const json=await res.json();
      const parsed=parseIdentityGrants({version:1,memberships:json.memberships,managed_users:json.managed_users},userBatch.split(","));
      if(!parsed)throw Error("invalid");
      if(!controller.signal.aborted){setGrants(parsed.memberships);setManagedUsers(parsed.managed_users);setGrantsFor(userBatch);}
    }).catch(()=>{if(!controller.signal.aborted){setGrantsError(true);setGrantsFor(userBatch);}});
    return ()=>controller.abort();
  },[userBatch,revision]);
  const grantsByUser=useMemo(()=>{const result=new Map<string,IdentityGrantRow[]>();for(const g of grants){const rows=result.get(g.user_id)??[];rows.push(g);result.set(g.user_id,rows);}return result;},[grants]);
  const authorityReady=grantsFor===userBatch&&!grantsError;

  return (
    <div className="min-h-full bg-background text-foreground font-sora selection:bg-amber/20">

      <div hidden={Boolean(workspace && (resetUser||editor))}>
      {/* ── Top Bar ── */}
      <header className="border-b border-border bg-background">
        <div className="min-w-0 flex flex-wrap items-center justify-between gap-3 py-3">
          {!workspace && <DashboardHeader title="Utilizadores" />}
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <div className="relative w-full sm:w-auto">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
              <input 
                type="text" 
                placeholder="Procurar utilizador..." 
                value={searchTerm}
                onChange={(e) => {setSearchTerm(e.target.value);setAuthorityPage(1);}}
                className="w-full sm:w-64 pl-9 pr-4 py-2 rounded-xl text-xs font-geist bg-muted border border-border text-foreground focus:outline-none focus:border-ring focus:ring-4 focus:ring-ring/20 transition-all shadow-sm"
              />
            </div>
            <Link
              href="/super-admin/usuarios/novo"
              className="flex items-center gap-2 px-4 py-2 rounded-xl bg-klasse-gold hover:brightness-95 text-klasse-gold-900 text-xs font-bold transition-all shadow-sm"
            >
              <Plus className="w-4 h-4" />
              Novo utilizador
            </Link>
          </div>
        </div>
      </header>

      {/* ── Main Content ── */}
      <div className="min-w-0 py-4">
        
        {erro && (
          <div role="alert" className="mb-6 flex items-center gap-3 p-4 rounded-xl bg-destructive/10 border border-destructive/20 text-foreground text-sm font-geist">
            <Shield className="w-5 h-5 flex-shrink-0" />
            <p>{erro}</p>
          </div>
        )}

        {/* ── Tabela Principal ── */}
        <div className="bg-card rounded-xl border border-border shadow-sm overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-muted border-b border-border">
                  <th className="py-4 px-6 text-xs font-bold text-muted-foreground uppercase tracking-tight">Identidade</th>
                  <th className="py-4 px-6 text-xs font-bold text-muted-foreground uppercase tracking-tight">{identityAdminEnabled?"Papel legado":"Acesso Global"}</th>
                  <th className="py-4 px-6 text-xs font-bold text-muted-foreground uppercase tracking-tight">Tenant (Escola)</th>
                  <th className="py-4 px-6 text-xs font-bold text-muted-foreground uppercase tracking-tight">Último acesso</th>
                  <th className="py-4 px-6 text-xs font-bold text-muted-foreground uppercase tracking-tight text-right">Comandos</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border font-geist text-sm">
                
                {loading && Array.from({ length: 5 }).map((_, i) => <SkeletonRow key={i} />)}
                
                {!loading && filteredUsers.length === 0 && (
                  <tr>
                    <td colSpan={5} className="py-16 text-center text-muted-foreground">
                      Nenhum utilizador encontrado no ecossistema.
                    </td>
                  </tr>
                )}

                {!loading && visibleUsers.map((u) => {
                  const isEditing = editingId === u.id;
                  const isSaving  = saving === u.id;
                  const memberships=authorityReady?grantsByUser.get(u.id)??[]:[];
                  // Legacy role edits are not a writer for managed authority.
                  const managed=authorityReady&&managedUsers.includes(u.id);
                  const integrated=identityAdminEnabled&&!isFormationRole(u.role)&&!isFormationRole(u.papel_escola);

                  return (
                    <tr key={u.id} className="hover:bg-muted/80 transition-colors group">
                      
                      {/* Identidade */}
                      <td className="py-4 px-6">
                        {isEditing && !integrated ? (
                          <div className="space-y-2">
                            <input type="text" value={editForm.nome || ""} onChange={e => setEditForm({...editForm, nome: e.target.value})} className={inputCls} placeholder="Nome" />
                            <input type="email" value={editForm.email || ""} onChange={e => setEditForm({...editForm, email: e.target.value})} className={inputCls} placeholder="Email" />
                          </div>
                        ) : (
                          <div>
                            <p className="font-semibold text-foreground">{u.nome || "S/ Nome Registado"}</p>
                            <p className="text-xs text-muted-foreground mt-0.5">{u.email}</p>
                          </div>
                        )}
                      </td>

                      {/* Acesso Global */}
                      <td className="py-4 px-6">
                        {isEditing ? (
                          editForm.escola_id ? (
                            <div className="space-y-1">
                              <RoleBadge role={mapPapelToRole(editForm.papel_escola) || "user"} />
                              <p className="text-xs text-muted-foreground uppercase tracking-wider">Derivado do papel da escola</p>
                            </div>
                          ) : (
                            <select
                              value={editForm.role || ""}
                              onChange={e => setEditForm({ ...editForm, role: e.target.value })}
                              className={inputCls}
                            >
                              <option value="user">User Normal</option>
                              <option value="admin">Admin</option>
                              <option value="financeiro">Financeiro</option>
                              <option value="secretaria_financeiro">Secretário + Financeiro</option>
                              <option value="admin_financeiro">Admin + Financeiro</option>
                              <option value="global_admin">Global Admin</option>
                              <option value="super_admin">Super Admin (Perigoso)</option>
                            </select>
                          )
                        ) : (
                          <RoleBadge role={u.role} />
                        )}
                      </td>

                      {/* Tenant / Escola */}
                      <td className="py-4 px-6">
                        {isEditing ? (
                          <div className="space-y-2">
                            <select
                              value={editForm.escola_id || ""}
                              onChange={e => setEditForm({ ...editForm, escola_id: e.target.value })}
                              className={inputCls}
                            >
                              <option value="">— Órfão (Sem Escola) —</option>
                              {escolas.map(e => <option key={e.id} value={e.id}>{e.nome}</option>)}
                            </select>
                            <select
                              value={editForm.papel_escola || ""}
                              onChange={e =>
                                setEditForm({
                                  ...editForm,
                                  papel_escola: e.target.value,
                                  role: editForm.escola_id ? mapPapelToRole(e.target.value) : editForm.role,
                                })
                              }
                              className={inputCls}
                            >
                              <option value="">— Papel (Escola) —</option>
                              {PAPEL_OPTIONS.map((papel) => (
                                <option key={papel} value={papel}>
                                  {PAPEL_LABEL[papel] ?? papel}
                                </option>
                              ))}
                            </select>
                          </div>
                        ) : (
                          <div>
                            <p className="text-foreground font-medium">{u.escola_nome || <span className="text-muted-foreground italic">Sem Tenant</span>}</p>
                            <p className="text-xs text-muted-foreground uppercase tracking-wider mt-0.5">{PAPEL_LABEL[u.papel_escola ?? ""] ?? "N/A"}{identityAdminEnabled?" · Papel legado":""}</p>
                            {identityAdminEnabled&&memberships.map(m=><div key={m.id} className="mt-2 rounded-xl border border-border p-2 space-y-1"><div className="text-xs font-medium">{m.school_name} · {identityStates[m.state]}</div><AuthorityRoleSummary assignments={m.assignments}/><Button variant="outline" size="sm" onClick={()=>setEditor({user:u,member:m.id})}><Eye/>Ver perfil</Button></div>)}
                            {identityAdminEnabled&&!authorityReady&&<p className="mt-1 text-xs text-muted-foreground">{grantsError?"Autoridade indisponível":"A consultar atribuições…"}</p>}
                          </div>
                        )}
                      </td>

                      {/* Último Acesso */}
                      <td className="py-4 px-6">
                        <div>
                          <p className="text-foreground font-medium">{formatLastAccess(u.last_access)}</p>
                          <p className="text-xs text-muted-foreground uppercase tracking-wider mt-0.5">
                            {u.last_access_location || u.last_access_ip || "Sem localização"}
                          </p>
                        </div>
                      </td>

                      {/* Comandos */}
                      <td className="py-4 px-6 text-right">
                        {isEditing ? (
                          <div className="flex justify-end gap-2">
                            <button onClick={() => setEditingId(null)} disabled={isSaving} className="px-4 py-2 rounded-xl bg-card border border-border text-foreground/80 text-xs font-semibold hover:bg-muted transition-colors shadow-sm">
                              Cancelar
                            </button>
                            <button onClick={() => handleSave(u.id)} disabled={isSaving} className="flex items-center gap-1 px-4 py-2 rounded-xl bg-amber text-amber-900 text-xs font-bold hover:brightness-95 transition-colors shadow-sm disabled:opacity-50">
                              <Check className="w-3 h-3" /> {isSaving ? "A gravar..." : "Guardar"}
                            </button>
                          </div>
                        ) : (
                          <div className="flex justify-end gap-2 transition-opacity">
                            <button disabled={!integrated&&identityAdminEnabled&&(!authorityReady||managed)} onClick={() => integrated?setEditor({user:u}):handleEdit(u)} className="px-3 py-2 rounded-xl bg-card border border-border text-muted-foreground hover:text-amber hover:bg-muted transition-all shadow-sm inline-flex items-center gap-2" title="Editar Perfil">
                              <Pencil className="w-4 h-4" />
                              <span className="hidden md:inline text-xs font-semibold">{integrated?"Gerir":"Editar"}</span>
                            </button>
                            {!integrated&&<><button onClick={() => { setResetUser(u); setResetPassword(""); setResetError(null); setResetSaved(false); setResetMustChange(true); }} className="px-3 py-2 rounded-xl bg-card border border-border text-muted-foreground hover:text-foreground hover:bg-muted transition-all shadow-sm inline-flex items-center gap-2" title="Forçar Nova Senha">
                              <Filter className="w-4 h-4" />
                              <span className="hidden md:inline text-xs font-semibold">Reset</span>
                            </button>
                            <button onClick={() => handleResendInvite(u)} disabled={isSaving} className="px-3 py-2 rounded-xl bg-card border border-border text-muted-foreground hover:text-foreground hover:bg-muted transition-all shadow-sm disabled:opacity-50 inline-flex items-center gap-2" title="Enviar link para definir senha">
                              <Mail className="w-4 h-4" />
                              <span className="text-xs font-semibold">{isSaving ? "A solicitar..." : "Enviar link"}</span>
                            </button>
                            <button disabled={identityAdminEnabled&&(!authorityReady||managed)} onClick={() => handleDelete(u.id, u.email)} className="px-3 py-2 rounded-xl bg-card border border-border text-destructive hover:bg-destructive/10 hover:border-destructive/30 transition-all shadow-sm inline-flex items-center gap-2" title="Revogar Acesso">
                              <Trash2 className="w-4 h-4" />
                              <span className="hidden md:inline text-xs font-semibold">Remover</span>
                            </button></>}
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      </div>
      {!(workspace&&editor)&&identityAdminEnabled&&filteredUsers.length>25&&<div className="flex justify-between items-center gap-2 py-3 text-sm"><Button variant="outline" disabled={authorityPage<=1} onClick={()=>setAuthorityPage(p=>p-1)}><ChevronLeft/>Anterior</Button><span>Página {authorityPage} de {Math.ceil(filteredUsers.length/25)}</span><Button variant="outline" disabled={authorityPage*25>=filteredUsers.length} onClick={()=>setAuthorityPage(p=>p+1)}>Seguinte<ChevronRight/></Button></div>}
      {editor&&<GlobalProfileEditor key={editor.user.id} userId={editor.user.id} name={editor.user.nome??"Utilizador"} initialMember={editor.member} inline={!!workspace} onClose={()=>setEditor(null)} onSaved={profile=>{setUsuarios(prev=>prev.map(u=>u.id===editor.user.id?{...u,...profile}:u));}} onLegacyEdit={authorityReady&&!managedUsers.includes(editor.user.id)?()=>{const user=usuarios.find(u=>u.id===editor.user.id)??editor.user;setEditor(null);handleEdit(user);}:undefined}/>}
      {/* ── Modal Reset Senha (Isolado e Crítico) ── */}
      {resetUser && (
        <div className={workspace ? "flex justify-center py-4" : "fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-sm p-4"}>
          <div className="w-full max-w-sm bg-card border border-border rounded-xl shadow-sm overflow-hidden animate-in fade-in zoom-in-95 duration-200">
            
            <div className="p-5 border-b border-border flex justify-between items-center bg-muted/50">
              <div>
                <h3 className="text-sm font-bold text-foreground flex items-center gap-2">
                  <Filter className="w-4 h-4 text-amber" />
                  Definir senha de acesso
                </h3>
                <p className="text-xs text-muted-foreground mt-1">{resetUser.email}</p>
              </div>
              <button disabled={resetLoading} onClick={closeReset} className="text-muted-foreground hover:text-foreground/80 transition-colors">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 space-y-5">
              <div>
                <label className="block text-xs font-semibold text-foreground/80 mb-2 uppercase tracking-wide">Nova senha</label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    autoComplete="new-password"
                    readOnly={resetSaved || resetLoading}
                    onChange={e => setResetPassword(e.target.value)}
                    value={resetPassword}
                    className="flex-1 px-3 py-2 rounded-xl bg-muted border border-border text-foreground font-mono text-sm focus:outline-none"
                    placeholder="Escreva ou gere uma senha"
                  />
                  <button 
                    disabled={resetLoading || resetSaved}
                    onClick={() => setResetPassword(generateStrongPassword())}
                    className="px-4 rounded-xl bg-card border border-border text-foreground text-xs font-bold hover:bg-muted transition-colors shadow-sm"
                  >
                    Gerar
                  </button>
                </div>
              </div>

              {resetError && <p className="text-xs text-foreground bg-destructive/10 p-3 rounded-xl border border-destructive/20 font-medium">{resetError}</p>}

              <label className="flex items-center gap-3 p-3 rounded-xl bg-muted border border-border cursor-pointer hover:bg-muted transition-colors">
                <input 
                  type="checkbox" 
                  checked={resetMustChange}
                  disabled={resetLoading || resetSaved}
                  onChange={e => setResetMustChange(e.target.checked)}
                  className="w-4 h-4 rounded border-border bg-card text-foreground focus:ring-ring/20 accent-amber" 
                />
                <span className="text-xs text-foreground/80 font-medium">Exigir alteração no primeiro acesso após o reset</span>
              </label>

              {resetSaved && <p role="status" className="text-sm text-foreground">Senha definida. As sessões anteriores foram invalidadas. Guarde a senha e entregue-a por um canal seguro.</p>}
              <button 
                onClick={resetSaved ? closeReset : handleResetPassword}
                disabled={!resetPassword || resetLoading}
                className="w-full py-3 rounded-xl bg-amber text-amber-900 text-sm font-bold hover:brightness-95 disabled:opacity-50 transition-all shadow-sm"
              >
                {resetLoading ? "A guardar..." : resetSaved ? "Concluir" : "Guardar senha"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
